// управление с телефона (маленький HTTP-сервер) и настройка Sunshine
use crate::{err, exec, App, R};
use std::{io::{Read, Write}, net::{IpAddr, TcpListener, TcpStream, UdpSocket}, process::Command, sync::Mutex, thread, time::Duration};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

static CAMERA: Mutex<String> = Mutex::new(String::new());

#[tauri::command]
pub fn webcam_url() -> String { CAMERA.lock().map(|c| c.clone()).unwrap_or_default() }

static TUNNEL: Mutex<Option<std::process::Child>> = Mutex::new(None);
static AWAY: Mutex<(String, String)> = Mutex::new((String::new(), String::new())); // адрес и сообщение
static RUN: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0); // номер запуска туннеля

pub fn tunnel_stop() {
    RUN.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
    if let Ok(mut t) = TUNNEL.lock() { if let Some(mut c) = t.take() { let _ = c.kill(); } }
    if let Ok(mut a) = AWAY.lock() { *a = Default::default(); }
}

#[tauri::command]
pub fn tunnel_start(handle: AppHandle) -> R<()> {
    use std::io::{BufRead, BufReader};
    tunnel_stop();
    // при выключенном управлении наружу ничего не открываем
    if get(&handle.state::<App>(), "remote") != "1" { return Ok(()); }
    let run = RUN.load(std::sync::atomic::Ordering::SeqCst);
    let exe = handle.path().resource_dir().map_err(err)?.join("bin/tunnel.exe");
    let dir = handle.path().app_data_dir().map_err(err)?.join("tailscale");
    let mut cmd = Command::new(exe);
    cmd.arg(dir).stdout(std::process::Stdio::piped()).stderr(std::process::Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    let mut child = cmd.spawn().map_err(err)?;
    let out = child.stdout.take().ok_or("Нет вывода")?;
    *TUNNEL.lock().map_err(err)? = Some(child);
    thread::spawn(move || {
        for line in BufReader::new(out).lines().map_while(Result::ok) {
            let Ok(mut a) = AWAY.lock() else { break };
            if let Some(url) = line.strip_prefix("READY ") { *a = (url.into(), String::new()); }
            else if line.contains("https://") || line.starts_with("ERROR") { a.1 = line; }
        }
        // туннель закрылся сам: не показываем старый адрес как рабочий
        if RUN.load(std::sync::atomic::Ordering::SeqCst) == run {
            if let Ok(mut a) = AWAY.lock() {
                if !a.0.is_empty() || a.1.is_empty() { *a = (String::new(), "Доступ из интернета отключился".into()); }
            }
        }
    });
    Ok(())
}

#[tauri::command]
pub fn tunnel_stop_cmd() { tunnel_stop() }

#[tauri::command]
pub fn tunnel_info() -> (String, String) { AWAY.lock().map(|a| a.clone()).unwrap_or_default() }

// разрешение привязать телефон через интернет: время открытия и число ошибок
static WINDOW: Mutex<Option<(std::time::Instant, u8)>> = Mutex::new(None);

#[tauri::command]
pub fn remote_pair_away() -> R<()> {
    *WINDOW.lock().map_err(err)? = Some((std::time::Instant::now(), 0));
    Ok(())
}

static PAIR: Mutex<(u32, u8, Option<std::time::Instant>)> = Mutex::new((0, 0, None)); // код, число ошибок, пауза

fn random() -> u64 { let mut b = [0u8; 8]; let _ = getrandom::getrandom(&mut b); u64::from_le_bytes(b) }
fn new_code() -> u32 { 100_000 + (random() % 900_000) as u32 }

fn get(app: &App, key: &str) -> String {
    app.db.lock().ok().and_then(|db| db.query_row("SELECT value FROM settings WHERE key=?1", [key], |r| r.get(0)).ok()).unwrap_or_default()
}
fn set(app: &App, key: &str, value: &str) -> R<()> {
    exec(app, "INSERT OR REPLACE INTO settings VALUES(?1,?2)", [key, value]).map(|_| ())
}

// только домашняя сеть и Tailscale
fn local(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(v) => v.is_private() || v.is_loopback() || (v.octets()[0] == 100 && (64..128).contains(&v.octets()[1])),
        IpAddr::V6(v) => v.is_loopback(),
    }
}

