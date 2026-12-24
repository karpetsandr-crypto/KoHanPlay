// Сканеры игр: Steam, Epic, GOG и обычные папки (пиратки, Battle.net, EA и т.д.)
// Здесь нет зависимостей от Electron и Windows, поэтому всё можно проверять тестами.

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { parseVdf } = require('./vdf');

// ---------- Вспомогательное ----------

function normKey(p) {
  return String(p || '')
    .replace(/\\/g, '/')
    .replace(/\/+$/, '')
    .toLowerCase();
}

function overlaps(a, b) {
  const x = normKey(a);
  const y = normKey(b);
  if (!x || !y) return false;
  return x === y || x.startsWith(y + '/') || y.startsWith(x + '/');
}

function shortHash(s) {
  return crypto.createHash('sha1').update(normKey(s)).digest('hex').slice(0, 12);
}

function isDir(p) {
  try {
    return fs.statSync(p).isDirectory();
  } catch {
    return false;
  }
}

function safeReaddir(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
}

function readText(file) {
  try {
    return fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    return null;
  }
}

// ---------- Steam ----------

const STEAM_SKIP_IDS = new Set(['228980']); // Steamworks Common Redistributables
const STEAM_SKIP_NAMES = /^(Steamworks Common Redistributables|Proton\b|Steam Linux Runtime|Steam Controller Configs)/i;

function findSteamLibraries(roots) {
  const libs = [];
  const seen = new Set();
  const add = (p) => {
    if (!p) return;
    const key = normKey(p);
    if (seen.has(key) || !isDir(p)) return;
    seen.add(key);
    libs.push(path.normalize(p));
  };

  for (const root of roots || []) {
    if (!root || !isDir(root)) continue;
    add(root);
    for (const rel of ['steamapps/libraryfolders.vdf', 'config/libraryfolders.vdf']) {
      const text = readText(path.join(root, rel));
      if (!text) continue;
      let vdf;
      try {
        vdf = parseVdf(text);
      } catch {
        continue;
      }
      const lf = vdf.libraryfolders || vdf.LibraryFolders || {};
      for (const [k, v] of Object.entries(lf)) {
        if (!/^\d+$/.test(k)) continue;
        add(typeof v === 'string' ? v : v && v.path);
      }
    }
  }
  return libs;
}

function scanSteam(roots) {
  const games = [];
  const seenIds = new Set();
  for (const lib of findSteamLibraries(roots)) {
    const steamapps = path.join(lib, 'steamapps');
    for (const e of safeReaddir(steamapps)) {
      const m = /^appmanifest_(\d+)\.acf$/i.exec(e.name);
      if (!m || !e.isFile()) continue;
      const text = readText(path.join(steamapps, e.name));
      if (!text) continue;
      let state;
      try {
        state = parseVdf(text).AppState;
      } catch {
        continue;
      }
      if (!state) continue;
      const appid = String(state.appid || m[1]);
      const name = state.name;
      if (!name || !state.installdir) continue;
      if (STEAM_SKIP_IDS.has(appid) || STEAM_SKIP_NAMES.test(name)) continue;
      // StateFlags: бит 4 = полностью установлено
      if ((parseInt(state.StateFlags || '0', 10) & 4) !== 4) continue;
      const installDir = path.join(steamapps, 'common', state.installdir);
      if (!isDir(installDir) || seenIds.has(appid)) continue;
      seenIds.add(appid);
      games.push({
        source: 'steam',
        sourceId: appid,
        name,
        installDir,
        exePath: null,
        launch: { type: 'steam', uri: `steam://rungameid/${appid}` },
        coverUrl: `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/library_600x900.jpg`,
        coverFallback: `https://cdn.akamai.steamstatic.com/steam/apps/${appid}/header.jpg`,
      });
    }
  }
  return games;
}

// ---------- Epic Games ----------

function scanEpic(manifestsDir) {
  const games = [];
  for (const e of safeReaddir(manifestsDir)) {
    if (!e.isFile() || !e.name.toLowerCase().endsWith('.item')) continue;
    const text = readText(path.join(manifestsDir, e.name));
    if (!text) continue;
    let m;
    try {
      m = JSON.parse(text);
    } catch {
      continue;
    }
    if (!m.DisplayName || !m.InstallLocation) continue;
    if (m.bIsIncompleteInstall) continue;
    const cats = Array.isArray(m.AppCategories) ? m.AppCategories : [];
    if (cats.length && !cats.includes('games')) continue; // DLC, движок и т.п.
    if (m.MainGameAppName && m.AppName && m.MainGameAppName !== m.AppName) continue;
    if (!isDir(m.InstallLocation)) continue;

    const exePath = m.LaunchExecutable ? path.join(m.InstallLocation, m.LaunchExecutable) : null;
    const canUri = m.CatalogNamespace && m.CatalogItemId && m.AppName;
    const uri = canUri
      ? `com.epicgames.launcher://apps/${encodeURIComponent(m.CatalogNamespace)}%3A${encodeURIComponent(
          m.CatalogItemId
        )}%3A${encodeURIComponent(m.AppName)}?action=launch&silent=true`
      : null;

    games.push({
      source: 'epic',
      sourceId: m.AppName || m.CatalogItemId || shortHash(m.InstallLocation),
      name: m.DisplayName,
      installDir: m.InstallLocation,
      exePath,
      launch: { type: uri ? 'epic' : 'exe', uri },
    });
  }
  return games;
}

