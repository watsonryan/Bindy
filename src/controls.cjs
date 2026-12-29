'use strict';
const { BrowserWindow, ipcMain, Menu, Tray, dialog, clipboard, nativeImage, nativeTheme, app, screen } = require('electron');
const { followPointer } = require('./display.cjs');
const fs = require('node:fs');
const os = require('node:os');
const { pathToFileURL } = require('node:url');
const path = require('node:path');
const { reloadCodex } = require('./reload.cjs');
const { main:setup, inspectHooks } = require('../bin/setup.cjs');
const { send:sendAlert } = require('./pipe.cjs');
const { normalize } = require('./events.cjs');
const { createTestQuestion } = require('./test-question.cjs');
const { getStatus } = require('./status.cjs');
const { getLogin, setLogin } = require('./login.cjs');
const { DEFAULT } = require('./shortcut.cjs');

// Two round glasses. Render at the menu's native scale with an alpha mask
// so the Mac can choose the appropriate tint for the current wallpaper.
function glasses(mac) {
  const scale = mac ? 2 : 1, width = 22*scale, height = 18*scale;
  const pixels = Buffer.alloc(width*height*4);
  for (let i = 0; i < width*height; i++) {
    let covered = 0;
    for (let a=0; a<4; ++a) for (let b=0; b<4; ++b) {
      const x = Math.abs(((i%width)+(a+0.5)/4)/scale-11);
      const y = (Math.floor(i/width)+(b+0.5)/4)/scale-9;
      const d = Math.hypot(x-5,y);
      if ((d<=4.63 && d>=2.95) || (x<1.8 && Math.abs(y+0.6)<0.85) ||
          (x>=9 && x<10.8 && Math.abs(y+1.6)<0.92)) covered++;
    }
    const alpha = covered/16;
    if (!mac) {
      pixels[i*4] = 255*alpha; pixels[i*4+1] = 143*alpha; pixels[i*4+2] = 90*alpha;
    }
    pixels[i*4+3] = Math.round(255*alpha);
  }
  const image = nativeImage.createFromBitmap(pixels,{width,height,scaleFactor:scale});
  if (mac) image.setTemplateImage(true);
  return image;
}

// Check for common terminal installations on demand. Never open apps or
// query window contents during onboarding.
function detectedTerminals() {
  const found = new Set();
  if (process.platform === 'darwin') {
    const folders = ['/Applications', path.join(os.homedir(),'Applications'), '/System/Applications/Utilities'];
    for (const [app,name] of [['iTerm','iTerm2'],['Ghostty','Ghostty'],['WezTerm','WezTerm'],
      ['Terminal','Terminal'],['Visual Studio Code','VS Code']]) {
      if (folders.some(dir=>fs.existsSync(path.join(dir,app+'.app')))) found.add(name);
    }
  }
  const dirs = [...(process.env.PATH || '').split(path.delimiter),'/opt/homebrew/bin','/usr/local/bin','/usr/bin'];
  for (const [command,name] of [['tmux','tmux'],['ghostty','Ghostty'],['wezterm','WezTerm'],['code','VS Code']]) {
    if (dirs.some(dir=>path.isAbsolute(dir) && fs.existsSync(path.join(dir,command)))) found.add(name);
  }
  return [...found];
}

