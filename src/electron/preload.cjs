// @n3rdw1z4rd/core/electron's preload: gives the page window.desktop (see Desktop in @n3rdw1z4rd/core). A sandboxed
// preload can only require('electron'), so this file stands alone.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
    site: ipcRenderer.sendSync('desktop:site'),
    quit: () => ipcRenderer.send('desktop:quit'),
    toggleFullscreen: () => ipcRenderer.send('desktop:fullscreen'),
    version: () => ipcRenderer.invoke('desktop:version'),
    updateNote: () => ipcRenderer.invoke('desktop:update-note'),
    update: () => ipcRenderer.invoke('desktop:update'),
});
