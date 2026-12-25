// характеристики, проверка ПК с исправлениями и игровой режим
use crate::{err, exec, App, R};
use std::{collections::BTreeMap, process::Command};
use tauri::State;

fn quiet(program: &str, args: &[&str]) -> Command {
    let mut c = Command::new(program);
    c.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c
}

// (ширина, высота, текущая частота, максимальная частота)
fn display() -> Option<(u32, u32, u32, u32)> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Graphics::Gdi::{EnumDisplaySettingsW, DEVMODEW, ENUM_CURRENT_SETTINGS};
        let mut m: DEVMODEW = std::mem::zeroed();
        m.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        if EnumDisplaySettingsW(std::ptr::null(), ENUM_CURRENT_SETTINGS, &mut m) == 0 { return None; }
        let (w, h, hz) = (m.dmPelsWidth, m.dmPelsHeight, m.dmDisplayFrequency);
        let (mut max, mut i) = (hz, 0);
        while EnumDisplaySettingsW(std::ptr::null(), i, &mut m) != 0 {
            if m.dmPelsWidth == w && m.dmPelsHeight == h { max = max.max(m.dmDisplayFrequency); }
            i += 1;
        }
        return Some((w, h, hz, max));
    }
    #[cfg(not(windows))]
    None
}

fn set_hz(_hz: u32) -> R<()> {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::Graphics::Gdi::{ChangeDisplaySettingsW, EnumDisplaySettingsW, CDS_UPDATEREGISTRY, DEVMODEW, DISP_CHANGE_SUCCESSFUL, DM_DISPLAYFREQUENCY, ENUM_CURRENT_SETTINGS};
        let mut m: DEVMODEW = std::mem::zeroed();
        m.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        EnumDisplaySettingsW(std::ptr::null(), ENUM_CURRENT_SETTINGS, &mut m);
        m.dmDisplayFrequency = _hz;
        m.dmFields = DM_DISPLAYFREQUENCY;
        if ChangeDisplaySettingsW(&m, CDS_UPDATEREGISTRY) == DISP_CHANGE_SUCCESSFUL { return Ok(()); }
    }
    Err("Windows не разрешила сменить частоту".into())
}

#[derive(serde::Serialize)]
pub struct Specs { vram: u64, ram: u64, width: u32, height: u32, hz: u32 }

#[tauri::command(async)]
pub fn specs() -> Specs {
    let vram = crate::nvml().and_then(|n| n.device_by_index(0).ok()).and_then(|d| d.memory_info().ok()).map(|m| m.total)
        .or_else(|| crate::gpu::adapter().map(|a| a.1)).unwrap_or(0);
    let mut s = sysinfo::System::new();
    s.refresh_memory();
    let (width, height, hz, _) = display().unwrap_or((1920, 1080, 60, 60));
    let gb = |b: u64| (b as f64 / 1073741824.0).round() as u64;
    Specs { vram: gb(vram), ram: gb(s.total_memory()), width, height, hz }
}

