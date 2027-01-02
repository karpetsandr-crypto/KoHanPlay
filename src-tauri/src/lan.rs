// локальная сеть с друзьями на EasyTier
use crate::{err, R};
use std::{path::PathBuf, process::Command};
use serde_json::Value;
use tauri::{AppHandle, Manager};

fn flag(handle: &AppHandle) -> R<PathBuf> { Ok(handle.path().app_data_dir().map_err(err)?.join("lan.stop")) }
fn bin(handle: &AppHandle, name: &str) -> R<PathBuf> { Ok(handle.path().resource_dir().map_err(err)?.join("bin").join(name)) }

// свой постоянный адрес: по DHCP EasyTier не выдаёт его, пока в сети нет никого другого
fn address(handle: &AppHandle) -> R<String> {
    let file = handle.path().app_data_dir().map_err(err)?.join("lan.ip");
    let saved = std::fs::read_to_string(&file).ok().and_then(|s| s.trim().parse::<std::net::Ipv4Addr>().ok());
    let ip = match saved {
        Some(ip) => ip,
        None => {
            let mut b = [0u8; 2];
            getrandom::getrandom(&mut b).map_err(err)?;
            let ip = std::net::Ipv4Addr::new(10, 126, b[0], b[1] % 254 + 1);
            std::fs::write(&file, ip.to_string()).map_err(err)?;
            ip
        }
    };
    Ok(format!("{ip}/16"))
}

// значения передаются программе с правами администратора, поэтому только безопасные символы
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
    let (core, stop, pid, host) = (core.display().to_string(), stop.display().to_string(), std::process::id().to_string(), format!("pc-{host}"));
    let ip = address(&handle)?;
    let mut args = vec!["--lan", &core, &stop, &pid, "--ipv4", &ip, "--network-name", &name, "--network-secret", &secret, "--hostname", &host, "-p", &node];
    if relay { args.push("--enable-udp-broadcast-relay"); }
    crate::helper::run(&args).map_err(|_| "Без прав администратора сеть не создать".into())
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
