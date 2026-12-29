'use strict';
// Real Electron, IPC, hook scripts, FIFO, and application routing. The only
// Codex transport is the in-memory socket below. Never contact a user session.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-interactive-'));
  try {
    const env = { ...process.env };
    for (const key of Object.keys(env)) if (/^(BINDY|CODEX|CLAUDE|OPENAI|ANTHROPIC)_/.test(key)) delete env[key];
    Object.assign(env, { PATH:dir, HOME:dir, BINDY_HOME:dir, BINDY_TEST_NODE:process.execPath });
    const headless = process.platform === 'linux' && !env.DISPLAY && !env.WAYLAND_DISPLAY;
    const args = headless ? ['--ozone-platform=headless','--disable-gpu','--screen-info={1280x800}'] : [];
    const proc = spawnSync(require('electron'), [...args, '--user-data-dir=' + path.join(dir, 'data'), __filename], {
      env, stdio:['ignore','inherit','inherit'], timeout:45000
    });
    if (proc.error) throw proc.error;
    process.exitCode = proc.status ?? 1;
  } finally { fs.rmSync(dir, { recursive:true, force:true,maxRetries:4 }); }
} else {
  const { app, globalShortcut } = require('electron');
  globalShortcut.register = () => true;
  globalShortcut.unregister = () => {};
  const A = '0199a213-81c0-7800-8aa1-bbab2a035a53';
  const B = '0199a213-81c0-7800-8aa1-bbab2a035a54';
  const cwd = '/work/mission', turnId = 't1';
  const sockets = new Map(), replies = [], methods = [], steers = [];
  const resolve = (threadId,requestId) => sockets.get(threadId).receive({
    method:'serverRequest/resolved',params:{threadId,requestId}
  });

  require('../src/transport.cjs').openCodex = () => {
    const socket = new EventEmitter();
    socket.readyState = 1;
    socket.receive = message => socket.emit('message',JSON.stringify(message));
    socket.close = () => {
      if (socket.readyState !== 3) { socket.readyState = 3; socket.emit('close',1000); }
    };
    socket.send = (bytes,callback) => {
      if (callback) queueMicrotask(() => callback());
      const m = JSON.parse(bytes);
      if (!m.method) {
        replies.push({thread:socket.thread, id:m.id, result:m.result});
        // Leave #20 in flight so we can simulate a disconnect offscreen.
        if (m.id !== 20) setImmediate(() => resolve(socket.thread,m.id));
        return;
      }
      methods.push(m.method);
      let result;
      switch (m.method) {
        case 'initialize':
          result = { userAgent:'test',codexHome:'/mock',platformFamily:'unix',platformOs:'linux' };
          break;
        case 'thread/loaded/list':
          result = { data:[A,B],nextCursor:null };
          break;
        case 'thread/read':
        case 'thread/resume': {
          const id = m.params.threadId;
          result = {approvalsReviewer:'auto_review',thread:{id,source:'cli',name:id === A ? 'Navigation' : 'Simulation',
            cwd,status:{type:'active',activeFlags:[]},turns:[]}};
          if (m.method === 'thread/resume') { socket.thread = id; sockets.set(id,socket); }
          break;
        }
        case 'turn/steer':
          steers.push({thread:socket.thread,...m.params});
          result = {turnId:m.params.expectedTurnId};
          break;
        case 'thread/unsubscribe': result = {status:'unsubscribed'}; break;
        default: return;
      }
      queueMicrotask(() => socket.receive({id:m.id,result}));
    };
    process.nextTick(() => socket.emit('open'));
    return socket;
  };
  function watch(thread) {
    const result = spawnSync(process.env.BINDY_TEST_NODE, [path.resolve(__dirname,'../bin/notify.cjs'),'codex'], {
      env: {BINDY_HOME:process.env.BINDY_HOME},encoding:'utf8',timeout:4000,
      input: JSON.stringify({hook_event_name:'UserPromptSubmit',session_id:thread,turn_id:turnId,cwd,prompt:'Check tests'})
    });
    assert.ifError(result.error);
    assert.equal(result.status,0,result.stderr);
    assert.equal(result.stdout,'{}\n');
  }
  function approval(threadId,id) {
    sockets.get(threadId).receive({id,method:'item/commandExecution/requestApproval',
      params:{threadId,turnId,itemId:'cmd-' + id,startedAtMs:Date.now(),kind:'command',
        cwd,command:'ctest -N',reason:'List the tests',availableDecisions:['accept','decline','cancel']}});
  }
  app.once('browser-window-created', (_,win) => {
    // Keep scripted input separate from real desktop keyboard and mouse events.
    // test:native exercises OS window focus with its own short-lived profile.
    win.show = win.showInactive = win.focus = () => {};
    win.webContents.setBackgroundThrottling(false);
    const exec = s => win.webContents.executeJavaScript(s);
    const visible = selector => exec("!!document.querySelector(" + JSON.stringify(selector) + ")?.getClientRects().length");
    const click = selector => exec("document.querySelector(" + JSON.stringify(selector) + ").click()");
    const key = key => exec('document.activeElement.dispatchEvent(new KeyboardEvent("keydown",{bubbles:true,cancelable:true,key:'+JSON.stringify(key)+'}))');
    async function until(fn,label) {
      for (let i=0; i<100; ++i) {
        if (await fn()) return;
        await sleep(50);
      }
      throw Error('Timed out waiting for ' + label + '. Window text: ' + await exec('document.body.innerText'));
    }
    const show = selector => until(() => visible(selector),selector);
    const type = text => exec("(() => { const el = document.querySelector('.answerText'); el.value = " +
      JSON.stringify(text) + "; el.dispatchEvent(new Event('input',{bubbles:true})); })()");
    win.webContents.once('did-finish-load', async () => {
      try {
        await until(() => exec("document.querySelector('#bubble').hidden && innerWidth===154"),'resident clip');
        watch(A); watch(B);
        await until(() => sockets.has(A) && sockets.has(B), 'both threads to resume');
        assert.notEqual(sockets.get(A),sockets.get(B));
        const {send}=require('../src/pipe.cjs');
        const {normalize}=require('../src/events.cjs');
        for (let i=0;i<20;i++) {
          assert(send(normalize('codex',{hook_event_name:'PermissionRequest',session_id:A,turn_id:turnId,
            cwd,tool_name:'Bash',tool_input:{description:'Check project alerts',command:'fixture-check'}})));
        }
        await sleep(1050);
        assert(await exec('compact && notices.length===0'),'Automatic review must never open the paperclip');
        // A hook alone can only preview an async question. Its verified live
        // counterpart upgrades the same card and requires an explicit send.
        const questions=[{title:'Which orbit?',options:['LEO','GEO']}];
        assert(send(normalize('codex',{hook_event_name:'PreToolUse',session_id:A,turn_id:turnId,cwd,
          tool_name:'request_user_input_async',tool_use_id:'ask',tool_input:{questions}})));
        await show('#notice');
        assert(!await visible('#replySubmit'));
        sockets.get(A).receive({method:'item/completed',params:{threadId:A,turnId,
          item:{type:'agentMessage',delivery:'async',id:'ask',text:'Ignored raw message',questions}}});
        await show('#replySubmit');
        assert.equal(await exec("notices.length"),1);
        assert.equal(await exec("$('replySubmit').innerText"),'Send to active turn');
        await click('.choiceOption');
        await type('Circular, please.');
        assert.deepEqual(steers,[]);
        await click('#replySubmit');
        await until(()=>steers.length===1,'one active-turn message');
        assert.equal(steers[0].thread,A);
        assert.equal(steers[0].threadId,A);
        assert.equal(steers[0].expectedTurnId,turnId);
        assert.match(steers[0].input[0].text,/Which orbit\?[\s\S]*LEO[\s\S]*Circular, please\./);
        await until(()=>exec('compact && notices.length===0'),'answered question folds without a receipt');
        sockets.get(A).receive({id:17,method:'item/tool/requestUserInput',
          params:{threadId:A,turnId,itemId:'q',isBlocking:true,questions:[
            {id:'x',question:'Which frame?',header:'Frame',isSecret:false,isOther:true,
              options:[{label:'ICRF',description:'Inertial'},{label:'ITRF',description:'Earth fixed'}]}
          ]}});
        await show('#notice');
        await show('#decisionArea .choiceOption');
        const selected=await exec('({id:shown.sessionId,ticket:shown.ticket})');
        win.webContents.send('open-alerts',{...selected,ticket:'expired'});
        await show('.inboxRow');
        win.webContents.send('open-alerts',selected);
        await show('#decisionArea .choiceOption');
        await click('.choiceOption');
        await show('.answerText');
        await type('Keep J2000.');
        await exec("document.querySelector('.answerText').setSelectionRange(5,10)");
        approval(B,17);
        await show('#next');
        assert(await visible('#replySubmit'),'an incoming approval must not replace the active question');
        assert.equal(await exec("document.querySelector('.answerText').value"),'Keep J2000.');
        assert.deepEqual(replies,[]);
        await click('#inbox');
        await show('.inboxRow');
        assert.equal(await exec("document.querySelectorAll('.inboxRow').length"),2);
        assert(await exec("$('alertRows').innerText.includes('Navigation') && $('alertRows').innerText.includes('Draft')"));
        await exec("Array.from(document.querySelectorAll('.inboxRow')).find(b=>b.innerText.includes('Simulation')).click()");
        await show('#approveOnce');
        assert.match(await exec("$('route').innerText"), /Simulation/);
        assert.equal(await exec("document.querySelector('.command').textContent"), 'ctest -N');
        assert.equal(await exec("document.querySelector('.cwd').textContent"), cwd);
        await click('#approveOnce');
        await until(() => replies.length === 1,'approval in B');
        assert.deepEqual(replies[0],{thread:B,id:17,result:{decision:'accept'}});
        await until(() => exec("$('noticeTitle').innerText.includes('resolved')"), 'resolution receipt');
        await click('#next');
        await show('#replySubmit');
        await show('.answerText');
        assert.equal(await exec("document.querySelector('.answerText').value"),'Keep J2000.');
        assert.deepEqual(await exec("(() => { const a=document.querySelector('.answerText'); return [a.selectionStart,a.selectionEnd]; })()"),[5,10]);
        await click('#replySubmit');
        await until(() => replies.length === 2,'answer in A');
        assert.deepEqual(replies[1],{thread:A,id:17,result:{answers:{x:{answers:['ICRF','user_note: Keep J2000.']}}}});
        await until(()=>exec("compact && notices.length===1 && notices[0].receipt==='Request resolved.'"),'only the approval receipt remains');
        approval(A,18);
        await show('#declineOnce');
        await click('#declineOnce');
        await until(() => replies.length === 3,'denial in A');
        assert.deepEqual(replies[2],{thread:A,id:18,result:{decision:'decline'}});
        await until(async () => !await visible('#declineOnce'),'approval to resolve');
        approval(B,19);
        await show('#approveOnce');
        await exec("window.oldApprove = document.querySelector('#approveOnce'); void 0");
        resolve(B,19); // Somebody answered from the terminal first.
        await until(async () => !await visible('#approveOnce'),'terminal-side resolution');
        await exec('window.oldApprove.click()');
        await sleep(160);
        assert.equal(replies.length,3,'a stale card sent a duplicate decision');
        approval(B,20);
        await show('.inboxRow');
        await until(() => exec("$('alertRows').innerText.includes('ctest -N')"),'last approval');
        await click('.inboxRow');
        await show('#approveOnce');
        await click('#approveOnce');
        await until(() => replies.length === 4,'pending delivery');
        await click('#separate');
        await exec("$('prompt').value='My unsent draft'");
        sockets.get(B).close();
        await show('#deliveryWarning');
        assert(await visible('#prompt'));
        assert.match(await exec("$('deliveryWarning').innerText"), /Simulation/);
        await click('#deliveryWarning');
        assert.match(await exec("$('noticeTitle').innerText"), /uncertain/i);
        assert(!await visible('#approveOnce'));
        await click('#separate');
        assert.equal(await exec("$('prompt').value"),'My unsent draft');
        await show('#deliveryWarning');
        assert.equal(replies.length,4);
        assert.equal(steers.length,1);
        // Test keyboard review without registering a global key or touching a user's terminal.
        win.webContents.send('open-review');
        await show('#reviewQueue');
        assert.match(await exec("$('reviewQueue').innerText"),/No requests/);
        approval(A,21);
        await show('#reviewOpen');
        await key('Enter');
        await show('#approveOnce');
        await key('Enter');
        await key('r');
        await exec("window.previousOpen=openTerminal;window.previousTerm=shown.terminal;shown.terminal='Fixture';openTerminal=()=>{window.testTicket=shown.ticket};void 0");
        await key('t');
        assert(await exec('!!shown.ticket && window.testTicket===shown.ticket'),'terminal jump uses the selected request');
        await exec('shown.terminal=window.previousTerm;openTerminal=window.previousOpen;void 0');
        assert.equal(replies.length,4,'opening or replying cannot grant approval');
        await click('#approveOnce');
        await show('#reviewConfirm');
        sockets.get(A).receive({id:22,method:'item/tool/requestUserInput',
          params:{threadId:A,turnId,itemId:'q2',isBlocking:true,questions:[
            {id:'y',question:'Which day?',isSecret:false,isOther:true,options:[]}
          ]}});
        await until(()=>exec('notices.some(n=>n.action?.questions?.[0]?.id==="y")'),'second queued question');
        await exec("window.oldConfirm=$('reviewConfirm');void 0");
        await key('j');
        await key('r');
        await show('.answerText');
        assert(await exec("document.activeElement.matches('.answerText')"));
        await type('Wednesday');
        await key('s');
        assert(await visible('.answerText'),'typing never skips another request');
        await exec('document.activeElement.blur()');
        await key('k');
        await key('Enter');
        await show('#approveOnce');
        await exec('window.oldConfirm.click()');
        assert.equal(replies.length,4,'a stale confirmation must never authorize anything');
        await key('s');
        await key('r');
        assert.equal(await exec('document.activeElement.value'),'Wednesday');
        await click('#replySubmit');
        await until(()=>replies.length===5,'keyboard draft submitted');
        assert.equal(replies[4].id,22);
        await show('#reviewRevisit');
        await click('#reviewRevisit');
        await key('Enter');
        await click('#approveOnce');
        await show('#reviewConfirm');
        await click('#reviewConfirm');
        await until(()=>replies.length===6,'explicit review confirmation');
        assert.deepEqual(replies[5],{thread:A,id:21,result:{decision:'accept'}});
        await until(()=>exec("$('reviewQueue').innerText.includes('No requests')"),'queue empty');
        await key('Escape');
        await until(()=>exec('compact && !review.active'),'leaving review');
        assert(!methods.some(m => /^(thread\/(start|fork|queue)|turn\/start)/.test(m)));
        console.log('Interactive routing passed. Two threads, one project and overlapping request IDs.');
        app.quit();
      } catch (error) { console.error(error); app.exit(1); }
    });
  });
  require('../src/main.cjs');
}
