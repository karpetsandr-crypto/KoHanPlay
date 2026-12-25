// FPS: считаем кадры активного окна по выводу PresentMon
use std::{io::{BufRead, BufReader}, path::PathBuf, process::{Child, Command, Stdio}, sync::Mutex, thread, time::{Duration, Instant}};

static CHILD: Mutex<Option<Child>> = Mutex::new(None);
static FRAMES: Mutex<Vec<(u32, Instant)>> = Mutex::new(Vec::new());

pub fn start(exe: PathBuf) {
    let Ok(mut child) = CHILD.lock() else { return };
    if child.as_mut().is_some_and(|c| matches!(c.try_wait(), Ok(None))) { return; }
    let mut cmd = Command::new(exe);
    cmd.args(["--output_stdout", "--stop_existing_session", "--no_console_stats", "--v1_metrics", "--session_name", "KoHanPlay"])
        .stdout(Stdio::piped()).stderr(Stdio::null());
    #[cfg(windows)]
    std::os::windows::process::CommandExt::creation_flags(&mut cmd, 0x0800_0000);
    let Ok(mut c) = cmd.spawn() else { return };
    if let Some(out) = c.stdout.take() {
        thread::spawn(move || {
            let mut column = None;
            for line in BufReader::new(out).lines().map_while(Result::ok) {
                let mut parts = line.split(',');
                match column {
                    None => column = parts.position(|p| p == "ProcessID"),
                    Some(i) => if let (Some(pid), Ok(mut f)) = (parts.nth(i).and_then(|p| p.parse().ok()), FRAMES.lock()) {
                        let now = Instant::now();
                        f.retain(|x| now - x.1 < Duration::from_secs(1));
                        f.push((pid, now));
                    },
                }
            }
        });
    }
    *child = Some(c);
}

pub fn stop() {
    if let Ok(mut c) = CHILD.lock() { if let Some(mut c) = c.take() { let _ = c.kill(); let _ = c.wait(); } }
}

pub fn current() -> Option<u32> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        let mut pid = 0;
        unsafe { GetWindowThreadProcessId(GetForegroundWindow(), &mut pid) };
        let n = FRAMES.lock().ok()?.iter().filter(|x| x.0 == pid && x.1.elapsed() < Duration::from_secs(1)).count() as u32;
        return (n > 0).then_some(n);
    }
    #[cfg(not(windows))]
    None
}
