// Полное сканирование: Steam + Epic + GOG + твои папки

const path = require('path');
const scanners = require('./scanners');

function defaultSteamRoots(env) {
  const roots = [];
  for (const base of [env['ProgramFiles(x86)'], env.ProgramFiles, 'C:\\Program Files (x86)', 'C:\\Program Files']) {
    if (base) roots.push(path.join(base, 'Steam'));
  }
  return roots;
}

// deps: { store, win: { readSteamRoots, readGogGames }, env, platform }
async function runFullScan(deps) {
  const { store, win, env, platform } = deps;
  const found = [];
  const scanned = new Set();
  const errors = [];

  if (platform === 'win32') {
    // Steam
    try {
      const regRoots = await win.readSteamRoots();
      found.push(...scanners.scanSteam([...regRoots, ...defaultSteamRoots(env)]));
      scanned.add('steam');
    } catch (e) {
      errors.push('Steam: ' + e.message);
    }

    // Epic
    try {
      const pd = env.ProgramData || 'C:\\ProgramData';
      found.push(...scanners.scanEpic(path.join(pd, 'Epic', 'EpicGamesLauncher', 'Data', 'Manifests')));
      scanned.add('epic');
    } catch (e) {
      errors.push('Epic: ' + e.message);
    }

    // GOG
    try {
      found.push(...scanners.scanGog(await win.readGogGames()));
      scanned.add('gog');
    } catch (e) {
      errors.push('GOG: ' + e.message);
    }
  }

  // Папки пользователя (не трогаем то, что уже найдено родными сканерами)
  try {
    const folders = store.getFolders();
    const known = found.map((g) => g.installDir);
    const manualDirs = store.listGames().filter((g) => g.source === 'manual').map((g) => g.installDir);
    found.push(...scanners.scanFolders(folders, [...known, ...manualDirs]));
    scanned.add('folder');
  } catch (e) {
    errors.push('Папки: ' + e.message);
  }

  const result = store.mergeScanned(found, scanned);
  return { ...result, total: found.length, errors };
}

module.exports = { runFullScan, defaultSteamRoots };
