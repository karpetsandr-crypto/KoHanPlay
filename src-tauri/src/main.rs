#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod steam;

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use std::{collections::HashSet, path::Path, process::Command, sync::Mutex, thread, time::{Duration, Instant}};
use tauri::{AppHandle, Manager, State};

struct App { sys: Mutex<sysinfo::System>, db: Mutex<Connection>, running: Mutex<HashSet<i64>> }
type R<T> = Result<T, String>;
fn err<E: ToString>(e: E) -> String { e.to_string() }

#[tauri::command]
fn list(app: State<App>) -> R<Vec<(i64, String, String, String, bool, i64, i64, bool)>> {
    let running = app.running.lock().map_err(err)?.clone();
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT id,name,args,kind,fav,seconds,last FROM games ORDER BY fav DESC, last DESC, name").map_err(err)?;
    let rows = q.query_map([], |r| {
        let id: i64 = r.get(0)?;
        Ok((id, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, running.contains(&id)))
    }).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

fn exec(app: &App, sql: &str, p: impl rusqlite::Params) -> R<usize> {
    app.db.lock().map_err(err)?.execute(sql, p).map_err(err)
}

#[tauri::command]
fn add(app: State<App>, path: String) -> R<()> {
    let name = Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    exec(&app, "INSERT OR IGNORE INTO games(kind,target,name) VALUES('exe',?1,?2)", [&path, &name]).map(|_| ())
}

#[tauri::command]
fn scan(app: State<App>) -> R<usize> {
    let root = steam::root().ok_or("Steam не найден на этом компьютере")?;
    let mut new = 0;
    for (id, name) in steam::games(&root) {
        new += exec(&app, "INSERT OR IGNORE INTO games(kind,target,name) VALUES('steam',?1,?2)", [&id, &name])?;
    }
    Ok(new)
}

#[tauri::command]
fn save(app: State<App>, id: i64, name: String, args: String, fav: bool, cover: Option<String>) -> R<()> {
    exec(&app, "UPDATE games SET name=?2,args=?3,fav=?4,cover=COALESCE(?5,cover) WHERE id=?1", params![id, name, args, fav, cover]).map(|_| ())
}

#[tauri::command]
fn remove(app: State<App>, id: i64) -> R<()> {
    exec(&app, "DELETE FROM games WHERE id=?1", [id]).map(|_| ())
}

fn game(app: &App, id: i64) -> R<(String, String, String, String)> {
    app.db.lock().map_err(err)?
        .query_row("SELECT kind,target,args,cover FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)))
        .map_err(err)
}

#[tauri::command]
fn cover(app: State<App>, id: i64) -> R<Option<String>> {
    let (kind, target, _, custom) = game(&app, id)?;
    let path = if !custom.is_empty() { Some(custom.into()) }
        else if kind == "steam" { steam::root().and_then(|r| steam::cover(&r, &target)) }
        else { None };
    Ok(path.and_then(|p| std::fs::read(p).ok()).map(|b| {
        let mime = if b.starts_with(&[0x89, b'P']) { "png" } else { "jpeg" };
        format!("data:image/{mime};base64,{}", STANDARD.encode(b))
    }))
}

#[tauri::command]
fn play(handle: AppHandle, app: State<App>, id: i64) -> R<()> {
    let (kind, target, args, _) = game(&app, id)?;
    if !app.running.lock().map_err(err)?.insert(id) { return Err("Игра уже запущена".into()); }
    let is_steam = kind == "steam";
    let mut cmd = if is_steam {
        let exe = steam::root().map(|r| r.join("steam.exe")).unwrap_or_else(|| "steam".into());
        let mut c = Command::new(exe);
        c.args(["-applaunch", &target]);
        c
    } else {
        let mut c = Command::new(&target);
        if let Some(dir) = Path::new(&target).parent() { c.current_dir(dir); }
        c
    };
    #[cfg(windows)]
    if !args.is_empty() { std::os::windows::process::CommandExt::raw_arg(&mut cmd, &args); }
    #[cfg(not(windows))]
    cmd.args(args.split_whitespace());

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            app.running.lock().map_err(err)?.remove(&id);
            return Err(format!("Не удалось запустить: {e}"));
        }
    };
    thread::spawn(move || {
        let start = if is_steam {
            // ждём, пока Steam отметит игру запущенной (до 5 минут)
            let wait = Instant::now();
            while !steam::running(&target) && wait.elapsed() < Duration::from_secs(300) {
                thread::sleep(Duration::from_secs(2));
            }
            let start = Instant::now();
            while steam::running(&target) { thread::sleep(Duration::from_secs(3)); }
            start
        } else {
            let start = Instant::now();
            let _ = child.wait();
            start
        };
        let app = handle.state::<App>();
        let _ = exec(&app, "UPDATE games SET seconds=seconds+?2, last=unixepoch() WHERE id=?1", params![id, start.elapsed().as_secs() as i64]);
        if let Ok(mut r) = app.running.lock() { r.remove(&id); };
    });
    Ok(())
}

// CPU %, RAM %, затем для NVIDIA: GPU %, VRAM %, °C, Вт
#[tauri::command]
fn stats(app: State<App>) -> R<[Option<u32>; 6]> {
    let mut s = app.sys.lock().map_err(err)?;
    s.refresh_cpu_usage();
    s.refresh_memory();
    let mut out = [Some(s.global_cpu_usage() as u32), Some((s.used_memory() * 100 / s.total_memory().max(1)) as u32), None, None, None, None];
    static NVML: std::sync::OnceLock<Option<nvml_wrapper::Nvml>> = std::sync::OnceLock::new();
    if let Some(d) = NVML.get_or_init(|| nvml_wrapper::Nvml::init().ok()).as_ref().and_then(|n| n.device_by_index(0).ok()) {
        out[2] = d.utilization_rates().ok().map(|u| u.gpu);
        out[3] = d.memory_info().ok().map(|m| (m.used * 100 / m.total.max(1)) as u32);
        out[4] = d.temperature(nvml_wrapper::enum_wrappers::device::TemperatureSensor::Gpu).ok();
        out[5] = d.power_usage().ok().map(|p| p / 1000);
    }
    Ok(out)
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|a| {
            let dir = a.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Connection::open(dir.join("library.db"))?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS games(
                id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, name TEXT NOT NULL,
                args TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', fav INTEGER NOT NULL DEFAULT 0,
                seconds INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0, UNIQUE(kind,target))")?;
            a.manage(App { sys: Mutex::new(sysinfo::System::new()), db: Mutex::new(db), running: Mutex::default() });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![stats, list, add, scan, save, remove, cover, play])
        .run(tauri::generate_context!())
        .expect("не удалось запустить KoHanPlay");
}
