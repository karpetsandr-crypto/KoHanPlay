// страница игры: описание из Steam, папка и сохранения
use crate::{err, exec, game_dir, pc, sources, steam, App, R};
use std::{fs, io::{Read, Write}, path::{Path, PathBuf}};
use serde_json::{json, Value};
use tauri::{AppHandle, Manager, State};

fn row(app: &App, id: i64) -> R<(String, String, String, String)> {
    app.db.lock().map_err(err)?.query_row("SELECT kind,target,name,savedir FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?))).map_err(err)
}

fn get(url: &str) -> Option<String> {
    ureq::get(url).timeout(std::time::Duration::from_secs(30)).call().ok()?.into_string().ok()
}

#[tauri::command(async)]
pub fn details(handle: AppHandle, app: State<App>, id: i64) -> R<Value> {
    let (kind, target, name, _) = row(&app, id)?;
    let dir = handle.path().app_data_dir().map_err(err)?.join("details");
    let key: String = name.chars().filter(|c| c.is_alphanumeric()).collect();
    let file = dir.join(format!("{id}-{key}-3.json"));
    if let Ok(v) = fs::read_to_string(&file).map_err(err).and_then(|t| serde_json::from_str::<Value>(&t).map_err(err)) { return Ok(v); }
    let appid = if kind == "steam" { Some(target) } else { sources::steam_id(&name).map(|i| i.to_string()) };
    let Some(appid) = appid else { return Ok(Value::Null) };
    let text = get(&format!("https://store.steampowered.com/api/appdetails?appids={appid}&l=russian")).ok_or("Нет связи со Steam")?;
    let all: Value = serde_json::from_str(&text).map_err(err)?;
    let d = &all[&appid]["data"];
    if d.is_null() { return Ok(Value::Null); }
    let list = |k: &str, f: &str| d[k].as_array().map(|a| a.iter().take(8).map(|x| x[f].clone()).collect::<Vec<_>>()).unwrap_or_default();
    let out = json!({ "text": d["short_description"], "genres": list("genres", "description"), "date": d["release_date"]["date"],
        "shots": list("screenshots", "path_full"), "back": d["header_image"], "hero": format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/library_hero.jpg"),
        "min": d["pc_requirements"]["minimum"], "rec": d["pc_requirements"]["recommended"] });
    fs::create_dir_all(&dir).map_err(err)?;
    fs::write(file, out.to_string()).map_err(err)?;
    Ok(out)
}

#[tauri::command]
pub fn open_folder(app: State<App>, id: i64) -> R<()> {
    let dir = game_dir(&app, id)?;
    if !Path::new(&dir).is_dir() { return Err("Папка игры не найдена".into()); }
    std::process::Command::new("explorer").arg(dir.replace('/', "\\")).spawn().map(|_| ()).map_err(err)
}

// корни, которые на каждом ПК свои: в архиве вместо пути пишется имя корня
fn roots(game: &str) -> Vec<(&'static str, PathBuf)> {
    let env = |k: &str| std::env::var(k).unwrap_or_default();
    let home = PathBuf::from(env("USERPROFILE"));
    #[allow(unused_mut)]
    let mut documents = home.join("Documents");
    #[cfg(windows)]
    if let Ok(k) = winreg::RegKey::predef(winreg::enums::HKEY_CURRENT_USER).open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Explorer\Shell Folders") {
        if let Ok(v) = k.get_value::<String, _>("Personal") { documents = v.into(); }
    }
    let mut out = vec![("GAME", PathBuf::from(game)), ("STEAM", steam::root().unwrap_or_default()), ("UBISOFT", ubisoft_root().unwrap_or_default()), ("DOCUMENTS", documents), ("LOCALLOW", home.join("AppData").join("LocalLow")),
        ("LOCALAPPDATA", env("LOCALAPPDATA").into()), ("APPDATA", env("APPDATA").into()), ("PROGRAMDATA", env("PROGRAMDATA").into()),
        ("PUBLIC", env("PUBLIC").into()), ("USERPROFILE", home)];
    out.retain(|r| !r.1.as_os_str().is_empty());
    out
}

fn expand(path: PathBuf, parts: &[&str], out: &mut Vec<PathBuf>) {
    let Some((first, rest)) = parts.split_first() else { if path.exists() { out.push(path) } return };
    if !first.contains('*') { return expand(path.join(first), rest, out); }
    let (start, end) = first.split_once('*').unwrap_or(("", ""));
    for e in fs::read_dir(&path).into_iter().flatten().flatten() {
        let n = e.file_name().to_string_lossy().to_lowercase();
        if n.starts_with(&start.to_lowercase()) && n.ends_with(&end.trim_end_matches('*').to_lowercase()) { expand(e.path(), rest, out); }
    }
}

