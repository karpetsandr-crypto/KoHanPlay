const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('kohan', {
  getVersion: () => ipcRenderer.invoke('app:version'),
  getSystemInfo: () => ipcRenderer.invoke('system:info'),
  onMonitor: (callback) => {
    ipcRenderer.on('monitor:tick', (_event, data) => callback(data));
  },
});
