'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = name => async value => {
  const result = await ipcRenderer.invoke('preferences-'+name,value);
  if (result.error) throw Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('preferences',{
  hooks:call('hooks'), state:call('state'), providers:call('providers'), login:call('login'),
  shortcut:call('shortcut'), appearance:call('appearance'), close:call('close'),
  appearanceUpdated:fn=>ipcRenderer.on('appearance-updated',(_e,value)=>fn(value)),
  connection:fn=>ipcRenderer.on('connection',(_e,value)=>fn(value)),
  observed:fn=>ipcRenderer.on('observed',(_e,seen)=>fn(seen))
});
