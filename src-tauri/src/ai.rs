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
    exec(&app, "INSERT OR REPLACE INTO settings VALUES('ai',?1)", [value.chars().filter(|c| c.is_ascii_graphic() && !"\"'`".contains(*c)).collect::<String>()]).map(|_| ())
}

// понятная причина отказа и дословный ответ Google, чтобы было видно, что чинить
fn explain(code: u16, body: &str) -> String {
    let v: Value = serde_json::from_str(body).unwrap_or(Value::Null);
    let said = v["error"]["message"].as_str().unwrap_or("без пояснения");
    let hint = match code {
        401 => "Google не принял ключ. Создайте новый ключ в AI Studio, лучше в новом проекте",
        403 => "У ключа или проекта нет доступа к Gemini API",
        429 => "Лимит запросов исчерпан, попробуйте позже",
        500 | 503 => "Сервис Google перегружен, попробуйте позже",
        _ if said.contains("location") => "Gemini API недоступен из вашего региона",
        _ if said.contains("API key") => "Ключ неверный, скопируйте его целиком",
        _ => "Google отклонил запрос",
    };
    format!("{hint}. Ответ Google ({code}): {said}")
}

// сообщения: (это ответ ИИ, текст)
#[tauri::command(async)]
pub fn ai_ask(app: State<App>, chat: Vec<(bool, String)>) -> R<String> {
    let key = key(&app);
    if key.is_empty() { return Err("Сначала вставьте ключ".into()); }
    let contents: Vec<Value> = chat.iter().map(|(model, text)| json!({ "role": if *model { "model" } else { "user" }, "parts": [{ "text": text }] })).collect();
    // первая попытка с поиском Google; без него, если ключу поиск недоступен. Дальше запасные модели
    let mut failure = String::new();
    let mut text = None;
    for (model, search) in [("gemini-flash-lite-latest", true), ("gemini-flash-lite-latest", false), ("gemini-flash-lite-latest", false), ("gemini-flash-latest", false)] {
        let mut request = json!({ "contents": contents });
        if search { request["tools"] = json!([{ "google_search": {} }]); }
        let body = request.to_string();
        let url = format!("https://generativelanguage.googleapis.com/v1beta/models/{model}:generateContent");
        match ureq::post(&url).set("x-goog-api-key", &key).set("Content-Type", "application/json")
            .timeout(std::time::Duration::from_secs(30)).send_string(&body) {
            Ok(r) => { text = Some(r.into_string().map_err(err)?); break; }
            Err(ureq::Error::Status(code, r)) => {
                failure = explain(code, &r.into_string().unwrap_or_default());
                if !search && !matches!(code, 404 | 429 | 500 | 503) { break; }
            }
            Err(e) => { failure = format!("Нет связи с Google. Проверьте интернет, VPN и антивирус.\n{e}"); }
        }
    }
    let Some(text) = text else { return Err(failure) };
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
