'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = name => (...args) => ipcRenderer.invoke(name, ...args);
contextBridge.exposeInMainWorld('bindy', {
  ready: call('ready'), release: call('release'), detach: call('detach'), terminal: call('terminal'),
  respond:call('respond'), models:call('models'), chooseModel:call('model'),
  appearanceChanged:fn=>ipcRenderer.on('appearance-changed',(_event,value)=>fn(value)),
  connectionChanged:fn=>ipcRenderer.on('connection-changed',(_event,data)=>fn(data)),
  notice: fn => ipcRenderer.on('notice', (_event, data) => fn(data)),
  focusAsk:call('focus-ask'),
  openAsk: fn => ipcRenderer.on('open-ask', () => fn()),
  openAlerts:fn=>ipcRenderer.on('open-alerts',(_,id)=>fn(id)),
  collapse:fn=>ipcRenderer.on('collapse',()=>fn()),
  reminder:fn=>ipcRenderer.on('reminder',(_,id)=>fn(id)),
  dismissed:call('dismiss-notice'), dashboard:call('dashboard'),
  shortcutChanged:fn=>ipcRenderer.on('shortcut-changed',(_event, data)=>fn(data)),
  idleCheck:fn=>ipcRenderer.on('idle-check',(_event,token)=>fn(token)),
  idleReady:call('idle-ready'),
  mutedProjects:fn=>ipcRenderer.on('muted-projects',(_event,ids)=>fn(ids)),
  muteProject:call('mute-project'),
  settings:call('settings'), inboxCount:call('count'),
  info: call('info'), folder: call('folder'), reset: call('new'),
  copy: call('copy'), stop: call('stop'), quit: call('quit'),
  size: call('size'), move: call('move'), ask: call('ask'),
  progress: fn => ipcRenderer.on('progress', (_event, data) => fn(data))
});
