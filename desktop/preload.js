const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('trayBridge', {
  isElectron: true,
  cloudGet: () => ipcRenderer.invoke('cloud:get'),
  cloudPut: (payload) => ipcRenderer.invoke('cloud:put', payload)
});
