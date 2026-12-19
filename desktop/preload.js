const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayBridge', {
  isElectron: true,
  cloudGet: () => ipcRenderer.invoke('cloud:get'),
  cloudPut: (payload) => ipcRenderer.invoke('cloud:put', payload),
  readCacheData: () => ipcRenderer.invoke('data:readCache'),
  writeCacheData: (payload) => ipcRenderer.invoke('data:writeCache', payload),
  getAutoLaunch: () => ipcRenderer.invoke('app:getAutoLaunch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('app:setAutoLaunch', enabled),
  toggleFullscreen: () => ipcRenderer.invoke('win:toggleFullscreen'),
  exitFullscreen: () => ipcRenderer.invoke('win:exitFullscreen'),
  reloadShell: () => ipcRenderer.invoke('shell:reload'),
  quitApp: () => ipcRenderer.invoke('app:quit')
});
