'use strict';
const {contextBridge,ipcRenderer,webUtils}=require('electron');
const action=name=>id=>ipcRenderer.invoke('sessions-'+name,id);
// Resolve native File objects here. The renderer has no API to supply a
// filesystem path. Clipboard screenshots have bytes but no backing file.
async function drop(files) {
  if (!Array.isArray(files) || !files.length || files.length>5) return {error:'Choose up to 5 files.'};
  const sources=[];
  let available=8*1024*1024;
  for (const file of files) {
    const path=webUtils.getPathForFile(file);
    if (path) sources.push({path});
    else {
      if (file.type!=='image/png') return {error:'Paste a screenshot or use Attach to choose the original file.'};
      if (file.size>available) return {error:'Keep all images together under 8 MiB.'};
      available-=file.size;
      sources.push({png:new Uint8Array(await file.arrayBuffer())});
    }
  }
  return ipcRenderer.invoke('sessions-drop',sources);
}
contextBridge.exposeInMainWorld('sessions',{
  list:action('list'),review:action('review'),jump:action('jump'),close:action('close'),setup:action('setup'),
  edit:action('edit'),refresh:action('refresh'),destinations:action('destinations'),pick:action('pick'),drop,
  prepare:(id,restore=false)=>ipcRenderer.invoke('sessions-prepare',{id,restore}),
  markup:action('markup'),saveDraft:action('saveDraft'),clearSaved:action('clearSaved'),
  conversation:action('conversation'),closeConversation:action('closeConversation'),
  replyFile:action('replyFile'),
  conversationDelta:fn=>ipcRenderer.on('conversation-delta',(_,value)=>fn(value)),
  conversationRequested:fn=>ipcRenderer.on('conversation-requested',(_,value)=>fn(value)),
  remove:action('remove'),send:action('send'),discard:action('discard'),
  composeRequested:fn=>ipcRenderer.on('compose-requested',(_,value)=>fn(value)),
  changed:fn=>ipcRenderer.on('sessions-changed',(_,data)=>fn(data))
});
