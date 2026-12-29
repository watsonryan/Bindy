'use strict';
// Real Electron renderer, IPC, setup and hook processes. A private profile
// receives synthetic inputs only. No Claude CLI or reviewed command runs.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const notify = path.resolve(__dirname,'../bin/notify.cjs');

if (!process.versions.electron) {
  const home = fs.realpathSync.native(fs.mkdtempSync('/tmp/bindy-claude-'));
  try {
    const env = {
      HOME:home, TMPDIR:home, PATH:home, BINDY_HOME:home, BINDY_TEST_NODE:process.execPath,
      CLAUDE_CONFIG_DIR:path.join(home,'claude'), CODEX_HOME:path.join(home,'codex')
    };
    fs.symlinkSync(process.execPath,path.join(home,'node'));
    const setup = spawnSync(process.execPath,[path.resolve(__dirname,'../bin/setup.cjs'),
      'install','claude-interactive'],{cwd:home,env,encoding:'utf8',timeout:5000});
    assert.ifError(setup.error);
    assert.equal(setup.status,0,setup.stderr);
    const args = process.platform === 'linux' ?
      ['--ozone-platform=headless','--disable-gpu','--screen-info={1280x800}'] : [];
    const desktop = spawnSync(require('electron'),[...args,'--user-data-dir='+path.join(home,'data'),__filename],
      {cwd:home,env,stdio:['ignore','inherit','inherit'],timeout:35000});
    assert.ifError(desktop.error);
    assert.equal(desktop.status,0,'Claude desktop integration failed');
  } finally { fs.rmSync(home,{recursive:true,force:true,maxRetries:4}); }
} else {
  const { app, globalShortcut } = require('electron');
  const { BINDY_HOME:home, BINDY_TEST_NODE:node, CLAUDE_CONFIG_DIR:profile } = process.env;
  assert(home && node && profile === path.join(home,'claude') && process.env.HOME === home);
  if (process.platform === 'darwin') app.setActivationPolicy('prohibited');
  globalShortcut.register = () => true;
  globalShortcut.unregister = () => {};
  // Keep the end-to-end expiry check short while exercising the actual timer.
  const claude=require('../src/claude.cjs'), create=claude.createClaude;
  claude.createClaude=options=>create({...options,timeoutMs:2800});
  // Keep all system controls and tray icons out of this hidden window test.
  let notifications;
  require('../src/controls.cjs').controls = opts => (notifications=opts.notifications, {
    hasTray:false, setCount(){}, observed(){}, connection(){}, dispose(){}
  });
  const {hooks} = JSON.parse(fs.readFileSync(path.join(profile,'settings.json'),'utf8'));
  const quote = value => "'" + value.replaceAll("'", "'\"'\"'") + "'";
  const children = new Set();
  function hook(payload) {
    const handler = hooks[payload.hook_event_name][0].hooks[0];
    // Run exactly the installed command, without interpreting shell input.
    assert.equal(handler.command,[quote(node),quote(notify),'claude','--bindy-claude-review'].join(' '));
    assert(!handler.async && handler.timeout > 55);
    const child = spawn(node,[notify,'claude','--bindy-claude-review'],{
      cwd:home,env:{HOME:home,PATH:home,BINDY_HOME:home,CLAUDE_CONFIG_DIR:profile},timeout:12000
    });
    children.add(child);
    let output='', diagnostic='';
    child.stdout.on('data',chunk=>output+=chunk);
    child.stderr.on('data',chunk=>diagnostic+=chunk);
    child.stdin.end(JSON.stringify(payload));
    const result = new Promise(resolve=>child.once('close',code=>{children.delete(child); resolve(code);}));
    return {
      pending:()=>children.has(child) && !output,
      async read() {
        assert.equal(await result,0);
        assert.equal(diagnostic,'');
        return output ? JSON.parse(output) : null;
      }
    };
  }
  app.once('browser-window-created',(_,win)=>{
    let activations=0;
    win.show = win.focus = () => { activations++; };
    win.showInactive = () => {};
    win.webContents.setBackgroundThrottling(false);
    const exec = js=>win.webContents.executeJavaScript(js);
    async function waitFor(fn,label) {
      for(let i=0;i<120;i++) {
        if(await fn()) return;
        await sleep(40);
      }
      throw Error('Timed out waiting for '+label);
    }
    const shown = selector => waitFor(()=>exec('!!document.querySelector('+
      JSON.stringify(selector)+')?.getClientRects().length'),selector);
    const click = selector => exec('document.querySelector('+JSON.stringify(selector)+').click()');
    const key = key=>exec('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:'+JSON.stringify(key)+'}))');
    const quiet = ()=>waitFor(()=>exec('compact && !notices.length'),'quiet reply');
    const receipt = label => waitFor(()=>exec("document.querySelector('#noticeTitle').textContent==="+
      JSON.stringify(label)),label);
    win.webContents.once('did-finish-load',async()=>{
      try {
        await waitFor(()=>fs.existsSync(path.join(home,'claude-'+process.pid+'.sock')),'private hook listener');
        await waitFor(()=>exec("document.querySelector('#bubble').hidden && innerWidth===154"),'ready clip');
        const base = {session_id:'fixture-mission',cwd:path.join(home,'mission'),permission_mode:'default'};
        const questions = [{question:'Which reference frame?',header:'Frame',multiSelect:false,
          options:[{label:'ICRF',description:'Inertial'},{label:'ITRF',description:'Earth fixed'},
            {label:'ENU',description:'Local horizon'},{label:'RTN',description:'Orbital'}]}];
        const question = hook({...base,permission_mode:'auto',hook_event_name:'PreToolUse',tool_name:'AskUserQuestion',
          tool_use_id:'fixture-call',tool_input:{questions}});
        await shown('.choiceOption');
        assert.deepEqual(await exec("Array.from(document.querySelectorAll('.providerState'),p=>[p.textContent,p.dataset.state])"),
          [['Claude Code','interactive']]);
        assert.deepEqual(await exec("Array.from(document.querySelectorAll('.choiceOption b'), b=>b.textContent)"),
          ['ICRF','ITRF','ENU','RTN']);
        assert(await exec("document.querySelector('#route').textContent.includes('Claude Code')"));
        assert(await exec("document.querySelector('#origin').hidden && document.querySelector('.answerText').hidden"));
        assert.match(await exec("document.querySelector('.expires').textContent"),/\d+s left/);
        assert(await exec("document.querySelector('#replySubmit').disabled"));
        await key('ArrowDown');
        assert(await exec("document.activeElement===document.querySelector('.choiceOption') && $('replySubmit').disabled"));
        await key('2');
        assert(await exec("document.querySelectorAll('.choiceOption')[1].getAttribute('aria-pressed')==='true'"));
        assert(question.pending(),'selecting a choice must not submit');
        await click('#replySubmit');
        assert.deepEqual(await question.read(),{hookSpecificOutput:{hookEventName:'PreToolUse',
          permissionDecision:'allow',updatedInput:{questions,answers:{'Which reference frame?':'ITRF'}}}});
        await quiet();

        const batch=[{...questions[0],multiSelect:true},{...questions[0],question:'Which epoch?'}];
        const askBatch = id=>hook({...base,hook_event_name:'PreToolUse',tool_name:'AskUserQuestion',
          tool_use_id:id,tool_input:{questions:batch}});
        const next=askBatch('mixed');
        await shown('.choiceOption');
        await key('1');
        await click('.customAnswer');
        await exec("document.querySelectorAll('.choiceOption')[1].click()");
        assert.deepEqual(await exec("Array.from(document.querySelectorAll('.choiceOption[aria-pressed=true] b'),b=>b.textContent)"),['ITRF']);
        await click('.customAnswer');
        await click('.customAnswer');
        assert.equal(await exec("document.querySelector('.choiceOption[aria-pressed=true] b').textContent"),'ITRF');
        await exec("document.querySelectorAll('.choiceOption')[1].click();document.querySelector('.choiceOption').focus()");
        await key('1');
        await key('3');
        assert(await exec("document.querySelectorAll('.choiceOption[aria-pressed=true]').length===2 && $('replySubmit').disabled"));
        await exec("document.querySelectorAll('.customAnswer')[1].click()");
        await key('2');
        await exec("document.activeElement.value='J2000'; document.activeElement.dispatchEvent(new Event('input'))");
        assert(next.pending());
        await click('#replySubmit');
        assert.deepEqual((await next.read()).hookSpecificOutput.updatedInput.answers,
          {'Which reference frame?':'ICRF, ENU','Which epoch?':'J2000'});
        await quiet();

        const timed=askBatch('timed');
        await shown('.choiceOption');
        await waitFor(()=>exec("shown?.expired"),'terminal fallback after expiry');
        assert.equal(await timed.read(),null);
        assert(await exec("!$('replySubmit') && $('route').textContent.includes('expired')"));
        await click('#dismiss');

        const unsupported=hook({...base,hook_event_name:'PreToolUse',tool_name:'AskUserQuestion',
          tool_use_id:'unsupported',tool_input:{questions,answers:{}}});
        assert.equal(await unsupported.read(),null);
        await waitFor(()=>exec("shown?.reviewIssue==='unsupported'"),'reason on passive preview');
        assert(await exec("!$('replySubmit') && $('route').textContent.includes('request format')"));
        await click('#dismiss');

        const command='printf fixture-only';
        for (const [selector,behavior] of [['#approveOnce','allow'],['#declineOnce','deny'],['#useTerminal',null]]) {
          const approval = hook({...base,hook_event_name:'PermissionRequest',tool_name:'Bash',
            tool_input:{command,description:'Synthetic command'},
            permission_suggestions:[{type:'addRules',destination:'userSettings'}]});
          await shown('#approveOnce');
          assert.equal(await exec("document.querySelector('.command').textContent"),command);
          assert.equal(await exec("document.querySelector('.cwd').textContent"),base.cwd);
          assert(approval.pending(),'displaying a command must not decide');
          await click(selector);
          assert.deepEqual(await approval.read(),behavior ?
            {hookSpecificOutput:{hookEventName:'PermissionRequest',decision:{behavior}}} : null);
          await receipt(behavior ? 'Reply sent to hook.' : 'Request closed.');
        }
        notifications.change({type:'dnd',enabled:true});
        const silent = hook({...base,hook_event_name:'PermissionRequest',tool_name:'Bash',tool_input:{command}});
        assert.equal(await silent.read(),null,'Quiet review must release the terminal without a decision');
        assert.equal(notifications.snapshot().history[0].silenced,true);
        assert(!activations && !win.isFocused() && !win.isVisible(),'fixture must stay hidden');
        console.log('Claude desktop integration passed.');
        app.quit();
      } catch(err) {
        for (const child of children) child.kill();
        console.error(err);
        app.exit(1);
      }
    });
  });
  require('../src/main.cjs');
}
