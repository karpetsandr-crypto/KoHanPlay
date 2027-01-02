#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]
mod ai;
mod cam;
mod card;
mod chat;
mod deck;
mod extra;
mod fps;
mod gpu;
mod helper;
mod lan;
mod pc;
mod remote;
mod sources;
mod steam;
mod sensors;
mod temps;
mod tune;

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
    let all: Vec<_> = rows.collect::<Result<Vec<(i64, String, String, String, bool, i64, i64, bool, bool)>, _>>().map_err(err)?;
    drop(q);
    let mut paths = db.prepare("SELECT target,dir FROM games WHERE id=?1").map_err(err)?;
    let root = steam::root();
    let filled = |p: &Path| std::fs::read_dir(p).is_ok_and(|mut d| d.next().is_some());
    Ok(all.into_iter().filter(|g| {
        let Ok((target, dir)) = paths.query_row([g.0], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) else { return true };
        match g.3.as_str() {
            "steam" => root.as_deref().map_or(true, |r| steam::dir(r, &target).is_some_and(|d| filled(&d))),
            "epic" | "ubisoft" => filled(Path::new(&dir)),
            _ => Path::new(&target).is_file(),
        }
    }).collect())
}

fn exec(app: &App, sql: &str, p: impl rusqlite::Params) -> R<usize> {
    app.db.lock().map_err(err)?.execute(sql, p).map_err(err)
}

// имена файлов вроде «Solo_Leveling» показываем без подчёркиваний
fn clean(name: &str) -> String {
    if name.contains(' ') || !name.contains('_') { return name.to_string(); }
    name.split('_').filter(|s| !s.is_empty()).collect::<Vec<_>>().join(" ")
}

#[tauri::command]
fn add(app: State<App>, path: String) -> R<()> {
    let name = Path::new(&path).file_stem().map(|s| s.to_string_lossy().into_owned()).unwrap_or_default();
    let name = clean(&name);
    exec(&app, "DELETE FROM ignored WHERE target=?1", [&path])?;
    exec(&app, "INSERT OR IGNORE INTO games(kind,target,name) VALUES('exe',?1,?2)", [&path, &name]).map(|_| ())
}

fn insert(app: &App, list: Vec<sources::Found>) -> R<usize> {
    let mut new = 0;
    for g in list {
        if ["redistributable", "proton", " sdk", "steamworks"].iter().any(|x| g.name.to_lowercase().contains(x)) { continue; }
        // убранные пользователем не возвращаются при повторном поиске
        new += exec(app, "INSERT OR IGNORE INTO games(kind,target,name,dir) SELECT ?1,?2,?3,?4 WHERE NOT EXISTS (SELECT 1 FROM ignored WHERE kind=?1 AND target=?2)", params![g.kind, g.target, clean(&g.name), g.dir])?;
    }
    Ok(new)
}

#[tauri::command(async)]
fn scan(app: State<App>) -> R<usize> {
    let mut list = sources::epic();
    list.extend(sources::gog());
    for g in sources::ubisoft() {
        exec(&app, "UPDATE games SET name=?1 WHERE kind='ubisoft' AND target=?2", params![g.name, g.target])?;
        list.push(g);
    }
    list.extend(sources::others());
    if let Some(root) = steam::root() {
        list.extend(steam::games(&root).into_iter().map(|(id, name)| sources::Found { kind: "steam", target: id, name, dir: String::new() }));
    }
    insert(&app, list)
}

// список найденного в папке: (название, exe, папка, похоже на игру)
#[tauri::command(async)]
fn preview_folder(app: State<App>, path: String) -> R<Vec<(String, String, String, bool)>> {
    let db = app.db.lock().map_err(err)?;
    let mut out = Vec::new();
    for g in sources::folder(Path::new(&path)) {
        let have: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM games WHERE target=?1)", [&g.target], |r| r.get(0)).map_err(err)?;
        if !have {
            let likely = sources::likely(Path::new(&g.dir), 3);
            out.push((g.name, g.target, g.dir, likely));
        }
    }
    Ok(out)
}

