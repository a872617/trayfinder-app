const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayBridge', {
  isElectron: true,
  cloudGet: () => ipcRenderer.invoke('cloud:get'),
  cloudPut: (payload) => ipcRenderer.invoke('cloud:put', payload),
  getAutoLaunch: () => ipcRenderer.invoke('app:getAutoLaunch'),
  setAutoLaunch: (enabled) => ipcRenderer.invoke('app:setAutoLaunch', enabled),
  toggleFullscreen: () => ipcRenderer.invoke('win:toggleFullscreen'),
  quitApp: () => ipcRenderer.invoke('app:quit')
});
