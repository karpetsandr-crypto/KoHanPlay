// пульт с телефона: медиакнопки, яркость мониторов, устройства звука и микрофон (прямые вызовы Windows)
use serde_json::{json, Value};
use std::{ffi::c_void, ptr::null_mut, sync::Mutex, thread};

type Ptr = *mut c_void;
#[repr(C)] #[derive(Clone, Copy)] struct Guid(u32, u16, u16, [u8; 8]);
#[repr(C)] struct Key(Guid, u32);
#[repr(C)] struct Physical { handle: Ptr, name: [u16; 128] }
#[repr(C)] struct Info { size: u32, monitor: [i32; 4], work: [i32; 4], flags: u32, device: [u16; 32] }

#[link(name = "user32")] extern "system" {
    fn keybd_event(key: u8, scan: u8, flags: u32, extra: usize);
    fn EnumDisplayMonitors(dc: Ptr, rect: Ptr, call: unsafe extern "system" fn(Ptr, Ptr, Ptr, isize) -> i32, data: isize) -> i32;
    fn GetMonitorInfoW(monitor: Ptr, info: *mut Info) -> i32;
}
#[link(name = "gdi32")] extern "system" {
    fn CreateDCW(driver: *const u16, device: *const u16, port: *const u16, mode: Ptr) -> Ptr;
    fn SetDeviceGammaRamp(dc: Ptr, ramp: *const u16) -> i32;
    fn DeleteDC(dc: Ptr) -> i32;
}
#[link(name = "dxva2")] extern "system" {
    fn GetPhysicalMonitorsFromHMONITOR(monitor: Ptr, count: u32, list: *mut Physical) -> i32;
    fn GetMonitorBrightness(handle: Ptr, min: *mut u32, now: *mut u32, max: *mut u32) -> i32;
    fn SetMonitorBrightness(handle: Ptr, value: u32) -> i32;
    fn DestroyPhysicalMonitor(handle: Ptr) -> i32;
}
#[link(name = "ole32")] extern "system" {
    fn CoInitializeEx(reserved: Ptr, mode: u32) -> i32;
    fn CoCreateInstance(class: *const Guid, outer: Ptr, context: u32, iid: *const Guid, out: *mut Ptr) -> i32;
    fn CoTaskMemFree(p: Ptr);
}

pub fn media(key: &str) {
    let code = match key { "play" => 0xB3, "next" => 0xB0, "prev" => 0xB1, "up" => 0xAF, "down" => 0xAE, "mute" => 0xAD, _ => return };
    unsafe { keybd_event(code, 0, 1, 0); keybd_event(code, 0, 3, 0); }
}

unsafe extern "system" fn collect(monitor: Ptr, _: Ptr, _: Ptr, data: isize) -> i32 {
    (*(data as *mut Vec<usize>)).push(monitor as usize);
    1
}
fn monitors_list() -> Vec<Ptr> {
    let mut list: Vec<usize> = Vec::new();
    unsafe { EnumDisplayMonitors(null_mut(), null_mut(), collect, &mut list as *mut _ as isize) };
    list.into_iter().map(|m| m as Ptr).collect()
}

static SOFT: Mutex<[u32; 8]> = Mutex::new([100; 8]); // программная яркость

// яркость монитора по DDC/CI в процентах; None, если монитор не отвечает
unsafe fn ddc(monitor: Ptr, set: Option<u32>) -> Option<u32> {
    let mut p = Physical { handle: null_mut(), name: [0; 128] };
    if GetPhysicalMonitorsFromHMONITOR(monitor, 1, &mut p) == 0 { return None; }
    let (mut min, mut now, mut max) = (0, 0, 0);
    let mut result = None;
    if GetMonitorBrightness(p.handle, &mut min, &mut now, &mut max) != 0 && max > min {
        if let Some(v) = set { SetMonitorBrightness(p.handle, min + (max - min) * v / 100); }
        result = Some(set.unwrap_or((now - min) * 100 / (max - min)));
    }
    DestroyPhysicalMonitor(p.handle);
    result
}

pub fn monitors() -> Value {
    let soft = SOFT.lock().map(|s| *s).unwrap_or([100; 8]);
    let list: Vec<Value> = monitors_list().into_iter().take(8).enumerate().map(|(i, m)| match unsafe { ddc(m, None) } {
        Some(v) => json!({ "value": v, "soft": false }),
        None => json!({ "value": soft[i], "soft": true }),
    }).collect();
    json!(list)
}