#[tauri::command]
fn add_many(app: State<App>, list: Vec<(String, String, String)>) -> R<()> {
    for (name, target, dir) in list {
        exec(&app, "DELETE FROM ignored WHERE target=?1", [&target])?;
        exec(&app, "INSERT OR IGNORE INTO games(kind,target,name,dir) VALUES('exe',?1,?2,?3)", [&target, &clean(&name), &dir])?;
    }
    Ok(())
}

#[tauri::command]
fn save(app: State<App>, id: i64, name: String, args: String, fav: bool, admin: bool, cover: Option<String>) -> R<()> {
    exec(&app, "UPDATE games SET name=?2,args=?3,fav=?4,admin=?5,cover=COALESCE(?6,cover) WHERE id=?1", params![id, name, args, fav, admin, cover]).map(|_| ())
}

#[tauri::command]
fn remove(app: State<App>, id: i64) -> R<()> {
    exec(&app, "INSERT OR IGNORE INTO ignored SELECT kind,target FROM games WHERE id=?1", [id])?;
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
            if let Some(bytes) = sources::online_cover(&name).or_else(|| sources::similar_cover(&name)) {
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
fn toggle_overlay(handle: AppHandle) {
    if let Some(w) = handle.get_webview_window("overlay") {
        let _ = if w.is_visible().unwrap_or(false) { w.hide() } else { w.show() };
    }
}

// заметка игры и последние сеансы (средний и минимальный FPS)
#[tauri::command]
fn sessions(app: State<App>, id: i64) -> R<(String, Vec<(i64, i64, i64)>)> {
    let db = app.db.lock().map_err(err)?;
    let note = db.query_row("SELECT note FROM games WHERE id=?1", [id], |r| r.get(0)).map_err(err)?;
    let mut q = db.prepare("SELECT at,avg,low FROM sessions WHERE game=?1 ORDER BY at DESC LIMIT 5").map_err(err)?;
    let rows = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(err)?.collect::<Result<_, _>>().map_err(err)?;
    Ok((note, rows))
}

#[tauri::command]
fn set_note(app: State<App>, id: i64, note: String) -> R<()> {
    exec(&app, "UPDATE games SET note=?2 WHERE id=?1", params![id, note]).map(|_| ())
}

// время по играм за последние 7 дней
#[tauri::command]
fn week(app: State<App>) -> R<Vec<(String, i64)>> {
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT g.name, SUM(p.seconds) s FROM plays p JOIN games g ON g.id=p.game WHERE date(p.at,'unixepoch','localtime') > date('now','localtime','-7 days') GROUP BY g.id ORDER BY s DESC").map_err(err)?;
    let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

// секунды игры по дням за две недели, нулевой элемент это сегодня
#[tauri::command]
fn days(app: State<App>) -> R<Vec<i64>> {
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT CAST(julianday(date('now','localtime')) - julianday(date(at,'unixepoch','localtime')) AS INTEGER) d, SUM(seconds) FROM plays WHERE at > unixepoch()-1296000 GROUP BY d").map_err(err)?;
    let rows = q.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?))).map_err(err)?;
    let mut out = vec![0; 14];
    for row in rows {
        let (d, s) = row.map_err(err)?;
        if let Some(x) = usize::try_from(d).ok().and_then(|d| out.get_mut(d)) { *x = s; }
    }
    Ok(out)
}

