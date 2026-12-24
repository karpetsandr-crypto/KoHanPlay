// Запуск игр, применение профиля и учёт времени.
// Системные вещи (spawn, PowerShell, shell) передаются снаружи, поэтому логику можно проверять тестами.

const fs = require('fs');
const path = require('path');
const { defaultProfile } = require('./store');
const { normKey } = require('./scanners');

// ---------- Разбор профиля ----------

// Делит строку аргументов по пробелам, учитывая кавычки: -a "b c" -d=\"x y\"
function parseArgs(str) {
  const out = [];
  let cur = '';
  let inQuote = false;
  let has = false;
  for (const ch of String(str || '')) {
    if (ch === '"') {
      inQuote = !inQuote;
      has = true;
    } else if (/\s/.test(ch) && !inQuote) {
      if (has) out.push(cur);
      cur = '';
      has = false;
    } else {
      cur += ch;
      has = true;
    }
  }
  if (has) out.push(cur);
  return out;
}

function parseEnv(str) {
  const env = {};
  for (const line of String(str || '').split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('=');
    if (i < 1) continue;
    const key = t.slice(0, i).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    env[key] = t.slice(i + 1);
  }
  return env;
}

// Список номеров ядер -> число-маска (строкой, чтобы влезло 64 бита)
function affinityMask(cores) {
  if (!Array.isArray(cores) || !cores.length) return null;
  let mask = 0n;
  for (const c of cores) {
    if (Number.isInteger(c) && c >= 0 && c < 64) mask |= 1n << BigInt(c);
  }
  return mask === 0n ? null : mask.toString();
}

function psQuote(s) {
  return "'" + String(s).replace(/'/g, "''") + "'";
}

const PRIORITY_PS = {
  idle: 'Idle',
  belownormal: 'BelowNormal',
  normal: 'Normal',
  abovenormal: 'AboveNormal',
  high: 'High',
};

function needsProcessTweaks(profile) {
  return profile.priority !== 'normal' || !!affinityMask(profile.affinity);
}

// Скрипт, который меняет приоритет и ядра у запущенных процессов игры
function buildTweakScript(pids, profile) {
  const parts = [];
  const mask = affinityMask(profile.affinity);
  for (const pid of pids) {
    const n = parseInt(pid, 10);
    if (!Number.isInteger(n)) continue;
    let s = `$p=Get-Process -Id ${n} -ErrorAction SilentlyContinue; if($p){`;
    if (profile.priority !== 'normal') {
      s += `try{$p.PriorityClass='${PRIORITY_PS[profile.priority] || 'Normal'}'}catch{};`;
    }
    if (mask) s += `try{$p.ProcessorAffinity=[IntPtr]::new(${mask})}catch{};`;
    s += '}';
    parts.push(s);
  }
  return parts.join('\n');
}

// ---------- Запуск ----------

function resolveCwd(game, profile) {
  const cands = [profile.cwd, game.launch && game.launch.workingDir, path.dirname(game.exePath || '')];
  for (const c of cands) {
    if (c && fs.existsSync(c)) return c;
  }
  return undefined;
}

function launchAsAdmin(game, profile, exe, deps) {
  const cwd = resolveCwd(game, profile);
  let cmd = `Start-Process -FilePath ${psQuote(exe)} -Verb RunAs`;
  if (cwd) cmd += ` -WorkingDirectory ${psQuote(cwd)}`;
  if (profile.args.trim()) cmd += ` -ArgumentList ${psQuote(profile.args.trim())}`;
  deps.execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', cmd], { windowsHide: true }, (err) => {
    if (err) deps.notify('Запуск от администратора отменён или не удался.');
  });
  return { ok: true, message: 'Подтвердите окно UAC: игра запускается от имени администратора.' };
}

