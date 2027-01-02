// действия с правами администратора: лаунчер запускает сам себя с ключом, без скриптов
use std::{path::Path, process::Command, thread, time::Duration};

fn quiet(program: impl AsRef<std::ffi::OsStr>, args: &[&str]) -> Command {
    let mut c = Command::new(program);
    c.args(args);
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut c, 0x0800_0000);
    c
}

// запуск себя от администратора
pub fn run(args: &[&str]) -> Result<(), String> {
    let exe = std::env::current_exe().map_err(|e| e.to_string())?;
    let line = args.iter().map(|a| format!("\"{}\"", a.trim_end_matches('\\'))).collect::<Vec<_>>().join(" ");
    crate::elevated(&exe.to_string_lossy(), &line, "C:\\")
}

// true: это был служебный запуск, окно открывать не нужно
pub fn handle(args: &[String]) -> bool {
    let a: Vec<&str> = args.iter().map(String::as_str).collect();
    match a.get(1..).unwrap_or_default() {
        ["--lan", core, flag, pid, rest @ ..] => lan(core, flag, pid, rest),
        ["--service", action @ ("start" | "stop")] => { let _ = quiet("net", &[action, "SunshineService"]).status(); }
        ["--sunshine-setup", exe, pass] => sunshine(exe, pass),
        ["--setup", user] => setup(user),
        ["--allow-fps", user] => allow_fps(user),
        ["--cam-register"] => register_camera(true),
        _ => return false,
    }
    true
}

// сеть живёт, пока нет флага остановки и открыт лаунчер
fn lan(core: &str, flag: &str, pid: &str, rest: &[&str]) {
    allow_chat();
    let Ok(mut child) = quiet(protected(core), rest).spawn() else { return };
    let parent = sysinfo::Pid::from_u32(pid.parse().unwrap_or(0));
    let mut system = sysinfo::System::new();
    while !Path::new(flag).exists() && matches!(child.try_wait(), Ok(None)) {
        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&[parent]), true);
        if system.process(parent).is_none() { break; }
        thread::sleep(Duration::from_secs(1));
    }
    let _ = child.kill();
}

// сеть запускается из Program Files: занятый драйвер не мешает обновлениям лаунчера
fn protected(core: &str) -> std::path::PathBuf {
    let original = std::path::PathBuf::from(core);
    let (Some(from), Ok(programs)) = (original.parent(), std::env::var("ProgramFiles")) else { return original };
    let dir = Path::new(&programs).join("KoHanPlayNet");
    let _ = std::fs::create_dir_all(&dir);
    for file in ["easytier-core.exe", "Packet.dll", "wintun.dll", "WinDivert.dll", "WinDivert64.sys"] {
        let _ = std::fs::copy(from.join(file), dir.join(file));
    }
    let copy = dir.join("easytier-core.exe");
    if copy.is_file() { copy } else { original }
}

// чат и файлы комнаты: брандмауэр пускает только из виртуальной сети
fn allow_chat() {
    let Ok(exe) = std::env::current_exe() else { return };
    let _ = quiet("netsh", &["advfirewall", "firewall", "delete", "rule", "name=KoHanPlayLAN"]).status();
    let program = format!("program={}", exe.display());
    let port = format!("localport={}", crate::chat::PORT);
    let _ = quiet("netsh", &["advfirewall", "firewall", "add", "rule", "name=KoHanPlayLAN", "dir=in", "action=allow", "protocol=TCP", &port, "remoteip=10.0.0.0/8", "profile=any", &program]).status();
}

fn sunshine(exe: &str, pass: &str) {
    let _ = quiet(exe, &["--creds", "kohanplay", pass]).status();
    if let Some(dir) = Path::new(exe).parent() {
        let conf = dir.join("config").join("sunshine.conf");
        let mut text = std::fs::read_to_string(&conf).unwrap_or_default();
        text = text.lines().filter(|l| !l.trim_start().starts_with("system_tray")).map(|l| format!("{l}\n")).collect();
        text.push_str("system_tray = disabled\n");
        let _ = std::fs::write(conf, text);
    }
    let _ = quiet("net", &["stop", "SunshineService"]).status();
    let _ = quiet("net", &["start", "SunshineService"]).status();
}

