const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const fs = require('fs');

const { Store } = require('./core/store');
const { runFullScan } = require('./core/scan');
const { launchGame, Tracker, buildTweakScript } = require('./core/launcher');
const win = require('./core/win');

// Для тестов: можно подменить папку данных
if (process.env.KOHAN_USER_DATA) app.setPath('userData', process.env.KOHAN_USER_DATA);

let mainWindow = null;
let store = null;
let tracker = null;
let scanning = false;

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function toast(message) {
  send('toast', message);
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 980,
    minHeight: 620,
    backgroundColor: '#0B0A1A',
    title: 'KoHanPlay',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  mainWindow.removeMenu();
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

// ---------- Мониторинг (CPU и ОЗУ, без внешних библиотек) ----------

function cpuTimes() {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    for (const t of Object.values(c.times)) total += t;
    idle += c.times.idle;
  }
  return { idle, total };
}

let prevCpu = cpuTimes();

function monitorTick() {
  const cur = cpuTimes();
  const dTotal = cur.total - prevCpu.total;
  const dIdle = cur.idle - prevCpu.idle;
  prevCpu = cur;
  const cpu = dTotal > 0 ? Math.round((1 - dIdle / dTotal) * 100) : 0;
  const totalMem = os.totalmem();
  const usedMem = totalMem - os.freemem();
  send('monitor:tick', {
    cpu,
    ramUsedGb: usedMem / 1024 ** 3,
    ramTotalGb: totalMem / 1024 ** 3,
    ramPercent: Math.round((usedMem / totalMem) * 100),
  });
}

// ---------- Запуск и учёт времени ----------

function setupTracker() {
  tracker = new Tracker({
    listProcesses: win.listProcesses,
    applyTweaks: async (pids, profile) => {
      const script = buildTweakScript(pids, profile);
      if (script) await win.psRun(script);
    },
    now: () => Date.now(),
    onFinish: ({ gameId, startedAt, durationSec }) => {
      store.updateGame(gameId, { addPlaytimeSec: durationSec, lastPlayed: startedAt });
      send('games:changed');
    },
    onRunningChange: (ids) => send('games:running', ids),
  });
}

const launchDeps = {
  spawn,
  execFile: win.execFile,
  openExternal: (uri) => shell.openExternal(uri),
  notify: toast,
};

// ---------- IPC ----------

function registerIpc() {
  ipcMain.handle('app:version', () => app.getVersion());

  ipcMain.handle('system:info', () => {
    const cpus = os.cpus();
    return {
      cpuModel: cpus.length ? cpus[0].model.trim() : 'неизвестно',
      cpuThreads: cpus.length,
      ramTotalGb: Math.round((os.totalmem() / 1024 ** 3) * 10) / 10,
      osName: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      hostname: os.hostname(),
    };
  });

  ipcMain.handle('games:list', () => store.listGames());

  ipcMain.handle('games:scan', async () => {
    if (scanning) return { ok: false, message: 'Сканирование уже идёт' };
    scanning = true;
    try {
      const res = await runFullScan({ store, win, env: process.env, platform: process.platform });
      send('games:changed');
      return { ok: true, ...res };
    } catch (e) {
      return { ok: false, message: 'Ошибка сканирования: ' + e.message };
    } finally {
      scanning = false;
    }
  });

  ipcMain.handle('games:add-exe', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Выбери exe-файл игры',
      properties: ['openFile'],
      filters: [{ name: 'Программы', extensions: ['exe'] }],
    });
    if (r.canceled || !r.filePaths.length) return null;
    const res = store.addManual(r.filePaths[0]);
    send('games:changed');
    return { id: res.game.id, existed: res.existed };
  });

  ipcMain.handle('games:update', (_e, id, patch) => {
    const g = store.updateGame(id, patch || {});
    send('games:changed');
    return g;
  });

  ipcMain.handle('games:remove', (_e, id) => {
    const g = store.getGame(id);
    if (!g || !['manual', 'folder'].includes(g.source)) return false;
    const ok = store.removeGame(id);
    send('games:changed');
    return ok;
  });

  ipcMain.handle('games:launch', (_e, id) => {
    const g = store.getGame(id);
    if (!g) return { ok: false, message: 'Игра не найдена' };
    const res = launchGame(g, launchDeps);
    if (res.ok) {
      store.updateGame(id, { lastPlayed: Date.now() });
      tracker.track(g);
      send('games:changed');
    }
    return res;
  });

  ipcMain.handle('settings:get', () => ({ folders: store.getFolders(), cpuThreads: os.cpus().length }));

  ipcMain.handle('settings:add-folder', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Выбери папку, где лежат игры (каждая игра в своей подпапке)',
      properties: ['openDirectory'],
    });
    if (r.canceled || !r.filePaths.length) return store.getFolders();
    return store.addFolder(r.filePaths[0]);
  });

  ipcMain.handle('settings:remove-folder', (_e, folder) => store.removeFolder(folder));

  ipcMain.handle('data:export', async () => {
    const r = await dialog.showSaveDialog(mainWindow, {
      title: 'Сохранить настройки KoHanPlay',
      defaultPath: 'KoHanPlay-backup.json',
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePath) return { ok: false };
    try {
      fs.writeFileSync(r.filePath, JSON.stringify(store.exportData(), null, 2), 'utf8');
      return { ok: true, file: r.filePath };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });

  ipcMain.handle('data:import', async () => {
    const r = await dialog.showOpenDialog(mainWindow, {
      title: 'Выбери файл настроек KoHanPlay',
      properties: ['openFile'],
      filters: [{ name: 'JSON', extensions: ['json'] }],
    });
    if (r.canceled || !r.filePaths.length) return { ok: false };
    try {
      const raw = JSON.parse(fs.readFileSync(r.filePaths[0], 'utf8'));
      const res = store.importData(raw);
      send('games:changed');
      return { ok: true, ...res };
    } catch (e) {
      return { ok: false, message: e.message };
    }
  });
}

// ---------- Запуск приложения ----------

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    store = new Store(path.join(app.getPath('userData'), 'kohanplay.json'));
    setupTracker();
    registerIpc();
    createWindow();
    setInterval(monitorTick, 1000);
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('before-quit', () => {
    if (store) store.flush();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
