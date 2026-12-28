// версия драйвера NVIDIA и применение настроек CS2
use crate::{err, steam, R};
use serde_json::Value;
use std::{fs, path::PathBuf};

fn get(url: &str) -> Option<Value> {
    serde_json::from_str(&ureq::get(url).timeout(std::time::Duration::from_secs(10)).call().ok()?.into_string().ok()?).ok()
}

// (установленная, актуальная); актуальная пустая, если узнать не удалось
#[tauri::command(async)]
pub fn driver() -> Option<(String, String)> {
    let nvml = crate::nvml()?;
    let mine = nvml.sys_driver_version().ok()?;
    let name = nvml.device_by_index(0).ok()?.name().ok()?;
    let latest = (|| {
        let table = get("https://raw.githubusercontent.com/ZenitH-AT/nvidia-data/main/gpu-data.json")?;
        let kind = if name.contains("Laptop") { "notebook" } else { "desktop" };
        let id = table[kind][name.trim_start_matches("NVIDIA ")].as_str()?.to_string();
        // неофициальный сервис NVIDIA, osID 135 это Windows 11 (для 10 версии те же)
        let reply = get(&format!("https://gfwsl.geforce.com/services_toolkit/services/com/nvidia/services/AjaxDriverService.php?func=DriverManualLookup&pfid={id}&osID=135&dch=1&numberOfResults=1"))?;
        Some(reply["IDS"][0]["downloadInfo"]["Version"].as_str()?.to_string())
    })().unwrap_or_default();
    Some((mine, latest))
}

fn cs2_files() -> Vec<PathBuf> {
    let Some(root) = steam::root() else { return Vec::new() };
    fs::read_dir(root.join("userdata")).into_iter().flatten().flatten()
        .map(|u| u.path().join("730/local/cfg/cs2_video.txt")).filter(|f| f.is_file()).collect()
}

// меняем только те ключи, что уже есть в файле; перед этим копия
#[tauri::command(async)]
pub fn cs2_apply(level: u8, vram: u64) -> R<usize> {
    if sysinfo_running("cs2.exe") { return Err("Сначала закройте CS2".into()); }
    let l = level.min(3);
    let values = [
        ("setting.shaderquality", u8::from(l >= 2)), ("setting.videocfg_shadow_quality", if l == 0 { 0 } else { 2 }),
        ("setting.videocfg_texture_detail", if vram >= 8 { 2 } else if vram >= 6 { 1 } else { 0 }), ("setting.videocfg_particle_detail", u8::from(l >= 2)),
        ("setting.videocfg_ao_detail", if l >= 2 { 2 } else { 0 }), ("setting.videocfg_hdr_detail", if l >= 2 { 3 } else { 0 }),
        ("setting.msaa_samples", [2, 2, 4, 4][l as usize]), ("setting.videocfg_fsr_detail", if l == 0 { 2 } else { 0 }),
    ];
    let files = cs2_files();
    if files.is_empty() { return Err("Файл настроек CS2 не найден. Запустите игру хотя бы раз".into()); }
    for file in &files {
        let text = fs::read_to_string(file).map_err(err)?;
        let backup = file.with_extension("txt.kohan-backup");
        if !backup.exists() { fs::write(&backup, &text).map_err(err)?; }
        let new: Vec<String> = text.lines().map(|line| {
            let parts: Vec<&str> = line.split('"').collect();
            match values.iter().find(|v| parts.len() >= 5 && parts[1] == v.0) {
                Some(v) => format!("{}\"{}\"{}\"{}\"", parts[0], parts[1], parts[2], v.1),
                None => line.to_string(),
            }
        }).collect();
        fs::write(file, new.join("\n")).map_err(err)?;
    }
    Ok(files.len())
}

#[tauri::command]
pub fn cs2_restore() -> R<()> {
    let mut done = false;
    for file in cs2_files() {
        let backup = file.with_extension("txt.kohan-backup");
        if backup.is_file() { fs::copy(backup, file).map_err(err)?; done = true; }
    }
    if done { Ok(()) } else { Err("Копии ещё нет".into()) }
}

fn sysinfo_running(name: &str) -> bool {
    let mut s = sysinfo::System::new();
    s.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    s.processes().values().any(|p| p.name().to_string_lossy().eq_ignore_ascii_case(name))
}
