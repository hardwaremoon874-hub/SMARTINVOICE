'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const INVOKE = ['cfg:get', 'cfg:save', 'state:get', 'rec:patch', 'rec:delete', 'diag:get', 'data:export', 'data:import',
  'net:test', 'alert:get', 'alert:checked', 'q:answer', 'app:openfolder', 'app:hide'];
const ON = ['records', 'status'];
contextBridge.exposeInMainWorld('ig', {
  invoke: (ch, ...a) => INVOKE.includes(ch) ? ipcRenderer.invoke(ch, ...a) : Promise.reject(new Error('blocked')),
  on: (ch, fn) => { if (ON.includes(ch)) ipcRenderer.on(ch, (e, ...a) => fn(...a)); }
});
