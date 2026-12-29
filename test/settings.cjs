'use strict';
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-settings-')));
  const bin=path.join(dir,'bin');
  const env={PATH:bin,HOME:dir,CODEX_HOME:path.join(dir,'codex'),CLAUDE_CONFIG_DIR:path.join(dir,'claude'),
    BINDY_HOME:dir,BINDY_WELCOME:'1',TMPDIR:dir,LANG:'C.UTF-8'};
  if (process.env.BINDY_TEST_CAPTURE) env.BINDY_TEST_CAPTURE=process.env.BINDY_TEST_CAPTURE;
  const headless=process.platform==='linux'?['--ozone-platform=headless','--disable-gpu','--screen-info={1280x900}']:[];
  try {
    // Exercise discovery against the settings Bindy actually writes, without opening a live CLI.
    fs.mkdirSync(bin);
    fs.symlinkSync(process.execPath,path.join(bin,'node'));
    fs.writeFileSync(path.join(bin,'tmux'),'#!/bin/sh\nexit 1\n',{mode:0o700});
    fs.writeFileSync(path.join(bin,'claude'),'#!/bin/sh\n[ "$1" = --version ] && echo "2.1.354 (Claude Code)"\n',{mode:0o700});
    fs.writeFileSync(path.join(bin,'codex'),`#!/usr/bin/env node
const fs=require('node:fs'), path=require('node:path');
if (process.argv[2]==='--version') console.log('codex-cli 0.180.0');
else if (process.argv.slice(2).join(' ')==='app-server --stdio') {
  require('node:readline').createInterface({input:process.stdin}).on('line',line=>{
    const {id,method}=JSON.parse(line);
    const reply=result=>console.log(JSON.stringify({id,result}));
    if (method==='initialize') return reply({});
    if (method==='initialized') return;
    if (method!=='hooks/list') process.exit(1);
    const sourcePath=path.join(process.env.CODEX_HOME,'hooks.json');
    const flags=path.join(process.env.BINDY_HOME,'fixture-trust.json');
    const trusted=fs.existsSync(flags)?JSON.parse(fs.readFileSync(flags,'utf8')):[];
    const config=JSON.parse(fs.readFileSync(sourcePath,'utf8'));
    const hooks=Object.entries(config.hooks).flatMap(([name,groups])=>groups.flatMap(group=>
      group.hooks.map(h=>({
        eventName:name[0].toLowerCase()+name.slice(1),source:'user',sourcePath,matcher:group.matcher??null,
        handlerType:h.type,command:h.command,timeoutSec:h.timeout,statusMessage:h.statusMessage,enabled:true,
        trustStatus:trusted.includes(name)?'trusted':'untrusted'
      }))));
    reply({data:[{hooks,errors:[]}]});
  });
} else process.exit(1);
`,{mode:0o700});
    const r=spawnSync(require('electron'),[...headless,'--user-data-dir='+dir+'/prefs',__filename],{env,stdio:'inherit',timeout:35000});
    if(r.error) throw r.error;
    process.exitCode=r.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,globalShortcut,dialog,Menu,clipboard}=require('electron');
  let updateChecks=0;
  global.fetch=async url=>{
    assert.equal(url,'https://api.github.com/repos/watsonryan/Bindy/releases?per_page=20');
    updateChecks++;
    return {ok:true,json:async()=>[{tag_name:'v99.0.0'}]};
  };
  let copied;
  clipboard.writeText=value=>{copied=value;};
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
  const bindings=new Map(), previews=[];
  globalShortcut.register=(key,cb)=>{
    if (bindings.has(key)) return false;
    bindings.set(key,cb);
    return true;
  };
  globalShortcut.unregister=key=>bindings.delete(key);
  // Exercise the registered actions without accessing the screen, another
  // application's selection, or an actual Codex terminal.
  const handoffs=[];
  let captured={cancelled:true},returned=0;
  require('../src/capture.cjs').captureScreenshot=async()=>captured;
  require('../src/capture.cjs').selectedText=async()=>({text:'Selected example'});
  require('../src/return-focus.cjs').previousApp=async()=>async()=>{returned++;};
  const dashboard=require('../src/dashboard.cjs'),create=dashboard.createDashboard;
  dashboard.createDashboard=options=>({...create(options),compose:request=>handoffs.push(request)});
  require('../src/sounds.cjs').play=async (kind,volume)=>{ previews.push({kind,volume}); return true; };
  let main, settingsLoaded=false, visible=false;
  const until=async(fn,label)=>{
    for(let i=0;i<200;i++) { if(await fn()) return; await pause(35); }
    throw Error('Timed out checking '+label);
  };
  app.on('browser-window-created',(_,win)=>{
    win.show=win.focus=win.showInactive=()=>{};
    win.webContents.setBackgroundThrottling(false);
    const js=s=>win.webContents.executeJavaScript(s);
    win.isVisible=()=>visible;
    win.showInactive=()=>{ visible=true; };
    win.hide=()=>{ visible=false; };
    win.webContents.once('did-finish-load',async()=>{
      try {
        if (win.webContents.getURL().endsWith('/index.html')) {
          await until(()=>js("!$('settings').hidden"),'gear');
          main=js;
          await until(()=>settingsLoaded,'automatic first-run guide');
          return;
        }
        assert(win.webContents.getURL().endsWith('/settings.html'));
        assert(!settingsLoaded,'reuse the existing Settings window');
        settingsLoaded=true;
        const dir=process.env.BINDY_HOME;
        assert.equal(fs.readFileSync(path.join(dir,'welcomed'),'utf8'),'1\n');
        for (const file of ['appearance.json','notifications.json','shortcut.json']) {
          assert(!fs.existsSync(path.join(dir,file)), 'the guide leaves '+file+' untouched');
        }
        await until(()=>!!main,'paperclip ready');
        await until(()=>js("!$('welcome').hidden && !$('refresh').disabled && $('welcomeTools').textContent.includes('Detected')"),'welcome CLI detection');
        assert(await js("$('welcomeListener').textContent.includes('ready')"));
        await until(()=>js("$('welcomeTerminals').textContent.includes('tmux')"),'terminal detection');
        await js("$('welcomeClaude').click()");
        assert(await js("$('codex').hidden && !$('claude').hidden"));
        await js("$('welcomeCodex').click(); $('guide').click()");
        await main("$('settings').click()");
        await until(()=>js("$('welcome').hidden && !$('general').hidden && !$('refresh').disabled"),'gear opens general settings');
        await checkShortcuts(js);
        assert(await js("$('versionLabel').textContent.includes(state.updates.version) && !$('automaticUpdates').checked"));
        await js("$('automaticUpdates').click()");
        await until(()=>js("state.updates.automatic"),'opt in to updates');
        await js("$('automaticUpdates').click()");
        await until(()=>js("!state.updates.automatic"),'disable update checks');
        assert.equal(updateChecks,0,'no background access before opt-in timer');
        await js("$('updateCheck').click()");
        await until(()=>js("$('updateCheck').textContent==='View release' && $('updateStatus').textContent.includes('99.0.0')"),'manual update');
        assert.equal(updateChecks,1);
        await checkPersonality(win,js);
        for(const [key,value] of [['theme','dark'],['accent','teal'],['theme','light'],['accent','plum'],['theme','auto'],['accent','blue']]) {
          await js('document.querySelector("input[name='+key+'][value='+value+']").click()');
          await until(()=>main("document.documentElement.dataset."+key+"==='"+value+"'"),key+' '+value);
          await until(()=>js("!$('animate').disabled"),'ready');
          assert.equal(await js("$('error').textContent"),'');
        }
        await js("$('animate').click()");
        await until(()=>js("state.appearance.animate===false"),'still mode');
        assert(await js("$('personalityPreview').disabled"),'animation off prevents previews');
        assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BINDY_HOME,'appearance.json'))).animate,false);
        await until(()=>visible,'paperclip visible');
        await js("$('hideIdle').click()");
        await until(()=>!visible,'paperclip hidden');
        assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BINDY_HOME,'appearance.json'))).hideIdle,true);
        await until(()=>js("!$('hideIdle').disabled"),'ready');
        await js("$('hideIdle').click()");
        await until(()=>visible,'paperclip restored');
        await js("$('setupTab').click()");
        await until(()=>js("!$('setup').hidden && !$('refresh').disabled"),'setup tab');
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
        assert(await js("!!document.querySelector('[data-hook=reloadCodex]')"),'offer a reload for an empty /hooks view');
        assert.match(await js("$('codexResult').textContent"),/new terminal tab/);
        const hooksFile=path.join(process.env.CODEX_HOME,'hooks.json');
        const before=fs.readFileSync(hooksFile,'utf8');
        await action('reloadCodex');
        assert.match(await js("$('codexResult').textContent"),/new terminal tab/);
        assert.equal(fs.readFileSync(hooksFile,'utf8'),before);
        await checkSetup(win,js);
        // Another chat may have the old list even after trust was granted elsewhere.
        await action('reloadCodex');
        assert.match(await js("$('codexResult').textContent"),/new terminal tab/);
        await action('removeCodex');
        assert.equal(inspectHooks('codex').configured,'absent');
        assert(await js("$('hookGuide').hidden && !document.querySelector('[data-hook=reloadCodex]').offsetHeight"),'guide and reload hidden after removing Codex hooks');
        await action('claude');
        assert.equal(inspectHooks('claude').interactive,false);
        await action('interactive');
        assert.equal(inspectHooks('claude').interactive,true);
        await action('claude');
        assert.equal(inspectHooks('claude').interactive,false);
        await action('removeClaude');
        assert.equal(inspectHooks('claude').configured,'absent');
        await checkNotifications(win,js);
        await js("$('setupTab').click()");
        await until(()=>js("!$('setup').hidden && !$('refresh').disabled"),'provider refresh');
        await action('codex');
        await js("$('guide').click()");
        await until(()=>js("!$('welcome').hidden && !$('refresh').disabled && $('testPopup').offsetHeight>0 && !$('testPopup').disabled"),'test popup button');
        await js("$('testPopup').click()");
        await until(()=>js("notificationState.history.some(event=>event.app==='Bindy test')"),'test popup in history');
        assert(await js("$('welcomeStep').dataset.verified!=='true'"),'sample alert cannot verify a real delivery');
        const {send}=require('../src/pipe.cjs'), {normalize}=require('../src/events.cjs');
        assert(send(normalize('codex',{hook_event_name:'Stop',session_id:'guide',cwd:'/tmp/guide',last_assistant_message:'Manual prompt complete.'})));
        await until(()=>js("$('welcomeStep').dataset.verified==='true'"),'verify delivery from a provider hook');
        console.log('Settings IPC passed. All themes, accent colors, animation, hide when idle, refresh and persistence.');
        app.quit();
      } catch(e){ console.error(e.message); app.exit(1); }
    });
  });
  async function checkPersonality(win,js) {
    const selected='document.querySelector("input[name=personality]:checked").value';
    const file=path.join(process.env.BINDY_HOME,'appearance.json');
    assert.equal(await js(selected),'friendly');
    assert.equal(await main('document.documentElement.dataset.personality'),'friendly');
    if (process.env.BINDY_TEST_CAPTURE) {
      await pause(120);
      const destination=process.env.BINDY_TEST_CAPTURE.replace(/\.png$/i,'')+'-personality.png';
      fs.writeFileSync(destination,(await win.webContents.capturePage()).toPNG());
    }
    const descriptions=new Set();
    for (const mode of ['professional','chaotic','friendly']) {
      await js('document.querySelector("input[name=personality][value='+mode+']").click()');
      await until(()=>main("document.documentElement.dataset.personality==='"+mode+"'"),'personality '+mode);
      await until(()=>js("!$('animate').disabled"),'appearance saved');
      assert.equal(await js(selected),mode);
      descriptions.add(await js("$('personalityHint').textContent"));
      assert.equal(JSON.parse(fs.readFileSync(file,'utf8')).personality,mode);
    }
    assert.equal(descriptions.size,3);
    assert(!descriptions.has(''));
    const reduced=await js("matchMedia('(prefers-reduced-motion: reduce)').matches");
    assert.equal(await js("$('personalityPreview').disabled"),reduced);
    if (!reduced) {
      const before=fs.readFileSync(file,'utf8');
      await js("$('personalityPreview').onclick()");
      assert.equal(await js("$('personalityStatus').textContent"),'');
      assert.equal(fs.readFileSync(file,'utf8'),before,'preview never saves a preference');
    }
    console.log('Personality defaults, selection, persistence and preview controls passed.');
  }
  async function checkShortcuts(js) {
    assert(item('Sessions…') && item('Jump to latest request'));
    assert(bindings.has('CommandOrControl+Alt+B'));
    await bindings.get('CommandOrControl+Alt+B')();
    await until(()=>main('review.active'),'review shortcut');
    await main("$('reviewExit').click()");
    await until(()=>returned===1,'restore previous app on review exit');
    assert(await js("$('reviewRecord').offsetHeight>0"));
    assert.equal(await js("!$('captureRow').hidden && !$('selectionRow').hidden"),process.platform==='darwin');
    if(process.platform==='darwin'){
      assert(bindings.has('CommandOrControl+Shift+S') && bindings.has('CommandOrControl+Alt+4'));
      await bindings.get('CommandOrControl+Alt+4')();
      assert.deepEqual(handoffs,[],'cancelling leaves the composer closed');
      captured={sources:[{png:Buffer.from('fixture')}]};
      await bindings.get('CommandOrControl+Alt+4')();
      await bindings.get('CommandOrControl+Shift+S')();
      assert.deepEqual(handoffs,[captured,{text:'Selected example'}]);
      await js("$('selectionOff').click()");
      await until(()=>!bindings.has('CommandOrControl+Shift+S'),'turn off selected text shortcut');
      await js("$('selectionReset').click()");
      await until(()=>bindings.has('CommandOrControl+Shift+S'),'restore selected text shortcut');
    }
    const key='CommandOrControl+Shift+Enter';
    assert(bindings.has(key) && bindings.has('CommandOrControl+Shift+B'));
    await js("$('off').click()");
    await until(()=>js("state.shortcut==='' && $('off').disabled && $('record').textContent==='Set keys'"),'Quick ask disabled');
    assert(!bindings.has('CommandOrControl+Shift+Space'));
    await js("$('reset').click()");
    await until(()=>js("state.registered && !$('off').disabled"),'Quick ask restored');
    assert(bindings.has('CommandOrControl+Shift+Space'));
    await js("$('jumpOff').click()");
    await until(()=>js("state.shortcuts.jump.shortcut===''"),'jump disabled');
    assert(!bindings.has(key));
    await js("$('jumpReset').click()");
    await until(()=>js("state.shortcuts.jump.registered"),'jump restored');
    assert(bindings.has(key));
    const press=async code=>js("$('dashboardRecord').click(); $('dashboardRecord').dispatchEvent(new KeyboardEvent('keydown',{key:'x',code:"+JSON.stringify(code)+",metaKey:state.mac,ctrlKey:!state.mac,shiftKey:true}))");
    await press('Enter');
    await until(()=>js("$('error').textContent.includes('unavailable')"),'shortcut conflict');
    assert(bindings.has('CommandOrControl+Shift+B'));
    await press('KeyY');
    await until(()=>bindings.has('CommandOrControl+Shift+Y'),'dashboard shortcut changed');
    await until(()=>js("state.shortcuts.dashboard.shortcut==='CommandOrControl+Shift+Y'"),'settings reflect change');
    await js("$('dashboardReset').click()");
    await until(()=>js("state.shortcuts.dashboard.shortcut==='CommandOrControl+Shift+B'"),'restored dashboard shortcut');
    assert(!bindings.has('CommandOrControl+Shift+Y'));
    console.log('Dashboard and jump shortcuts, conflict detection, reset and Off passed.');
  }
  async function checkSetup(win,js) {
    const ready=count=>until(()=>js("!$('refresh').disabled && document.querySelector('#codex .pill').textContent==='"+count+" of 4 ready'"),count+' Codex hooks ready');
    const trust=events=>fs.writeFileSync(path.join(process.env.BINDY_HOME,'fixture-trust.json'),JSON.stringify(events));
    await ready(0);
    assert(await js("$('hookGuide').offsetHeight>0 && !$('nextStep').hidden"));
    assert.equal(await js("$('checklist').children.length"),4);
    const next=await js("$('nextStep').textContent");
    assert.match(next,/Stop/);
    assert.match(next,/Bindy · Turn finished/);
    await js("$('generalTab').click()");
    assert(await js("$('setup').hidden"));
    item('Set up Codex alerts…').click();
    await until(()=>js("!$('setup').hidden"),'tray opens setup');
    await ready(0);
    if (process.env.BINDY_TEST_CAPTURE) {
      await pause(120);
      const file=process.env.BINDY_TEST_CAPTURE.replace(/\.png$/i,'')+'-setup.png';
      fs.writeFileSync(file,(await win.webContents.capturePage()).toPNG());
    }
    await js("$('copyHooks').click()");
    await until(()=>copied==='/hooks','copy exact hook command');
    const file=path.join(process.env.CODEX_HOME,'hooks.json');
    const config=JSON.parse(fs.readFileSync(file));
    delete config.hooks.Stop[0].hooks[0].statusMessage;
    fs.writeFileSync(file,JSON.stringify(config));
    await js("$('refresh').click()");
    await ready(0);
    assert.match(await js("$('nextStep').textContent"),/Unnamed hook/);
    trust(['Stop']);
    await js("window.dispatchEvent(new Event('focus'))");
    await ready(1);
    assert.equal(await js("$('stepEvent').textContent"),'PreToolUse');
    trust(['Stop','PreToolUse','PermissionRequest','UserPromptSubmit']);
    await js("$('refresh').click()");
    await ready(4);
    assert(await js("$('nextStep').hidden && !$('codexResult').textContent"),'no stale guidance after trusting all four hooks');
    console.log('Setup guide, tray shortcut, focus and manual trust refresh passed.');
  }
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
    await expect("!$('setup').hidden");
    await js("$('setupTab').dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowLeft',bubbles:true}))");
    await expect("!$('general').hidden");
    await click('#notificationsTab',"!$('notifications').hidden");
    const set=async (id,value,expectation)=>{
      await js("$('"+id+"').value='"+value+"'; $('"+id+"').dispatchEvent(new Event('change',{bubbles:true}))");
      await expect(expectation);
    };
    assert(await js("historyRow({kind:'done',app:'Codex',time:Date.now(),silenced:true,short:true}).querySelector('.quiet').textContent==='Short task'"));
    assert(await js("historyRow({kind:'done',app:'Codex',time:Date.now(),failed:true}).querySelector('.entry b').textContent==='Task failed'"));
    await set('minimumSeconds',10,'notificationState.minimumSeconds===10');
    await click('#showCompletions',"!notificationState.showCompletions && $('minimumSeconds').disabled && $('groupCompletions').disabled");
    alert('quiet','/fixtures/done','All checks passed.');
    await expect("notificationState.history[0]?.cause==='completions' && $('history').textContent.includes('Completion alerts were off')");
    assert(await main('compact'),'Successful completion stays in history without opening the paperclip');
    await click('#clearHistory', "!$('empty').hidden");
    await click('#showCompletions',"notificationState.showCompletions && !$('minimumSeconds').disabled && $('minimumSeconds').value==='10' && !$('groupCompletions').disabled");
    await set('minimumSeconds',0,'notificationState.minimumSeconds===0');
    await click('#groupCompletions','!notificationState.groupCompletions');
    await click('#groupCompletions','notificationState.groupCompletions');
    await js("$('soundControls').open=true");
    await set('sound-question',38,'notificationState.sounds.question===38');
    await click('[data-preview=question]',"true");
    await until(()=>previews.length===1,'one sound preview');
    assert.deepEqual(previews,[{kind:'question',volume:38}]);
    await set('sound-question',0,'notificationState.sounds.question===0');
    await js("$('soundControls').open=false");
    if (process.platform==='darwin') {
      await click('#quietFocused',"notificationState.quietFocused && $('quietFocused').checked");
      assert.equal(JSON.parse(fs.readFileSync(path.join(process.env.BINDY_HOME,'notifications.json'))).quietFocused,true);
      assert(await js("historyRow({kind:'done',app:'Codex',time:Date.now(),silenced:true,focused:true}).querySelector('.quiet').textContent==='Focused pane'"));
      await set('remindSeconds',10,'notificationState.remindSeconds===10');
      await click('#quietFocused',"!notificationState.quietFocused && !$('quietFocused').checked");
    } else assert(await js("$('quietFocused').closest('label').hidden"));
    await click('#dnd',"notificationState.dnd");
    assert(await js("$('testQuestion').disabled && $('testQuestionResult').textContent.includes('Resume')"));
    assert(item('Do Not Disturb').checked);
    await click('#setupTab',"!$('pausedSetup').hidden");
    await click('#testPopup',"$('testResult').textContent.includes('paused')");
    await click('#pausedSetup',"!$('notifications').hidden && !notificationState.history.length");
    alert('a','/fixtures/a/orbit','The replay finished <strong>cleanly</strong>.');
    await expect("$('history').children.length===1");
    assert(await js("!$('history').querySelector('strong') && $('history').textContent.includes('<strong>')"));
    assert(await js("!!$('history').querySelector('.quiet')"));
    assert(await js("$('history').querySelector('.delivery').textContent.includes('Do Not Disturb')"));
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
    assert(await js("$('history').firstElementChild.querySelector('.delivery').textContent.includes('project was muted')"));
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
    alert('session','/fixtures/sessions','One check passed.');
    await until(()=>main("shown && !compact && !$('sessionMute').hidden"),'session mute control');
    await main("$('sessionMute').click()");
    await expect("notificationState.mutedSessions.length===1 && !$('mutedSessions').hidden");
    assert(await js("$('mutedSessionList').textContent.includes('Codex · sessions')"));
    await until(()=>main("$('sessionMute').textContent==='Unmute session'"),'session muted');
    await main("$('dismiss').click()");
    await until(()=>main('compact'),'session alert dismissed');
    alert('session','/fixtures/sessions','Two checks passed.');
    await expect("notificationState.history[0]?.cause==='session' && $('history').textContent.includes('session was muted')");
    assert(await main('compact'),'Muted session stays in history without opening the paperclip');
    await click('#clearHistory', "!$('empty').hidden && !$('mutedSessions').hidden");
    await click('#mutedSessionList button', "$('mutedSessions').hidden && !notificationState.mutedSessions.length");
    await click('#testQuestion',"state.testState==='pending' && notificationState.history[0]?.outcome==='shown'");
    await until(()=>main("shown?.localTest && !compact && $('replySubmit').disabled"),'local question displayed');
    const ticket=await main('shown.ticket');
    assert(await main("$('route').textContent.includes('Local test') && $('terminal').hidden"));
    await main("document.querySelector('.choiceOption').click(); $('replySubmit').click()");
    await expect("state.testState==='answered' && $('testQuestionResult').textContent.includes('Reply received')");
    await until(()=>main("shown?.receipt==='Test reply received.'"),'local test receipt');
    assert.equal(await main("ui.respond("+JSON.stringify(ticket)+",{decision:'accept'}).then(r=>r.error)"),
      'Test closed. Start another in Notifications.');
    await click('#testQuestion',"state.testState==='pending' && notificationState.history.length===2");
    await until(()=>main("!!shown?.action && shown.localTest"),'second local test');
    await main("const area=document.querySelector('.answerText'); area.value='Secret sample'; area.dispatchEvent(new Event('input')); $('replySubmit').click()");
    await expect("state.testState==='answered'");
    assert(await js("!JSON.stringify(notificationState).includes('Secret sample')"));
    await click('#clearHistory', "!$('empty').hidden");
    await click('#generalTab',"!$('general').hidden");
    console.log('Notification history, project and session mutes, completion alerts, DND, snooze and menu synchronization passed.');
  }
  require('../src/main.cjs');
}