#[derive(serde::Serialize)]
pub struct Check { id: &'static str, title: &'static str, current: String, value: String, target: String, ok: bool, button: &'static str }

fn power_plan() -> Option<String> {
    let out = quiet("powercfg", &["/getactivescheme"]).output().ok()?;
    String::from_utf8_lossy(&out.stdout).split_whitespace().find(|w| w.len() == 36 && w.matches('-').count() == 4).map(str::to_lowercase)
}

const FAST: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";
const ULTIMATE: &str = "e9a42b02-d5df-448d-aa00-03f14749eb61";

#[tauri::command(async)]
pub fn pc_check() -> Vec<Check> {
    let mut out = Vec::new();
    if let Some((_, _, hz, max)) = display() {
        out.push(Check { id: "hz", title: "Частота монитора", current: format!("{hz} Гц"), value: hz.to_string(), target: max.to_string(), ok: hz + 1 >= max, button: "Исправить" });
    }
    if let Some(plan) = power_plan() {
        let ok = plan == FAST || plan == ULTIMATE;
        out.push(Check { id: "power", title: "Электропитание", current: if ok { "Высокая производительность".into() } else { "Обычный режим. На ноутбуке высокая производительность быстрее сажает батарею".into() }, value: plan, target: FAST.into(), ok, button: "Исправить" });
    }
    #[cfg(windows)]
    {
        let on = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(r"Software\Microsoft\GameBar")
            .and_then(|k| k.get_value::<u32, _>("AutoGameModeEnabled")).unwrap_or(1);
        out.push(Check { id: "gamemode", title: "Игровой режим Windows", current: if on == 1 { "Включён".into() } else { "Выключен".into() }, value: on.to_string(), target: "1".into(), ok: on == 1, button: "Исправить" });
    }
    if let Some((name, _)) = crate::gpu::adapter() {
        out.push(Check { id: "driver", title: "Драйвер видеокарты", current: name.clone(), value: String::new(), target: name, ok: false, button: "Проверить обновления" });
    }
    out
}

#[tauri::command(async)]
pub fn pc_fix(id: String, value: String) -> R<()> {
    match id.as_str() {
        "hz" => set_hz(value.parse().map_err(err)?),
        "power" => {
            let ok = value.chars().all(|c| c.is_ascii_hexdigit() || c == '-') && quiet("powercfg", &["/setactive", &value]).status().map_err(err)?.success();
            if ok { return Ok(()); }
            quiet("explorer", &["ms-settings:powersleep"]).spawn().map_err(err)?;
            Err("Такого режима нет, открыл настройки питания".into())
        }
        "gamemode" => {
            #[cfg(windows)]
            {
                let (k, _) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).create_subkey(r"Software\Microsoft\GameBar").map_err(err)?;
                k.set_value("AutoGameModeEnabled", &value.parse::<u32>().map_err(err)?).map_err(err)?;
            }
            Ok(())
        }
        "open" if value.starts_with("https://") => quiet("explorer", &[&value]).spawn().map(|_| ()).map_err(err),
        // драйвер не ставим сами: открываем официальный сайт
        "driver" => {
            let n = value.to_lowercase();
            let url = if n.contains("nvidia") || n.contains("geforce") { "https://www.nvidia.com/en-us/software/nvidia-app/" }
                else if n.contains("amd") || n.contains("radeon") { "https://www.amd.com/en/support" }
                else { "https://www.intel.com/content/www/us/en/support/detect.html" };
            quiet("explorer", &[url]).spawn().map(|_| ()).map_err(err)
        }
        _ => Err("Неизвестный пункт".into()),
    }
}

#[derive(serde::Serialize, serde::Deserialize, Default)]
pub struct Boost { pub apps: Vec<String>, pub force: bool, pub reopen: bool }

const KEEP: [&str; 20] = ["kohanplay", "presentmon", "explorer", "steam", "epicgames", "eossdk", "galaxy", "gog", "anticheat", "easyanti", "beservice", "vgc", "vgtray", "defender", "msmpeng", "nvidia", "nvcontainer", "amd", "radeon", "antivirus"];

// программы пользователя: имя -> (путь, память)
fn processes() -> BTreeMap<String, (String, u64)> {
    let mut s = sysinfo::System::new();
    s.refresh_processes(sysinfo::ProcessesToUpdate::All, true);
    let windows = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into()).to_lowercase();
    let mut out = BTreeMap::new();
    for p in s.processes().values() {
        let Some(path) = p.exe().map(|e| e.to_string_lossy().into_owned()) else { continue };
        let name = p.name().to_string_lossy().to_lowercase();
        if path.to_lowercase().starts_with(&windows) || KEEP.iter().any(|k| name.contains(k)) { continue; }
        out.entry(name).or_insert((path, 0)).1 += p.memory();
    }
    out
}

#[tauri::command(async)]
pub fn apps() -> Vec<(String, u64)> {
    let mut v: Vec<(String, u64)> = processes().into_iter().map(|(n, p)| (n, p.1 / 1_048_576)).filter(|p| p.1 >= 30).collect();
    v.sort_by(|a, b| b.1.cmp(&a.1));
    v
}

pub fn load_boost(app: &App) -> Boost {
    app.db.lock().ok().and_then(|db| db.query_row("SELECT value FROM settings WHERE key='boost'", [], |r| r.get::<_, String>(0)).ok())
        .and_then(|s| serde_json::from_str(&s).ok()).unwrap_or_default()
}

#[tauri::command]
pub fn get_boost(app: State<App>) -> Boost { load_boost(&app) }

#[tauri::command]
pub fn set_boost(app: State<App>, boost: Boost) -> R<()> {
    exec(&app, "INSERT OR REPLACE INTO settings VALUES('boost',?1)", [serde_json::to_string(&boost).map_err(err)?]).map(|_| ())
}

// закрывает отмеченные программы и возвращает пути для повторного запуска
pub fn close(boost: &Boost) -> Vec<String> {
    let running = if boost.apps.is_empty() { return Vec::new() } else { processes() };
    let mut closed = Vec::new();
    for name in &boost.apps {
        let Some((path, _)) = running.get(name) else { continue };
        let mut args = vec!["/IM", name.as_str()];
        if boost.force { args.push("/F"); }
        if quiet("taskkill", &args).status().is_ok_and(|s| s.success()) && boost.reopen { closed.push(path.clone()); }
    }
    closed
}
