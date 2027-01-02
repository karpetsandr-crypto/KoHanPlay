// чат и обмен файлами между участниками комнаты, напрямую по виртуальной сети
use crate::{err, R};
use serde_json::{json, Value};
use std::{collections::HashMap, fs, io::{BufRead, BufReader, Read, Write}, net::{IpAddr, SocketAddr, TcpListener, TcpStream}, path::{Path, PathBuf},
    sync::{atomic::{AtomicBool, AtomicU64, Ordering}, mpsc, LazyLock, Mutex}, thread, time::{Duration, Instant}};
use tauri::{AppHandle, Emitter, Manager};

pub const PORT: u16 = 47655;
static NAME: Mutex<String> = Mutex::new(String::new());
static LISTENING: AtomicBool = AtomicBool::new(false);
static NEXT: AtomicU64 = AtomicU64::new(1);
static OFFERS: LazyLock<Mutex<HashMap<u64, mpsc::Sender<bool>>>> = LazyLock::new(Default::default);

fn my_name() -> String { NAME.lock().map(|n| n.clone()).unwrap_or_default() }
fn next() -> u64 { NEXT.fetch_add(1, Ordering::Relaxed) }
fn short(text: &str, max: usize) -> String { text.chars().filter(|c| !c.is_control() || *c == '\n').take(max).collect() }

// принимаем только участников комнаты: отправитель есть в списке и пришёл на наш виртуальный адрес
fn member(handle: &AppHandle, from: IpAddr, to: IpAddr) -> bool {
    let peers = crate::lan::lan_peers(handle.clone());
    let Some(list) = peers.as_array() else { return false };
    let has = |ip: IpAddr, local: bool| list.iter().any(|p| p["ipv4"].as_str().and_then(|s| s.split('/').next()) == Some(&ip.to_string()) && (p["cost"] == "Local") == local);
    has(from, false) && has(to, true)
}

#[tauri::command]
pub fn chat_start(handle: AppHandle, name: String) -> R<()> {
    *NAME.lock().map_err(err)? = short(&name, 30);
    if LISTENING.swap(true, Ordering::SeqCst) { return Ok(()); }
    let listener = match TcpListener::bind(("0.0.0.0", PORT)) {
        Ok(l) => l,
        Err(e) => { LISTENING.store(false, Ordering::SeqCst); return Err(format!("Чат не запустился: {e}")); }
    };
    thread::spawn(move || {
        for s in listener.incoming().flatten() {
            let handle = handle.clone();
            thread::spawn(move || { let _ = serve(handle, s); });
        }
    });
    Ok(())
}

fn line(r: &mut impl BufRead) -> std::io::Result<String> {
    let mut s = String::new();
    r.take(16 * 1024).read_line(&mut s)?;
    Ok(s.trim_end().to_string())
}

