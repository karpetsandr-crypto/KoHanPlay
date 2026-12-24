// Хранилище: один JSON-файл в папке данных приложения.
// (SQLite для тысяч игр не нужен, а JSON не требует нативных модулей и ломается реже.)

const fs = require('fs');
const path = require('path');
const { normKey, shortHash } = require('./scanners');

const PRIORITIES = ['idle', 'belownormal', 'normal', 'abovenormal', 'high'];

function defaultProfile() {
  return { args: '', env: '', admin: false, priority: 'normal', affinity: [], cwd: '' };
}

function sanitizeProfile(p) {
  const d = defaultProfile();
  if (!p || typeof p !== 'object') return d;
  const affinity = Array.isArray(p.affinity)
    ? [...new Set(p.affinity.map((n) => parseInt(n, 10)).filter((n) => Number.isInteger(n) && n >= 0 && n < 64))].sort(
        (a, b) => a - b
      )
    : [];
  return {
    args: typeof p.args === 'string' ? p.args.slice(0, 2000) : d.args,
    env: typeof p.env === 'string' ? p.env.slice(0, 5000) : d.env,
    admin: !!p.admin,
    priority: PRIORITIES.includes(p.priority) ? p.priority : d.priority,
    affinity,
    cwd: typeof p.cwd === 'string' ? p.cwd.slice(0, 500) : d.cwd,
  };
}

class Store {
  constructor(file) {
    this.file = file;
    this.data = { version: 1, settings: { folders: [] }, games: {} };
    this.timer = null;
    this.load();
  }

  load() {
    let raw;
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') {
        try {
          fs.copyFileSync(this.file, this.file + '.broken');
        } catch {
          /* ignore */
        }
      }
      return;
    }
    if (raw && typeof raw === 'object') {
      const folders = raw.settings && Array.isArray(raw.settings.folders) ? raw.settings.folders.filter((f) => typeof f === 'string') : [];
      this.data = {
        version: 1,
        settings: { folders },
        games: raw.games && typeof raw.games === 'object' ? raw.games : {},
      };
    }
  }

  save() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 300);
  }

  flush() {
    clearTimeout(this.timer);
    this.timer = null;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = this.file + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (e) {
      console.error('Не удалось сохранить данные:', e.message);
    }
  }

  listGames() {
    return Object.values(this.data.games);
  }

  getGame(id) {
    return this.data.games[id] || null;
  }

  newGame(base) {
    return {
      id: `${base.source}:${base.sourceId}`,
      source: base.source,
      sourceId: base.sourceId,
      name: base.name,
      customName: false,
      installDir: base.installDir || '',
      exePath: base.exePath || null,
      launch: base.launch || { type: 'exe' },
      coverUrl: base.coverUrl || null,
      coverFallback: base.coverFallback || null,
      favorite: false,
      hidden: false,
      missing: false,
      addedAt: Date.now(),
      lastPlayed: null,
      playtimeSec: 0,
      profile: defaultProfile(),
    };
  }

  // found - результат сканеров, scannedSources - какие источники реально были просканированы
  mergeScanned(found, scannedSources) {
    let added = 0;
    let updated = 0;
    const foundIds = new Set();
    for (const f of found) {
      const id = `${f.source}:${f.sourceId}`;
      foundIds.add(id);
      const cur = this.data.games[id];
      if (!cur) {
        this.data.games[id] = this.newGame(f);
        added++;
      } else {
        if (!cur.customName) cur.name = f.name;
        cur.installDir = f.installDir || cur.installDir;
        cur.exePath = f.exePath || cur.exePath;
        cur.launch = f.launch || cur.launch;
        cur.coverUrl = f.coverUrl || cur.coverUrl;
        cur.coverFallback = f.coverFallback || cur.coverFallback;
        cur.missing = false;
        updated++;
      }
    }
    let missing = 0;
    for (const g of Object.values(this.data.games)) {
      if (scannedSources.has(g.source) && !foundIds.has(g.id) && !g.missing) {
        g.missing = true;
        missing++;
      }
    }
    this.save();
    return { added, updated, missing };
  }

  addManual(exePath) {
    const key = normKey(exePath);
    const dup = this.listGames().find((g) => g.exePath && normKey(g.exePath) === key);
    if (dup) {
      if (dup.missing) dup.missing = false;
      if (dup.hidden) dup.hidden = false;
      this.save();
      return { game: dup, existed: true };
    }
    const base = path.basename(exePath).replace(/\.exe$/i, '');
    const game = this.newGame({
      source: 'manual',
      sourceId: shortHash(exePath),
      name: base,
      installDir: path.dirname(exePath),
      exePath,
      launch: { type: 'exe' },
    });
    this.data.games[game.id] = game;
    this.save();
    return { game, existed: false };
  }

  updateGame(id, patch) {
    const g = this.data.games[id];
    if (!g) return null;
    if (typeof patch.name === 'string') {
      const n = patch.name.trim().slice(0, 120);
      if (n) {
        g.name = n;
        g.customName = true;
      }
    }
    if (typeof patch.favorite === 'boolean') g.favorite = patch.favorite;
    if (typeof patch.hidden === 'boolean') g.hidden = patch.hidden;
    if (patch.profile) g.profile = sanitizeProfile(patch.profile);
    if (typeof patch.lastPlayed === 'number') g.lastPlayed = patch.lastPlayed;
    if (typeof patch.addPlaytimeSec === 'number' && patch.addPlaytimeSec > 0) {
      g.playtimeSec = (g.playtimeSec || 0) + Math.round(patch.addPlaytimeSec);
    }
    this.save();
    return g;
  }

  removeGame(id) {
    const g = this.data.games[id];
    if (!g) return false;
    delete this.data.games[id];
    this.save();
    return true;
  }

  getFolders() {
    return this.data.settings.folders.slice();
  }

  addFolder(folder) {
    const key = normKey(folder);
    if (!this.data.settings.folders.some((f) => normKey(f) === key)) {
      this.data.settings.folders.push(folder);
      this.save();
    }
    return this.getFolders();
  }

  removeFolder(folder) {
    const key = normKey(folder);
    this.data.settings.folders = this.data.settings.folders.filter((f) => normKey(f) !== key);
    this.save();
    return this.getFolders();
  }

  exportData() {
    return { app: 'KoHanPlay', version: 1, exportedAt: new Date().toISOString(), settings: this.data.settings, games: this.data.games };
  }

  // Импорт: добавляет новое, одинаковые игры перезаписывает данными из файла
  importData(raw) {
    if (!raw || raw.app !== 'KoHanPlay' || typeof raw.games !== 'object') {
      throw new Error('Это не файл настроек KoHanPlay');
    }
    let games = 0;
    for (const [id, g] of Object.entries(raw.games)) {
      if (!g || typeof g !== 'object' || !g.source || !g.name) continue;
      const base = this.newGame({ source: g.source, sourceId: g.sourceId || id, name: g.name });
      this.data.games[id] = {
        ...base,
        ...g,
        id,
        profile: sanitizeProfile(g.profile),
        playtimeSec: Number(g.playtimeSec) || 0,
      };
      games++;
    }
    let folders = 0;
    if (raw.settings && Array.isArray(raw.settings.folders)) {
      for (const f of raw.settings.folders) {
        if (typeof f === 'string' && !this.data.settings.folders.some((x) => normKey(x) === normKey(f))) {
          this.data.settings.folders.push(f);
          folders++;
        }
      }
    }
    this.save();
    return { games, folders };
  }
}

module.exports = { Store, sanitizeProfile, defaultProfile, PRIORITIES };