pub fn brightness(index: usize, value: u32) {
    let value = value.min(100);
    let Some(&m) = monitors_list().get(index) else { return };
    unsafe {
        if ddc(m, Some(value)).is_some() || index >= 8 { return; }
        // монитор не отвечает: затемняем картинку (Windows не даёт опустить ниже половины)
        let value = value.max(50);
        let mut info = Info { size: std::mem::size_of::<Info>() as u32, monitor: [0; 4], work: [0; 4], flags: 0, device: [0; 32] };
        if GetMonitorInfoW(m, &mut info) == 0 { return; }
        let dc = CreateDCW(std::ptr::null(), info.device.as_ptr(), std::ptr::null(), null_mut());
        if dc.is_null() { return; }
        let ramp: Vec<u16> = (0..768u32).map(|i| ((i % 256) * 257 * value / 100) as u16).collect();
        SetDeviceGammaRamp(dc, ramp.as_ptr());
        DeleteDC(dc);
        if let Ok(mut s) = SOFT.lock() { s[index] = value; }
    }
}

// COM без сторонних библиотек: метод берётся из таблицы по номеру
unsafe fn method<F: Copy>(object: Ptr, index: usize) -> F {
    let table = *(object as *const *const *const c_void);
    std::mem::transmute_copy(&*table.add(index))
}
unsafe fn release(object: Ptr) {
    if !object.is_null() { method::<unsafe extern "system" fn(Ptr) -> u32>(object, 2)(object); }
}

const ENUMERATOR: Guid = Guid(0xBCDE0395, 0xE52F, 0x467C, [0x8E, 0x3D, 0xC4, 0x57, 0x92, 0x91, 0x69, 0x2E]);
const IENUMERATOR: Guid = Guid(0xA95664D2, 0x9614, 0x4F35, [0xA7, 0x46, 0xDE, 0x8D, 0xB6, 0x36, 0x17, 0xE6]);
const IVOLUME: Guid = Guid(0x5CDF2C82, 0x841E, 0x4546, [0x97, 0x22, 0x0C, 0xF7, 0x40, 0x78, 0x22, 0x9A]);
const POLICY: Guid = Guid(0x870AF99C, 0x171D, 0x4F9E, [0xAF, 0x0D, 0xE6, 0x3D, 0xF4, 0x0C, 0x2B, 0xC9]);
const IPOLICY: Guid = Guid(0xF8679F50, 0x850A, 0x41CF, [0x9C, 0x72, 0x43, 0x0F, 0x29, 0x02, 0x90, 0xC8]);
const FRIENDLY: Guid = Guid(0xA45C254E, 0xDF1C, 0x4EFD, [0x80, 0x20, 0x67, 0xD1, 0x46, 0xA8, 0x50, 0xE0]);

unsafe fn create(class: &Guid, iid: &Guid) -> Ptr {
    let mut out = null_mut();
    CoCreateInstance(class, null_mut(), 23, iid, &mut out);
    out
}
unsafe fn wide(p: *const u16) -> String {
    if p.is_null() { return String::new(); }
    let mut n = 0;
    while *p.add(n) != 0 { n += 1; }
    String::from_utf16_lossy(std::slice::from_raw_parts(p, n))
}
unsafe fn id_of(device: Ptr) -> String {
    let mut p: *mut u16 = null_mut();
    method::<unsafe extern "system" fn(Ptr, *mut *mut u16) -> i32>(device, 5)(device, &mut p);
    let id = wide(p);
    CoTaskMemFree(p as Ptr);
    id
}
unsafe fn name_of(device: Ptr) -> String {
    let mut store = null_mut();
    method::<unsafe extern "system" fn(Ptr, u32, *mut Ptr) -> i32>(device, 4)(device, 0, &mut store);
    if store.is_null() { return "Устройство".into(); }
    let mut value = [0u64; 3];
    let key = Key(FRIENDLY, 14);
    method::<unsafe extern "system" fn(Ptr, *const Key, *mut u64) -> i32>(store, 5)(store, &key, value.as_mut_ptr());
    let name = if value[0] as u16 == 31 { wide(value[1] as *const u16) } else { "Устройство".into() };
    if value[0] as u16 == 31 { CoTaskMemFree(value[1] as Ptr); }
    release(store);
    name
}
// устройство по умолчанию: 0 вывод, 1 запись
unsafe fn default_device(all: Ptr, flow: u32) -> Ptr {
    let mut device = null_mut();
    method::<unsafe extern "system" fn(Ptr, u32, u32, *mut Ptr) -> i32>(all, 4)(all, flow, 0, &mut device);
    device
}
unsafe fn mic(all: Ptr, toggle: bool) -> Option<bool> {
    let device = default_device(all, 1);
    if device.is_null() { return None; }
    let mut volume = null_mut();
    method::<unsafe extern "system" fn(Ptr, *const Guid, u32, Ptr, *mut Ptr) -> i32>(device, 3)(device, &IVOLUME, 23, null_mut(), &mut volume);
    release(device);
    if volume.is_null() { return None; }
    let mut muted = 0i32;
    method::<unsafe extern "system" fn(Ptr, *mut i32) -> i32>(volume, 15)(volume, &mut muted);
    if toggle {
        muted = i32::from(muted == 0);
        method::<unsafe extern "system" fn(Ptr, i32, *const Guid) -> i32>(volume, 14)(volume, muted, std::ptr::null());
    }
    release(volume);
    Some(muted != 0)
}