// пути сохранений из открытой базы Ludusavi (собрана по PCGamingWiki)
fn known(handle: &AppHandle, name: &str, appid: Option<&str>, game: &str) -> R<Vec<PathBuf>> {
    let file = handle.path().app_data_dir().map_err(err)?.join("saves-manifest.yaml");
    if !file.is_file() {
        // база больше 10 МБ, поэтому пишем в файл потоком; недокачанная не остаётся
        let reply = ureq::get("https://raw.githubusercontent.com/mtkennerly/ludusavi-manifest/master/data/manifest.yaml").call().map_err(|e| format!("Не удалось скачать базу сохранений: {e}"))?;
        fs::create_dir_all(file.parent().ok_or("Нет папки данных")?).map_err(err)?;
        let part = file.with_extension("part");
        std::io::copy(&mut reply.into_reader(), &mut fs::File::create(&part).map_err(err)?).map_err(err)?;
        fs::rename(part, &file).map_err(err)?;
    }
    let text = fs::read_to_string(file).map_err(err)?;
    let clean = |s: &str| s.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let wanted = clean(name);
    let id_line = appid.map(|i| format!("\n    id: {i}\n"));
    let mut blocks = Vec::new();
    let mut start = 0;
    for (i, _) in text.match_indices('\n') {
        if text[i + 1..].chars().next().is_some_and(|c| c != ' ') { blocks.push(&text[start..=i]); start = i + 1; }
    }
    blocks.push(&text[start..]);
    let block = blocks.iter().find(|b| clean(b.lines().next().unwrap_or("")) == wanted)
        .or_else(|| id_line.as_ref().and_then(|l| blocks.iter().find(|b| b.contains("\n  steam:") && b.contains(l.as_str()))));
    let Some(block) = block else { return Ok(Vec::new()) };
    let mut paths = Vec::new();
    let (mut current, mut in_files) = (None::<String>, false);
    for line in block.lines().skip(1) {
        let indent = line.len() - line.trim_start().len();
        let t = line.trim();
        if indent == 2 { in_files = t == "files:"; current = None; }
        else if in_files && indent == 4 { current = Some(t.trim_end_matches(':').trim_matches(['"', '\'']).to_string()); }
        else if in_files && t == "- save" { paths.extend(current.take()); }
    }
    let roots = roots(game);
    let root = |k: &str| roots.iter().find(|r| r.0 == k).map(|r| r.1.to_string_lossy().replace('\\', "/"));
    let mut out = Vec::new();
    for p in paths {
        let mut p = p.replace("<storeUserId>", "*").replace("<osUserName>", &std::env::var("USERNAME").unwrap_or_default());
        for (tag, key) in [("<winAppData>", "APPDATA"), ("<winLocalAppData>", "LOCALAPPDATA"), ("<winLocalAppDataLow>", "LOCALLOW"), ("<winDocuments>", "DOCUMENTS"),
            ("<winPublic>", "PUBLIC"), ("<winProgramData>", "PROGRAMDATA"), ("<home>", "USERPROFILE"), ("<base>", "GAME")] {
            if let Some(r) = root(key) { p = p.replace(tag, &r); }
        }
        // <root> это папка лаунчера: Steam или Ubisoft Connect
        let launchers: Vec<PathBuf> = [steam::root(), ubisoft_root()].into_iter().flatten().collect();
        let variants = if p.contains("<root>") { launchers.iter().map(|r| p.replace("<root>", &r.to_string_lossy())).collect() } else { vec![p] };
        for p in variants {
            if p.contains('<') { continue; }
            let parts: Vec<&str> = p.split(['/', '\\']).filter(|x| !x.is_empty()).collect();
            if parts.len() > 2 { expand(PathBuf::from(format!("{}\\", parts[0])), &parts[1..], &mut out); }
        }
    }
    Ok(out)
}

fn ubisoft_root() -> Option<PathBuf> {
    #[cfg(windows)]
    return winreg::RegKey::predef(winreg::enums::HKEY_LOCAL_MACHINE).open_subkey(r"SOFTWARE\WOW6432Node\Ubisoft\Launcher").ok()?
        .get_value::<String, _>("InstallDir").ok().map(PathBuf::from);
    #[cfg(not(windows))]
    None
}

fn walk(path: &Path, out: &mut Vec<PathBuf>) {
    if path.is_file() { return out.push(path.into()); }
    for e in fs::read_dir(path).into_iter().flatten().flatten() {
        if e.file_type().is_ok_and(|t| !t.is_symlink()) { walk(&e.path(), out); }
    }
}

