const { contextBridge, ipcRenderer } = require('electron');

function on(channel, callback) {
  ipcRenderer.on(channel, (_event, data) => callback(data));
}

contextBridge.exposeInMainWorld('kohan', {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getSystemInfo: () => ipcRenderer.invoke('system:info'),

  listGames: () => ipcRenderer.invoke('games:list'),
  scan: () => ipcRenderer.invoke('games:scan'),
  addExe: () => ipcRenderer.invoke('games:add-exe'),
  updateGame: (id, patch) => ipcRenderer.invoke('games:update', id, patch),
  removeGame: (id) => ipcRenderer.invoke('games:remove', id),
  launch: (id) => ipcRenderer.invoke('games:launch', id),

  getSettings: () => ipcRenderer.invoke('settings:get'),
  addFolder: () => ipcRenderer.invoke('settings:add-folder'),
  removeFolder: (folder) => ipcRenderer.invoke('settings:remove-folder', folder),
  exportData: () => ipcRenderer.invoke('data:export'),
  importData: () => ipcRenderer.invoke('data:import'),

  onMonitor: (cb) => on('monitor:tick', cb),
  onGamesChanged: (cb) => on('games:changed', cb),
  onRunning: (cb) => on('games:running', cb),
  onToast: (cb) => on('toast', cb),
});
