// диски, резервная копия, оверлей, права на FPS
use crate::{err, exec, steam, App, R};
use rusqlite::params;
use std::{fs, path::Path};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_global_shortcut::GlobalShortcutExt;

fn size(dir: &Path) -> u64 {
    fs::read_dir(dir).into_iter().flatten().flatten().map(|e| match e.file_type() {
        Ok(t) if t.is_dir() => size(&e.path()),
        Ok(t) if t.is_file() => e.metadata().map(|m| m.len()).unwrap_or(0),
        _ => 0,
    }).sum()
}

#[tauri::command(async)]
pub fn disks() -> Vec<(String, u64, u64)> {
    sysinfo::Disks::new_with_refreshed_list().iter()
        .map(|d| (d.mount_point().to_string_lossy().into(), d.available_space(), d.total_space())).collect()
}

#[tauri::command(async)]
pub fn sizes(app: State<App>) -> R<Vec<(String, u64)>> {
    let games: Vec<(String, String, String, String)> = {
        let db = app.db.lock().map_err(err)?;
        let mut q = db.prepare("SELECT name,kind,target,dir FROM games").map_err(err)?;
        let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(err)?;
        rows.collect::<Result<_, _>>().map_err(err)?
    };
    let root = steam::root();
    let mut out: Vec<(String, u64)> = games.into_iter().filter_map(|(name, kind, target, dir)| {
        let dir = if kind == "steam" { steam::dir(root.as_deref()?, &target)? } else if dir.is_empty() { return None } else { dir.into() };
        Some((name, size(&dir)))
    }).collect();
    out.retain(|g| g.1 > 0);
    out.sort_by(|a, b| b.1.cmp(&a.1));
    out.truncate(10);
    Ok(out)
}

type Row = (String, String, String, String, String, bool, i64, i64, String, bool, String);

#[tauri::command(async)]
pub fn export(app: State<App>, path: String) -> R<()> {
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT kind,target,name,args,cover,fav,seconds,last,dir,admin,note FROM games").map_err(err)?;
    let rows: Vec<Row> = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, r.get(7)?, r.get(8)?, r.get(9)?, r.get(10)?)))
        .map_err(err)?.collect::<Result<_, _>>().map_err(err)?;
    fs::write(path, serde_json::to_string(&rows).map_err(err)?).map_err(err)
}

#[tauri::command(async)]
pub fn import(app: State<App>, path: String) -> R<usize> {
    // копии из 0.5 и 0.6 не содержат заметки
    let mut raw: Vec<Vec<serde_json::Value>> = serde_json::from_str(&fs::read_to_string(path).map_err(err)?).map_err(|_| "Это не копия библиотеки KoHanPlay".to_string())?;
    for r in &mut raw { if r.len() == 10 { r.push("".into()); } }
    let rows: Vec<Row> = serde_json::from_value(serde_json::to_value(raw).map_err(err)?).map_err(err)?;
    for g in &rows {
        exec(&app, "INSERT INTO games(kind,target,name,args,cover,fav,seconds,last,dir,admin,note) VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11)
            ON CONFLICT(kind,target) DO UPDATE SET name=?3,args=?4,cover=?5,fav=?6,seconds=max(seconds,?7),last=max(last,?8),dir=?9,admin=?10,note=?11",
            params![g.0, g.1, g.2, g.3, g.4, g.5, g.6, g.7, g.8, g.9, g.10])?;
    }
    Ok(rows.len())
}

#[tauri::command]
pub fn overlay_config(handle: AppHandle, key: String, corner: u8) -> R<()> {
    let keys = handle.global_shortcut();
    keys.unregister_all().map_err(err)?;
    keys.register(key.as_str()).map_err(|_| "Эта клавиша занята другой программой".to_string())?;
    overlay_place(handle, corner)
}

#[tauri::command]
pub fn overlay_place(handle: AppHandle, corner: u8) -> R<()> {
    if let Some(w) = handle.get_webview_window("overlay") {
        if let Ok(Some(m)) = w.primary_monitor() {
            let (s, o) = (m.size(), w.outer_size().map_err(err)?);
            let x = if corner % 2 == 1 { s.width as i32 - o.width as i32 - 16 } else { 16 };
            let y = if corner > 1 { s.height as i32 - o.height as i32 - 56 } else { 16 };
            w.set_position(tauri::PhysicalPosition::new(m.position().x + x, m.position().y + y)).map_err(err)?;
        }
    }
    Ok(())
}

// один раз добавляет пользователя в группу "Пользователи журналов производительности"
#[tauri::command]
pub fn allow_fps() -> R<()> {
    let user = std::env::var("USERNAME").map_err(err)?;
    crate::helper::run(&["--allow-fps", &user])
}

#[tauri::command]
pub fn before_update(handle: AppHandle) {
    if let Some(w) = handle.get_webview_window("overlay") { let _ = w.hide(); }
    crate::fps::stop();
    crate::cam::cam_stop();
    let _ = std::process::Command::new("taskkill").args(["/f", "/im", "KoHanSensors.exe"]).status();
    // помощник сети должен успеть закрыться, иначе обновление не заменит файл
    let _ = crate::lan::lan_stop(handle.clone());
    std::thread::sleep(std::time::Duration::from_secs(2));
    crate::remote::tunnel_stop();
}