fn serve(handle: AppHandle, s: TcpStream) -> std::io::Result<()> {
    let (from, to) = (s.peer_addr()?.ip(), s.local_addr()?.ip());
    if !member(&handle, from, to) { return Ok(()); }
    s.set_read_timeout(Some(Duration::from_secs(30)))?;
    let mut out = s.try_clone()?;
    let mut input = BufReader::new(s);
    let head: Value = serde_json::from_str(&line(&mut input)?)?;
    let ip = from.to_string();
    let name = short(head["name"].as_str().unwrap_or(""), 30);
    match head["t"].as_str() {
        Some("hello") => writeln!(out, "{}", json!({ "name": my_name() }))?,
        Some("msg") => {
            let _ = handle.emit("lan-chat", json!({ "ip": ip, "name": name, "text": short(head["text"].as_str().unwrap_or(""), 2000) }));
            writeln!(out, "ok")?;
        }
        Some("file") => {
            let (file, size) = (clean(head["file"].as_str().unwrap_or("")), head["size"].as_u64().unwrap_or(0));
            let id = next();
            let (tx, rx) = mpsc::channel();
            {
                let Ok(mut offers) = OFFERS.lock() else { return Ok(()) };
                if offers.len() >= 5 { return writeln!(out, "no"); }
                offers.insert(id, tx);
            }
            let _ = handle.emit("lan-offer", json!({ "id": id, "ip": ip, "name": name, "file": file, "size": size }));
            let yes = rx.recv_timeout(Duration::from_secs(120)).unwrap_or(false);
            if let Ok(mut offers) = OFFERS.lock() { offers.remove(&id); }
            if !yes { let _ = handle.emit("lan-progress", json!({ "id": id, "done": 0, "total": size, "error": "отклонено" })); return writeln!(out, "no"); }
            writeln!(out, "ok")?;
            match receive(&handle, id, &mut input, &file, size) {
                Ok(path) => {
                    let _ = handle.emit("lan-progress", json!({ "id": id, "done": size, "total": size, "path": path.display().to_string() }));
                    writeln!(out, "ok")?;
                }
                Err(e) => { let _ = handle.emit("lan-progress", json!({ "id": id, "done": 0, "total": size, "error": e.to_string() })); }
            }
        }
        _ => {}
    }
    Ok(())
}

// имя файла от собеседника: без папок и запрещённых в Windows знаков
fn clean(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let safe: String = base.chars().filter(|c| !c.is_control() && !"<>:\"|?*".contains(*c)).collect();
    let safe = safe.trim_matches([' ', '.']);
    let chars: Vec<char> = safe.chars().collect();
    let safe: String = chars[chars.len().saturating_sub(150)..].iter().collect();
    let stem = safe.split('.').next().unwrap_or("").to_ascii_uppercase();
    let reserved = matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL") || (stem.len() == 4 && (stem.starts_with("COM") || stem.starts_with("LPT")));
    if safe.is_empty() { "файл".into() } else if reserved { format!("_{safe}") } else { safe }
}

fn folder(handle: &AppHandle) -> R<PathBuf> { Ok(handle.path().download_dir().map_err(err)?.join("KoHanPlay")) }

// существующие файлы не перезаписываются
fn free(dir: &Path, file: &str) -> PathBuf {
    let path = Path::new(file);
    let stem = path.file_stem().unwrap_or_default().to_string_lossy();
    let ext = path.extension().map(|e| format!(".{}", e.to_string_lossy())).unwrap_or_default();
    let mut result = dir.join(file);
    let mut n = 2;
    while result.exists() { result = dir.join(format!("{stem} ({n}){ext}")); n += 1; }
    result
}

// перекачка с отчётом о ходе не чаще пяти раз в секунду
fn pump(handle: &AppHandle, id: u64, from: &mut impl Read, to: &mut impl Write, total: u64) -> std::io::Result<()> {
    let mut buf = vec![0u8; 64 * 1024];
    let (mut done, mut shown) = (0u64, Instant::now());
    while done < total {
        let want = buf.len().min((total - done) as usize);
        let n = from.read(&mut buf[..want])?;
        if n == 0 { return Err(std::io::Error::other("соединение прервано")); }
        to.write_all(&buf[..n])?;
        done += n as u64;
        if shown.elapsed() > Duration::from_millis(200) {
            shown = Instant::now();
            let _ = handle.emit("lan-progress", json!({ "id": id, "done": done, "total": total }));
        }
    }
    to.flush()
}

fn receive(handle: &AppHandle, id: u64, input: &mut impl Read, file: &str, size: u64) -> std::io::Result<PathBuf> {
    let dir = folder(handle).map_err(std::io::Error::other)?;
    fs::create_dir_all(&dir)?;
    let part = dir.join(format!("{id}-{}.part", std::process::id()));
    let result = fs::File::create(&part).and_then(|mut f| pump(handle, id, input, &mut f, size));
    if let Err(e) = result { let _ = fs::remove_file(&part); return Err(e); }
    let path = free(&dir, file);
    fs::rename(&part, &path)?;
    // пометка «из интернета», чтобы Windows предупреждала перед запуском
    #[cfg(windows)]
    let _ = fs::write(format!("{}:Zone.Identifier", path.display()), "[ZoneTransfer]\r\nZoneId=3\r\n");
    Ok(path)
}

