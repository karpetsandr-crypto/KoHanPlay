use std::{fs, path::{Path, PathBuf}};

#[cfg(windows)]
fn reg(key: &str) -> Option<winreg::RegKey> {
    winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(key).ok()
}

pub fn root() -> Option<PathBuf> {
    #[cfg(windows)]
    return reg(r"Software\Valve\Steam")?.get_value::<String, _>("SteamPath").ok().map(PathBuf::from);
    #[cfg(not(windows))]
    None
}

pub fn running(_id: &str) -> bool {
    #[cfg(windows)]
    return reg(&format!(r"Software\Valve\Steam\Apps\{_id}"))
        .and_then(|k| k.get_value::<u32, _>("Running").ok()) == Some(1);
    #[cfg(not(windows))]
    false
}

// строки вида: "ключ"  "значение"
fn values(text: &str, key: &str) -> Vec<String> {
    text.lines()
        .filter_map(|l| {
            let p: Vec<&str> = l.split('"').collect();
            (p.len() >= 4 && p[1] == key).then(|| p[3].replace("\\\\", "\\"))
        })
        .collect()
}

pub fn games(root: &Path) -> Vec<(String, String)> {
    let vdf = fs::read_to_string(root.join("steamapps/libraryfolders.vdf")).unwrap_or_default();
    let mut libs: Vec<PathBuf> = values(&vdf, "path").into_iter().map(PathBuf::from).collect();
    libs.push(root.to_path_buf());
    let mut out = Vec::new();
    for lib in libs {
        for f in fs::read_dir(lib.join("steamapps")).into_iter().flatten().flatten() {
            let n = f.file_name().to_string_lossy().into_owned();
            if !(n.starts_with("appmanifest_") && n.ends_with(".acf")) { continue; }
            let t = fs::read_to_string(f.path()).unwrap_or_default();
            if let (Some(id), Some(name)) = (values(&t, "appid").pop(), values(&t, "name").pop()) {
                if id != "228980" { out.push((id, name)); }
            }
        }
    }
    out
}

pub fn dir(root: &Path, id: &str) -> Option<PathBuf> {
    let vdf = fs::read_to_string(root.join("steamapps/libraryfolders.vdf")).unwrap_or_default();
    let mut libs: Vec<PathBuf> = values(&vdf, "path").into_iter().map(PathBuf::from).collect();
    libs.push(root.to_path_buf());
    libs.iter().find_map(|l| {
        let t = fs::read_to_string(l.join(format!("steamapps/appmanifest_{id}.acf"))).ok()?;
        Some(l.join("steamapps/common").join(values(&t, "installdir").pop()?))
    })
}

fn find(dir: &Path, depth: u8) -> Option<PathBuf> {
    let direct = dir.join("library_600x900.jpg");
    if direct.is_file() { return Some(direct); }
    if depth == 0 { return None; }
    fs::read_dir(dir).ok()?.flatten().find_map(|e| find(&e.path(), depth - 1))
}

pub fn cover(root: &Path, id: &str) -> Option<PathBuf> {
    let cache = root.join("appcache/librarycache");
    let old = cache.join(format!("{id}_library_600x900.jpg"));
    if old.is_file() { Some(old) } else { find(&cache.join(id), 2) }
}
