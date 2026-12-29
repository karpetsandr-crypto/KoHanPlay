// постоянный опрос датчиков и температура процессора
use crate::{err, R};
use std::{process::Command, sync::Mutex, thread, time::Duration};
use tauri::{AppHandle, Manager};

static PEAK: Mutex<(u32, u32)> = Mutex::new((0, 0)); // максимум CPU и GPU с запуска

fn quiet(program: &str, args: &[&str]) {
    let mut c = Command::new(program);
    c.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    let _ = c.spawn();
}

// помощник с правами администратора пишет число в файл; старое значение не показываем
pub fn cpu() -> Option<u32> {
    let file = std::path::Path::new(&std::env::var("PROGRAMDATA").ok()?).join("KoHanPlay").join("cpu.txt");
    if file.metadata().ok()?.modified().ok()?.elapsed().ok()? > Duration::from_secs(5) { return None; }
    std::fs::read_to_string(file).ok()?.trim().parse().ok()
}

// [мощность, частота, вентилятор] от того же помощника
pub fn gpu() -> [Option<u32>; 3] {
    let read = || {
        let file = std::path::Path::new(&std::env::var("PROGRAMDATA").ok()?).join("KoHanPlay").join("gpu.txt");
        if file.metadata().ok()?.modified().ok()?.elapsed().ok()? > Duration::from_secs(5) { return None; }
        std::fs::read_to_string(file).ok()
    };
    let text = read().unwrap_or_default();
    let mut parts = text.split(';').map(|v| v.trim().parse::<u32>().ok().filter(|n| *n > 0));
    [parts.next().flatten(), parts.next().flatten(), parts.next().flatten()]
}

pub fn start(handle: AppHandle) {
    quiet("schtasks", &["/run", "/tn", "KoHanPlaySensors"]);
    thread::spawn(move || loop {
        thread::sleep(Duration::from_secs(1));
        let Ok(v) = crate::stats(handle.clone(), handle.state()) else { continue };
        if let Ok(mut p) = PEAK.lock() { *p = (p.0.max(v[7].unwrap_or(0)), p.1.max(v[4].unwrap_or(0))); }
        // подсказка значка у часов и есть быстрое окошко с температурами
        let show = |t: Option<u32>| t.map_or("—".to_string(), |t| format!("{t} °C"));
        if let Some(tray) = handle.tray_by_id("main") {
            let _ = tray.set_tooltip(Some(format!("KoHanPlay\nПроцессор: {}\nВидеокарта: {}", show(v[7]), show(v[4]))));
        }
    });
}

#[tauri::command]
pub fn peaks() -> (u32, u32) { PEAK.lock().map(|p| *p).unwrap_or_default() }

// ставит драйвер PawnIO и задачу, которая читает процессор без запросов при каждом запуске
#[tauri::command(async)]
pub fn cpu_temp_install(handle: AppHandle) -> R<()> {
    let bin = handle.path().resource_dir().map_err(err)?.join("bin");
    if !bin.join("KoHanSensors.exe").is_file() { return Err("Модуль датчиков не найден, переустановите KoHanPlay".into()); }
    let setup = std::env::temp_dir().join("PawnIO_setup.exe");
    let reply = ureq::get("https://github.com/namazso/PawnIO.Setup/releases/latest/download/PawnIO_setup.exe").call().map_err(err)?;
    std::io::copy(&mut reply.into_reader(), &mut std::fs::File::create(&setup).map_err(err)?).map_err(err)?;
    let target = r"%ProgramFiles%\KoHanPlaySensors";
    let bin = bin.display().to_string().replace(r"\\?\", "");
    // копия в Program Files: обычные программы не смогут её подменить
    let script = format!(r#"/c "start "" /wait "{}" & mkdir "{target}" & copy /y "{bin}\KoHanSensors.exe*" "{target}" & copy /y "{bin}\*.dll" "{target}" & schtasks /create /f /tn KoHanPlaySensors /sc once /st 00:00 /rl highest /tr "\"{target}\KoHanSensors.exe\"" & schtasks /run /tn KoHanPlaySensors""#, setup.display());
    crate::elevated("cmd.exe", &script, r"C:\")
}
