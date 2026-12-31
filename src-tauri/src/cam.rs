// виртуальная камера: запуск приёмника и регистрация
use crate::{err, R};
use std::process::Command;
use tauri::{AppHandle, Manager};

fn quiet(program: &str, args: &[&str]) -> Command {
    let mut c = Command::new(program);
    c.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c
}

#[tauri::command]
pub fn cam_stop() { let _ = quiet("taskkill", &["/f", "/im", "KoHanCam.exe"]).status(); }

#[tauri::command(async)]
pub fn cam_start(handle: AppHandle, url: String) -> R<()> {
    let exe = handle.path().resource_dir().map_err(err)?.join("bin").join("KoHanCam.exe");
    if !exe.is_file() { return Err("Модуля камеры нет в установке".into()); }
    cam_stop();
    quiet(&exe.to_string_lossy(), &[&url]).spawn().map(|_| ()).map_err(err)
}

#[tauri::command]
pub fn cam_register() -> R<()> { crate::helper::run(&["--cam-register"]) }
