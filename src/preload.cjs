'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');
const call = name => (...args) => ipcRenderer.invoke(name, ...args);
async function addQuickImages(files) {
  if (!Array.isArray(files) || !files.length || files.length>5) return {error:'Choose up to five images.'};
  let room=8*1024*1024;
  const sources=[];
  for (const file of files) {
    const path=webUtils.getPathForFile(file);
    if (path) { sources.push({path}); continue; }
    if (file.type!=='image/png') return {error:'Paste a PNG screenshot or choose a PNG or JPEG file.'};
    if ((room-=file.size)<0) return {error:'Keep all images together under 8 MiB.'};
    sources.push({png:new Uint8Array(await file.arrayBuffer())});
  }
  return ipcRenderer.invoke('quick-images','add',sources);
}
contextBridge.exposeInMainWorld('bindy', {
  addQuickImages,
  quickHistory:call('quick-history'),
  replyFile:call('reply-file'),
  pickQuickImages:()=>ipcRenderer.invoke('quick-images','pick'),
  removeQuickImage:id=>ipcRenderer.invoke('quick-images','remove',id),
  clearQuickImages:()=>ipcRenderer.invoke('quick-images','clear'),
  ready: call('ready'), release: call('release'), detach: call('detach'), terminal: call('terminal'),
  respond:call('respond'), models:call('models'), chooseModel:call('model'),
  noticeOutcome:call('notice-outcome'),
  activity:fn=>ipcRenderer.on('activity-changed',(_,value)=>fn(value)),
  previewPersonality:fn=>ipcRenderer.on('preview-personality',(_,name)=>fn(name)),
  appearanceChanged:fn=>ipcRenderer.on('appearance-changed',(_event,value)=>fn(value)),
  connectionChanged:fn=>ipcRenderer.on('connection-changed',(_event,data)=>fn(data)),
  notice: fn => ipcRenderer.on('notice', (_event, data) => fn(data)),
  focusAsk:call('focus-ask'),
  openAsk: fn => ipcRenderer.on('open-ask', () => fn()),
  openAlerts:fn=>ipcRenderer.on('open-alerts',(_,request)=>fn(request)),
  collapse:fn=>ipcRenderer.on('collapse',()=>fn()),
  reminder:fn=>ipcRenderer.on('reminder',(_,id)=>fn(id)),
  dismissed:call('dismiss-notice'), dashboard:call('dashboard'),
  compose:call('compose-session'),
  viewChanges:call('view-changes'),reviewExit:call('review-exit'),
  openReview:fn=>ipcRenderer.on('open-review',()=>fn()),
  dropFiles:files=>ipcRenderer.invoke('compose-drop',
    files.slice(0,6).map(file=>({path:webUtils.getPathForFile(file)}))),
  shortcutChanged:fn=>ipcRenderer.on('shortcut-changed',(_event, data)=>fn(data)),
  idleCheck:fn=>ipcRenderer.on('idle-check',(_event,token)=>fn(token)),
  idleReady:call('idle-ready'),
  mutedProjects:fn=>ipcRenderer.on('muted-projects',(_event,ids,sessions)=>fn(ids,sessions)),
  muteSession:call('mute-session'),
  muteProject:call('mute-project'),
  settings:call('settings'), inboxCount:call('count'),
  info: call('info'), folder: call('folder'), reset: call('new'),
  copy: call('copy'), stop: call('stop'), quit: call('quit'),
  size: call('size'), move: call('move'), ask: call('ask'),
  progress: fn => ipcRenderer.on('progress', (_event, data) => fn(data))
});
