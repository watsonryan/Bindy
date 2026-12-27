'use strict';
// A real hidden Electron resident. Exercise menu actions without registering
// desktop shortcuts, contacting an AI service or modifying the user's files.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {setTimeout:sleep}=require('node:timers/promises');

if (!process.versions.electron) {
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-sleep-')));
  try {
    const env={HOME:home,TMPDIR:home,PATH:home,BINDY_HOME:home,
      CODEX_HOME:home+'/codex',CLAUDE_CONFIG_DIR:home+'/claude'};
    fs.writeFileSync(path.join(home,'appearance.json'),JSON.stringify({
      theme:'auto',accent:'teal',animate:true,hideIdle:true
    }),{mode:0o600});
    const headless=process.platform==='linux'?['--ozone-platform=headless','--screen-info={1280x900}']:[];
    const child=spawnSync(require('electron'),[...headless,'--user-data-dir='+home+'/profile',__filename],
      {cwd:home,env,timeout:45000,stdio:'inherit'});
    assert.ifError(child.error);
    assert.equal(child.status,0);
  } finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:4}); }
} else {
  const {app,globalShortcut}=require('electron');
  const {normalize}=require('../src/events.cjs');
  const {send}=require('../src/pipe.cjs');
  const until=async(fn,label,timeout=6000)=>{
    const end=Date.now()+timeout;
    while (Date.now()<end) { if (await fn()) return; await sleep(40); }
    throw Error('Timed out waiting for '+label);
  };
  let menu, count=0, panel, visible=false, turns=0;
  app.dock?.hide();
  app.focus=()=>{};
  globalShortcut.register=()=>true;
  globalShortcut.unregister=()=>{};
  require('../src/controls.cjs').controls=options=>{
    menu=options;
    return {hasTray:true,connection(){},setCount:n=>{count=n;},observed(){},notificationsChanged(){},dispose(){}};
  };
  require('../src/runner.cjs').run=options=>{
    turns++;
    assert.equal(options.prompt,'A fixture');
    return {done:Promise.resolve({session:'fixture',text:'<b>Inert reply</b>'})};
  };
  app.on('browser-window-created',(_,win)=>{
    win.show=win.showInactive=()=>{ visible=true; };
    win.focus=win.webContents.focus=()=>{};
    win.hide=()=>{ visible=false; };
    win.isVisible=()=>visible;
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',()=>{panel=win;});
    win.once('closed',()=>{panel=null;});
  });
  const js=expr=>panel.webContents.executeJavaScript(expr);
  const wait=expr=>until(()=>panel && js(expr),expr);
  const post=(text,cwd='/test/first/orbit')=>assert(send(normalize('codex',{
    hook_event_name:'Stop',cwd,session_id:cwd,last_assistant_message:text
  })));
  const current = 'w0t1p0:11111111-2222-4333-8444-555555555555';
  const other = 'w0t1p1:ffffffff-2222-4333-8444-555555555555';
  require('../src/iterm.cjs').isFocused = async route=>route.target===current;
  require('../src/main.cjs');
  app.whenReady().then(async()=>{
    const store=menu.notifications;
    store.change({type:'snooze',minutes:15});
    post('Build finished.');
    post('Which replay?');
    await until(()=>count===1 && store.snapshot().history.length===2,'suppressed inbox');
    assert(!panel && !visible);
    store.change({type:'resume'});
    assert(!panel && !visible);
    menu.onAlerts();
    await wait("!compact && !$('alertList').hidden && $('alertRows').children.length===1");
    await js("$('alertRows').firstElementChild.click(); $('projectMute').click()");
    await wait("$('projectMute').textContent==='Unmute project'");
    await js("$('dismiss').click()");
    await until(()=>!visible && !count,'dismissal');
    post('Muted clean build.');
    await until(()=>store.snapshot().history.length===3,'muted project');
    assert(!visible);
    post('Another project.','/test/second/orbit');
    await wait("!compact && shown?.text==='Another project.'");
    assert.equal(await js("$('projectMute').textContent"),'Mute project');
    await js("$('dismiss').click()");
    await until(()=>!visible && !count,'second dismissal');
    menu.quickAsk();
    await wait("!compact && !$('chat').hidden");
    await js("$('prompt').value='A fixture'; $('send').click()");
    await wait("$('status').textContent==='Done'");
    await js("$('prompt').value='Keep this draft'; $('prompt').setSelectionRange(2,6); $('min').click()");
    await until(()=>!panel,'release of idle renderer',21000);
    assert(!visible);
    assert.equal(store.snapshot().history.length,4);
    menu.quickAsk();
    await wait("!compact && !$('chat').hidden && $('prompt').value==='Keep this draft'");
    assert.equal(await js("latest"),'<b>Inert reply</b>');
    assert.equal(await js("$('history').querySelector('b')"),null);
    assert.equal(await js("$('history').children.length"),2);
    assert.equal(await js("$('session').textContent"),'Same thread');
    assert.equal(turns,1);
    assert(!fs.readFileSync(path.join(process.env.BINDY_HOME,'notifications.json'),'utf8').includes('Keep this draft'));
    if (process.platform==='darwin') {
      await js("$('min').click()");
      await until(()=>!visible,'hidden before focus check');
      store.change({type:'quietFocused',enabled:true});
      const postPane = (target,hook)=>assert(send(normalize('codex',{
        cwd:'/test/active',session_id:target,...hook
      },{TERM_PROGRAM:'iTerm.app',ITERM_SESSION_ID:target})));
      postPane(current,{hook_event_name:'Stop',last_assistant_message:'Complete.'});
      postPane(current,{hook_event_name:'PermissionRequest',tool_name:'Bash',tool_input:{description:'Test permission'}});
      postPane(current,{hook_event_name:'PreToolUse',tool_name:'request_user_input',tool_input:{questions:[{title:'Test input?'}]}});
      await until(()=>store.snapshot().history.length===7 && count===2,'three quiet alerts, two pending requests');
      assert(!visible,'the focused pane should stay quiet');
      assert(store.snapshot().history.slice(0,3).every(entry=>entry.focused && entry.silenced));
      postPane(other,{hook_event_name:'Stop',last_assistant_message:'Other pane.'});
      await wait("!compact && shown?.text==='Other pane.'");
      assert(visible && !store.snapshot().history[0].silenced);
      assert.equal(turns,1,'the focus check cannot send a response');
      console.log('Focused pane integration passed. Questions, approvals, completions and another pane in the same folder.');
    }
    console.log('Sleep integration passed. Quiet inbox, mute by path, renderer release, chat and draft recovery.');
    app.quit();
  }).catch(err=>{console.error(err);app.exit(1);});
}