// ---------- GOG Galaxy (данные из реестра приходят снаружи) ----------

function scanGog(entries) {
  const games = [];
  const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
  for (const g of list) {
    if (!g || !g.gameName || !g.path) continue;
    if (!isDir(g.path)) continue;
    const exePath = g.exe || g.launchCommand || null;
    games.push({
      source: 'gog',
      sourceId: String(g.gameID || shortHash(g.path)),
      name: g.gameName,
      installDir: g.path,
      exePath,
      launch: { type: 'exe', workingDir: g.workingDir || null },
    });
  }
  return games;
}

// ---------- Обычные папки (пиратки и любые другие лаунчеры) ----------

const JUNK_PARTS = [
  'unins', 'uninst', 'setup', 'install', 'vcredist', 'vc_redist', 'dxsetup', 'dxwebsetup', 'directx',
  'dotnet', 'ndp4', 'oalinst', 'physx', 'redist', 'crashhandler', 'crashreport', 'crashpad',
  'crash_report', 'unitycrashhandler', 'helper', 'updater', 'easyanticheat', 'eac_', 'beclient',
  'battleye', 'notification_helper', 'cefsubprocess', 'webhelper', 'sendrpt', 'cleanup', '7z', 'winrar',
];
const LAUNCHER_LIKE = /(launcher|config|settings|editor|benchmark|tool|server|dedicated|patch|crack)/i;
const SKIP_DIRS = /^(engine|_commonredist|redist|redistributables?|directx|vcredist|__installer|prerequisites|support|tools|mono|monobleedingedge|crashpad|dotnet|\.git|node_modules)$/i;

function normName(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[^a-z0-9а-яёіїє]/gi, '');
}

function isJunkExe(baseName) {
  const b = baseName.toLowerCase();
  return JUNK_PARTS.some((j) => b.includes(j));
}

function findExes(dir, maxDepth) {
  const out = [];
  (function walk(d, depth) {
    for (const e of safeReaddir(d)) {
      const full = path.join(d, e.name);
      if (e.isDirectory()) {
        if (depth < maxDepth && !SKIP_DIRS.test(e.name)) walk(full, depth + 1);
      } else if (e.isFile() && /\.exe$/i.test(e.name)) {
        let size = 0;
        try {
          size = fs.statSync(full).size;
        } catch {
          /* ignore */
        }
        out.push({ full, name: e.name, size, depth });
      }
    }
  })(dir, 0);
  return out;
}

function pickMainExe(folderName, exes) {
  const folderNorm = normName(folderName);
  let best = null;
  let bestScore = -Infinity;
  for (const ex of exes) {
    const base = ex.name.replace(/\.exe$/i, '');
    if (isJunkExe(base)) continue;
    let score = Math.min(ex.size / 1048576, 300);
    const bn = normName(base);
    if (folderNorm.length >= 3 && bn.length >= 3 && (bn.includes(folderNorm) || folderNorm.includes(bn))) {
      score += 400;
    }
    if (/shipping/i.test(base)) score += 60;
    if (LAUNCHER_LIKE.test(base)) score -= 250;
    score -= ex.depth * 40;
    if (score > bestScore) {
      bestScore = score;
      best = ex;
    }
  }
  return best;
}

function cleanFolderName(name) {
  return String(name).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
}

// Каждая подпапка внутри указанной папки считается отдельной игрой.
function scanFolders(folders, excludeDirs = []) {
  const games = [];
  for (const root of folders || []) {
    for (const e of safeReaddir(root)) {
      if (!e.isDirectory()) continue;
      const dir = path.join(root, e.name);
      if (excludeDirs.some((x) => overlaps(dir, x))) continue;
      const main = pickMainExe(e.name, findExes(dir, 3));
      if (!main) continue;
      games.push({
        source: 'folder',
        sourceId: shortHash(dir),
        name: cleanFolderName(e.name),
        installDir: dir,
        exePath: main.full,
        launch: { type: 'exe' },
      });
    }
  }
  return games;
}

module.exports = {
  normKey,
  overlaps,
  shortHash,
  findSteamLibraries,
  scanSteam,
  scanEpic,
  scanGog,
  scanFolders,
  findExes,
  pickMainExe,
  cleanFolderName,
};