// камера копируется в Program Files: занятый программой файл не мешает обновлениям лаунчера
fn register_camera(report: bool) {
    let Some(bin) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join("bin"))) else { return };
    let Ok(programs) = std::env::var("ProgramFiles") else { return };
    let dir = Path::new(&programs).join("KoHanPlayCam");
    let _ = std::fs::create_dir_all(&dir);
    let dll = dir.join("softcam.dll");
    // занятый файл не копируется, тогда регистрируется уже лежащий
    let copied = std::fs::copy(bin.join("softcam.dll"), &dll);
    let problem = if !dll.is_file() {
        Some(format!("не удалось скопировать softcam.dll: {}", copied.err().map(|e| e.to_string()).unwrap_or_default()))
    } else {
        match quiet("regsvr32", &["/s", &dll.to_string_lossy()]).status() {
            Ok(s) if s.success() => None,
            Ok(s) => Some(format!("regsvr32 вернул код {}", s.code().unwrap_or(-1))),
            Err(e) => Some(e.to_string()),
        }
    };
    if report { message(&match problem {
        None => "Камера добавлена. Полностью закройте и откройте Discord или браузер.".to_string(),
        Some(p) => format!("Камера не добавлена: {p}"),
    }); }
}

fn message(text: &str) {
    #[cfg(windows)]
    {
        let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let (text, title) = (w(text), w("KoHanPlay"));
        unsafe { windows_sys::Win32::UI::WindowsAndMessaging::MessageBoxW(std::ptr::null_mut(), text.as_ptr(), title.as_ptr(), 0) };
    }
    #[cfg(not(windows))]
    let _ = text;
}

// дополнительные компоненты при установке лаунчера
fn setup(user: &str) {
    allow_fps(user);
    register_camera(false);
    // убираем задачу и датчики прежних версий
    let _ = quiet("schtasks", &["/delete", "/f", "/tn", "KoHanPlaySensors"]).status();
    if let Ok(dir) = std::env::var("ProgramFiles") { let _ = std::fs::remove_dir_all(Path::new(&dir).join("KoHanPlaySensors")); }
    let Some(bin) = std::env::current_exe().ok().and_then(|e| Some(e.parent()?.join("bin"))) else { return };
    let _ = Command::new(bin.join("ViGEmBus_setup.exe")).status();
    let installed = std::env::var("ProgramFiles").is_ok_and(|d| Path::new(&d).join("Sunshine").join("sunshine.exe").is_file());
    if !installed { let _ = Command::new("msiexec").arg("/i").arg(bin.join("Sunshine.msi")).args(["/passive", "/norestart"]).status(); }
}

// добавляет пользователя в группу "Пользователи журналов производительности" (нужно для FPS)
fn allow_fps(_user: &str) {
    #[cfg(windows)]
    unsafe {
        use std::ffi::c_void;
        #[link(name = "advapi32")]
        extern "system" {
            fn ConvertStringSidToSidW(text: *const u16, sid: *mut *mut c_void) -> i32;
            fn LookupAccountSidW(system: *const u16, sid: *mut c_void, name: *mut u16, name_len: *mut u32, domain: *mut u16, domain_len: *mut u32, kind: *mut i32) -> i32;
        }
        #[link(name = "netapi32")]
        extern "system" {
            fn NetLocalGroupAddMembers(server: *const u16, group: *const u16, level: u32, buffer: *const u8, count: u32) -> u32;
        }
        let w = |s: &str| s.encode_utf16().chain([0]).collect::<Vec<u16>>();
        let mut sid = std::ptr::null_mut();
        if ConvertStringSidToSidW(w("S-1-5-32-559").as_ptr(), &mut sid) == 0 { return; }
        // название группы зависит от языка Windows
        let (mut name, mut domain, mut n, mut d, mut kind) = ([0u16; 256], [0u16; 256], 256u32, 256u32, 0i32);
        if LookupAccountSidW(std::ptr::null(), sid, name.as_mut_ptr(), &mut n, domain.as_mut_ptr(), &mut d, &mut kind) == 0 { return; }
        let member = w(_user);
        let entry = member.as_ptr();
        NetLocalGroupAddMembers(std::ptr::null(), name.as_ptr(), 3, &entry as *const *const u16 as *const u8, 1);
    }
}
