'use strict';

// The only door between the page and the main process: named calls, no Node.

const { contextBridge, ipcRenderer } = require('electron');

const CHANNELS = [
  'ff:state',
  'ff:login',
  'ff:send-code',
  'ff:verify-code',
  'ff:logout',
  'ff:projects',
  'resolve:info',
];

contextBridge.exposeInMainWorld('freeframe', {
  /** Resolves with `{ok: true, data}` or `{ok: false, error: {message, code}}`. */
  call(channel, args) {
    if (!CHANNELS.includes(channel)) return Promise.reject(new Error(`Unknown call: ${channel}`));
    return ipcRenderer.invoke(channel, args);
  },
});
