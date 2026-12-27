'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-settings-')));
  const env={PATH:process.env.PATH,HOME:dir,CODEX_HOME:path.join(dir,'codex'),CLAUDE_CONFIG_DIR:path.join(dir,'claude'),
    BINDY_HOME:dir,TMPDIR:dir,LANG:'C.UTF-8'};
  if (process.env.BINDY_TEST_CAPTURE) env.BINDY_TEST_CAPTURE=process.env.BINDY_TEST_CAPTURE;
  const headless=process.platform==='linux'?['--ozone-platform=headless','--disable-gpu','--screen-info={1280x900}']:[];
  try {
    const r=spawnSync(require('electron'),[...headless,'--user-data-dir='+dir+'/prefs',__filename],{env,stdio:'inherit',timeout:35000});
    if(r.error) throw r.error;
    process.exitCode=r.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,globalShortcut,dialog,Menu}=require('electron');
  const build=Menu.buildFromTemplate;
  let tray=[];
  Menu.buildFromTemplate=template=>{
    if (template.some(item=>item.label==='Notification history…')) tray=template;
    return build.call(Menu,template);
  };
  const item=label=>tray.find(entry=>entry.label===label);
  let confirms=0;
  dialog.showMessageBox=async (_win,opts)=>{
    assert.equal(opts.defaultId,0);
    assert.equal(opts.cancelId,0);
    return {response:confirms++===0?0:1};
  };
  globalShortcut.register=()=>true;
  globalShortcut.unregister=()=>{};
  let main, visible=false;
  const until=async(fn,label)=>{
    for(let i=0;i<200;i++) { if(await fn()) return; await pause(35); }
    throw Error('Timed out checking '+label);
  };
  app.on('browser-window-created',(_,win)=>{
    win.show=win.focus=win.showInactive=()=>{};
    win.webContents.setBackgroundThrottling(false);
    const js=s=>win.webContents.executeJavaScript(s);
    const first=!main;
    if(first) {
      main=js;
      win.isVisible=()=>visible;
      win.showInactive=()=>{ visible=true; };
      win.hide=()=>{ visible=false; };
    }
    win.webContents.once('did-finish-load',async()=>{
      try {
        if(first) {
          await until(()=>js("!$('settings').hidden"),'gear');
          await js("$('settings').click()");
          return;
        }
        await until(()=>js("!!state && !$('refresh').disabled"),'preferences');
        for(const [key,value] of [['theme','dark'],['accent','teal'],['theme','light'],['accent','plum'],['theme','auto'],['accent','blue']]) {
          await js('document.querySelector("input[name='+key+'][value='+value+']").click()');
          await until(()=>main("document.documentElement.dataset."+key+"==='"+value+"'"),key+' '+value);
          await until(()=>js("!$('animate').disabled"),'ready');
          assert.equal(await js("$('error').textContent"),'');
        }
        await js("$('animate').click()");
        await until(()=>js("state.appearance.animate===false"),'still mode');
        assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BINDY_HOME,'appearance.json'))).animate,false);
        await until(()=>visible,'paperclip visible');
        await js("$('hideIdle').click()");
        await until(()=>!visible,'paperclip hidden');
        assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BINDY_HOME,'appearance.json'))).hideIdle,true);
        await until(()=>js("!$('hideIdle').disabled"),'ready');
        await js("$('hideIdle').click()");
        await until(()=>visible,'paperclip restored');
        await js("$('refresh').click()");
        await until(()=>js("!$('refresh').disabled"),'reload');
        assert.equal(await js("$('error').textContent"),'');
        const {inspectHooks}=require('../bin/setup.cjs');
        const action=async name=>{
          const button='document.querySelector("[data-hook='+name+']")';
          assert(await js(button+'.offsetHeight>0 && !'+button+'.disabled'));
          await js(button+'.click()');
          await until(()=>js("!$('refresh').disabled"),name);
          assert.equal(await js("$('error').textContent"),'');
        };
        await action('codex');
        assert.equal(inspectHooks('codex').configured,'absent','Cancel makes no writes');
        await action('codex');
        assert.equal(inspectHooks('codex').configured,'installed');
        assert.equal(inspectHooks('claude').configured,'absent');
        await action('removeCodex');
        assert.equal(inspectHooks('codex').configured,'absent');
        await action('claude');
        assert.equal(inspectHooks('claude').interactive,false);
        await action('interactive');
        assert.equal(inspectHooks('claude').interactive,true);
        await action('claude');
        assert.equal(inspectHooks('claude').interactive,false);
        await action('removeClaude');
        assert.equal(inspectHooks('claude').configured,'absent');
        await checkNotifications(win,js);
        console.log('Settings IPC passed. All themes, accent colors, animation, hide when idle, refresh and persistence.');
        app.quit();
      } catch(e){ console.error(e.message); app.exit(1); }
    });
  });
  async function checkNotifications(win,js) {
    const {send}=require('../src/pipe.cjs');
    const {normalize}=require('../src/events.cjs');
    const alert=(session_id,cwd,last_assistant_message)=>assert(send(normalize('codex',
      {hook_event_name:'Stop',session_id,cwd,last_assistant_message})));
    const expect=expression=>until(()=>js("!changing && ("+expression+")"),expression);
    const click=async(selector,after)=>{
      const el='document.querySelector('+JSON.stringify(selector)+')';
      assert(await js(el+'.offsetHeight>0'),selector);
      await js(el+'.click()');
      await expect(after);
      assert.equal(await js("$('error').textContent"),'');
    };
    item('Notification history…').click();
    await expect("!$('notifications').hidden && !$('empty').hidden");
    await js("$('notificationsTab').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
    await expect("!$('general').hidden");
    await click('#notificationsTab',"!$('notifications').hidden");
    await click('#dnd',"notificationState.dnd");
    assert(item('Do Not Disturb').checked);
    alert('a','/fixtures/a/orbit','The replay finished <strong>cleanly</strong>.');
    await expect("$('history').children.length===1");
    assert(await js("!$('history').querySelector('strong') && $('history').textContent.includes('<strong>')"));
    assert(await js("!!$('history').querySelector('.quiet')"));
    await click('#history .mute',"notificationState.muted.length===1");
    alert('b','/fixtures/b/orbit','Which replay should I keep?');
    await expect("$('history').children.length===2");
    const projects=await js("[...document.querySelectorAll('#history .name')].map(n=>n.textContent)");
    assert.notEqual(projects[0],projects[1]);
    assert.deepEqual(await js("[...document.querySelectorAll('#history button')].map(n=>n.textContent)"),['Mute project','Unmute project']);
    await click('#snooze [data-minutes="30"]',"notificationState.until>Date.now() && !$('dnd').checked");
    assert(item('Resume notifications'));
    assert(!item('Do Not Disturb').checked);
    item('Resume notifications').click();
    await expect("$('paused').hidden && !notificationState.until");
    alert('c','/fixtures/a/orbit','All 42 regression checks passed.');
    await expect("$('history').children.length===3");
    assert(await js("!!$('history').firstElementChild.querySelector('.quiet')"));
    item('Snooze').submenu[0].click();
    await expect("notificationState.until>Date.now() && !$('paused').hidden");
    if (process.env.BINDY_TEST_CAPTURE) {
      await pause(120);
      fs.writeFileSync(process.env.BINDY_TEST_CAPTURE,(await win.webContents.capturePage()).toPNG());
    }
    assert(await main('compact'),'No pop-up while DND or project mute is active');
    await click('#resume',"!notificationState.until && !notificationState.dnd");
    await click('#clearHistory', "!$('empty').hidden && !$('muted').hidden");
    await click('#mutedList button', "$('muted').hidden");
    await click('#generalTab',"!$('general').hidden");
    console.log('Notification history, per-project muting, DND, snooze and menu synchronization passed.');
  }
  require('../src/main.cjs');
}