// deps: { spawn, execFile, openExternal, notify }
function launchGame(game, deps) {
  const profile = { ...defaultProfile(), ...(game.profile || {}) };
  const type = game.launch && game.launch.type;

  if (type === 'steam' && game.launch.uri) {
    let uri = game.launch.uri;
    const args = profile.args.trim();
    if (args) uri = `steam://run/${game.sourceId}//${encodeURIComponent(args)}/`;
    deps.openExternal(uri);
    return { ok: true, message: 'Запускаю через Steam...' };
  }

  if (type === 'epic' && game.launch.uri) {
    deps.openExternal(game.launch.uri);
    return { ok: true, message: 'Запускаю через Epic Games...' };
  }

  const exe = game.exePath;
  if (!exe || !fs.existsSync(exe)) {
    return { ok: false, message: `Файл игры не найден: ${exe || 'путь не задан'}` };
  }

  if (profile.admin) return launchAsAdmin(game, profile, exe, deps);

  try {
    const child = deps.spawn(exe, parseArgs(profile.args), {
      cwd: resolveCwd(game, profile),
      env: { ...process.env, ...parseEnv(profile.env) },
      detached: true,
      stdio: 'ignore',
    });
    child.on('error', (err) => {
      // игра требует прав администратора - пробуем запустить с UAC
      if (['EACCES', 'EPERM', 'UNKNOWN'].includes(err.code)) {
        deps.notify('Игре нужны права администратора, запускаю с UAC...');
        launchAsAdmin(game, profile, exe, deps);
      } else {
        deps.notify('Не удалось запустить игру: ' + err.message);
      }
    });
    child.unref();
  } catch (e) {
    return { ok: false, message: 'Не удалось запустить: ' + e.message };
  }
  return { ok: true, message: 'Игра запускается...' };
}

// ---------- Учёт времени и применение приоритета/ядер ----------

function isInside(filePath, dir) {
  const f = normKey(filePath);
  const d = normKey(dir);
  return !!d && f.startsWith(d + '/');
}

class Tracker {
  // deps: { listProcesses(): Promise<[{pid,path}]>, applyTweaks(pids, profile): Promise, now(): number,
  //         onFinish({gameId, startedAt, durationSec}), onRunningChange(ids[]) }
  constructor(deps, opts = {}) {
    this.deps = deps;
    this.pollMs = opts.pollMs || 10000;
    this.startTimeoutMs = opts.startTimeoutMs || 180000;
    this.sessions = new Map();
    this.timer = null;
    this.busy = false;
  }

  track(game) {
    const dir = game.installDir || (game.exePath ? path.dirname(game.exePath) : '');
    if (!dir) return;
    this.sessions.set(game.id, {
      gameId: game.id,
      dir,
      profile: { ...defaultProfile(), ...(game.profile || {}) },
      launchedAt: this.deps.now(),
      startedAt: null,
      lastSeen: null,
      misses: 0,
      tweaked: new Set(),
    });
    this.ensurePolling();
    this.poll();
  }

  runningIds() {
    return [...this.sessions.values()].filter((s) => s.startedAt).map((s) => s.gameId);
  }

  ensurePolling() {
    if (!this.timer) this.timer = setInterval(() => this.poll(), this.pollMs);
  }

  stopPolling() {
    clearInterval(this.timer);
    this.timer = null;
  }

  async poll() {
    if (this.busy || !this.sessions.size) return;
    this.busy = true;
    try {
      let procs = [];
      try {
        procs = await this.deps.listProcesses();
      } catch {
        procs = [];
      }
      const now = this.deps.now();
      const before = this.runningIds().join(',');

      for (const s of [...this.sessions.values()]) {
        const mine = procs.filter((p) => p.path && isInside(p.path, s.dir));
        if (mine.length) {
          if (!s.startedAt) s.startedAt = now;
          s.lastSeen = now;
          s.misses = 0;
          if (needsProcessTweaks(s.profile)) {
            const fresh = mine.map((p) => p.pid).filter((pid) => !s.tweaked.has(pid));
            if (fresh.length) {
              fresh.forEach((pid) => s.tweaked.add(pid));
              try {
                await this.deps.applyTweaks(fresh, s.profile);
              } catch {
                /* ignore */
              }
            }
          }
        } else if (s.startedAt) {
          s.misses++;
          if (s.misses >= 2) {
            const durationSec = Math.max(0, Math.round((s.lastSeen - s.startedAt + this.pollMs) / 1000));
            this.sessions.delete(s.gameId);
            this.deps.onFinish({ gameId: s.gameId, startedAt: s.startedAt, durationSec });
          }
        } else if (now - s.launchedAt > this.startTimeoutMs) {
          this.sessions.delete(s.gameId); // игра так и не появилась
        }
      }

      if (this.runningIds().join(',') !== before) this.deps.onRunningChange(this.runningIds());
      if (!this.sessions.size) this.stopPolling();
    } finally {
      this.busy = false;
    }
  }
}

module.exports = {
  parseArgs,
  parseEnv,
  affinityMask,
  buildTweakScript,
  needsProcessTweaks,
  launchGame,
  Tracker,
  isInside,
};
