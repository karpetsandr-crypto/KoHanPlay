use std::{fs, path::{Path, PathBuf}};

pub struct Found { pub kind: &'static str, pub target: String, pub name: String, pub dir: String }

fn biggest_exe(dir: &Path, depth: u8, best: &mut Option<(u64, PathBuf)>) {
    const SKIP: [&str; 8] = ["unins", "setup", "redist", "crash", "dxwebsetup", "dotnet", "install", "helper"];
    for e in fs::read_dir(dir).into_iter().flatten().flatten() {
        let p = e.path();
        let name = e.file_name().to_string_lossy().to_lowercase();
        if p.is_dir() {
            if depth > 0 && !name.contains("redist") { biggest_exe(&p, depth - 1, best); }
        } else if name.ends_with(".exe") && !SKIP.iter().any(|s| name.contains(s)) {
            let size = e.metadata().map(|m| m.len()).unwrap_or(0);
            if best.as_ref().map_or(true, |b| size > b.0) { *best = Some((size, p)); }
        }
    }
}

// каждая подпапка считается отдельной игрой, берётся самый большой .exe
pub fn folder(root: &Path) -> Vec<Found> {
    fs::read_dir(root).into_iter().flatten().flatten().filter(|e| e.path().is_dir()).filter_map(|e| {
        let mut best = None;
        biggest_exe(&e.path(), 3, &mut best);
        Some(Found { kind: "exe", target: best?.1.to_string_lossy().into(), name: clean_name(&e.file_name().to_string_lossy()), dir: e.path().to_string_lossy().into() })
    }).collect()
}

pub fn epic() -> Vec<Found> {
    let base = std::env::var("PROGRAMDATA").unwrap_or_default();
    let dir = Path::new(&base).join("Epic/EpicGamesLauncher/Data/Manifests");
    fs::read_dir(dir).into_iter().flatten().flatten().filter_map(|e| {
        let j: serde_json::Value = serde_json::from_str(&fs::read_to_string(e.path()).ok()?).ok()?;
        if j["LaunchExecutable"].as_str()?.is_empty() { return None; }
        Some(Found { kind: "epic", target: j["AppName"].as_str()?.into(), name: j["DisplayName"].as_str()?.into(), dir: j["InstallLocation"].as_str()?.into() })
    }).collect()
}

pub fn gog() -> Vec<Found> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\WOW6432Node\GOG.com\Games") {
            return k.enum_keys().flatten().filter_map(|id| {
                let g = k.open_subkey(id).ok()?;
                Some(Found { kind: "exe", target: g.get_value("exe").ok()?, name: g.get_value("gameName").ok()?, dir: g.get_value("path").ok()? })
            }).collect();
        }
    }
    Vec::new()
}

// Ubisoft Connect: установленные игры записаны в реестре, название берём из папки
pub fn ubisoft() -> Vec<Found> {
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        if let Ok(k) = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\WOW6432Node\Ubisoft\Launcher\Installs") {
            return k.enum_keys().flatten().filter_map(|id| {
                let dir: String = k.open_subkey(&id).ok()?.get_value("InstallDir").ok()?;
                let path = Path::new(dir.trim_end_matches(['/', '\\']));
                if !path.is_dir() { return None; }
                let folder = path.file_name()?.to_string_lossy().into_owned();
                let name = RegKey::predef(HKEY_LOCAL_MACHINE).open_subkey(format!(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\Uplay Install {id}"))
                    .and_then(|u| u.get_value::<String, _>("DisplayName")).unwrap_or(folder);
                Some(Found { kind: "ubisoft", target: id, name, dir })
            }).collect();
        }
    }
    Vec::new()
}

// название для сравнения: без издателя в начале, пометок издания и знаков
pub fn key(name: &str) -> String {
    let mut s = name.to_lowercase();
    for word in ["tom clancy's", "tom clancy’s", "sid meier's", "deluxe edition", "ultimate edition", "gold edition", "complete edition", "definitive edition", "reloaded edition"] {
        s = s.replace(word, " ");
    }
    s.chars().filter(|c| c.is_alphanumeric()).collect()
}

// «GhostReconBreakpoint» из имени папки превращается в отдельные слова
fn words(name: &str) -> String {
    let mut out = String::new();
    let mut small = false;
    for c in clean_name(name).chars() {
        if c.is_uppercase() && small { out.push(' '); }
        small = c.is_lowercase();
        if !"®™©".contains(c) { out.push(c); }
    }
    out
}

pub fn steam_id(name: &str) -> Option<u64> {
    let wanted = key(name);
    if wanted.is_empty() { return None; }
    let text = ureq::get("https://store.steampowered.com/api/storesearch/").query("term", &words(name)).query("cc", "us").query("l", "english")
        .timeout(std::time::Duration::from_secs(8)).call().ok()?.into_string().ok()?;
    let j: serde_json::Value = serde_json::from_str(&text).ok()?;
    let found: Vec<(u64, String)> = j["items"].as_array()?.iter().filter_map(|i| Some((i["id"].as_u64()?, key(i["name"].as_str()?)))).collect();
    // сначала точное совпадение, затем самое короткое название, содержащее искомое
    found.iter().find(|f| f.1 == wanted)
        .or_else(|| found.iter().filter(|f| wanted.len() > 6 && (f.1.contains(&wanted) || (f.1.len() > 6 && wanted.contains(&f.1)))).min_by_key(|f| f.1.len()))
        .map(|f| f.0)
}

