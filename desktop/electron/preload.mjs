import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('__APP_DESKTOP__', {
  isDesktop: true,
  platform: process.platform,
  shellVersion: '1.0.0',
  ota: {
    getState: () => ipcRenderer.invoke('ota:getState'),
    checkForUpdates: (opts) => ipcRenderer.invoke('ota:check', opts),
    downloadAndInstall: () => ipcRenderer.invoke('ota:downloadAndInstall'),
    setUpdateMode: (mode) => ipcRenderer.invoke('ota:setUpdateMode', mode),
    markHealthy: () => ipcRenderer.invoke('ota:markHealthy'),
    reloadToLatest: () => ipcRenderer.invoke('ota:reloadToLatest'),
    openShellDownload: () => ipcRenderer.invoke('ota:openShellDownload'),
    onStateChange: (listener) => {
      const handler = (_event, state) => listener(state);
      ipcRenderer.on('ota:state', handler);
      return () => ipcRenderer.removeListener('ota:state', handler);
    },
  },
  models: {
    getState: () => ipcRenderer.invoke('models:getState'),
    downloadModel: (tier) => ipcRenderer.invoke('models:download', tier),
    cancelDownload: () => ipcRenderer.invoke('models:cancel'),
    removeModel: (tier) => ipcRenderer.invoke('models:remove', tier),
    onProgress: (listener) => {
      const handler = (_event, payload) => listener(payload);
      ipcRenderer.on('models:progress', handler);
      return () => ipcRenderer.removeListener('models:progress', handler);
    },
  },
});
