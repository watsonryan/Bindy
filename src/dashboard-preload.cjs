'use strict';
const {contextBridge,ipcRenderer}=require('electron');
const action=name=>id=>ipcRenderer.invoke('sessions-'+name,id);
contextBridge.exposeInMainWorld('sessions',{
  list:action('list'),review:action('review'),jump:action('jump'),close:action('close'),setup:action('setup'),
  changed:fn=>ipcRenderer.on('sessions-changed',(_,data)=>fn(data))
});