#[tauri::command]
fn reports(app: State<App>) -> R<Vec<(String, String)>> {
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT name,report FROM games WHERE report<>'' ORDER BY last DESC LIMIT 5").map_err(err)?;
    let rows = q.query_map([], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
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

    let (overlay, boost) = card::launch_profile(&app, id);
    let closed = pc::close(&boost);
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
            "ubisoft" => {
                let mut c = Command::new("explorer");
                c.arg(format!("uplay://launch/{target}/0"));
                c
            }
            _ if admin => return elevated(&target, &args, &dir),
            _ => {
                let mut c = Command::new(&target);
                if let Some(d) = Path::new(&target).parent() { c.current_dir(d); }
                c
            }
        };
        if kind != "epic" && kind != "ubisoft" && !args.is_empty() {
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
        for path in &closed { let _ = Command::new(path).spawn(); }
        app.running.lock().map_err(err)?.remove(&id);
        return Err(e);
    }

    // игра сразу становится «последней», не дожидаясь выхода из неё
    exec(&app, "UPDATE games SET last=unixepoch() WHERE id=?1", [id])?;

    // оверлей из профиля игры; прячем после выхода, только если включили сами
    let shown = overlay && handle.get_webview_window("overlay").is_some_and(|w| !w.is_visible().unwrap_or(false) && w.show().is_ok());

    thread::spawn(move || {
        let running = || if kind == "steam" { steam::running(&target) } else { alive(&dir) };
        let wait = Instant::now();
        while !running() && wait.elapsed() < Duration::from_secs(300) { thread::sleep(Duration::from_secs(3)); }
        let start = Instant::now();
        let mut seen = false;
        // сумма и число замеров GPU, CPU, FPS; максимум температуры
        let (mut sum, mut count, mut hot) = ([0u64; 3], [0u64; 3], 0);
        let mut low = u32::MAX;
        // пауза до 15 с не считается выходом: лаунчер игры может сменять процессы
        let mut last = start;
        while last.elapsed() < Duration::from_secs(15) {
            if running() {
                seen = true;
                last = Instant::now();
                if let Ok(v) = sample(&handle.state::<App>()) {
                    for (i, x) in [v[2], Some(v[0].unwrap_or(0)), v[6]].into_iter().enumerate() {
                        if let Some(x) = x { sum[i] += x as u64; count[i] += 1; }
                    }
                    hot = hot.max(v[4].unwrap_or(0));
                    low = low.min(v[6].unwrap_or(u32::MAX));
                }
            }
            thread::sleep(Duration::from_secs(3));
        }
        let app = handle.state::<App>();
        if seen {
            let _ = exec(&app, "UPDATE games SET seconds=seconds+?2, last=unixepoch() WHERE id=?1", params![id, (last - start).as_secs() as i64]);
            let _ = exec(&app, "INSERT INTO plays VALUES(?1,unixepoch(),?2)", params![id, (last - start).as_secs() as i64]);
            let mut report = format!("{} мин", (last - start).as_secs() / 60);
            for (i, (label, unit)) in [("GPU", "%"), ("CPU", "%"), ("FPS", "")].into_iter().enumerate() {
                if count[i] > 0 { report += &format!(", {label} в среднем {}{unit}", sum[i] / count[i]); }
            }
            if hot > 0 { report += &format!(", GPU до {hot} °C"); }
            if count[2] > 0 {
                let _ = exec(&app, "INSERT INTO sessions VALUES(?1,unixepoch(),?2,?3)", params![id, (sum[2] / count[2]) as i64, low]);
            }
            let _ = exec(&app, "UPDATE games SET report=?2 WHERE id=?1", params![id, report]);
            card::backup(&handle, &app, id);
        }
        if shown { if let Some(w) = handle.get_webview_window("overlay") { let _ = w.hide(); } }
        if let Ok(mut r) = app.running.lock() { r.remove(&id); };
        for path in closed { let _ = Command::new(path).spawn(); }
    });
    Ok(())
}

// CPU %, RAM %, затем для NVIDIA: GPU %, VRAM %, °C, Вт
fn nvml() -> Option<&'static nvml_wrapper::Nvml> {
    static NVML: std::sync::OnceLock<Option<nvml_wrapper::Nvml>> = std::sync::OnceLock::new();
    NVML.get_or_init(|| nvml_wrapper::Nvml::init().ok()).as_ref()
}