fn open(ip: &str) -> R<(TcpStream, BufReader<TcpStream>)> {
    let ip: IpAddr = ip.parse().map_err(err)?;
    let s = TcpStream::connect_timeout(&SocketAddr::new(ip, PORT), Duration::from_secs(5)).map_err(|_| "Друг не отвечает: нужен KoHanPlay новой версии".to_string())?;
    s.set_read_timeout(Some(Duration::from_secs(10))).map_err(err)?;
    let input = BufReader::new(s.try_clone().map_err(err)?);
    Ok((s, input))
}

#[tauri::command(async)]
pub fn chat_name(ip: String) -> R<String> {
    let (mut s, mut input) = open(&ip)?;
    writeln!(s, "{}", json!({ "t": "hello" })).map_err(err)?;
    let answer: Value = serde_json::from_str(&line(&mut input).map_err(err)?).map_err(err)?;
    Ok(short(answer["name"].as_str().unwrap_or(""), 30))
}

// возвращает, скольким участникам сообщение дошло
#[tauri::command(async)]
pub fn chat_send(ips: Vec<String>, text: String) -> usize {
    let head = json!({ "t": "msg", "name": my_name(), "text": short(&text, 2000) }).to_string();
    let jobs: Vec<_> = ips.into_iter().map(|ip| {
        let head = head.clone();
        thread::spawn(move || open(&ip).ok().is_some_and(|(mut s, mut input)| writeln!(s, "{head}").is_ok() && line(&mut input).is_ok_and(|a| a == "ok")))
    }).collect();
    jobs.into_iter().filter_map(|j| j.join().ok()).filter(|ok| *ok).count()
}

#[tauri::command]
pub fn chat_file(handle: AppHandle, ip: String, path: String) -> R<Value> {
    let meta = fs::metadata(&path).map_err(err)?;
    if !meta.is_file() { return Err("Папки не отправляются: упакуйте в zip".into()); }
    let (id, size) = (next(), meta.len());
    let file = clean(&path);
    let info = json!({ "id": id, "file": file, "size": size });
    thread::spawn(move || {
        let send = || -> R<()> {
            let (mut s, mut input) = open(&ip)?;
            let mut source = fs::File::open(&path).map_err(err)?;
            writeln!(s, "{}", json!({ "t": "file", "name": my_name(), "file": file, "size": size })).map_err(err)?;
            s.set_read_timeout(Some(Duration::from_secs(130))).map_err(err)?;
            if line(&mut input).map_err(err)? != "ok" { return Err("отклонено".into()); }
            s.set_write_timeout(Some(Duration::from_secs(60))).map_err(err)?;
            pump(&handle, id, &mut source, &mut s, size).map_err(err)?;
            if line(&mut input).map_err(err)? != "ok" { return Err("друг не сохранил файл".into()); }
            Ok(())
        };
        let result = send();
        let _ = handle.emit("lan-progress", match result {
            Ok(()) => json!({ "id": id, "done": size, "total": size, "sent": true }),
            Err(e) => json!({ "id": id, "done": 0, "total": size, "error": e }),
        });
    });
    Ok(info)
}

#[tauri::command]
pub fn chat_answer(id: u64, accept: bool) {
    if let Some(tx) = OFFERS.lock().ok().and_then(|mut o| o.remove(&id)) { let _ = tx.send(accept); }
}

#[tauri::command]
pub fn chat_folder(handle: AppHandle) -> R<()> {
    let dir = folder(&handle)?;
    fs::create_dir_all(&dir).map_err(err)?;
    std::process::Command::new("explorer").arg(dir).spawn().map_err(err)?;
    Ok(())
}
