const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('nexusBrawlDesktop', {
  setIgnoreMouse: (ignore) => ipcRenderer.send('brawl:set-ignore-mouse', ignore),
  deactivateWindow: () => ipcRenderer.send('brawl:deactivate-window'),
  loadSettings: () => ipcRenderer.invoke('brawl:load-settings'),
  saveSettings: (patch) => ipcRenderer.invoke('brawl:save-settings', patch),
  captureScreen: () => ipcRenderer.invoke('brawl:capture-screen'),
  onDeactivate: (cb) => ipcRenderer.on('brawl:deactivate', cb),
  onRestore: (cb) => ipcRenderer.on('brawl:restore', cb)
});
