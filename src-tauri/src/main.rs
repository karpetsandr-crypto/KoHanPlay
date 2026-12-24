#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod sources;
mod steam;

use base64::{engine::general_purpose::STANDARD, Engine};
use rusqlite::{params, Connection};
use std::{collections::HashSet, path::Path, process::Command, sync::Mutex, thread, time::{Duration, Instant}};
use tauri::{AppHandle, Manager, State};

struct App { sys: Mutex<sysinfo::System>, db: Mutex<Connection>, running: Mutex<HashSet<i64>> }
type R<T> = Result<T, String>;
fn err<E: ToString>(e: E) -> String { e.to_string() }

#[tauri::command]
fn list(app: State<App>) -> R<Vec<(i64, String, String, String, bool, i64, i64, bool, bool)>> {
    let running = app.running.lock().map_err(err)?.clone();
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT id,name,args,kind,fav,seconds,last,admin FROM games ORDER BY fav DESC, last DESC, name").map_err(err)?;
    let rows = q.query_map([], |r| {
        let id: i64 = r.get(0)?;
        Ok((id, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?, running.contains(&id), r.get(7)?))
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

fn insert(app: &App, list: Vec<sources::Found>) -> R<usize> {
    let mut new = 0;
    for g in list {
        new += exec(app, "INSERT OR IGNORE INTO games(kind,target,name,dir) VALUES(?1,?2,?3,?4)", params![g.kind, g.target, g.name, g.dir])?;
    }
    Ok(new)
}

#[tauri::command(async)]
fn scan(app: State<App>) -> R<usize> {
    let mut list = sources::epic();
    list.extend(sources::gog());
    if let Some(root) = steam::root() {
        list.extend(steam::games(&root).into_iter().map(|(id, name)| sources::Found { kind: "steam", target: id, name, dir: String::new() }));
    }
    insert(&app, list)
}

#[tauri::command(async)]
fn scan_folder(app: State<App>, path: String) -> R<usize> {
    insert(&app, sources::folder(Path::new(&path)))
}

#[tauri::command]
fn save(app: State<App>, id: i64, name: String, args: String, fav: bool, admin: bool, cover: Option<String>) -> R<()> {
    exec(&app, "UPDATE games SET name=?2,args=?3,fav=?4,admin=?5,cover=COALESCE(?6,cover) WHERE id=?1", params![id, name, args, fav, admin, cover]).map(|_| ())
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

#[tauri::command(async)]
fn cover(handle: AppHandle, app: State<App>, id: i64) -> R<Option<String>> {
    let (kind, target, _, custom) = game(&app, id)?;
    let mut path = if !custom.is_empty() { Some(custom.into()) }
        else if kind == "steam" { steam::root().and_then(|r| steam::cover(&r, &target)) }
        else { None };
    if path.is_none() {
        let dir = handle.path().app_data_dir().map_err(err)?.join("covers");
        let file = dir.join(format!("{id}.jpg"));
        if !file.is_file() {
            let name: String = app.db.lock().map_err(err)?.query_row("SELECT name FROM games WHERE id=?1", [id], |r| r.get(0)).map_err(err)?;
            if let Some(bytes) = sources::online_cover(&name) {
                std::fs::create_dir_all(&dir).map_err(err)?;
                std::fs::write(&file, bytes).map_err(err)?;
            }
        }
        path = Some(file);
    }
    Ok(path.and_then(|p| std::fs::read(p).ok()).map(|b| {
        let mime = if b.starts_with(&[0x89, b'P']) { "png" } else { "jpeg" };
        format!("data:image/{mime};base64,{}", STANDARD.encode(b))
    }))
}

// запуск с запросом прав администратора
fn elevated(target: &str, args: &str, dir: &str) -> R<()> {
    #[cfg(windows)]
    {
        let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (verb, file, args, dir) = (w("runas"), w(target), w(args), w(dir));
        let code = unsafe { windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), args.as_ptr(), dir.as_ptr(), 1) };
        if code as isize <= 32 { return Err("Запуск отменён или не удался".into()); }
        Ok(())
    }
    #[cfg(not(windows))]
    { let _ = (target, args, dir); Err("Только для Windows".into()) }
}

// есть ли процесс, запущенный из папки игры
fn alive(dir: &str) -> bool {
    let mut s = sysinfo::System::new();
    s.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let dir = dir.replace('/', "\\").trim_end_matches('\\').to_lowercase() + "\\";
    s.processes().values().any(|p| p.exe().is_some_and(|e| e.to_string_lossy().to_lowercase().starts_with(&dir)))
}

#[tauri::command]
fn play(handle: AppHandle, app: State<App>, id: i64) -> R<()> {
    let (kind, target, args, _) = game(&app, id)?;
    let (mut dir, admin): (String, bool) = app.db.lock().map_err(err)?
        .query_row("SELECT dir,admin FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    if dir.is_empty() && kind == "exe" {
        dir = Path::new(&target).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    }
    if !app.running.lock().map_err(err)?.insert(id) { return Err("Игра уже запущена".into()); }

    let started: R<()> = (|| {
        let mut cmd = match kind.as_str() {
            "steam" => {
                let mut c = Command::new(steam::root().map(|r| r.join("steam.exe")).unwrap_or_else(|| "steam".into()));
                c.args(["-applaunch", &target]);
                c
            }
            "epic" => {
                let mut c = Command::new("explorer");
                c.arg(format!("com.epicgames.launcher://apps/{target}?action=launch&silent=true"));
                c
            }
            _ if admin => return elevated(&target, &args, &dir),
            _ => {
                let mut c = Command::new(&target);
                if let Some(d) = Path::new(&target).parent() { c.current_dir(d); }
                c
            }
        };
        if kind != "epic" && !args.is_empty() {
            #[cfg(windows)]
            std::os::windows::process::CommandExt::raw_arg(&mut cmd, &args);
            #[cfg(not(windows))]
            cmd.args(args.split_whitespace());
        }
        match cmd.spawn() {
            Ok(_) => Ok(()),
            // 740: программа требует прав администратора
            Err(e) if e.raw_os_error() == Some(740) => elevated(&target, &args, &dir),
            Err(e) => Err(format!("Не удалось запустить: {e}")),
        }
    })();
    if let Err(e) = started {
        app.running.lock().map_err(err)?.remove(&id);
        return Err(e);
    }

    thread::spawn(move || {
        let running = || if kind == "steam" { steam::running(&target) } else { alive(&dir) };
        let wait = Instant::now();
        while !running() && wait.elapsed() < Duration::from_secs(300) { thread::sleep(Duration::from_secs(3)); }
        let start = Instant::now();
        let mut seen = false;
        // пауза до 15 с не считается выходом: лаунчер игры может сменять процессы
        let mut last = start;
        while last.elapsed() < Duration::from_secs(15) {
            if running() { seen = true; last = Instant::now(); }
            thread::sleep(Duration::from_secs(3));
        }
        let app = handle.state::<App>();
        if seen {
            let _ = exec(&app, "UPDATE games SET seconds=seconds+?2, last=unixepoch() WHERE id=?1", params![id, (last - start).as_secs() as i64]);
        }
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
            for col in ["dir TEXT NOT NULL DEFAULT ''", "admin INTEGER NOT NULL DEFAULT 0"] {
                let _ = db.execute(&format!("ALTER TABLE games ADD COLUMN {col}"), []);
            }
            a.manage(App { sys: Mutex::new(sysinfo::System::new()), db: Mutex::new(db), running: Mutex::default() });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![scan_folder, stats, list, add, scan, save, remove, cover, play])
        .run(tauri::generate_context!())
        .expect("не удалось запустить KoHanPlay");
}