// (папка игры, выбранная вручную папка, найденные места)
fn locate(handle: &AppHandle, app: &App, id: i64) -> R<(String, String, Vec<PathBuf>)> {
    let (kind, target, name, manual) = row(app, id)?;
    let game = game_dir(app, id).unwrap_or_default();
    let found = if manual.is_empty() { known(handle, &name, (kind == "steam").then_some(target.as_str()), &game)? } else { vec![PathBuf::from(&manual)] };
    Ok((game, manual, found))
}

#[tauri::command(async)]
pub fn save_places(handle: AppHandle, app: State<App>, id: i64) -> R<Vec<String>> {
    Ok(locate(&handle, &app, id)?.2.iter().map(|p| p.to_string_lossy().into()).collect())
}

#[tauri::command]
pub fn set_save_dir(app: State<App>, id: i64, path: String) -> R<()> {
    exec(&app, "UPDATE games SET savedir=?2 WHERE id=?1", rusqlite::params![id, path]).map(|_| ())
}

fn pack(game: &str, manual: &str, places: &[PathBuf], to: &Path) -> R<usize> {
    let mut files = Vec::new();
    for p in places { walk(p, &mut files); }
    if files.is_empty() { return Err("Сохранения не найдены. Укажите папку вручную".into()); }
    let roots = roots(game);
    // сначала проверяем все пути, чтобы не получить неполный архив
    let mut entries = Vec::new();
    for f in &files {
        let entry = if !manual.is_empty() { f.strip_prefix(manual).ok().map(|r| ("SAVE", r)) }
            else { roots.iter().find_map(|(k, root)| f.strip_prefix(root).ok().map(|r| (*k, r))) };
        let Some((key, rest)) = entry else { return Err(format!("Не могу добавить в архив: {}. Укажите папку сохранений вручную", f.display())) };
        entries.push((f, key, rest));
    }
    let mut zip = zip::ZipWriter::new(fs::File::create(to).map_err(err)?);
    let mut count = 0;
    for (f, key, rest) in entries {
        zip.start_file(format!("{key}/{}", rest.to_string_lossy().replace('\\', "/")), zip::write::SimpleFileOptions::default()).map_err(err)?;
        let mut data = Vec::new();
        fs::File::open(f).map_err(err)?.read_to_end(&mut data).map_err(err)?;
        zip.write_all(&data).map_err(err)?;
        count += 1;
    }
    zip.finish().map_err(err)?;
    Ok(count)
}

#[tauri::command(async)]
pub fn saves_export(handle: AppHandle, app: State<App>, id: i64, path: String) -> R<usize> {
    let (game, manual, places) = locate(&handle, &app, id)?;
    pack(&game, &manual, &places, Path::new(&path))
}

#[tauri::command(async)]
pub fn saves_import(handle: AppHandle, app: State<App>, id: i64, path: String) -> R<usize> {
    let (game, manual, places) = locate(&handle, &app, id)?;
    // копия текущих сохранений перед заменой
    keep_copy(&handle, &app, id, &game, &manual, &places).map_err(|e| format!("Импорт отменён, не удалось сделать копию: {e}"))?;
    let roots = roots(&game);
    let mut zip = zip::ZipArchive::new(fs::File::open(path).map_err(err)?).map_err(err)?;
    let mut count = 0;
    for i in 0..zip.len() {
        let mut file = zip.by_index(i).map_err(err)?;
        // enclosed_name отсекает пути, выходящие за пределы папки
        let Some(name) = file.enclosed_name() else { continue };
        let mut parts = name.components();
        let Some(key) = parts.next().map(|c| c.as_os_str().to_string_lossy().into_owned()) else { continue };
        let base = if key == "SAVE" { (!manual.is_empty()).then(|| PathBuf::from(&manual)) }
            else { roots.iter().find(|r| r.0 == key).map(|r| r.1.clone()) };
        let Some(base) = base else { continue };
        let target = base.join(parts.as_path());
        if file.is_dir() { continue; }
        if let Some(parent) = target.parent() { fs::create_dir_all(parent).map_err(err)?; }
        std::io::copy(&mut file, &mut fs::File::create(target).map_err(err)?).map_err(err)?;
        count += 1;
    }
    if count == 0 { return Err("В архиве нет подходящих файлов. Для вручную выбранной папки укажите её сначала".into()); }
    Ok(count)
}

#[tauri::command(async)]
pub fn cover_search(name: String) -> Vec<(String, String)> {
    sources::covers(&name)
}