function controls({ keys, quickAsk, onDashboard, onCompose, onCapture, onSelection, onReview, onJump, onAlerts, onKey, online, initialConnection, appearance, onAppearance, previewPersonality, refreshClaude, onCodexStatus, notifications, onTestQuestion }) {
  const mac = process.platform === 'darwin';
  const file = path.join(__dirname,'../ui/settings.html');
  const shortcuts = {quick:keys};
  if (onJump) shortcuts.jump = keys.addAction('jump',onJump);
  if (onDashboard) shortcuts.dashboard = keys.addAction('dashboard',onDashboard);
  if (onReview) shortcuts.review = keys.addAction('review',onReview);
  if (mac && onCapture) shortcuts.capture = keys.addAction('capture',onCapture);
  if (mac && onSelection) shortcuts.selection = keys.addAction('selection',onSelection);
  let panel, tray, count = 0, probe, connection=initialConnection;
  const pkg=require('../package.json');
  const native=!!(mac && app.isPackaged && pkg.bindyNativeUpdates);
  const updates=require('./updates.cjs').createUpdates({
    dir:require('./pipe.cjs').stateDir(),version:pkg.version,native,
    updater:native?require('electron').autoUpdater:null,
    open:url=>require('electron').shell.openExternal(url),
    changed:value=>{send('updates-changed',value);menu();}
  });
  let tab='general', quiet;
  const seen = { codex:null, claude:null };
  function send(channel,data) {
    if (panel && !panel.isDestroyed()) panel.webContents.send(channel,data);
  }
  const test=createTestQuestion(onTestQuestion,value=>send('test-changed',value));
  function status() {
    let login = false, loginError = '';
    try { login = getLogin(); } catch(e) { loginError = e.message; }
    return { mac, login, loginError, updates:updates.status(),canManageHooks:true, canReloadCodex:true, appearance:appearance.get(), registered:keys.registered, shortcut:keys.shortcut,
      shortcuts:Object.fromEntries(Object.entries(shortcuts).map(([name,{shortcut,standard,registered}])=>
        [name,{shortcut,standard,registered}])),
      override:!!process.env.BINDY_SHORTCUT, standard:DEFAULT, online, connection, seen:{...seen}, testState:test.state(),
      private:process.env.BINDY_PRIVATE === '1' };
  }
  function openSettings(section) {
    tab=['notifications','setup','welcome'].includes(section) ? section : 'general';
    if (panel && !panel.isDestroyed()) {
      send('settings-tab',tab);
      followPointer(panel,screen);
      panel.show(); panel.focus();
      return;
    }
    const {theme} = appearance.get();
    const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    panel = new BrowserWindow({
      title:'Bindy Settings', width:Math.min(500,area.width-24), height:Math.min(790,area.height-24),
      minWidth:430, minHeight:440,
      maximizable:false, fullscreenable:false, show:false, autoHideMenuBar:true,
      backgroundColor:(theme==='dark' || (theme==='auto' && nativeTheme.shouldUseDarkColors)) ? '#1b1e2b' : '#fff9e7',
      webPreferences:{ preload:path.join(__dirname,'settings-preload.cjs'), sandbox:true,
        nodeIntegration:false,contextIsolation:true,partition:'bindy',spellcheck:false }
    });
    panel.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    if (mac) panel.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});
    followPointer(panel,screen);
    panel.webContents.on('will-navigate', e=>e.preventDefault());
    panel.once('ready-to-show',()=>{ panel?.show(); panel?.focus(); });
    panel.once('closed',()=>{ panel = null; });
    panel.loadFile(file);
  }
  function notifyChange(change) {
    try { notifications.change(change); }
    catch(e) { menu(); dialog.showErrorBox('Could not change Bindy notifications',e.message); }
  }
  function menu() {
    if (!tray) return;
    const {dnd,until}=notifications.snapshot();
    const update=updates.status();
    const action=(name,label,click)=>{
      const binding=shortcuts[name];
      // Labels only. The global registration handles the key, including
      // while Bindy has focus. Never register a second menu accelerator.
      const hint=binding?.registered && mac ? '   '+binding.shortcut.replace('CommandOrControl+','⌘')
        .replace('Control+','⌃').replace('Alt+','⌥').replace('Shift+','⇧') : '';
      return {label:label+hint,click};
    };
    quiet=dnd || until;
    const pause=dnd?'Do Not Disturb':until?'Snoozed until '+new Date(until).toLocaleTimeString([], {hour:'numeric',minute:'2-digit'}):'';
    tray.setToolTip(['Bindy',pause,count && count+' pending'].filter(Boolean).join(' · '));
    tray.setContextMenu(Menu.buildFromTemplate([
      ...(connection.providers?.length ? connection.providers.map(p=>({label:p.app+' · '+p.label,enabled:false})) :
        [{label:online?'Notifications only':'Alerts offline',enabled:false}]),
      ...(onDashboard ? [{ label:'Sessions…', click:()=>onDashboard() }] : []),
      ...(onCompose ? [{ label:'Send to session…', click:()=>onCompose() }] : []),
      ...(shortcuts.capture ? [action('capture','Capture screenshot…',onCapture)] : []),
      ...(shortcuts.selection ? [action('selection','Send selected text…',onSelection)] : []),
      ...(onReview ? [action('review','Review decisions…',onReview)] : []),
      ...(onJump ? [{ label:'Jump to latest request', click:()=>onJump() }] : []),
      { label:'Quick ask', click:quickAsk },
      { label:count ? 'Review alerts ('+count+')' : 'No pending alerts', enabled:!!count, click:onAlerts },
      { label:'Notification history…', click:()=>openSettings('notifications') },
      { type:'separator' },
      { label:'Do Not Disturb', type:'checkbox', checked:dnd,
        click:item=>notifyChange({type:'dnd',enabled:item.checked}) },
      { label:until?pause:'Snooze', submenu:[15,30,60,240].map(minutes=>({
        label:minutes<60 ? minutes+' minutes' : minutes===60 ? '1 hour' : '4 hours',
        click:()=>notifyChange({type:'snooze',minutes})
      })) },
      ...(pause?[{label:'Resume notifications',click:()=>notifyChange({type:'resume'})}]:[]),
      { type:'separator' },
      { label:'Hide when idle', type:'checkbox', checked:appearance.get().hideIdle, click:item=>{
        try { saveAppearance({...appearance.get(),hideIdle:item.checked}); }
        catch(e) { menu(); dialog.showErrorBox('Could not save Bindy settings',e.message); }
      } },
      { label:'Set up Codex alerts…', click:()=>openSettings('setup') },
      { label:'Settings & hook status…', click:openSettings },
      ...(update.state==='available'?[{label:'Bindy '+update.available+' available…',click:()=>openSettings()}]:[]),
      ...(update.state==='ready'?[{label:'Update ready on quit',enabled:false}]:[]),
      { label:'Quit Bindy', click:()=>app.quit() }
    ]));
  }
  try {
    tray = new Tray(glasses(mac));
    if (mac && onCompose) tray.on('drop-files',(_event,paths)=>{
      if (paths.length) void onCompose({sources:paths.map(path=>({path}))});
    });
    menu();
  } catch (e) {
    console.warn('Menu icon unavailable. Open Settings from the paperclip.',e.message);
  }
  function saveAppearance(next) {
    appearance.set(next);
    const value=appearance.get();
    onAppearance(value);
    send('appearance-updated',value);
    menu();
    return value;
  }
  // A folder inventory can include new hooks before a running chat sees them.
  // Keep this explicit action separate from the read-only settings checks.
  async function refreshOpenChats() {
    return await reloadCodex()
      ? 'Settings reloaded. Press Esc to close the old menu, then reopen /hooks in Codex.'
      : 'Couldn’t reload open chats. Start codex in a new terminal tab and open /hooks there.';
  }
  let changingHooks = false;
  async function changeHooks(request) {
    const choices = {
      codex:['install','codex'], reloadCodex:['reload','codex'], removeCodex:['remove','codex'],
      claude:['install','claude'], interactive:['install','claude-interactive'], removeClaude:['remove','claude']
    };
    if (typeof request!=='string' || !Object.hasOwn(choices,request)) throw Error('Unknown hook action.');
    if (changingHooks) throw Error('Finish the current change first.');
    changingHooks = true;
    try {
      const [action,target]=choices[request];
      if (action==='reload') {
        if (inspectHooks('codex').configured!=='installed') throw Error('Install the Codex hooks first.');
        return await refreshOpenChats();
      }
      const cli=target==='codex'?'Codex':'Claude Code';
      const install=action==='install';
      const mode=request==='interactive'?'Interactive review can pause supported questions and Bash requests for up to 55 seconds. You can answer or decide in Bindy. ':
        request==='claude'?'This sets Claude Code to notifications only. ':
        request==='codex'?'Bindy will ask Codex to reload settings in all open chats on the local server. ':'';
      const choice=await dialog.showMessageBox(panel,{
        type:'question', message:(install?'Set up':'Remove')+' Bindy hooks for '+cli+'?',
        detail:mode+'Bindy will update your '+cli+' user settings and back up an existing file. Trust and approval policies stay unchanged.',
        buttons:['Cancel',install?'Set up':'Remove'],defaultId:0,cancelId:0
      });
      if (choice.response!==1) return '';
      setup([action,target]);
      if (request==='codex') return await refreshOpenChats();
      const reviewing=target==='codex' ? false : await refreshClaude();
      if (request==='interactive' && !reviewing)
        return 'Hooks saved. Review is unavailable. Check privacy mode and restart Bindy and Claude Code.';
      return 'Restart '+cli+(install?' and review Bindy in /hooks.':' to unload the hooks.');
    } finally { changingHooks=false; }
  }
  const handlers = {
    updates:async value=>{
      if (value==='check') return updates.check();
      if (value==='view') { await updates.view();return updates.status(); }
      return updates.configure(value);
    },
    hooks:changeHooks,
    copyHooks:()=>clipboard.writeText('/hooks'),
    testQuestion:()=>{
      if (test.state()==='pending') return onAlerts();
      const {dnd,until}=notifications.snapshot();
      if (dnd || until) throw Error('Resume pop-ups before testing.');
      test.start();
    },
    testPopup:()=>{
      const {dnd,until}=notifications.snapshot();
      if (dnd || until) throw Error('Pop-ups are paused. Open Notifications to resume them.');
      if (!online || !sendAlert(normalize('api',{source:'Bindy test',kind:'done',
          text:'This is a sample completion alert. Try a prompt in Codex to test the connection.'})))
        throw Error('Could not reach Bindy’s alert listener. Restart Bindy and try again.');
    },
    state:()=>({...status(),tab,notifications:notifications.snapshot()}),
    notifications:change=>{ notifications.change(change); },
    terminals:detectedTerminals,
    previewSound:async request=>{
      const {kind, volume}=request || {};
      if (!['done','question','approval','failed'].includes(kind) ||
          !Number.isInteger(volume) || volume<1 || volume>100) throw Error('Choose a sound and preview volume.');
      if (!await require('./sounds.cjs').play(kind,volume))
        throw Error('Couldn’t play the preview. Check your audio output.');
    },
    previewPersonality:()=>previewPersonality(),
    appearance:saveAppearance,
    providers:() => {
      if (!probe) probe=getStatus().then(async info=>{
        onCodexStatus(info.codex);
        await refreshClaude?.();
        return info;
      }).finally(()=>{ probe=null; });
      return probe;
    },
    shortcut:next => {
      // Preserve the original Quick ask IPC contract for older settings panels.
      const {name,value} = typeof next === 'string' ? {name:'quick',value:next} : next || {};
      if (typeof name!=='string' || !Object.hasOwn(shortcuts,name)) throw Error('Unknown shortcut.');
      shortcuts[name].change(value);
      menu();
      const state=status();
      if (name==='quick') onKey({registered:state.registered, shortcut:state.shortcut});
      return state;
    },
    login:enabled => {
      if (typeof enabled !== 'boolean') throw Error('Expected a login preference.');
      setLogin(enabled);
      return status();
    },
    close:()=>panel.close()
  };
  for (const [key,fn] of Object.entries(handlers)) {
    ipcMain.handle('preferences-'+key, async (event,value) => {
      if (!panel || event.sender!==panel.webContents || event.senderFrame!==panel.webContents.mainFrame ||
          event.senderFrame.url!==pathToFileURL(file).href) throw Error('Unknown window.');
      try { return {value:await fn(value)}; } catch (err) { return {error:err.message}; }
    });
  }
  return {
    openSettings, hasTray:!!tray, hasTest:test.hasTest, submitTest:test.submitTest,
    notificationsChanged() {
      const snapshot=notifications.snapshot();
      send('notifications-changed',snapshot);
      // A history entry alone should not interrupt an open menu.
      if (quiet!==(snapshot.dnd || snapshot.until)) menu();
    },
    connection(next) {
      const changed=connection.state!==next.state || connection.needsReview!==next.needsReview ||
        JSON.stringify(connection.providers)!==JSON.stringify(next.providers);
      connection=next;
      send('connection',next);
      if (changed) menu();
    },
    setCount(n) {
      if (Number.isInteger(n) && n>=0 && n<=1024 && n!==count) { count=n; menu(); }
    },
    observed(event) {
      if (!['question','approval','done'].includes(event.kind)) return;
      if (event.provider !== 'codex' && event.provider !== 'claude') return;
      seen[event.provider] = { kind:event.kind, time:Date.now() };
      send('observed',{...seen,provider:event.provider});
    },
    dispose() {
      test.dispose();
      updates.dispose();
      for (const binding of Object.values(shortcuts)) if (binding!==keys) binding.dispose();
      tray?.destroy();
      tray=null;
      for (const name of Object.keys(handlers)) ipcMain.removeHandler('preferences-'+name);
    }
  };
}
module.exports = { controls };