#[tauri::command(async)]
fn gpu_name() -> Option<String> {
    nvml().and_then(|n| n.device_by_index(0).ok()).and_then(|d| d.name().ok()).or_else(|| gpu::adapter().map(|a| a.0))
}

#[tauri::command(async)]
fn stats(handle: AppHandle, app: State<App>) -> R<[Option<u32>; 10]> {
    let visible = handle.get_webview_window("overlay").is_some_and(|w| w.is_visible().unwrap_or(false));
    if visible || !app.running.lock().map_err(err)?.is_empty() {
        if let Ok(r) = handle.path().resource_dir() { fps::start(r.join("bin/PresentMon.exe")); }
    } else {
        fps::stop();
    }
    sample(&app)
}

fn sample(app: &App) -> R<[Option<u32>; 10]> {
    // общий кэш: окно и оверлей не должны опрашивать датчики слишком часто
    static LAST: Mutex<Option<(Instant, [Option<u32>; 10])>> = Mutex::new(None);
    let mut last = LAST.lock().map_err(err)?;
    if let Some((t, v)) = *last { if t.elapsed() < Duration::from_millis(900) { return Ok(v); } }
    let mut s = app.sys.lock().map_err(err)?;
    s.refresh_cpu_usage();
    s.refresh_memory();
    let mut out = [Some(s.global_cpu_usage() as u32), Some((s.used_memory() * 100 / s.total_memory().max(1)) as u32), None, None, None, None, None, None, None, None];
    if let Some(d) = nvml().and_then(|n| n.device_by_index(0).ok()) {
        out[2] = d.utilization_rates().ok().map(|u| u.gpu);
        out[3] = d.memory_info().ok().map(|m| (m.used * 100 / m.total.max(1)) as u32);
        out[4] = d.temperature(nvml_wrapper::enum_wrappers::device::TemperatureSensor::Gpu).ok();
        out[5] = d.power_usage().ok().map(|p| p / 1000);
    } else if let Some((_, total)) = gpu::adapter() {
        (out[2], out[3]) = gpu::usage(total);
        out[4] = gpu::temperature();
    }
    out[6] = fps::current();
    let [power, clock, fan] = temps::gpu();
    out[5] = out[5].or(power);
    (out[8], out[9]) = (clock, fan);
    *last = Some((Instant::now(), out));
    Ok(out)
}

fn play_from_args(app: &AppHandle, args: &[String]) {
    let id = args.iter().position(|a| a == "--play").and_then(|i| args.get(i + 1)).and_then(|v| v.parse().ok());
    if let Some(id) = id { let _ = play(app.clone(), app.state(), id); }
}

