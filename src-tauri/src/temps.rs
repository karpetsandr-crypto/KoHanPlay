// постоянный опрос датчиков и температура процессора
use std::{process::Command, sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Manager};

static PEAK: Mutex<u32> = Mutex::new(0); // максимум GPU с запуска

fn quiet(program: &str, args: &[&str]) {
    let mut c = Command::new(program);
    c.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    let _ = c.spawn();
}

// [мощность, частота, вентилятор] от того же помощника
pub fn gpu() -> [Option<u32>; 3] {
    let read = || {
        let file = std::path::Path::new(&std::env::var("LOCALAPPDATA").ok()?).join("KoHanPlay").join("gpu.txt");
        if file.metadata().ok()?.modified().ok()?.elapsed().ok()? > Duration::from_secs(5) { return None; }
        std::fs::read_to_string(file).ok()
    };
    let text = read().unwrap_or_default();
    let mut parts = text.split(';').map(|v| v.trim().parse::<u32>().ok().filter(|n| *n > 0));
    [parts.next().flatten(), parts.next().flatten(), parts.next().flatten()]
}

pub fn start(handle: AppHandle) {
    // обычный процесс без прав администратора и без драйверов
    if let Ok(r) = handle.path().resource_dir() { quiet(&r.join("bin/KoHanSensors.exe").to_string_lossy(), &[]); }
    crate::sensors::start_ping();
    let mut history = crate::sensors::Collector::new();
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(1));
        let Ok(v) = crate::stats(handle.clone(), handle.state()) else { continue };
        history.push(&v);
        if let Ok(mut p) = PEAK.lock() { *p = (*p).max(v[4].unwrap_or(0)); }
        // подсказка значка у часов и есть быстрое окошко с температурами
        let show = |t: Option<u32>| t.map_or("—".to_string(), |t| format!("{t} °C"));
        if let Some(tray) = handle.tray_by_id("main") {
            let _ = tray.set_tooltip(Some(format!("KoHanPlay\nВидеокарта: {}", show(v[4]))));
        }
    });
}

#[tauri::command]
pub fn peaks() -> u32 { PEAK.lock().map(|p| *p).unwrap_or_default() }

