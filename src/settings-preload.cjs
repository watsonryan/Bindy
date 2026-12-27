'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = name => async value => {
  const result = await ipcRenderer.invoke('preferences-'+name,value);
  if (result.error) throw Error(result.error);
  return result.value;
};
contextBridge.exposeInMainWorld('preferences',{
  updates:call('updates'),
  updatesChanged:fn=>ipcRenderer.on('updates-changed',(_,value)=>fn(value)),
  previewPersonality:call('previewPersonality'),
  copyHooks:call('copyHooks'), testPopup:call('testPopup'),
  testQuestion:call('testQuestion'),
  testChanged:fn=>ipcRenderer.on('test-changed',(_,value)=>fn(value)),
  hooks:call('hooks'), state:call('state'), providers:call('providers'), login:call('login'),
  shortcut:call('shortcut'), appearance:call('appearance'), close:call('close'),
  notifications:call('notifications'), terminals:call('terminals'), previewSound:call('previewSound'),
  notificationsChanged:fn=>ipcRenderer.on('notifications-changed',(_e,value)=>fn(value)),
  tabChanged:fn=>ipcRenderer.on('settings-tab',(_e,tab)=>fn(tab)),
  appearanceUpdated:fn=>ipcRenderer.on('appearance-updated',(_e,value)=>fn(value)),
  connection:fn=>ipcRenderer.on('connection',(_e,value)=>fn(value)),
  observed:fn=>ipcRenderer.on('observed',(_e,seen)=>fn(seen))
});
