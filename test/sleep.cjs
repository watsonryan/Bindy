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
  let finish,copied;
  require('electron').clipboard.writeText=text=>{copied=text;};
  const headline='Bindy lets you walk away from your AI coding agents without losing track of them.';
  const response='**'+headline+'**\n\n<b>Inert reply</b>\n\n`**literal**`\n\n\\[\n'+
    require('./fixtures/equations.cjs').display[1]+'\n\\]';
  require('../src/runner.cjs').run=options=>{
    turns++;
    assert.equal(options.prompt,'A fixture');
    options.onEvent({type:'delta',text:'**'+headline.slice(0,15)});
    options.onEvent({type:'delta',text:headline.slice(15)+'**'});
    return {done:new Promise(resolve=>{finish=()=>resolve({session:'fixture',text:response});})};
  };
  let firstLaunch=true;
  app.on('browser-window-created',(_,win)=>{
    if (firstLaunch) {
      firstLaunch=false;
      const load=win.loadFile.bind(win);
      win.loadFile=async (...args)=>{await sleep(1200);return load(...args);};
    }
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
    assert.equal(menu.previewPersonality().ok,false,'snooze blocks a preview without waking Bindy');
    post('Build finished.');
    post('Which replay?');
    await until(()=>count===1 && store.snapshot().history.length===2,'suppressed inbox');
    assert(!panel && !visible);
    store.change({type:'resume'});
    assert(!panel && !visible);
    assert.equal(menu.previewPersonality().ok,true);
    await until(()=>panel && visible,'explicit preview while idle');
    await wait("compact && (!!$('buddy').dataset.gesture || document.documentElement.dataset.still==='true')");
    await sleep(1650);
    assert(visible,'cold startup must not consume the preview duration');
    assert.equal(turns,0);
    assert.equal(store.snapshot().history.length,2,'preview is separate from the inbox');
    store.change({type:'dnd',enabled:true});
    await until(()=>!visible,'DND ends preview');
    await wait("!$('buddy').dataset.gesture");
    store.change({type:'resume'});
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
    await wait("!!$('history').querySelector('strong')");
    assert.equal(await js("$('history').querySelector('strong').textContent"),headline);
    finish();
    await wait("$('status').textContent==='Done'");
    const formatted=async()=>{
      assert.equal(await js("$('history').querySelector('strong')?.textContent"),headline);
      assert.equal(await js("$('history').querySelector('code')?.textContent"),'**literal**');
      assert.equal(await js("$('history').querySelector('b')"),null);
      await wait("$('history').querySelectorAll('.katex-display').length===1");
      assert(await js("!$('expandReply').hidden"));
      assert.equal(await js("latest"),response);
    };
    await formatted();
    await js("$('expandReply').click()");
    await wait("$('reader').open && innerWidth>500 && !!$('readerBody').querySelector('.katex-display')");
    await js("$('readerCopy').click()");
    await until(()=>copied===response,'original TeX copied from the expanded view');
    copied=null;
    await js("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
    await wait("!$('reader').open && !compact && innerWidth===432");
    await js("$('prompt').value='Keep this draft'; $('prompt').setSelectionRange(2,6); $('min').click()");
    await until(()=>!panel,'release of idle renderer',21000);
    assert(!visible);
    assert.equal(store.snapshot().history.length,4);
    menu.quickAsk();
    await wait("!compact && !$('chat').hidden && $('prompt').value==='Keep this draft'");
    await formatted();
    await js("$('copy').click()");
    await until(()=>copied===response,'original Markdown copied after sleep');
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
      await until(()=>!panel,'release of renderer with passive alerts',12000);
      assert.equal(count,2,'pending alerts remain while the renderer sleeps');
      menu.onAlerts();
      await wait("!compact && !$('alertList').hidden && $('alertRows').children.length===2");
      assert.equal(store.snapshot().history.length,7,'restoring the inbox does not replay alerts');
      await js("$('min').click()");
      await until(()=>!visible,'return to idle');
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
