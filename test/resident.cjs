'use strict';
// Exercise the actual Electron window, IPC, CLI hook scripts and private FIFO.
// The global key registration and the model executable are local test doubles.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');

// Optional local run: node test/resident.cjs --iterm [project] reveals the matching iTerm pane once.
const native = process.argv.includes('--iterm');
const terminal = require('../src/terminal.cjs');
if (native) assert(process.platform === 'darwin' && terminal.canTarget(terminal.origin(process.env)),
  'Run --iterm from a local iTerm session');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-resident-'));
  try {
    // Only the fixture and Node are on PATH, even if the user has installed CLIs.
    fs.symlinkSync(process.execPath, path.join(dir, 'node'));
    fs.writeFileSync(path.join(dir, 'codex'), `#!/usr/bin/env node
      if (process.argv[2] === 'app-server') process.exit(0);
      const fs = require('node:fs');
      const env = process.env;
      const prompt = fs.readFileSync(0, 'utf8');
      const request = { prompt, args:process.argv.slice(2), internal:env.BINDY_INTERNAL, cwd:process.cwd() };
      fs.appendFileSync(env.BINDY_HOME + '/sent', JSON.stringify(request) + '\\n');
      const emit = event => console.log(JSON.stringify(event));
      emit({type:'thread.started',thread_id:'6287f06e-214c-4c5c-9367-1ffece414edd'});
      emit({type:'turn.started'});
      emit({type:'item.completed',item:{type:'agent_message',text:'Fixture answer'}});
      emit({type:'turn.completed'});
    `, { mode: 0o755 });
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (key.startsWith('BINDY_')) delete env[key];
    fs.writeFileSync(path.join(dir,'appearance.json'),JSON.stringify({theme:'auto',accent:'blue',animate:true,hideIdle:true}));
    Object.assign(env, { HOME:dir, CODEX_HOME:dir+'/codex-home', CLAUDE_CONFIG_DIR:dir+'/claude-home', PATH:dir, BINDY_HOME:dir, BINDY_TEST_NODE:process.execPath });
    if (native) env.BINDY_TEST_PROJECT = path.resolve(process.argv[process.argv.indexOf('--iterm')+1] || '.');
    const headless = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY;
    const args = headless ? ['--ozone-platform=headless','--disable-gpu','--screen-info={1280x800}'] : [];
    const proc = spawnSync(require('electron'), [...args, '--user-data-dir=' + path.join(dir, 'data'), __filename, ...(native ? ['--iterm'] : [])], {
      env, stdio: ['ignore','inherit','inherit'], timeout: 35000
    });
    if (proc.error) throw proc.error;
    process.exitCode = proc.status ?? 1;
  } finally { fs.rmSync(dir, {recursive:true,force:true,maxRetries:4}); }
} else {
  const { app, globalShortcut, dialog } = require('electron');
  const dir = process.env.BINDY_HOME;
  const log = path.join(dir,'sent');
  const keys = new Map();
  globalShortcut.register = (key, callback) => { keys.set(key, callback); return true; };
  globalShortcut.unregister = key => keys.delete(key);
  let folderPrompts = 0;
  dialog.showOpenDialog = async () => { folderPrompts++; return { canceled:true }; };

  const target = native ? process.env.ITERM_SESSION_ID : 'w1t3p2:11111111-2222-4333-8444-555555555555';
  const show = terminal.showTerminal;
  const requests = [];
  const paneChoices=[];
  terminal.showTerminal = async (route,{choosePane}) => {
    requests.push(route);
    if (requests.length === 1) return 'ambiguous';
    if (!native) {
      const {Menu}=require('electron');
      const popup=Menu.prototype.popup;
      try {
        Menu.prototype.popup=function({callback}){
          if (requests.length===3) this.items.find(i=>i.label==='Tab B').click();
          callback();
        };
        const choice=await choosePane(['Tab A','Tab B']);
        paneChoices.push(choice);
        return choice===1 ? true : 'cancelled';
      } finally { Menu.prototype.popup=popup; }
    }
    assert.equal(route.projectId, require('../src/events.cjs').projectInfo(process.env.BINDY_TEST_PROJECT).projectId);
    const {isFocused} = require('../src/iterm.cjs');
    assert.equal(await isFocused(route),false,'the Bindy fixture has focus');
    const opened = await show(route);
    if (opened === true) {
      assert.equal(await isFocused(route),true,'the verified iTerm pane has focus');
      console.log('Read-only native iTerm focus check passed before and after switching.');
    }
    return opened;
  };

  function notify(provider, event) {
    const result = spawnSync(process.env.BINDY_TEST_NODE, [path.resolve(__dirname, '../bin/notify.cjs'), provider], {
      env: { BINDY_HOME:dir, TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:target }, encoding:'utf8', timeout:4000,
      input: JSON.stringify({cwd:native ? process.env.BINDY_TEST_PROJECT : '/tmp/orbit', session_id:'sample-session', ...event})
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, provider === 'codex' ? '{}\n' : '');
  }

  const approval = {hook_event_name:'PermissionRequest',tool_name:'Bash',tool_input:{description:'Run the orbit tests'}};
  app.once('browser-window-created', (_, win) => {
    // Keep scripted input separate from real desktop keyboard and mouse events.
    // test:native exercises OS window focus with its own short-lived profile.
    const showFixture = win.show.bind(win), hideFixture = win.hide.bind(win);
    let visible=false, active=0, passive=0;
    win.isVisible=()=>visible;
    win.hide=()=>{visible=false;};
    win.showInactive=()=>{visible=true; passive++;};
    win.show=win.focus=()=>{visible=true; active++;};
    win.webContents.setBackgroundThrottling(false);
    const exec = s => win.webContents.executeJavaScript(s);
    async function waitFor(expression) {
      for (let i=0; i<80; i++) {
        if (await exec(expression)) return;
        await sleep(65);
      }
      throw Error('Timed out waiting for ' + expression + '. Window text: ' + await exec('document.body.innerText'));
    }
    const collapsed = "$('bubble').hidden && innerWidth===154";
    const chat = "!$('chat').hidden && !$('bubble').hidden && $('notice').hidden && document.activeElement===$('prompt')";
    async function expectNotice(kind, text) {
      await waitFor("!$('notice').hidden && !$('bubble').hidden && $('notice').dataset.kind===" + JSON.stringify(kind));
      assert((await exec("$('noticeText').textContent")).includes(text));
      assert(!fs.existsSync(log), 'An alert should never start an AI request');
    }
    win.webContents.once('did-finish-load', async () => {
      try {
        const shortcut = keys.get('CommandOrControl+Shift+Space');
        assert.equal(typeof shortcut, 'function');
        if (native) await expectNotice('done','Testing Show iTerm tab');
        else await expectNotice('approval','Run the orbit tests');
        for (let n=0; !visible && n<50; n++) await sleep(30);
        assert(visible && passive===1 && !active,'alert should appear without focus');
        assert(await exec("!$('settings').hidden && $('route').textContent.includes('Terminal only')"));
        if (process.platform === 'darwin') {
          assert(await exec("!$('terminal').hidden && $('terminal').textContent==='Show iTerm tab'"));
          assert(await exec("$('terminal').click(); $('terminal').click(); $('terminal').disabled"));
          await waitFor("!$('terminal').disabled && $('terminalHelp').textContent.length>0");
          assert(visible && requests.length === 1);
          assert(!await exec("$('terminalHelp').textContent.includes('Several iTerm panes')"));
          assert.equal(requests[0].provider, 'codex');
          assert.match(requests[0].projectId, /^[a-f0-9]{16}$/);
          assert(requests[0].term === 'iTerm.app' && requests[0].target === target);
          if (native) {
            showFixture();
            app.focus({steal:true});
            for (let i=0; i<40 && !win.isFocused(); i++) await sleep(30);
            assert(win.isFocused(), 'fixture must have focus before the reveal');
          } else {
            await exec("$('terminal').click()");
            await waitFor("!$('terminal').disabled");
            assert(visible && await exec("!compact && !$('terminalHelp').textContent"),
              'Cancelling the picker keeps the alert open without an error');
          }
          await exec("$('terminal').click()");
          await waitFor("compact || !$('terminal').disabled");
          assert(await exec("compact"),await exec("$('terminalHelp').textContent"));
          await waitFor(collapsed);
          if (native) hideFixture();
          assert.equal(requests.length, native ? 2 : 3);
          if(!native) assert.deepEqual(paneChoices,[undefined,1]);
          assert(requests[1].target === target);
          assert(!visible, 'successful retry folds the alert');
          console.log(native ? 'Native iTerm reveal passed.' : 'Terminal retry passed.');
          if (native) return app.quit();
          win.webContents.send('open-alerts');
          await waitFor("!$('alertList').hidden");
          await exec("$('alertRows').firstElementChild.click()");
          await expectNotice('approval','Run the orbit tests');
        }
        await exec("$('dismiss').click()");
        await waitFor(collapsed);
        assert(!visible,'dismiss hides paperclip');
        notify('codex',{session_id:'one',hook_event_name:'Stop',cwd:'/tmp/One',last_assistant_message:'12 tests passed.'});
        await expectNotice('done','12 tests passed.');
        assert.match(await exec("$('route').textContent"),/12 tests passed/);
        notify('codex',{session_id:'two',hook_event_name:'Stop',cwd:'/tmp/Two',last_assistant_message:'Built package.'});
        await waitFor("$('noticeTitle').textContent==='2 sessions finished.'");
        assert(await exec("$('terminal').hidden && $('projectMute').hidden && !$('seeSessions').hidden"));
        await exec("$('dismiss').click()");
        await waitFor(collapsed);
        assert.equal(await exec("$('count').textContent"),'0');
        notify('claude',{session_id:'three',hook_event_name:'StopFailure'});
        await waitFor("$('noticeType').textContent==='Turn failed'");
        await exec("$('dismiss').click()");
        await waitFor(collapsed);
        console.log('Grouped completions, metrics and failure alert passed.');
        notify('codex',{session_id:'formatted',hook_event_name:'Stop',last_assistant_message:
          'Running with **Friendly** and **Hide when idle** enabled.\n\n- **Questions** — curious lean\n- **Approvals** — review [`git status`](https://example.org/commit/123)'});
        await expectNotice('done','Running with Friendly');
        assert.deepEqual(await exec("Array.from($('noticeText').querySelectorAll('strong'),s=>s.textContent)"),
          ['Friendly','Hide when idle','Questions','Approvals']);
        assert.equal(await exec("$('noticeText').querySelectorAll('li').length"),2);
        assert.equal(await exec("$('noticeText').querySelector('code').textContent"),'git status');
        assert(!await exec("$('noticeText').textContent.includes('https://')"));
        assert(await exec("getComputedStyle($('noticeText').querySelector('p')).fontSize===getComputedStyle($('noticeText').querySelector('li')).fontSize"));
        await exec("$('inbox').click()");
        await waitFor("!$('alertList').hidden");
        assert.match(await exec("$('alertRows').firstElementChild.textContent"),/enabled\. · Questions — curious lean · Approvals — review git status/);
        assert(!await exec("$('alertRows').firstElementChild.textContent.includes('https://')"));
        await exec("$('alertRows').firstElementChild.click()");
        await expectNotice('done','Running with Friendly');
        await exec("$('dismiss').click()");
        await waitFor(collapsed);
        notify('claude',{session_id:'literal',hook_event_name:'PermissionRequest',tool_name:'Bash',
          tool_input:{description:'Keep **exact** text'}});
        await expectNotice('approval','Keep **exact** text');
        assert(await exec("!$('noticeText').querySelector('strong,li,code')"));
        await exec("$('dismiss').click()");
        await waitFor(collapsed);
        const question = {hook_event_name:'PreToolUse', tool_name:'functions.request_user_input_async',
          tool_use_id:'fixture-call', tool_input:{questions:[{title:'Which frame?'}]}};
        notify('codex', question);
        await expectNotice('question','Which frame?');
        assert(visible && !active,'question should appear without focus');
        assert.match(await exec("$('route').textContent"),/original terminal/);
        await exec("$('quit').click()");
        await waitFor(collapsed);
        assert(!win.isDestroyed(),'close button should keep the listener');
        win.webContents.send('open-alerts');
        await waitFor("!$('alertList').hidden");
        await exec("$('alertRows').firstElementChild.click()");
        await expectNotice('question','Which frame?');
        await exec("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await waitFor(collapsed);
        assert(!visible);
        // A new completion should not pop a deferred question back open.
        notify('claude', {hook_event_name:'Stop', last_assistant_message:'All checks passed.'});
        await expectNotice('done','All checks passed.');
        assert(visible && !active);
        await sleep(9650);
        await waitFor(collapsed);
        assert(!visible,'completion timed out and hid the paperclip');
        assert.equal(await exec("$('count').textContent"),'1','deferred question retained');
        win.webContents.send('open-alerts');
        await waitFor("!$('alertList').hidden && $('alertRows').children.length===1");
        await exec("$('alertRows').firstElementChild.click()");
        await expectNotice('question','Which frame?');
        // The FIFO may deliver a duplicate and two later Stop hooks from this
        // same session. None proves that the structured question was answered.
        await exec("window.updates = 0; window.bindy.notice(() => window.updates++); true");
        notify('codex', {hook_event_name:'Stop', last_assistant_message:'Finished one step.'});
        notify('codex', question);
        notify('codex', {hook_event_name:'Stop', last_assistant_message:'More context?'});
        await waitFor('window.updates===3');
        await expectNotice('question','Which frame?');
        assert.equal(await exec("$('count').textContent"), '2');
        assert(await exec("document.activeElement!==$('prompt')"));
        await exec("$('next').click()");
        await expectNotice('question','More context?');
        assert.equal(await exec("$('noticeType').textContent"), 'Possible question');
        await exec("$('dismiss').click()");
        await expectNotice('question','Which frame?');
        shortcut();
        await waitFor(chat);
        assert(visible && active,'shortcut should focus Quick ask');
        assert(await exec("$('detach').hidden && $('prompt').value===''"));
        // Verify delivery independently of the UI so this check can't pass if an alert was dropped.
        await exec("$('prompt').value='What is a parsec?'; $('prompt').setSelectionRange(4,9)");
        notify('claude', approval);
        await waitFor('window.updates===4');
        assert(await exec(chat));
        assert(await exec("!$('peek').hidden && $('peek').textContent.includes('Approval requested')"));
        assert.deepEqual(await exec("[$('prompt').selectionStart,$('prompt').selectionEnd]"), [4,9]);
        await exec("$('peek').click()");
        await expectNotice('approval','Run the orbit tests');
        await exec("$('separate').click()");
        await waitFor(chat);
        await exec("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape'}))");
        await waitFor(collapsed);
        shortcut();
        await waitFor(chat);
        assert.equal(await exec("$('prompt').value"),'What is a parsec?');
        assert(!fs.existsSync(log));
        await exec("$('send').click()");
        await waitFor("$('status').textContent==='Done'");
        assert.equal(folderPrompts, 0);
        assert.equal(await exec("$('history').lastChild.textContent"), 'Fixture answer');
        const calls = fs.readFileSync(log,'utf8').trim().split('\n').map(JSON.parse);
        assert.equal(calls.length, 1);
        const [call] = calls;
        assert.equal(call.prompt, 'What is a parsec?');
        assert.equal(call.internal, '1');
        assert.equal(call.cwd, fs.realpathSync(path.join(dir,'quick')));
        assert(call.args.includes('--skip-git-repo-check'));
        assert(call.args.includes('read-only'));
        console.log('Resident integration passed.');
        app.quit();
      } catch (err) { console.error(err); app.exit(1); }
    });
  });
  require('../src/main.cjs');
  app.whenReady().then(async()=>{
    await sleep(250);
    assert.equal(require('electron').BrowserWindow.getAllWindows().length,0,'idle launch should not create a renderer');
    notify('codex', native ? {hook_event_name:'Stop',last_assistant_message:'Testing Show iTerm tab.'} : approval);
  }).catch(e=>{ console.error(e);app.exit(1); });
}
