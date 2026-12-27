'use strict';
const {BrowserWindow,ipcMain}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {terminalLabel,showTerminal}=require('./terminal.cjs');

function createDashboard({sessions,appearance,onReview,onSetup,reveal=showTerminal,platform=process.platform}) {
  const file=path.join(__dirname,'../ui/dashboard.html');
  let panel,info='';
  const label=id=>platform==='darwin' && terminalLabel(sessions.target(id)) || '';
  function data() {
    return {appearance:appearance.get(),info,
      rows:sessions.snapshot().map(row=>({...row,terminal:label(row.id)}))};
  }
  function refresh() {
    if (panel && !panel.isDestroyed()) panel.webContents.send('sessions-changed',data());
  }
  async function jump(id) {
    if (!label(id)) return 'There’s no terminal link for this session. Open the original terminal to continue.';
    let result;
    try {result=await reveal(sessions.target(id));} catch {}
    if (result===true) return '';
    return ({
      ambiguous:'More than one pane matches. Choose the original pane in your terminal.',
      denied:'Allow terminal control in System Settings → Privacy & Security → Automation.',
      missing:'That terminal pane could not be found. It may have closed.',
      offscreen:'The selected pane is on another Space. Check Mission Control.',
      selected:'Pane selected. Bring its terminal window forward.'
    })[result] || 'Couldn’t bring that terminal forward. Check the original window.';
  }
  function open(message='') {
    info=message;
    if (panel && !panel.isDestroyed()) {
      if (panel.isMinimized()) panel.restore();
      refresh();
      panel.show();
      panel.focus();
      return;
    }
    const next=panel=new BrowserWindow({
      title:'Bindy — Sessions',width:612,height:614,minWidth:470,minHeight:380,show:false,
      autoHideMenuBar:true,fullscreenable:false,
      webPreferences:{preload:path.join(__dirname,'dashboard-preload.cjs'),sandbox:true,
        contextIsolation:true,nodeIntegration:false,spellcheck:false,partition:'bindy-sessions'}
    });
    next.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    next.webContents.on('will-navigate',e=>e.preventDefault());
    next.webContents.session.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
    next.once('ready-to-show',()=>{ if (panel===next) next.show(); });
    next.once('closed',()=>{ if (panel===next) panel=null; });
    next.loadFile(file);
  }
  const actions={
    list:data,
    setup:()=>{onSetup();},
    jump,
    review:id=>{
      if (!sessions.pending(id)) return 'That request has closed.';
      onReview(id);
      return '';
    },
    close:()=>{panel.close();}
  };
  for (const [action,fn] of Object.entries(actions)) {
    ipcMain.handle('sessions-'+action,(event,id)=>{
      if (!panel || event.sender!==panel.webContents || event.senderFrame!==panel.webContents.mainFrame ||
          event.senderFrame.url!==pathToFileURL(file).href) throw Error('Unknown window.');
      return fn(id);
    });
  }
  function dispose() {
    for (const action of Object.keys(actions)) ipcMain.removeHandler('sessions-'+action);
    panel?.destroy();
  }
  return {open,jump,refresh,dispose};
}
module.exports={createDashboard};
