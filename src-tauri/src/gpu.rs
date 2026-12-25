// Видеокарта без NVML (AMD, Intel): название из реестра, нагрузка из счётчиков Windows
#[cfg(windows)]
mod win {
    use serde::Deserialize;
    use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
    use wmi::{COMLibrary, WMIConnection};

    // (название, объём видеопамяти): берём адаптер с наибольшей памятью
    pub fn adapter() -> Option<(String, u64)> {
        let class = RegKey::predef(HKEY_LOCAL_MACHINE)
            .open_subkey(r"SYSTEM\CurrentControlSet\Control\Class\{4d36e968-e325-11ce-bfc1-08002be10318}").ok()?;
        (0..16).filter_map(|i| {
            let k = class.open_subkey(format!("{i:04}")).ok()?;
            let name: String = k.get_value("DriverDesc").ok()?;
            Some((name, k.get_value::<u64, _>("HardwareInformation.qwMemorySize").unwrap_or(0)))
        }).max_by_key(|a| a.1)
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Engine { name: String, utilization_percentage: u64 }

    #[derive(Deserialize)]
    #[serde(rename_all = "PascalCase")]
    struct Memory { dedicated_usage: u64 }

    fn query() -> Option<(Option<u32>, Option<u64>)> {
        let con = WMIConnection::new(COMLibrary::new().ok()?).ok()?;
        let load = con.raw_query::<Engine>("SELECT Name, UtilizationPercentage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUEngine").ok()
            .map(|v| v.iter().filter(|e| e.name.ends_with("engtype_3D")).map(|e| e.utilization_percentage).sum::<u64>().min(100) as u32);
        let used = con.raw_query::<Memory>("SELECT DedicatedUsage FROM Win32_PerfFormattedData_GPUPerformanceCounters_GPUAdapterMemory").ok()
            .and_then(|v| v.iter().map(|m| m.dedicated_usage).max());
        Some((load, used))
    }

    // отдельный поток, чтобы COM не конфликтовал с окном программы
    pub fn usage(total: u64) -> (Option<u32>, Option<u32>) {
        let (load, used) = std::thread::spawn(query).join().ok().flatten().unwrap_or((None, None));
        (load, used.filter(|_| total > 0).map(|u| (u.saturating_mul(100) / total).min(100) as u32))
    }
}

#[cfg(windows)]
pub use win::{adapter, usage};

#[cfg(not(windows))]
pub fn adapter() -> Option<(String, u64)> { None }
#[cfg(not(windows))]
pub fn usage(_: u64) -> (Option<u32>, Option<u32>) { (None, None) }
