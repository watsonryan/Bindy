'use strict';
// This test deliberately uses a real globalShortcut and an isolated private pipe.
// It does not synthesize keystrokes or read the contents of any other window.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

const hidden=process.argv.includes('--idle');
const shortcut=hidden ? 'Control+Alt+Shift+J' : 'CommandOrControl+Shift+Space';
if (!process.versions.electron) {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-native-')));
  try {
    const env = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith('BINDY_') && name!=='BINDY_TEST_CAPTURE') delete env[name];
    Object.assign(env, { BINDY_HOME:dir, BINDY_TEST_NODE:process.execPath,
      CODEX_HOME:path.join(dir,'codex'), CLAUDE_CONFIG_DIR:path.join(dir,'claude') });
    if (hidden) {
      fs.writeFileSync(path.join(dir,'shortcut.json'),JSON.stringify(shortcut));
      fs.writeFileSync(path.join(dir,'appearance.json'),JSON.stringify({theme:'auto',accent:'blue',animate:true,hideIdle:true}));
    }
    const result = spawnSync(require('electron'), ['--user-data-dir='+path.join(dir,'app'), __filename, ...(hidden?['--idle']:[])],
      { stdio:'inherit', timeout:75000, env });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally { fs.rmSync(dir, { recursive:true, force:true,maxRetries:4 }); }
} else {
  const { app, screen, globalShortcut, BrowserWindow } = require('electron');
  app.once('browser-window-created', (_, win) => {
    const js = expression => win.webContents.executeJavaScript(expression);
    async function until(expression, check=()=>true) {
      for (let i=0; i<150; i++) {
        if (await js(expression) && check()) return;
        await sleep(16);
      }
      console.error({visible:win.isVisible(), focused:win.isFocused(), page:await js("[compact,document.hasFocus(),document.activeElement.id]")});
      throw Error('Timed out waiting for ' + expression);
    }
    win.webContents.once('did-finish-load', async () => {
      try {
        const registered = globalShortcut.isRegistered(shortcut);
        console.log({electron:process.versions.electron, displays:screen.getAllDisplays().length, shortcut, registered});
        if (hidden) {
          await until("!compact && shown?.kind==='question'",()=>win.isVisible());
          assert(!win.isFocused(),'Cold passive alert must leave the foreground alone');
          await js("$('dismiss').click()");
        }
        await until(registered ? "$('bubble').hidden" : "!$('warning').hidden");
        await sleep(700);
        if (hidden) {
          assert(registered,'Alternate test shortcut in use');
          assert(!win.isVisible(),'Idle launch should be hidden');
        }
        const hadFocus = win.isFocused();
        const samples = [], frames = [];
        for (let i = 0; i < 10; ++i) {
          const title = 'Which approach for sample ' + i + '?';
          const started = performance.now();
          const hook = spawnSync(process.env.BINDY_TEST_NODE,
            [path.resolve(__dirname,'../bin/notify.cjs'), 'codex'], {
              encoding:'utf8',timeout:3500,env:{BINDY_HOME:process.env.BINDY_HOME},
              input:JSON.stringify({hook_event_name:'PreToolUse',cwd:'/tmp/BindyDemo',
                tool_name:'message_user.request_user_input_async', session_id:'demo-'+i,
                tool_input:{questions:[{title}]}})
            });
          assert.equal(hook.status,0);
          assert.deepEqual(JSON.parse(hook.stdout),{});
          await until("!$('notice').hidden && $('noticeText').textContent===" + JSON.stringify(title));
          samples.push(Math.round(performance.now() - started));
          const rendered = await Promise.race([js('new Promise(done => requestAnimationFrame(() => done(true)))'),sleep(1500,false)]);
          if (rendered) frames.push(Math.round(performance.now() - started));
          assert.equal(win.isFocused(),hadFocus);
          assert(win.isVisible(),'Alert should be visible');
          assert.match(await js("$('noticeWhere').textContent"),/BindyDemo/);
          await js("$('dismiss').click()");
          await sleep(i*11+35);
          if (hidden) assert(!win.isVisible(),'Paperclip should hide on dismiss');
        }
        samples.sort((a,b)=>a-b);
        console.log({focusBeforeAlerts:hadFocus,focusAfterAlerts:win.isFocused(),
          hookToDomMs:samples, frameMs:frames, medianDomMs:(samples[4]+samples[5])/2});
        app.getAppMetrics();
        await sleep(3000);
        const metrics=app.getAppMetrics();
        console.log({processes:metrics.length, idleCpuPercent:Math.round(metrics.reduce((sum,p)=>sum+p.cpu.percentCPUUsage,0)*100)/100,
          residentMiB:Math.round(metrics.reduce((sum,p)=>sum+p.memory.workingSetSize,0)/1024)});
        if (hidden) {
          const started=performance.now();
          const demo=spawnSync(process.env.BINDY_TEST_NODE,[path.resolve(__dirname,'../bin/demo-alert.cjs'),'done'],
            {encoding:'utf8',timeout:3500,env:{BINDY_HOME:process.env.BINDY_HOME}});
          assert.equal(demo.status,0,demo.stderr);
          await until("!compact && shown?.kind==='done'");
          assert(win.isVisible() && !win.isFocused());
          let pauses=0;
          while (win.isVisible() && performance.now()-started<16000) {
            if (await js("$('notice').matches(':hover')")) pauses++;
            await sleep(200);
          }
          const durationMs=Math.round(performance.now()-started);
          console.log({completionVisibleMs:durationMs,hoverSamples:pauses});
          assert(!win.isVisible() && durationMs>=9400,'Completion should hide after its reading period');
        }
        // Exercise explicit quick-ask focus separately from passive delivery.
        const { quickAsk } = require('../src/main.cjs');
        quickAsk();
        await until("document.hasFocus() && document.activeElement===$('prompt')",()=>win.isFocused());
        assert(win.isFocused());
        if(process.env.BINDY_TEST_CAPTURE) {
          await sleep(350);
          const image=await win.webContents.capturePage();
          fs.writeFileSync(process.env.BINDY_TEST_CAPTURE+'-chat.png',image.toPNG());
        }
        await js("$('prompt').value = 'Draft retained'; document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await until("$('bubble').hidden");
        await sleep(100);
        assert(!win.isFocused(), 'Escape should release the panel');
        if (hidden) assert(!win.isVisible(),'Escape should hide the paperclip');
        quickAsk();
        await until("document.hasFocus() && document.activeElement===$('prompt') && $('prompt').value==='Draft retained'");
        const opened = new Promise(resolve=>app.once('browser-window-created',(_e,w)=>resolve(w)));
        await js("$('settings').click()");
        const prefs=await opened;
        assert.equal(BrowserWindow.getAllWindows().length,2);
        const settings = expr=>prefs.webContents.executeJavaScript(expr);
        if (prefs.webContents.isLoading()) await new Promise(r=>prefs.webContents.once('did-finish-load',r));
        await settings("$('setupTab').click()");
        for(let i=0;i<100 && !await settings("document.getElementById('codex').querySelector('p').textContent");i++) await sleep(60);
        assert.match(await settings("document.body.innerText"),/No Bindy hooks found|Install to get alerts/);
        assert.match(await settings("$('codex').querySelector('small').textContent"),/Last alert/);
        assert.equal(await settings("$('online').textContent"),'Notifications only');
        if (process.env.BINDY_TEST_CAPTURE) {
          const image=await prefs.webContents.capturePage();
          fs.writeFileSync(process.env.BINDY_TEST_CAPTURE,image.toPNG());
        }
        await settings("$('generalTab').click()");
        await settings("$('record').click(); $('record').dispatchEvent(new KeyboardEvent('keydown',{key:'p',code:'KeyP',ctrlKey:true,altKey:true,shiftKey:true}))");
        await sleep(200);
        const newKey=process.platform==='darwin'?'Control+Alt+Shift+P':'CommandOrControl+Alt+Shift+P';
        assert(globalShortcut.isRegistered(newKey),await settings("$('error').textContent"));
        assert(!globalShortcut.isRegistered(shortcut));
        if (hidden) await settings("window.preferences.shortcut("+JSON.stringify(shortcut)+")");
        else await settings("$('reset').click()");
        await sleep(150);
        assert.equal(globalShortcut.isRegistered(shortcut),registered);
        prefs.close();
        console.log('Quick-ask focus, Escape, draft, hook status, and shortcut recording passed.');
        app.quit();
      } catch (e) { console.error(e); app.exit(1); }
    });
  });
  require('../src/main.cjs');
  if (hidden) app.whenReady().then(async()=>{
    await sleep(300);
    assert.equal(BrowserWindow.getAllWindows().length,0,'cold launch should have no browser window');
    const hook=spawnSync(process.env.BINDY_TEST_NODE,[path.resolve(__dirname,'../bin/demo-alert.cjs'),'question'],
      {encoding:'utf8',timeout:3500,env:{BINDY_HOME:process.env.BINDY_HOME}});
    assert.equal(hook.status,0,hook.stderr);
  }).catch(e=>{console.error(e);app.exit(1);});
}