// громкость устройства вывода в процентах, при наличии set сначала меняется
unsafe fn volume(all: Ptr, set: Option<u32>) -> Option<u32> {
    let device = default_device(all, 0);
    if device.is_null() { return None; }
    let mut control = null_mut();
    method::<unsafe extern "system" fn(Ptr, *const Guid, u32, Ptr, *mut Ptr) -> i32>(device, 3)(device, &IVOLUME, 23, null_mut(), &mut control);
    release(device);
    if control.is_null() { return None; }
    if let Some(v) = set { method::<unsafe extern "system" fn(Ptr, f32, *const Guid) -> i32>(control, 7)(control, v.min(100) as f32 / 100.0, std::ptr::null()); }
    let mut level = 0f32;
    method::<unsafe extern "system" fn(Ptr, *mut f32) -> i32>(control, 9)(control, &mut level);
    release(control);
    Some((level * 100.0).round() as u32)
}

pub fn set_volume(value: u32) {
    let _ = thread::spawn(move || unsafe {
        CoInitializeEx(null_mut(), 0);
        let all = create(&ENUMERATOR, &IENUMERATOR);
        if !all.is_null() { volume(all, Some(value)); release(all); }
    }).join();
}

// в отдельном потоке, чтобы COM не мешал окну программы
pub fn audio(output: Option<String>, toggle_mic: bool) -> Value {
    thread::spawn(move || unsafe {
        CoInitializeEx(null_mut(), 0);
        if let Some(id) = output {
            let policy = create(&POLICY, &IPOLICY);
            if !policy.is_null() {
                let wid: Vec<u16> = id.encode_utf16().chain([0]).collect();
                for role in 0..3 { method::<unsafe extern "system" fn(Ptr, *const u16, u32) -> i32>(policy, 13)(policy, wid.as_ptr(), role); }
                release(policy);
            }
        }
        let all = create(&ENUMERATOR, &IENUMERATOR);
        if all.is_null() { return json!({}); }
        let mut devices = Vec::new();
        let mut list = null_mut();
        method::<unsafe extern "system" fn(Ptr, u32, u32, *mut Ptr) -> i32>(all, 3)(all, 0, 1, &mut list);
        let current = default_device(all, 0);
        let now = if current.is_null() { String::new() } else { id_of(current) };
        release(current);
        if !list.is_null() {
            let mut count = 0u32;
            method::<unsafe extern "system" fn(Ptr, *mut u32) -> i32>(list, 3)(list, &mut count);
            for i in 0..count {
                let mut device = null_mut();
                method::<unsafe extern "system" fn(Ptr, u32, *mut Ptr) -> i32>(list, 4)(list, i, &mut device);
                if device.is_null() { continue; }
                let id = id_of(device);
                devices.push(json!({ "id": id, "name": name_of(device), "on": id == now }));
                release(device);
            }
            release(list);
        }
        let muted = mic(all, toggle_mic);
        let level = volume(all, None);
        release(all);
        json!({ "devices": devices, "muted": muted, "volume": level })
    }).join().unwrap_or_else(|_| json!({}))
}

#[tauri::command(async)]
pub fn deck_state() -> Value { json!({ "monitors": monitors(), "audio": audio(None, false) }) }

#[tauri::command(async)]
pub fn deck_do(cmd: String, key: String, value: u32) {
    match cmd.as_str() {
        "media" => media(&key),
        "volume" => set_volume(value),
        "output" => { audio(Some(key), false); }
        "mic" => { audio(None, true); }
        "bright" => brightness(key.parse().unwrap_or(0), value),
        _ => {}
    }
}

// что сейчас играет в Windows (браузер, Spotify, плееры)
#[tauri::command(async)]
pub fn now_playing() -> Option<Value> {
    #[cfg(windows)]
    return (|| {
    use windows::Media::Control::{GlobalSystemMediaTransportControlsSessionManager as Manager, GlobalSystemMediaTransportControlsSessionPlaybackStatus as Status};
    let session = Manager::RequestAsync().ok()?.get().ok()?.GetCurrentSession().ok()?;
    let info = session.TryGetMediaPropertiesAsync().ok()?.get().ok()?;
    let playing = session.GetPlaybackInfo().ok()?.PlaybackStatus().ok()? == Status::Playing;
    Some(json!({ "title": info.Title().ok()?.to_string(), "artist": info.Artist().ok()?.to_string(), "playing": playing }))
    })();
    #[cfg(not(windows))]
    None
}
