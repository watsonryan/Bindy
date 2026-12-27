'use strict';
// Restart two hidden Electron residents against a single disposable profile.
// The runner and OS vault are replaced before loading Bindy's main process.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');

if (!process.versions.electron) {
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-quick-history-')));
  try {
    fs.writeFileSync(path.join(home,'appearance.json'),JSON.stringify({
      theme:'auto',accent:'teal',animate:true,hideIdle:true
    }),{mode:0o600});
    const headless=process.platform==='linux'?['--ozone-platform=headless','--screen-info={1280x900}']:[];
    for (const phase of ['create','restore']) {
      const env={HOME:home,TMPDIR:home,PATH:home,BINDY_HOME:home,BINDY_TEST_PHASE:phase,
        CODEX_HOME:home+'/codex',CLAUDE_CONFIG_DIR:home+'/claude'};
      const child=spawnSync(require('electron'),[...headless,'--user-data-dir='+home+'/profile',__filename],
        {cwd:home,env,timeout:25000,stdio:'inherit'});
      assert.ifError(child.error);
      assert.equal(child.status,0);
    }
  } finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:4}); }
} else {
  const {app,globalShortcut}=require('electron');
  const file=path.join(process.env.BINDY_HOME,'quick-history.json');
  const calls=[];
  let menu,panel,visible=false;
  app.dock?.hide();
  app.focus=()=>{};
  globalShortcut.register=()=>true;
  globalShortcut.unregister=()=>{};
  const stores=require('../src/quick-history.cjs');
  const create=stores.createQuickHistory;
  // Reversible test double only, never touch the user's keychain.
  stores.createQuickHistory=options=>create({...options,vault:{
    isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
    encryptString:text=>Buffer.from(text).reverse(),decryptString:buffer=>buffer.reverse().toString()
  }});
  require('../src/controls.cjs').controls=options=>{
    menu=options;
    return {hasTray:true,connection(){},setCount(){},observed(){},notificationsChanged(){},dispose(){}};
  };
  require('../src/runner.cjs').run=options=>{
    calls.push(options);
    return {done:Promise.resolve({session:'fixture',text:'**Answer** '+options.prompt})};
  };
  app.on('browser-window-created',(_,win)=>{
    win.show=win.showInactive=()=>{visible=true;};
    win.focus=win.webContents.focus=()=>{};
    win.hide=()=>{visible=false;};
    win.isVisible=()=>visible;
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',()=>{panel=win;});
    win.once('closed',()=>{panel=null;});
  });
  const js=expr=>panel.webContents.executeJavaScript(expr);
  async function wait(expr) {
    const end=Date.now()+6000;
    while (Date.now()<end) {
      if (panel && await js(expr)) return;
      await sleep(35);
    }
    throw Error('Timed out waiting for '+expr);
  }
  require('../src/main.cjs');
  app.whenReady().then(async()=>{
    menu.quickAsk();
    await wait("!compact && !$('chat').hidden && !$('quickHistory').hidden && !archive.opening");
    if (process.env.BINDY_TEST_PHASE==='create') {
      await js("$('quickHistory').click()");
      await wait("$('savedChats').open && !$('keepChats').disabled && !$('keepChats').checked");
      assert(!fs.existsSync(file));
      await js("$('keepChats').click()");
      await wait("$('savedRows').textContent.includes('next chat')");
      assert(fs.existsSync(file));
      await js("$('closeSaved').click();fill('First');$('send').click()");
      await wait("latest==='**Answer** First'");
      await js("$('reset').click()");
      await wait("!latest && !$('welcome').hidden");
      await js("fill('Second');$('send').click()");
      await wait("latest==='**Answer** Second'");
      await js("$('prompt').value='Pending draft';$('prompt').dispatchEvent(new Event('input'))");
      assert.equal(calls.length,2);
    } else {
      await wait("latest==='**Answer** Second' && $('prompt').value==='Pending draft'");
      assert.equal(await js("$('history').querySelector('strong').textContent"),'Answer');
      assert.equal(await js("$('mode').value"),'read');
      await js("$('quickHistory').click()");
      await wait("$('savedChats').open && $('savedRows').children.length===2");
      await js("$('savedRows').lastElementChild.click()");
      await wait("!$('savedChats').open && latest==='**Answer** First' && !$('prompt').value");
      assert.equal(calls.length,0);
      await js("fill('Follow-up');$('send').click()");
      await wait("latest==='**Answer** Follow-up'");
      assert(!calls[0].session);
      assert.equal(calls[0].prompt,'Follow-up');
      assert.equal(calls[0].write,false);
      await js("$('quickHistory').click()");
      await wait("$('savedChats').open && !$('clearChats').hidden");
      await js("$('clearChats').click();$('eraseSaved').click()");
      await wait("!$('savedChats').open && !latest");
      await js("$('quickHistory').click()");
      await wait("$('savedChats').open && !$('keepChats').disabled && $('keepChats').checked");
      await js("$('keepChats').click();$('eraseSaved').click()");
      await wait("!$('keepChats').checked");
      assert(!fs.existsSync(file));
      console.log('Quick ask restart integration passed. Opt-in, draft, Markdown, previous chat, fresh context and erase.');
    }
    app.quit();
  }).catch(err=>{console.error(err);app.exit(1);});
}
