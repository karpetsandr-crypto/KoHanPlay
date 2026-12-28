// режим ИИ: мини-окно Gemini и чат по ключу пользователя
use crate::{err, exec, App, R};
use serde_json::{json, Value};
use std::process::Command;
use tauri::State;

fn key(app: &App) -> String {
    app.db.lock().ok().and_then(|db| db.query_row("SELECT value FROM settings WHERE key='ai'", [], |r| r.get(0)).ok()).unwrap_or_default()
}

#[tauri::command]
pub fn ai_has_key(app: State<App>) -> bool { !key(&app).is_empty() }

// ключ остаётся только на этом компьютере
#[tauri::command]
pub fn ai_set_key(app: State<App>, value: String) -> R<()> {
    exec(&app, "INSERT OR REPLACE INTO settings VALUES('ai',?1)", [value.trim()]).map(|_| ())
}

// сообщения: (это ответ ИИ, текст)
#[tauri::command(async)]
pub fn ai_ask(app: State<App>, chat: Vec<(bool, String)>) -> R<String> {
    let key = key(&app);
    if key.is_empty() { return Err("Сначала вставьте ключ".into()); }
    let contents: Vec<Value> = chat.iter().map(|(model, text)| json!({ "role": if *model { "model" } else { "user" }, "parts": [{ "text": text }] })).collect();
    let body = json!({ "contents": contents }).to_string();
    let reply = ureq::post("https://generativelanguage.googleapis.com/v1beta/models/gemini-flash-latest:generateContent")
        .set("x-goog-api-key", &key).set("Content-Type", "application/json").timeout(std::time::Duration::from_secs(90)).send_string(&body);
    let text = match reply {
        Ok(r) => r.into_string().map_err(err)?,
        Err(ureq::Error::Status(429, _)) => return Err("Бесплатный лимит пока исчерпан, попробуйте позже".into()),
        Err(ureq::Error::Status(400 | 401 | 403, _)) => return Err("Ключ не принят. Проверьте его или создайте новый".into()),
        Err(e) => return Err(format!("Нет ответа: {e}")),
    };
    let v: Value = serde_json::from_str(&text).map_err(err)?;
    let parts = v["candidates"][0]["content"]["parts"].as_array().ok_or("Пустой ответ")?;
    Ok(parts.iter().filter_map(|p| p["text"].as_str()).collect())
}

// окно без вкладок: Chrome, а если его нет, Edge
#[tauri::command]
pub fn ai_window() -> R<()> {
    let found = ["ProgramFiles", "ProgramFiles(x86)", "LOCALAPPDATA"].iter().filter_map(|v| std::env::var(v).ok())
        .map(|d| std::path::Path::new(&d).join(r"Google\Chrome\Application\chrome.exe")).find(|p| p.is_file());
    let args = ["--app=https://gemini.google.com/app", "--window-size=460,760"];
    let run = match found {
        Some(chrome) => Command::new(chrome).args(args).spawn(),
        None => Command::new("cmd").args(["/c", "start", "", "msedge"]).args(args).spawn(),
    };
    run.map(|_| ()).map_err(err)
}
