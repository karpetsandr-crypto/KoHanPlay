// все датчики и их история: копятся в фоне, пока запущен лаунчер
use crate::{err, exec, App, R};
use serde_json::{json, Value};
use std::{collections::VecDeque, sync::{atomic::{AtomicU32, Ordering}, Mutex}, thread, time::{Duration, Instant}};
use tauri::State;

// (id, название, единица)
const DEFS: [(&str, &str, &str); 20] = [
    ("down", "Интернет: загрузка", "МБ/с"), ("up", "Интернет: отдача", "МБ/с"), ("ping", "Пинг", "мс"),
    ("cpu", "Процессор", "%"), ("ram", "Память", "%"), ("ramgb", "Память занято", "ГБ"), ("swap", "Файл подкачки", "ГБ"),
    ("gpu", "Видеокарта", "%"), ("vram", "Видеопамять", "%"), ("vramgb", "VRAM занято", "ГБ"), ("temp", "Температура GPU", "°C"),
    ("power", "Мощность GPU", "Вт"), ("clock", "Частота GPU", "МГц"), ("mclock", "Частота памяти GPU", "МГц"), ("fan", "Вентилятор GPU", "об/мин"), ("fanp", "Вентилятор GPU, %", "%"),
    ("fps", "FPS", ""), ("low", "Просадки (1% low)", "FPS"), ("read", "Диск: чтение", "МБ/с"), ("write", "Диск: запись", "МБ/с"),
];
const KEEP: usize = 900; // 15 минут

static HISTORY: Mutex<VecDeque<[Option<f32>; 20]>> = Mutex::new(VecDeque::new());
static TOP: Mutex<Vec<(String, f32, u64)>> = Mutex::new(Vec::new());
static CORES: Mutex<Vec<u32>> = Mutex::new(Vec::new());
static PING: AtomicU32 = AtomicU32::new(u32::MAX);

// пинг меряется временем соединения с сервером Cloudflare
pub fn start_ping() {
    thread::spawn(|| loop {
        let start = Instant::now();
        let address = std::net::SocketAddr::from(([1, 1, 1, 1], 443));
        let ok = std::net::TcpStream::connect_timeout(&address, Duration::from_millis(1500)).is_ok();
        PING.store(if ok { start.elapsed().as_millis() as u32 } else { u32::MAX }, Ordering::Relaxed);
        thread::sleep(Duration::from_secs(3));
    });
}

pub struct Collector { system: sysinfo::System, net: sysinfo::Networks, at: Instant, tick: u32, disk: (f32, f32) }

impl Collector {
    pub fn new() -> Self {
        Collector { system: sysinfo::System::new(), net: sysinfo::Networks::new_with_refreshed_list(), at: Instant::now(), tick: 0, disk: (0.0, 0.0) }
    }

    pub fn push(&mut self, basic: &[Option<u32>; 10]) {
        let seconds = self.at.elapsed().as_secs_f32().max(0.1);
        self.at = Instant::now();
        self.tick += 1;
        self.net.refresh();
        // самый активный адаптер: виртуальные не удваивают трафик
        let (down, up) = self.net.iter().filter(|n| !n.0.to_lowercase().contains("loopback"))
            .fold((0, 0), |a, n| (a.0.max(n.1.received()), a.1.max(n.1.transmitted())));
        let mb = |bytes: u64, time: f32| bytes as f32 / 1_048_576.0 / time;
        self.system.refresh_memory();
        self.system.refresh_cpu_usage();
        if let Ok(mut c) = CORES.lock() { *c = self.system.cpus().iter().map(|c| c.cpu_usage() as u32).collect(); }
        // список программ тяжелее остального, поэтому через раз
        if self.tick % 2 == 0 {
            self.system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
            let cores = self.system.cpus().len().max(1) as f32;
            let mut total = (0, 0);
            let mut top: std::collections::HashMap<String, (f32, u64)> = Default::default();
            for p in self.system.processes().values() {
                let d = p.disk_usage();
                total = (total.0 + d.read_bytes, total.1 + d.written_bytes);
                let e = top.entry(p.name().to_string_lossy().into_owned()).or_default();
                e.0 += p.cpu_usage() / cores;
                e.1 += p.memory() / 1_048_576;
            }
            self.disk = (mb(total.0, seconds * 2.0), mb(total.1, seconds * 2.0));
            let mut list: Vec<(String, f32, u64)> = top.into_iter().map(|(n, v)| (n, v.0, v.1)).collect();
            list.sort_by(|a, b| (b.1 * 100.0 + b.2 as f32 / 100.0).total_cmp(&(a.1 * 100.0 + a.2 as f32 / 100.0)));
            list.truncate(7);
            if let Ok(mut t) = TOP.lock() { *t = list; }
        }
        let gb = |bytes: u64| bytes as f32 / 1_073_741_824.0;
        let device = crate::nvml().and_then(|n| n.device_by_index(0).ok());
        let memory = device.as_ref().and_then(|d| d.memory_info().ok());
        let mclock = device.as_ref().and_then(|d| d.clock_info(nvml_wrapper::enum_wrappers::device::Clock::Memory).ok());
        let fanp = device.as_ref().and_then(|d| d.fan_speed(0).ok());
        let n = |v: Option<u32>| v.map(|v| v as f32);
        let ping = PING.load(Ordering::Relaxed);
        let row = [
            Some(mb(down, seconds)), Some(mb(up, seconds)), (ping != u32::MAX).then_some(ping as f32),
            n(basic[0]), n(basic[1]), Some(gb(self.system.used_memory())), Some(gb(self.system.used_swap())),
            n(basic[2]), n(basic[3]), memory.map(|m| gb(m.used)), n(basic[4]),
            n(basic[5]), n(basic[8]), n(mclock), n(basic[9]), n(fanp),
            n(basic[6]), n(crate::fps::low()), Some(self.disk.0), Some(self.disk.1),
        ];
        if let Ok(mut h) = HISTORY.lock() {
            h.push_back(row);
            while h.len() > KEEP { h.pop_front(); }
        }
    }
}

