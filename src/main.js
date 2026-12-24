const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('path');
const os = require('os');

let win = null;

function createWindow() {
  win = new BrowserWindow({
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
  win.removeMenu();
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  win.on('closed', () => {
    win = null;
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

  if (win && !win.isDestroyed()) {
    win.webContents.send('monitor:tick', {
      cpu,
      ramUsedGb: usedMem / 1024 ** 3,
      ramTotalGb: totalMem / 1024 ** 3,
      ramPercent: Math.round((usedMem / totalMem) * 100),
    });
  }
}

// ---------- IPC ----------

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

app.whenReady().then(() => {
  createWindow();
  setInterval(monitorTick, 1000);
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
