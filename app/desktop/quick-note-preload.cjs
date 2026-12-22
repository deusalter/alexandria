'use strict';

if (typeof window !== 'undefined' && window !== window.top) {
  return;
}

const { contextBridge, ipcRenderer } = require('electron');

function makeListener(channel) {
  return (fn) => {
    if (typeof fn !== 'function') return () => {};
    const wrapped = (_event, payload) => {
      try {
        fn(payload && typeof payload === 'object' ? Object.freeze({ ...payload }) : payload);
      } catch {
        // Isolate page listener errors.
      }
    };
    ipcRenderer.on(channel, wrapped);
    return () => ipcRenderer.removeListener(channel, wrapped);
  };
}

contextBridge.exposeInMainWorld(
  'alexandriaQuickNote',
  Object.freeze({
    platform: process.platform,
    getState: () => ipcRenderer.invoke('quick-note:get-state'),
    resize: (height) => ipcRenderer.send('quick-note:resize', Number(height) || 200),
    hide: () => ipcRenderer.send('quick-note:hide'),
    notifyPainted: () => ipcRenderer.send('quick-note:painted'),
    notifySaved: (entryId) => ipcRenderer.send('quick-note:saved', typeof entryId === 'string' ? entryId : ''),
    sendQuitFlushReady: (saved) => ipcRenderer.send('quick-note:quit-ready', { saved: Boolean(saved) }),
    onShow: makeListener('quick-note:show'),
    onTriggerToggle: makeListener('quick-note:toggle'),
    onFlushBeforeQuit: makeListener('quick-note:flush-before-quit'),
    onStayed: makeListener('quick-note:stayed'),
  })
);