fn hidden(app: &App) -> Vec<String> {
    app.db.lock().ok().and_then(|db| db.query_row("SELECT value FROM settings WHERE key='hidden'", [], |r| r.get::<_, String>(0)).ok())
        .unwrap_or_default().split(',').filter(|s| !s.is_empty()).map(str::to_string).collect()
}

// на телефон уходят только отмеченные датчики; пустые (не читаются на этом ПК) не передаются никуда
pub fn data(app: &App, points: usize, phone: bool) -> Value {
    let off = hidden(app);
    let history = HISTORY.lock().map(|h| h.iter().skip(h.len().saturating_sub(points)).copied().collect::<Vec<_>>()).unwrap_or_default();
    let list: Vec<Value> = DEFS.iter().enumerate().filter_map(|(i, d)| {
        let values: Vec<Option<f32>> = history.iter().map(|r| r[i].map(|v| (v * 100.0).round() / 100.0)).collect();
        let present = values.iter().any(Option::is_some);
        let off = off.iter().any(|o| o == d.0);
        (present || off).then(|| json!({ "id": d.0, "name": d.1, "unit": d.2, "off": off, "values": if off && phone { vec![] } else { values } }))
    }).collect();
    let show = |id: &str| !phone || !off.iter().any(|o| o == id);
    json!({ "list": list, "points": points,
        "top": if show("top") { TOP.lock().map(|t| t.clone()).unwrap_or_default() } else { vec![] },
        "cores": if show("cores") { CORES.lock().map(|c| c.clone()).unwrap_or_default() } else { vec![] }, "off": off })
}

#[tauri::command(async)]
pub fn monitor_data(app: State<App>, points: usize) -> Value { data(&app, points.min(KEEP), false) }

// «Закрыть» в списке тяжёлых программ; системные не трогаем
#[tauri::command(async)]
pub fn app_close(name: String) -> R<()> {
    const KEEP_ALIVE: [&str; 11] = ["system", "explorer.exe", "csrss.exe", "winlogon.exe", "wininit.exe", "services.exe", "lsass.exe", "smss.exe", "svchost.exe", "dwm.exe", "kohanplay.exe"];
    if KEEP_ALIVE.contains(&name.to_lowercase().as_str()) { return Err("Эту программу закрывать нельзя".into()); }
    let mut system = sysinfo::System::new();
    system.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let closed = system.processes().values().filter(|p| p.name().to_string_lossy() == name).filter(|p| p.kill()).count();
    if closed == 0 { Err("Не получилось закрыть: программа уже закрыта или защищена".into()) } else { Ok(()) }
}

#[tauri::command]
pub fn monitor_show(app: State<App>, id: String, show: bool) -> R<()> {
    let mut off = hidden(&app);
    off.retain(|o| o != &id);
    if !show { off.push(id); }
    exec(&app, "INSERT OR REPLACE INTO settings VALUES('hidden',?1)", [off.join(",")]).map(|_| ()).map_err(err)
}