// 8765: домашняя сеть; 8766: только для туннеля из интернета (без привязки новых телефонов)
pub fn serve(handle: AppHandle) {
    for (address, internet) in [("0.0.0.0:8765", false), ("127.0.0.1:8766", true)] {
        let Ok(listener) = TcpListener::bind(address) else { continue };
        let handle = handle.clone();
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                if !stream.peer_addr().is_ok_and(|a| local(a.ip())) { continue; }
                let handle = handle.clone();
                thread::spawn(move || { let _ = answer(handle, stream, internet); });
            }
        });
    }
}

#[tauri::command]
pub fn pc_name() -> String { std::env::var("COMPUTERNAME").unwrap_or_else(|_| "Мой ПК".into()) }

fn answer(handle: AppHandle, mut s: TcpStream, internet: bool) -> std::io::Result<()> {
    s.set_read_timeout(Some(Duration::from_secs(5)))?;
    let mut data = Vec::new();
    let mut buf = [0u8; 2048];
    let body = loop {
        let n = s.read(&mut buf)?;
        if n == 0 { return Ok(()); }
        data.extend_from_slice(&buf[..n]);
        if data.len() > 8192 { return Ok(()); }
        let text = String::from_utf8_lossy(&data);
        if let Some((head, body)) = text.split_once("\r\n\r\n") {
            let len = head.lines().find_map(|l| l.to_lowercase().strip_prefix("content-length:").and_then(|v| v.trim().parse::<usize>().ok())).unwrap_or(0);
            if body.len() >= len { break body.to_string(); }
        }
    };
    let app = handle.state::<App>();
    let (kind, out) = if get(&app, "remote") != "1" {
        ("text/plain", "Управление выключено в KoHanPlay".to_string())
    } else if data.starts_with(b"GET /who") {
        ("application/json", json!({ "name": pc_name() }).to_string())
    } else if data.starts_with(b"POST /api") {
        ("application/json", api(&handle, serde_json::from_str(&body).unwrap_or(Value::Null), internet).unwrap_or_else(|e| json!({ "error": e })).to_string())
    } else {
        ("text/html", include_str!("remote.html").to_string())
    };
    write!(s, "HTTP/1.1 200 OK\r\nContent-Type: {kind}; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{out}", out.len())
}