// убирает из имени папки версии и пометки сборки
pub fn clean_name(raw: &str) -> String {
    let words: Vec<&str> = raw.split([' ', '_']).filter(|w| {
        let l = w.to_lowercase();
        let version = l.strip_prefix('v').is_some_and(|r| r.starts_with(|c: char| c.is_ascii_digit()));
        !(w.is_empty() || version || w.starts_with(['[', '(']) || matches!(l.as_str(), "repack" | "portable" | "x64" | "x86" | "win64"))
    }).collect();
    if words.is_empty() { raw.to_string() } else { words.join(" ") }
}

// обложка из Steam, только при точном совпадении названия
// варианты обложек (название, адрес): Steam и GOG, ключи не нужны
pub fn covers(name: &str) -> Vec<(String, String)> {
    let fetch = |url: &str, params: &[(&str, &str)]| -> Option<serde_json::Value> {
        let mut r = ureq::get(url).timeout(std::time::Duration::from_secs(8));
        for p in params { r = r.query(p.0, p.1); }
        serde_json::from_str(&r.call().ok()?.into_string().ok()?).ok()
    };
    // без подзаголовков и пометок издания поиск находит чаще
    let short = words(name).split([':', '(']).next().unwrap_or(name).replace("Reloaded Edition", "").trim().to_string();
    let mut out = Vec::new();
    if let Some(j) = fetch("https://store.steampowered.com/api/storesearch/", &[("term", &short), ("cc", "us"), ("l", "english")]) {
        for i in j["items"].as_array().into_iter().flatten().take(6) {
            if let (Some(id), Some(title)) = (i["id"].as_u64(), i["name"].as_str()) {
                out.push((title.to_string(), format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{id}/library_600x900.jpg")));
            }
        }
    }
    if let Some(j) = fetch("https://catalog.gog.com/v1/catalog", &[("query", &format!("like:{short}")), ("limit", "6")]) {
        for i in j["products"].as_array().into_iter().flatten() {
            if let (Some(title), Some(url)) = (i["title"].as_str(), i["coverVertical"].as_str()) { out.push((title.to_string(), url.to_string())); }
        }
    }
    out
}

pub fn download(url: &str) -> Option<Vec<u8>> {
    let mut out = Vec::new();
    let r = ureq::get(url).timeout(std::time::Duration::from_secs(8)).call().ok()?;
    std::io::Read::read_to_end(&mut r.into_reader(), &mut out).ok()?;
    Some(out)
}

// для автоматической обложки берём только похожее название
pub fn similar_cover(name: &str) -> Option<Vec<u8>> {
    let wanted = key(name);
    covers(name).into_iter().filter(|c| { let k = key(&c.0); wanted.len() > 6 && (k.contains(&wanted) || (k.len() > 6 && wanted.contains(&k))) })
        .find_map(|c| download(&c.1))
}

pub fn online_cover(name: &str) -> Option<Vec<u8>> {
    let id = steam_id(name)?;
    let mut out = Vec::new();
    let r = ureq::get(&format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{id}/library_600x900.jpg")).timeout(std::time::Duration::from_secs(8)).call().ok()?;
    std::io::Read::read_to_end(&mut r.into_reader(), &mut out).ok()?;
    Some(out)
}

// похоже ли на игру: файлы движка или Steam рядом, либо очень крупная папка с ресурсами
pub fn likely(dir: &Path, depth: u8) -> bool {
    fs::read_dir(dir).into_iter().flatten().flatten().any(|e| {
        let n = e.file_name().to_string_lossy().to_lowercase();
        let marker = matches!(n.as_str(), "unityplayer.dll" | "steam_api.dll" | "steam_api64.dll" | "steam_emu.ini" | "galaxy64.dll" | "engine" | "binkw64.dll" | "bink2w64.dll")
            || [".pak", ".vpk", ".forge", ".rpf", ".ucas", ".bk2"].iter().any(|x| n.ends_with(x));
        marker || (depth > 0 && e.path().is_dir() && likely(&e.path(), depth - 1))
    })
}

#[cfg(windows)]
fn installed(kind: &'static str, name: String, dir: String) -> Option<Found> {
    let mut best = None;
    biggest_exe(Path::new(&dir), 3, &mut best);
    Some(Found { kind, target: best?.1.to_string_lossy().into(), name, dir })
}

// EA app и Battle.net: папки игр берём из реестра
pub fn others() -> Vec<Found> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        use winreg::{enums::HKEY_LOCAL_MACHINE, RegKey};
        let root = RegKey::predef(HKEY_LOCAL_MACHINE);
        if let Ok(k) = root.open_subkey(r"SOFTWARE\WOW6432Node\EA Games") {
            out.extend(k.enum_keys().flatten().filter_map(|name| {
                let dir: String = k.open_subkey(&name).ok()?.get_value("Install Dir").ok()?;
                installed("ea", name, dir)
            }));
        }
        if let Ok(k) = root.open_subkey(r"SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall") {
            out.extend(k.enum_keys().flatten().filter_map(|id| {
                let g = k.open_subkey(id).ok()?;
                let uninstall: String = g.get_value("UninstallString").ok()?;
                let name: String = g.get_value("DisplayName").ok()?;
                if !uninstall.contains("Battle.net") || name == "Battle.net" { return None; }
                installed("battlenet", name, g.get_value("InstallLocation").ok()?)
            }));
        }
    }
    out
}
