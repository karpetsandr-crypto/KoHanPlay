// локальная сеть с друзьями на EasyTier
use crate::{err, R};
use std::{path::PathBuf, process::Command};
use serde_json::Value;
use tauri::{AppHandle, Manager};

fn flag(handle: &AppHandle) -> R<PathBuf> { Ok(handle.path().app_data_dir().map_err(err)?.join("lan.stop")) }
fn bin(handle: &AppHandle, name: &str) -> R<PathBuf> { Ok(handle.path().resource_dir().map_err(err)?.join("bin").join(name)) }

// значения попадают в командную строку с правами администратора, поэтому только безопасные символы
fn safe(text: &str, extra: &str) -> bool {
    !text.is_empty() && text.len() <= 100 && text.chars().all(|c| c.is_ascii_alphanumeric() || "-_".contains(c) || extra.contains(c))
}

#[tauri::command]
pub fn lan_stop(handle: AppHandle) -> R<()> {
    std::fs::write(flag(&handle)?, "").map_err(err)
}

#[tauri::command(async)]
pub fn lan_start(handle: AppHandle, name: String, secret: String, node: String, relay: bool) -> R<()> {
    if !safe(&name, "") || !safe(&secret, "") { return Err("Название и пароль: только латинские буквы, цифры, - и _".into()); }
    if !safe(&node, ":/.") { return Err("Неверный адрес узла".into()); }
    let core = bin(&handle, "easytier-core.exe")?;
    if !core.is_file() { return Err("Модуль сети не найден, переустановите KoHanPlay".into()); }
    let stop = flag(&handle)?;
    // прежнее подключение успевает увидеть флаг и закрыться
    lan_stop(handle.clone())?;
    std::thread::sleep(std::time::Duration::from_secs(4));
    std::fs::remove_file(&stop).map_err(err)?;
    let host: String = crate::remote::pc_name().chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').collect();
    let relay = if relay { " --enable-udp-broadcast-relay" } else { "" };
    let kill = "(taskkill /f /im easytier-core.exe & exit)";
    // окно следит за сетью и закрывает её по флагу или после выхода из лаунчера
    let args = format!(r#"/c start "" /b "{}" -d --network-name {name} --network-secret {secret} --hostname pc-{host} -p {node}{relay} & for /l %i in (0,0,1) do @((if exist "{}" {kill}) & (tasklist /fi "imagename eq kohanplay.exe" | find /i "kohanplay" >nul || {kill}) & ping -n 3 127.0.0.1 >nul)"#,
        core.display(), stop.display());
    #[cfg(windows)]
    {
        let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (verb, file, args) = (w("runas"), w("cmd.exe"), w(&args));
        let code = unsafe { windows_sys::Win32::UI::Shell::ShellExecuteW(std::ptr::null_mut(), verb.as_ptr(), file.as_ptr(), args.as_ptr(), std::ptr::null(), 0) };
        if code as isize <= 32 { return Err("Без прав администратора сеть не создать".into()); }
        return Ok(());
    }
    #[cfg(not(windows))]
    { let _ = args; Err("Только для Windows".into()) }
}

// участники сети; пусто, пока не подключены
#[tauri::command(async)]
pub fn lan_peers(handle: AppHandle) -> Value {
    let Ok(cli) = bin(&handle, "easytier-cli.exe") else { return Value::Null };
    let mut cmd = Command::new(cli);
    cmd.args(["-o", "json", "peer"]);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    cmd.output().ok().and_then(|o| serde_json::from_slice(&o.stdout).ok()).unwrap_or(Value::Null)
}