fn api(handle: &AppHandle, q: Value, internet: bool) -> R<Value> {
    let app = handle.state::<App>();
    let cmd = q["cmd"].as_str().unwrap_or("");
    if cmd == "pair" {
        let mut window = WINDOW.lock().map_err(err)?;
        if internet {
            match window.as_mut() {
                // 5 минут и не больше 5 попыток, чтобы код нельзя было подобрать
                Some((since, tries)) if since.elapsed() < Duration::from_secs(300) && *tries < 5 => *tries += 1,
                _ => return Err("В лаунчере нажмите «Привязать телефон из чужой сети»".into()),
            }
        }
        let mut p = PAIR.lock().map_err(err)?;
        // после 5 ошибок минута паузы: код нельзя подобрать перебором
        if p.2.is_some_and(|t| t.elapsed() < Duration::from_secs(60)) { return Err("Слишком много попыток, подождите минуту".into()); }
        if p.0 != 0 && q["code"].as_str() == Some(p.0.to_string().as_str()) {
            let mut token = get(&app, "token");
            if token.is_empty() { token = format!("{:016x}{:016x}", random(), random()); set(&app, "token", &token)?; }
            *p = (new_code(), 0, None);
            *window = None;
            return Ok(json!({ "token": token }));
        }
        p.1 += 1;
        if p.1 >= 5 { *p = (new_code(), 0, Some(std::time::Instant::now())); }
        return Err("Неверный код".into());
    }
    let token = get(&app, "token");
    if token.is_empty() || q["token"].as_str() != Some(token.as_str()) { return Err("pair".into()); }
    let id = q["id"].as_i64().unwrap_or(0);
    match cmd {
        "state" => {
            let games: Vec<Value> = crate::list(handle.state())?.into_iter().map(|g| json!({ "id": g.0, "name": g.1, "running": g.7 })).collect();
            Ok(json!({ "stats": crate::stats(handle.clone(), handle.state())?, "games": games, "monitor": crate::sensors::data(&app, 180, true), "away": tunnel_info().0 }))
        }
        "cover" => Ok(json!({ "src": crate::cover(handle.clone(), handle.state(), id)? })),
        "play" => crate::play(handle.clone(), handle.state(), id).map(|_| json!({})),
        "stop" => { crate::stop_game(&app, id)?; Ok(json!({})) }
        "deck" => Ok(json!({ "monitors": crate::deck::monitors(), "audio": crate::deck::audio(None, false) })),
        "media" => { crate::deck::media(q["key"].as_str().unwrap_or("")); Ok(json!({})) }
        "bright" => { crate::deck::brightness(id as usize, q["value"].as_u64().unwrap_or(100) as u32); Ok(json!({})) }
        "output" => Ok(crate::deck::audio(q["key"].as_str().map(str::to_string), false)),
        "mic" => Ok(crate::deck::audio(None, true)),
        "webcam" => {
            let url = q["url"].as_str().unwrap_or("");
            // только адрес в домашней сети
            let ok = url.strip_prefix("http://").and_then(|u| u.split(':').next()).and_then(|h| h.parse::<IpAddr>().ok()).is_some_and(local);
            if !ok { return Err("Неверный адрес камеры".into()); }
            *CAMERA.lock().map_err(err)? = url.to_string();
            // камера на ПК включается сама
            let (h, address) = (handle.clone(), url.to_string());
            thread::spawn(move || { let _ = crate::cam::cam_start(h, address); });
            Ok(json!({}))
        }
        // PIN трансляции приходит с телефона сам; Sunshine ждёт его не сразу, поэтому пробуем несколько раз
        "pin" => {
            if get(&app, "sunshine").is_empty() { return Err("На ПК в разделе «Телефон и ТВ» настройте игру на телефоне".into()); }
            let pin = q["pin"].as_str().unwrap_or("").to_string();
            if pin.len() != 4 || !pin.bytes().all(|b| b.is_ascii_digit()) { return Err("Неверный PIN".into()); }
            let h = handle.clone();
            thread::spawn(move || for _ in 0..20 {
                thread::sleep(Duration::from_secs(1));
                if sunshine_pin(h.state(), pin.clone()).is_ok() { break; }
            });
            Ok(json!({}))
        }
        "overlay" => { crate::toggle_overlay(handle.clone()); Ok(json!({})) }
        "sleep" => run("rundll32.exe", &["powrprof.dll,SetSuspendState", "0,1,0"]),
        "shutdown" => run("shutdown", &["/s", "/t", "15"]),
        _ => Err("Неизвестная команда".into()),
    }
}

fn run(program: &str, args: &[&str]) -> R<Value> {
    Command::new(program).args(args).spawn().map(|_| json!({})).map_err(err)
}

#[tauri::command]
pub fn remote_info(app: State<App>) -> R<(bool, String, u32)> {
    let ip = UdpSocket::bind("0.0.0.0:0").and_then(|u| { u.connect("8.8.8.8:80")?; u.local_addr() }).map(|a| a.ip().to_string()).unwrap_or_default();
    let mut p = PAIR.lock().map_err(err)?;
    if p.0 == 0 { p.0 = new_code(); }
    Ok((get(&app, "remote") == "1", format!("http://{ip}:8765"), p.0))
}

// что уже настроено: телефон привязан, трансляция настроена, камера добавлена в Windows
#[tauri::command]
pub fn remote_status(app: State<App>) -> (bool, bool, bool) {
    let camera = std::env::var("ProgramFiles").is_ok_and(|d| std::path::Path::new(&d).join("KoHanPlayCam").join("softcam.dll").is_file());
    (!get(&app, "token").is_empty(), !get(&app, "sunshine").is_empty(), camera)
}

// выключение сбрасывает привязку всех телефонов
#[tauri::command]
pub fn remote_enable(app: State<App>, on: bool) -> R<()> {
    if !on { set(&app, "token", "")?; tunnel_stop(); }
    set(&app, "remote", if on { "1" } else { "0" })
}

fn sunshine_exe() -> R<String> {
    let dir = std::env::var("ProgramFiles").unwrap_or_else(|_| r"C:\Program Files".into());
    let exe = format!(r"{dir}\Sunshine\sunshine.exe");
    if std::path::Path::new(&exe).is_file() { Ok(exe) } else { Err("Sunshine не установлен".into()) }
}