// закрывает все процессы из папки игры
fn game_dir(app: &App, id: i64) -> R<String> {
    let (kind, target): (String, String) = app.db.lock().map_err(err)?.query_row("SELECT kind,target FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    let mut dir: String = app.db.lock().map_err(err)?.query_row("SELECT dir FROM games WHERE id=?1", [id], |r| r.get(0)).map_err(err)?;
    if kind == "steam" { dir = steam::root().and_then(|r| steam::dir(&r, &target)).map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(); }
    else if dir.is_empty() { dir = Path::new(&target).parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default(); }
    Ok(dir)
}

fn stop_game(app: &App, id: i64) -> R<()> {
    let dir = game_dir(app, id)?;
    if dir.len() < 4 { return Err("Не знаю, где эта игра".into()); }
    let dir = dir.replace('/', "\\").trim_end_matches('\\').to_lowercase() + "\\";
    let mut s = sysinfo::System::new();
    s.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    for p in s.processes().values() {
        if p.exe().is_some_and(|e| e.to_string_lossy().to_lowercase().starts_with(&dir)) { p.kill(); }
    }
    Ok(())
}

#[tauri::command(async)]
fn stop(app: State<App>, id: i64) -> R<()> { stop_game(&app, id) }

// последние сеансы игры: когда, сколько секунд, средний и минимальный FPS
#[tauri::command]
fn history(app: State<App>, id: i64) -> R<Vec<(i64, i64, Option<i64>, Option<i64>)>> {
    let db = app.db.lock().map_err(err)?;
    let mut q = db.prepare("SELECT p.at,p.seconds,s.avg,s.low FROM plays p LEFT JOIN sessions s ON s.game=p.game AND abs(s.at-p.at)<=2 WHERE p.game=?1 ORDER BY p.at DESC LIMIT 10").map_err(err)?;
    let rows = q.query_map([id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(err)?;
    rows.collect::<Result<_, _>>().map_err(err)
}

fn main() {
    if helper::handle(&std::env::args().collect::<Vec<_>>()) { return; }
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if args.iter().any(|a| a == "--play") { play_from_args(app, &args); return; }
            if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); }
        }))
        .plugin(tauri_plugin_autostart::init(tauri_plugin_autostart::MacosLauncher::LaunchAgent, None))
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_global_shortcut::Builder::new().with_handler(|app, _, event| {
            if event.state == tauri_plugin_global_shortcut::ShortcutState::Pressed {
                if let Some(w) = app.get_webview_window("overlay") {
                    let _ = if w.is_visible().unwrap_or(false) { w.hide() } else { w.show() };
                }
            }
        }).build())
        .on_window_event(|w, e| {
            // крестик прячет в трей, выход через меню значка
            if let tauri::WindowEvent::CloseRequested { api, .. } = e { api.prevent_close(); let _ = w.hide(); }
        })
        .plugin(tauri_plugin_updater::Builder::new().build())
        .setup(|a| {
            let dir = a.path().app_data_dir()?;
            std::fs::create_dir_all(&dir)?;
            let db = Connection::open(dir.join("library.db"))?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS games(
                id INTEGER PRIMARY KEY, kind TEXT NOT NULL, target TEXT NOT NULL, name TEXT NOT NULL,
                args TEXT NOT NULL DEFAULT '', cover TEXT NOT NULL DEFAULT '', fav INTEGER NOT NULL DEFAULT 0,
                seconds INTEGER NOT NULL DEFAULT 0, last INTEGER NOT NULL DEFAULT 0, UNIQUE(kind,target))")?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, value TEXT);
                CREATE TABLE IF NOT EXISTS plays(game INTEGER, at INTEGER, seconds INTEGER);
                CREATE TABLE IF NOT EXISTS sessions(game INTEGER, at INTEGER, avg INTEGER, low INTEGER)")?;
            db.execute_batch("CREATE TABLE IF NOT EXISTS ignored(kind TEXT, target TEXT, UNIQUE(kind,target))")?;
            for col in ["dir TEXT NOT NULL DEFAULT ''", "admin INTEGER NOT NULL DEFAULT 0", "report TEXT NOT NULL DEFAULT ''", "note TEXT NOT NULL DEFAULT ''", "savedir TEXT NOT NULL DEFAULT ''", "autosave INTEGER NOT NULL DEFAULT 1", "overlay INTEGER NOT NULL DEFAULT 0", "boost TEXT NOT NULL DEFAULT ''"] {
                let _ = db.execute(&format!("ALTER TABLE games ADD COLUMN {col}"), []);
            }
            // один раз чистим названия у уже добавленных игр
            let done: bool = db.query_row("SELECT EXISTS(SELECT 1 FROM settings WHERE key='clean_names')", [], |r| r.get(0))?;
            if !done {
                let old: Vec<(i64, String)> = db.prepare("SELECT id,name FROM games")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<Result<_, _>>()?;
                for (id, name) in old { db.execute("UPDATE games SET name=?2 WHERE id=?1", params![id, clean(&name)])?; }
                db.execute("INSERT INTO settings VALUES('clean_names','1')", [])?;
            }
            a.manage(App { sys: Mutex::new(sysinfo::System::new()), db: Mutex::new(db), running: Mutex::default() });
            let overlay = tauri::WebviewWindowBuilder::new(a, "overlay", tauri::WebviewUrl::App("index.html?overlay".into()))
                .title("KoHanPlay overlay").inner_size(230.0, 250.0).position(16.0, 16.0)
                .transparent(true).decorations(false).shadow(false).resizable(false)
                .always_on_top(true).skip_taskbar(true).focused(false).visible(false)
                .build()?;
            overlay.set_ignore_cursor_events(true)?;
            use tauri::{menu::{Menu, MenuItem}, tray::{TrayIconBuilder, TrayIconEvent}};
            let show = MenuItem::with_id(a, "show", "Открыть KoHanPlay", true, None::<&str>)?;
            let quit = MenuItem::with_id(a, "quit", "Выход", true, None::<&str>)?;
            let open = |app: &AppHandle| if let Some(w) = app.get_webview_window("main") { let _ = w.show(); let _ = w.unminimize(); let _ = w.set_focus(); };
            let mut tray = TrayIconBuilder::with_id("main").menu(&Menu::with_items(a, &[&show, &quit])?).tooltip("KoHanPlay")
                .show_menu_on_left_click(false)
                .on_menu_event(move |app, e| if e.id.as_ref() == "quit" { fps::stop(); remote::tunnel_stop(); app.exit(0) } else { open(app) })
                .on_tray_icon_event(move |t, e| if matches!(e, TrayIconEvent::DoubleClick { .. }) { open(t.app_handle()) });
            if let Some(icon) = a.default_window_icon() { tray = tray.icon(icon.clone()); }
            tray.build(a)?;
            // если клавиша занята другой программой, лаунчер всё равно запустится
            let _ = tauri_plugin_global_shortcut::GlobalShortcutExt::global_shortcut(a).register("Ctrl+Shift+O");
            temps::start(a.handle().clone());
            remote::serve(a.handle().clone());
            play_from_args(a.handle(), &std::env::args().collect::<Vec<_>>());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![sensors::monitor_data, sensors::monitor_show, sensors::app_close, deck::deck_state, deck::deck_do, deck::now_playing, cam::cam_start, cam::cam_stop, cam::cam_register, remote::webcam_url, card::cover_search, card::cover_pick, remote::sunshine_status, remote::sunshine_service, ai::ai_has_key, ai::ai_set_key, ai::ai_ask, ai::ai_window, tune::driver, tune::cs2_apply, tune::cs2_restore, week, temps::peaks, card::details, card::open_folder, card::save_places, card::set_save_dir, card::saves_export, card::saves_import, lan::lan_start, lan::lan_stop, lan::lan_peers, chat::chat_start, chat::chat_name, chat::chat_send, chat::chat_file, chat::chat_answer, chat::chat_folder, remote::gamepad_install, remote::pc_name, remote::remote_pair_away, remote::tunnel_start, remote::tunnel_stop_cmd, remote::tunnel_info, remote::remote_info, remote::remote_status, remote::remote_enable, remote::sunshine_install, remote::sunshine_setup, remote::sunshine_pin, remote::sunshine_games, pc::specs, pc::pc_check, pc::pc_fix, pc::apps, pc::get_boost, pc::set_boost, sessions, set_note, reports, days, stop, history, card::save_copies, card::save_restore, card::profile, card::set_profile, extra::disks, extra::sizes, extra::export, extra::import, extra::overlay_config, extra::overlay_place, extra::allow_fps, extra::before_update, gpu_name, toggle_overlay, preview_folder, add_many, stats, list, add, scan, save, remove, cover, play])
        .run(tauri::generate_context!())
        .expect("не удалось запустить KoHanPlay");
}
