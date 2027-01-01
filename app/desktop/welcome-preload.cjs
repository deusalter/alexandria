'use strict';

if (typeof window !== 'undefined' && window !== window.top) {
  return;
}

const { contextBridge, ipcRenderer } = require('electron');

const setupApi = Object.freeze({
  getInitialState: () => ipcRenderer.invoke('setup:get-initial-state'),
  inspectFolder: (folderPath) => ipcRenderer.invoke('setup:inspect-folder', folderPath),
  browseFolder: (currentPath) => ipcRenderer.invoke('setup:browse-folder', currentPath),
  browseBackupFolder: () => ipcRenderer.invoke('setup:browse-backup-folder'),
  listBackupsInFolder: (folderPath) => ipcRenderer.invoke('setup:list-backups', folderPath),
  restoreFromBackup: (options) => ipcRenderer.invoke('setup:restore-backup', options),
  openArchive: (options) => ipcRenderer.invoke('setup:open-archive', options),
  cancel: () => ipcRenderer.invoke('setup:cancel'),
  setLight: (light) => ipcRenderer.send('setup:theme-changed', { light }),
  onSeedProgress: (listener) => {
    if (typeof listener !== 'function') return () => {};
    const wrapped = (_event, payload) => {
      try {
        listener(Object.freeze({ ...payload }));
      } catch {
        // Isolate page listener errors.
      }
    };
    ipcRenderer.on('setup:seed-progress', wrapped);
    return () => {
      ipcRenderer.removeListener('setup:seed-progress', wrapped);
    };
  },
});

contextBridge.exposeInMainWorld('alexandriaSetup', setupApi);

const OWN_EDGE = { darwin: 'desktop-mac', win32: 'desktop-win' }[process.platform];
if (OWN_EDGE) {
  const markMac = () => {
    if (document.documentElement) document.documentElement.classList.add(OWN_EDGE);
  };
  if (document.readyState === 'loading') {
    window.addEventListener('DOMContentLoaded', markMac, { once: true });
  } else {
    markMac();
  }
}