fn bundled(handle: &AppHandle, name: &str) -> R<std::path::PathBuf> {
    let file = handle.path().resource_dir().map_err(err)?.join("bin").join(name);
    if file.is_file() { Ok(file) } else { Err("Файла нет в установке, переустановите KoHanPlay".into()) }
}

#[tauri::command(async)]
pub fn sunshine_install(handle: AppHandle) -> R<()> {
    let file = bundled(&handle, "Sunshine.msi")?;
    Command::new("msiexec").arg("/i").arg(file).spawn().map(|_| ()).map_err(err)
}

// запущена ли служба: None, если Sunshine не установлен
#[tauri::command(async)]
pub fn sunshine_status() -> Option<bool> {
    let mut c = Command::new("sc");
    c.args(["query", "SunshineService"]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    let out = c.output().ok().filter(|o| o.status.success())?;
    Some(String::from_utf8_lossy(&out.stdout).contains("RUNNING"))
}

#[tauri::command]
pub fn sunshine_service(start: bool) -> R<()> {
    crate::helper::run(&["--service", if start { "start" } else { "stop" }])
}

// драйверы виртуального геймпада: ViGEmBus бесплатный, libvirtualhid полностью работает только с лицензией
#[tauri::command]
pub fn gamepad_install(handle: AppHandle) -> R<()> {
    crate::elevated(&bundled(&handle, "ViGEmBus_setup.exe")?.to_string_lossy(), "", "C:\\")
}

// задаёт Sunshine свой пароль, чтобы управлять им из лаунчера
#[tauri::command]
pub fn sunshine_setup(app: State<App>) -> R<()> {
    let exe = sunshine_exe()?;
    let pass = format!("{:016x}", random());
    crate::helper::run(&["--sunshine-setup", &exe, &pass])?;
    set(&app, "sunshine", &pass)
}

// без тела запроса это GET
fn sunshine_call(app: &App, path: &str, body: Option<Value>) -> R<Value> {
    let pass = get(app, "sunshine");
    if pass.is_empty() { return Err("Сначала нажмите «Настроить»".into()); }
    let mut cmd = Command::new("curl.exe");
    cmd.args(["-sk", "--max-time", "60", "-u", &format!("kohanplay:{pass}")]);
    if let Some(body) = body { cmd.args(["-H", "Content-Type: application/json", "-d", &body.to_string()]); }
    cmd.arg(format!("https://localhost:47990/api/{path}"));
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    let out = cmd.output().map_err(err)?;
    serde_json::from_slice(&out.stdout).map_err(|_| "Sunshine не ответил".into())
}

fn sunshine_api(app: &App, path: &str, body: Value) -> R<()> {
    let v = sunshine_call(app, path, Some(body))?;
    if v["status"] == json!(true) || v["status"] == json!("true") { return Ok(()); }
    Err(match v["error"].as_str() { Some(e) => format!("Sunshine отказал: {e}"), None => "Не подошло. Начните на телефоне заново и введите новый PIN".into() })
}

#[tauri::command(async)]
pub fn sunshine_pin(app: State<App>, pin: String) -> R<()> {
    let mut body = json!({ "pin": pin.trim(), "name": "KoHanPlay Remote" });
    // новые версии Sunshine требуют номер ожидающего запроса
    if let Some(list) = sunshine_call(&app, "pin", None).ok().and_then(|v| v["pairings"].as_array().cloned()) {
        let id = list.last().ok_or("Телефон не ждёт PIN. Нажмите на компьютер в трансляции и, пока код на экране, введите его здесь")?;
        body["pairing_id"] = id["id"].clone();
    }
    sunshine_api(&app, "pin", body)
}

// добавляет игры в список Moonlight: Sunshine запускает их через KoHanPlay
#[tauri::command(async)]
pub fn sunshine_games(app: State<App>) -> R<usize> {
    let exe = std::env::current_exe().map_err(err)?.to_string_lossy().into_owned();
    let mut done: Vec<i64> = serde_json::from_str(&get(&app, "sunshine_games")).unwrap_or_default();
    let mut new = 0;
    for g in crate::list(app.clone())? {
        if done.contains(&g.0) { continue; }
        sunshine_api(&app, "apps", json!({ "name": g.1, "index": -1, "detached": [format!("\"{exe}\" --play {}", g.0)] }))?;
        done.push(g.0);
        set(&app, "sunshine_games", &serde_json::to_string(&done).map_err(err)?)?;
        new += 1;
    }
    Ok(new)
}