#[tauri::command(async)]
pub fn cover_pick(handle: AppHandle, app: State<App>, id: i64, url: String) -> R<()> {
    let bytes = sources::download(&url).ok_or("Эта картинка недоступна, выберите другую")?;
    let dir = handle.path().app_data_dir().map_err(err)?.join("covers");
    fs::create_dir_all(&dir).map_err(err)?;
    let file = dir.join(format!("{id}-picked.jpg"));
    fs::write(&file, bytes).map_err(err)?;
    exec(&app, "UPDATE games SET cover=?2 WHERE id=?1", rusqlite::params![id, file.to_string_lossy()]).map(|_| ())
}

// копии привязаны к самой игре, а не к номеру: номер после удаления может достаться другой
fn copies_dir(handle: &AppHandle, app: &App, id: i64) -> R<PathBuf> {
    let (kind, target): (String, String) = app.db.lock().map_err(err)?.query_row("SELECT kind,target FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?))).map_err(err)?;
    let key = format!("{kind}|{target}").bytes().fold(0xcbf29ce484222325u64, |h, b| (h ^ b as u64).wrapping_mul(0x100000001b3));
    Ok(handle.path().app_data_dir().map_err(err)?.join("save-backups").join(format!("{key:016x}")))
}

fn copies(dir: &Path) -> Vec<u64> {
    let mut out: Vec<u64> = fs::read_dir(dir).into_iter().flatten().flatten()
        .filter_map(|e| e.file_name().to_string_lossy().strip_suffix(".zip")?.parse().ok()).collect();
    out.sort_unstable_by(|a, b| b.cmp(a));
    out
}

fn keep_copy(handle: &AppHandle, app: &App, id: i64, game: &str, manual: &str, places: &[PathBuf]) -> R<()> {
    let mut current = Vec::new();
    for p in places { walk(p, &mut current); }
    if current.is_empty() { return Ok(()); }
    let dir = copies_dir(handle, app, id)?;
    fs::create_dir_all(&dir).map_err(err)?;
    let time = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_err(err)?.as_secs();
    pack(game, manual, places, &dir.join(format!("{time}.zip")))?;
    Ok(())
}

// копия после выхода из игры, остаются пять последних
pub fn backup(handle: &AppHandle, app: &App, id: i64) {
    let on = app.db.lock().ok().and_then(|db| db.query_row("SELECT autosave FROM games WHERE id=?1", [id], |r| r.get::<_, bool>(0)).ok());
    if on != Some(true) { return; }
    let Ok((game, manual, places)) = locate(handle, app, id) else { return };
    if keep_copy(handle, app, id, &game, &manual, &places).is_err() { return; }
    let Ok(dir) = copies_dir(handle, app, id) else { return };
    for old in copies(&dir).into_iter().skip(5) { let _ = fs::remove_file(dir.join(format!("{old}.zip"))); }
}

#[tauri::command]
pub fn save_copies(handle: AppHandle, app: State<App>, id: i64) -> R<Vec<u64>> {
    Ok(copies(&copies_dir(&handle, &app, id)?))
}

#[tauri::command(async)]
pub fn save_restore(handle: AppHandle, app: State<App>, id: i64, time: u64) -> R<usize> {
    let path = copies_dir(&handle, &app, id)?.join(format!("{time}.zip")).to_string_lossy().into_owned();
    saves_import(handle, app, id, path)
}

// профиль запуска: автокопия, оверлей, игровой режим ("" общий, "off" выключен, иначе свой список)
#[tauri::command]
pub fn profile(app: State<App>, id: i64) -> R<(bool, bool, String)> {
    app.db.lock().map_err(err)?.query_row("SELECT autosave,overlay,boost FROM games WHERE id=?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))).map_err(err)
}

#[tauri::command]
pub fn set_profile(app: State<App>, id: i64, autosave: bool, overlay: bool, boost: String) -> R<()> {
    exec(&app, "UPDATE games SET autosave=?2,overlay=?3,boost=?4 WHERE id=?1", rusqlite::params![id, autosave, overlay, boost]).map(|_| ())
}

pub fn launch_profile(app: &App, id: i64) -> (bool, pc::Boost) {
    let (overlay, boost) = app.db.lock().ok()
        .and_then(|db| db.query_row("SELECT overlay,boost FROM games WHERE id=?1", [id], |r| Ok((r.get::<_, bool>(0)?, r.get::<_, String>(1)?))).ok())
        .unwrap_or_default();
    let boost = match boost.as_str() {
        "" => pc::load_boost(app),
        "off" => pc::Boost::default(),
        own => serde_json::from_str(own).unwrap_or_default(),
    };
    (overlay, boost)
}
