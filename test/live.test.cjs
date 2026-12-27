'use strict';
// Model the daemon with a socket per watched thread. No CLI, profile, network,
// or model is used. Both terminals deliberately share a project and RPC ids.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { setTimeout: sleep } = require('node:timers/promises');
const { createLive } = require('../src/live.cjs');
const { normalize } = require('../src/events.cjs');

const A = '0199a213-81c0-7800-8aa1-bbab2a035a53';
const B = '0199a213-81c0-7800-8aa1-bbab2a035a54';
const cwd = '/work/mission';
const watch = threadId => ({ app:'Codex', kind:'watch', threadId, turnId:'t1',
  project:'mission', key:threadId === A ? 'aaaaaaaaaa' : 'bbbbbbbbbb', text:'', term:'' });
const question = (threadId, id, itemId = 'q') => ({
  id, method:'item/tool/requestUserInput', params:{ threadId, turnId:'t1', itemId,
    isBlocking:true, questions:[{id:'x', header:'Frame', question:'Which frame?', isOther:true,
      isSecret:false, options:[{label:'ICRF', description:'Inertial'}, {label:'ITRF', description:'Earth fixed'}]}] }
});
const approval = (threadId, id) => ({
  id, method:'item/commandExecution/requestApproval', params:{threadId, turnId:'t1', itemId:'cmd',
    startedAtMs:Date.now(), kind:'command', approvalId:null, command:'ctest -N', cwd,
    reason:'List tests', availableDecisions:['accept','decline','cancel']}
});
const resolved = (threadId, requestId) => ({method:'serverRequest/resolved',params:{threadId,requestId}});
const answer = {answers:[{id:'x', choice:0, text:''}]};
const accept = {decision:'accept'};

async function until(predicate, label) {
  for (let i = 0; i < 250; ++i) {
    const value = predicate();
    if (value) return value;
    await sleep(10);
  }
  assert.fail('Timed out waiting for ' + label);
}

function fixture(t, {loaded = [A,B], redirect = false, follow = false, source = 'cli', originator, details={}, onResume, onItems, retryDelays,
  sessionId, resumeSource, approvalsReviewer, resumeDelayMs, pages, confirmMs, fallbackMs, earlyStart, onSession, onActivity, onDelta, steer, wrongTurn} = {}) {
  const sockets = [], events = [], methods = [], turns = [], states = [];
  const last = {id:'t1',status:'completed',items:[
    {type:'agentMessage',text:'I need your preference.\nWhich step?',phase:'final_answer'}
  ]};
  function openCodex() {
    const socket = new EventEmitter();
    sockets.push(socket);
    socket.readyState = 1;
    socket.replies = [];
    socket.receive = obj => socket.emit('message', JSON.stringify(obj));
    socket.send = (json, callback) => {
      const m = JSON.parse(json);
      if (typeof callback === 'function') queueMicrotask(() => callback());
      if (!m.method) { socket.replies.push(m); return; }
      methods.push(m.method);
      let result;
      switch (m.method) {
        case 'initialize':
          result = {userAgent:'test', codexHome:'/mock', platformFamily:'unix',platformOs:'linux'};
          break;
        case 'thread/loaded/list':
          result = pages ? pages[m.params.cursor || 'first'] : {data:loaded, nextCursor:null};
          break;
        case 'thread/read':
        case 'thread/resume': {
          const isResume = m.method === 'thread/resume';
          const id = isResume && redirect ? B : m.params.threadId;
          result = {thread:{id, source, originator, canAcceptDirectInput:true, sessionId:sessionId || id,
            status:{type:follow?'idle':'active',activeFlags:[]},cwd,turns:[],...details[id]}};
          if (isResume && approvalsReviewer) result.approvalsReviewer=approvalsReviewer;
          if (isResume && resumeSource) result.thread.source = resumeSource;
          if (isResume) socket.thread = m.params.threadId;
          if (isResume) onResume?.(socket);
          break;
        }
        case 'thread/turns/list': result = {data:[last],nextCursor:null}; break;
        case 'thread/items/list':
          assert.equal(m.params.turnId,last.id);
          assert.equal(m.params.deferImages,true);
          assert.deepEqual(m.params.deferOutput,{commandExecution:true,mcpToolCall:true});
          result={data:last.items.toReversed().map(item=>({turnId:last.id,item}))};
          onItems?.(socket);
          break;
        case 'turn/steer':
          assert(steer);
          turns.push(m.params);
          result = {turnId:wrongTurn?'other':m.params.expectedTurnId};
          break;
        case 'turn/start':
          turns.push(m.params);
          result = {turn:{id:'t2',status:'inProgress'}};
          if (earlyStart) socket.receive({method:'turn/started',params:{threadId:m.params.threadId,turn:result.turn}});
          break;
        case 'thread/unsubscribe': result = {status:'unsubscribed'}; break;
        default: return; // Notifications such as initialized have no response.
      }
      if (resumeDelayMs && m.method==='thread/resume') setTimeout(()=>socket.receive({id:m.id,result}),resumeDelayMs);
      else queueMicrotask(() => socket.receive({id:m.id, result}));
    };
    socket.close = () => {
      if (socket.readyState === 3) return;
      socket.readyState = 3;
      socket.emit('close', 1000);
    };
    socket.terminate = socket.close;
    process.nextTick(() => socket.emit('open'));
    return socket;
  }
  const live = createLive({ openCodex, onSession, onActivity, onDelta, emit:e => events.push(e), onState:s => states.push(s), confirmMs, fallbackMs, retryDelays });
  t.after(() => {
    live.close();
    for (const method of methods.filter(m => !(follow && m === 'turn/start') && !(steer && m === 'turn/steer')))
      assert.doesNotMatch(method,/^(thread\/(start|fork|queue)|turn\/(start|steer))/, 'structured replies never start new work');
  });
  async function attach(id) {
    live.hook(watch(id));
    return until(() => sockets.find(s => s.thread === id), 'resume ' + id);
  }
  async function request(socket, m) {
    const start = events.length;
    socket.receive(m);
    const kind = m.method.endsWith('requestUserInput') ? 'question' : 'approval';
    const event = await until(() => events.slice(start).find(e => e.kind === kind && e.ticket), kind);
    assert.equal(event.threadId, m.params.threadId);
    return event.ticket;
  }
  const closed = ticket => events.some(e => e.kind === 'closed' && e.ticket === ticket);
  return {live, attach, request, closed, sockets, events, methods, turns, last, states};
}

test('two chats share a numeric id, one also has the same string id, replies stay on the original socket', async t => {
  const {live,attach,request} = fixture(t);
  const a = await attach(A), b = await attach(B);
  const askA = await request(a,question(A,17));
  const approveB = await request(b,approval(B,17));
  const denyA = await request(a,approval(A,'17'));
  assert.equal(new Set([askA,approveB,denyA]).size,3);
  assert.equal((await live.submit(denyA,{decision:'decline'})).ok,true);
  assert.equal((await live.submit(approveB,accept)).ok,true);
  const results = await Promise.all([live.submit(askA,answer),live.submit(askA,answer)]);
  assert.equal(results.filter(r => r.ok).length,1);
  assert.deepEqual(a.replies,[
    {id:'17',result:{decision:'decline'}},
    {id:17,result:{answers:{x:{answers:['ICRF']}}}}
  ]);
  assert.deepEqual(b.replies,[{id:17,result:{decision:'accept'}}]);
});

test('answering in the terminal removes the right ticket, preserving the other chat', async t => {
  const {live,attach,request,closed} = fixture(t);
  const a = await attach(A), b = await attach(B);
  const first = await request(a,question(A,4)), second = await request(b,question(B,4));
  a.receive(resolved(A,4));
  await until(() => closed(first), 'terminal resolution');
  assert(!closed(second));
  assert.equal((await live.submit(first,answer)).ok,false);
  assert.equal((await live.submit(second,answer)).ok,true);
  assert.deepEqual(a.replies,[]);
  assert.deepEqual(b.replies,[{id:4,result:{answers:{x:{answers:['ICRF']}}}}]);
});

test('completed turn, closed connection and unknown ticket cannot answer a stale approval', async t => {
  const {live,attach,request,closed} = fixture(t);
  const a = await attach(A), b = await attach(B);
  const ended = await request(a,approval(A,9)), lost = await request(b,approval(B,9));
  a.receive({method:'turn/completed',params:{threadId:A,turn:{id:'t1',status:'completed',items:[],error:null}}});
  b.close();
  await until(() => closed(ended) && closed(lost), 'pending approvals to close');
  for (const ticket of [ended,lost,'not-a-valid-ticket'])
    assert.equal((await live.submit(ticket,accept)).ok,false);
  assert.deepEqual([...a.replies,...b.replies],[]);
});

test('a request for a different thread on the same connection cannot become actionable', async t => {
  const {attach,events} = fixture(t);
  const a = await attach(A);
  a.receive(approval(B,33));
  await sleep(25);
  assert(!events.some(e => e.ticket && e.kind === 'approval'));
  assert.deepEqual(a.replies,[]);
});

test('a mismatched resume result does not grant reply access to either thread', async t => {
  const {attach,events} = fixture(t,{redirect:true});
  const a = await attach(A);
  if (a.readyState === 1) {
    a.receive(question(A,1));
    a.receive(approval(B,2));
  }
  await sleep(25);
  assert(!events.some(e => e.ticket && ['question','approval'].includes(e.kind)));
  assert.deepEqual(a.replies,[]);
});

test('an already resolved request is invalidated even if the terminal responds in the same tick', async t => {
  const {live,attach,events,closed} = fixture(t);
  const a = await attach(A);
  a.receive(question(A,'fast'));
  a.receive(resolved(A,'fast'));
  await sleep(25);
  for (const e of events.filter(e => e.kind === 'question' && e.ticket)) {
    assert(closed(e.ticket));
    assert.equal((await live.submit(e.ticket,answer)).ok,false);
  }
  assert.deepEqual(a.replies,[]);
});

test('unloaded sessions must not be reopened and passive notices do not dial Codex', async t => {
  const {live,sockets,methods} = fixture(t,{loaded:[B]});
  live.hook({app:'Claude Code', kind:'question', project:'mission',key:'bbbbbbbbbb',text:'Continue?'});
  live.hook({app:'Codex', kind:'done', project:'mission',key:'aaaaaaaaaa',text:'Done'});
  await sleep(25);
  assert.equal(sockets.length,0);
  live.hook(watch(A));
  await until(() => methods.includes('thread/loaded/list'), 'loaded session check');
  await sleep(25);
  assert(!methods.includes('thread/resume'));
  assert.deepEqual(sockets[0].replies,[]);
});

async function prose(t, options) {
  const f = fixture(t,{follow:true,...options});
  const a = await f.attach(A);
  a.receive({method:'turn/completed',params:{threadId:A,turn:{id:'t1',status:'completed'}}});
  f.live.hook({...watch(A),kind:'question',guessed:true,text:'Unverified hook text?'});
  const notice = await until(()=>f.events.find(e=>e.ticket && e.action?.follow),'verified follow-up');
  assert.equal(notice.action.questions[0].question,'Which step?');
  return {...f, ticket:notice.ticket, data:{answers:[{id:'follow',choice:null,text:'Use 5 seconds.'}]}};
}
test('ordinary final question starts exactly one follow-up in the same idle thread', async t=>{
  const {live,ticket,data,turns,closed} = await prose(t);
  const results = await Promise.all([live.submit(ticket,data),live.submit(ticket,data)]);
  assert.equal(results.filter(r=>r.ok).length,1);
  assert(closed(ticket));
  assert.deepEqual(turns,[{threadId:A,input:[{type:'text',text:'Use 5 seconds.',text_elements:[]}]}]);
});
test('newer messages between display and reply prevent a follow-up',async t=>{
  const {live,ticket,data,turns,closed,last,events} = await prose(t);
  last.id='newer';
  assert.equal((await live.submit(ticket,data)).ok,false);
  assert(closed(ticket));
  assert(!events.at(-1).sent);
  assert.deepEqual(turns,[]);
});
test('a changed patch or a completed item retires the original approval permanently',async t=>{
  const {attach,request,live,events,closed} = fixture(t);
  const a = await attach(A);
  const params = {threadId:A,turnId:'t1',itemId:'file-x'};
  a.receive({method:'item/started',params:{...params,item:{id:params.itemId,type:'fileChange',status:'inProgress',
    changes:[{path:'test.py',kind:{type:'update'},diff:'-old\n+new'}]}}});
  const m = {id:18,method:'item/fileChange/requestApproval',params};
  const ticket = await request(a,m);
  assert(events.at(-1).action.accept);
  a.receive({method:'item/fileChange/patchUpdated',params:{...params,changes:[]}});
  a.receive(m);
  assert(closed(ticket));
  assert.equal((await live.submit(ticket,accept)).ok,false);
  assert.equal(events.filter(e=>e.kind==='approval').length,1);
  const cmd = await request(a,approval(A,19));
  a.receive({method:'item/completed',params:{threadId:A,turnId:'t1',item:{id:'cmd'}}});
  assert(closed(cmd));
  assert.equal((await live.submit(cmd,accept)).ok,false);
  assert.deepEqual(a.replies,[]);
});
test('app-server reporting vscode source accepts the known TUI originator',async t=>{
  const f=fixture(t,{source:'vscode',originator:'codex-tui'});
  const a=await f.attach(A);
  const ticket=await f.request(a,question(A,91));
  assert((await f.live.submit(ticket,answer)).ok);
});
test('mismatched session or unrelated IDE originator never joins a thread',async t=>{
  for (const config of [{source:'vscode',originator:'unknown'},{sessionId:B}]) {
    const f=fixture(t,config);
    f.live.hook(watch(A));
    await until(()=>f.sockets[0]?.readyState===3,'session rejection');
    assert(!f.methods.includes('thread/resume'));
  }
});

test('a late turn start or completed item cannot revive stale controls or retire a newer one', async t => {
  const {live,attach,request,events,closed} = fixture(t);
  const a = await attach(A);
  a.receive({method:'item/completed',params:{threadId:A,turnId:'t1',item:{id:'finished'}}});
  a.receive(question(A,90,'finished'));
  assert(!events.some(e => e.ticket));
  a.receive({method:'turn/started',params:{threadId:A,turn:{id:'t2'}}});
  const q = question(A,91);
  q.params.turnId = 't2';
  const ticket = await request(a,q);
  a.receive({method:'turn/started',params:{threadId:A,turn:{id:'t1'}}});
  assert(!closed(ticket));
  assert((await live.submit(ticket,answer)).ok);
});

test('fallback suppresses only the matching tool while retaining other terminal-only alerts', async t => {
  const {live,events,sockets} = fixture(t,{fallbackMs:25});
  const env = { TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:'w1t1p0:' + A };
  const base = { session_id:A, turn_id:'t1', cwd };
  const hint = id => normalize('codex', {...base,hook_event_name:'PreToolUse',tool_name:'request_user_input',
    tool_use_id:id,tool_input:{questions:[{question:id+'?'}]}},env);
  live.hook(normalize('codex',{...base,hook_event_name:'UserPromptSubmit'},env));
  const socket = await until(()=>sockets.find(s=>s.thread===A),'ready');
  live.hook(hint('one'));
  socket.receive(question(A,17,'one'));
  live.hook(hint('two'));
  live.hook(hint(undefined));
  await sleep(80);
  assert.equal(events[0].call, hint('one').call);
  assert.equal(events[0].target, env.ITERM_SESSION_ID);
  assert.equal(events[0].provider, 'codex');
  assert.ok(Number.isSafeInteger(events[0].time));
  assert.deepEqual(events.filter(e=>!e.ticket).map(e=>e.call),[hint('two').call,undefined]);
});

test('superseding a turn or shutting down cancels both passive and prose timers', async t => {
  const {live,events,attach} = fixture(t,{fallbackMs:35});
  await attach(A);
  live.hook({...watch(A),kind:'approval'});
  live.hook({...watch(A),kind:'question',guessed:true});
  live.hook({...watch(A),turnId:'t2'});
  await sleep(120);
  live.hook({...watch(A),turnId:'t2',kind:'approval'});
  live.close();
  await sleep(70);
  assert.deepEqual(events,[]);
});

test('independent receipts distinguish resolution, missing confirmation and disconnect without retries', async t => {
  const {live,attach,request,events} = fixture(t,{confirmMs:40});
  const a = await attach(A);
  const first = await request(a,question(A,1));
  const second = await request(a,question(A,2,'other'));
  for (const ticket of [first,second]) assert((await live.submit(ticket,answer)).ok);
  a.receive(resolved(A,1));
  await sleep(90);
  const third = await request(a,approval(A,3));
  assert((await live.submit(third,accept)).ok);
  a.close();
  assert.deepEqual(events.filter(e=>e.kind==='closed').map(e=>[e.ticket,e.receipt,e.sent]),
    [[first,'resolved',true],[second,'uncertain',true],[third,'uncertain',true]]);
  assert.equal((await live.submit(second,answer)).ok,false);
  assert.deepEqual(a.replies.map(r=>r.id),[1,2,3]);
});

test('a changed final message with identical last line blocks a follow-up', async t=>{
  const {live,ticket,last,data,turns} = await prose(t);
  last.items[0].text = 'Different context.\nWhich step?';
  assert.equal((await live.submit(ticket,data)).ok,false);
  assert.deepEqual(turns,[]);
});

test('early turn-start notification does not lose an acknowledged follow-up receipt', async t=>{
  const {live,ticket,data,events} = await prose(t,{earlyStart:true});
  assert((await live.submit(ticket,data)).ok);
  assert.deepEqual(events.filter(e=>e.kind==='closed').map(e=>e.receipt),['submitted']);
});

test('status counts only verified threads and never includes socket errors or paths', async t=>{
  const states=[],events=[];
  const live = createLive({ openCodex:()=>{throw Error('sensitive path')}, emit:e=>events.push(e),
    onState:state=>states.push(state) });
  t.after(()=>live.close());
  live.hook({...watch(A),kind:'approval'});
  assert.equal(events.length,1);
  assert.equal(states.at(-1)?.active,0);
  assert.ok(states.at(-1).detail);
  assert.doesNotMatch(JSON.stringify(states),/sensitive/);
  const f = fixture(t);
  const a = await f.attach(A);
  const b = await f.attach(B);
  assert.equal(f.states.at(-1).active,2);
  a.close();
  assert.equal(f.states.at(-1).active,1);
  b.close();
  assert.equal(f.states.at(-1).active,0);
});

test('loaded-list pagination and conflicting resume origin are checked independently', async t=>{
  const f = fixture(t,{pages:{first:{data:[B],nextCursor:'second'},second:{data:[A]}}});
  f.live.hook(watch(A));
  await sleep(35);
  assert.equal(f.sockets[0].thread,A);
  const g = fixture(t,{resumeSource:'vscode',originator:'other-ide'});
  g.live.hook(watch(A));
  await sleep(35);
  assert.equal(g.sockets[0].readyState,3);
  assert.equal(g.states.at(-1).active,0);
});

test('unverified watch hints cannot retire pending decisions before a live turn transition', async t=>{
  const {live,attach,request,closed,events} = fixture(t);
  const a = await attach(A);
  const ticket = await request(a,question(A,12));
  live.hook({...watch(A),turnId:'t2',term:'Apple_Terminal'});
  assert(!closed(ticket));
  a.receive({method:'turn/started',params:{threadId:A,turn:{id:'t2'}}});
  assert(closed(ticket));
  assert(!(await live.submit(ticket,answer)).ok);
  const q = question(A,13);
  q.params.turnId = 't2';
  await request(a,q);
  assert.equal(events.at(-1).term,'Apple_Terminal');
});

test('a Stop arriving before completion still gets the verified final question once', async t=>{
  const f = fixture(t,{follow:true});
  const a = await f.attach(A);
  const stop = {...watch(A),kind:'question',guessed:true};
  f.live.hook(stop);
  a.receive({method:'turn/completed',params:{threadId:A,turn:{id:'t1',status:'completed'}}});
  const q = await until(()=>f.events.find(e=>e.action?.follow),'final question');
  assert((await f.live.submit(q.ticket,{answers:[{id:'follow',text:'Next step'}]})).ok);
  f.live.hook(stop);
  await sleep(140);
  assert.equal(f.events.filter(e=>e.action?.follow).length,1);
});

test('asynchronous write failure retires only the attempted request', async t=>{
  const {live,attach,request,events,closed} = fixture(t);
  const a = await attach(A);
  const failed = await request(a,question(A,41));
  const other = await request(a,approval(A,42));
  a.send = (_,cb)=>queueMicrotask(()=>cb(Error('private details')));
  await live.submit(failed,answer);
  assert(closed(failed));
  assert.equal(events.at(-1).receipt,'uncertain');
  assert.doesNotMatch(events.at(-1).reason,/private/);
  assert(!closed(other));
  assert(!(await live.submit(failed,answer)).ok);
});

test('async agent questions and their hook coalesce by call and turn even on immediate completion', async t=>{
  const {live,events,sockets} = fixture(t);
  const base = {session_id:A,turn_id:'t1',cwd};
  live.hook(normalize('codex',{...base,hook_event_name:'UserPromptSubmit'},{}));
  const a = await until(()=>sockets.find(s=>s.thread===A),'verified attach');
  const questions=[{title:'Which frame?',options:['ICRF','ITRF']},{title:'Which date?'}];
  const hook = id => live.hook(normalize('codex',{...base,hook_event_name:'PreToolUse',
    tool_name:'request_user_input_async',tool_use_id:id,tool_input:{questions}},{}));
  const message = (id,qs=questions) => ({method:'item/completed',params:{threadId:A,turnId:'t1',
    item:{id,type:'agentMessage',delivery:'async',phase:'final_answer',questions:qs,text:'private raw'}}});
  hook('first');
  assert.equal(events.length,1);
  a.receive(message('first'));
  a.receive(message('second'));
  hook('second');
  assert.equal(events.length,3);
  assert.equal(events[0].call,events[1].call); // live upgrade
  assert.equal(events[1].upgrade,true);
  assert(!events[2].upgrade);
  a.receive(message('third'));
  a.receive(message('third'));
  a.receive(message('sensitive',[{title:'Your password?'}]));
  a.receive({...message('other'),params:{...message('other').params,threadId:B}});
  hook('fourth');
  a.receive({method:'turn/completed',params:{threadId:A,turn:{id:'t1'}}});
  const questionsShown=events.filter(e=>e.kind==='question');
  assert.equal(new Set(questionsShown.map(e=>e.call)).size,4);
  assert.equal(questionsShown.length,5);
  assert.equal(questionsShown.filter(e=>e.action?.steer).length,3);
  assert.equal(events.filter(e=>e.kind==='closed').length,3);
  for (const e of questionsShown) {
    assert.equal(e.text,'1. Which frame? · 2. Which date?');
    assert(e.asyncQuestion);
    if(e.ticket) assert.equal((await live.submit(e.ticket,answer)).ok,false);
  }
});

test('a final async message cannot become a prose follow-up ticket', async t=>{
  const f=fixture(t,{follow:true});
  const a=await f.attach(A);
  f.last.items=[{type:'agentMessage',id:'q',phase:'final_answer',delivery:'async',
    text:'Continue?',questions:[{title:'Continue?'}]}];
  a.receive({method:'turn/completed',params:{threadId:A,turn:{id:'t1',status:'completed'}}});
  f.live.hook({...watch(A),kind:'question',guessed:true,text:'Continue?'});
  const event=await until(()=>f.events[0],'terminal preview');
  assert(event.asyncQuestion && !event.ticket && !event.action);
  assert.equal(event.text,'Continue?');
  assert.deepEqual(f.turns,[]);
});

test('verified live requests carry the project ID of their corresponding terminal hooks',async t=>{
  const {attach,request,events}=fixture(t);
  const a=await attach(A);
  await request(a,question(A,1));
  await request(a,approval(A,2));
  const source=normalize('codex',{hook_event_name:'UserPromptSubmit',cwd,session_id:A,turn_id:'t1'},{});
  assert.match(source.projectId,/^[a-f0-9]{16}$/);
  for (const e of events) {
    assert.equal(e.projectId,source.projectId);
    assert.equal(e.project,'mission');
  }
});

function passiveApproval(session=A,extra={}) {
  return normalize('codex',{session_id:session,turn_id:'t1',cwd,hook_event_name:'PermissionRequest',
    tool_name:'Bash',tool_input:{description:'Check project alerts',command:'fixture-check'},...extra},{});
}

test('automatic reviews never become human approval prompts, even during connection or disconnect',async t=>{
  for (const approvalsReviewer of ['auto_review','guardian_subagent']) {
    const {live,events,sockets}=fixture(t,{approvalsReviewer,fallbackMs:12});
    live.hook(passiveApproval());
    const socket=await until(()=>sockets.find(s=>s.thread===A),'auto-review chat');
    for (let i=0;i<20;i++) live.hook(passiveApproval());
    await sleep(45);
    live.hook(passiveApproval());
    socket.close();
    assert.equal(events.length,0);
  }
});

test('actual approval callbacks, questions and completion still work with automatic review',async t=>{
  const {live,events,attach,request}=fixture(t,{approvalsReviewer:'auto_review',fallbackMs:12});
  const a=await attach(A);
  live.hook(passiveApproval());
  const first=await request(a,approval(A,11));
  const second=await request(a,approval(A,12));
  assert.notEqual(first,second);
  await request(a,question(A,13));
  live.hook({...watch(A),kind:'done',text:'Done'});
  await sleep(50);
  assert.deepEqual(events.map(e=>e.kind),['approval','approval','question','done']);
  assert.equal(a.replies.length,0);
});

test('manual review still shows terminal fallback, except for a completed command with matching ID',async t=>{
  const {live,events,sockets}=fixture(t,{approvalsReviewer:'user',fallbackMs:12});
  live.hook({...passiveApproval(),kind:'watch'});
  const a=await until(()=>sockets.find(s=>s.thread===A),'manual chat');
  live.hook(passiveApproval(A,{tool_use_id:'ended'}));
  a.receive({method:'item/completed',params:{threadId:A,turnId:'t1',item:{type:'commandExecution',id:'ended'}}});
  live.hook(passiveApproval());
  await sleep(55);
  assert.equal(events.length,1);
  assert.equal(events[0].kind,'approval');
  assert.equal(events[0].call,undefined);
});

test('a slow handshake does not let passive auto-review hooks beat the reviewer check',async t=>{
  const {live,events}=fixture(t,{approvalsReviewer:'auto_review',fallbackMs:10,resumeDelayMs:50});
  live.hook(passiveApproval());
  await sleep(95);
  assert.equal(events.length,0);
});

const asyncMessage = (questions=[{title:'Which frame?',options:['ICRF','ITRF']},{title:'Which date?',options:null}]) =>
  ({method:'item/completed',params:{threadId:A,turnId:'t1',
    item:{id:'ask',type:'agentMessage',delivery:'async',questions,text:'raw item text'}}});
const asyncAnswers={answers:[{id:'async-1',choice:1,text:''},{id:'async-2',choice:null,text:'Thursday'}]};
test('restart recovers only loaded active terminal turns, without trusting a process pane or replaying work',async t=>{
  const sessions=[];
  const f=fixture(t,{pages:{first:{data:[B],nextCursor:'next'},next:{data:[A,B]}},
    details:{[B]:{status:{type:'idle'}}},onSession:s=>sessions.push(s),steer:true});
  f.last.status='inProgress';
  f.last.startedAt=Math.floor(Date.now()/1000)-3600;
  f.last.items=[{type:'userMessage',id:'prompt'},asyncMessage().params.item];
  await Promise.all([f.live.recover(),f.live.recover()]);
  const card=await until(()=>f.events.find(e=>e.ticket),'recovered async question');
  assert.deepEqual(sessions.map(s=>[s.kind,s.threadId,s.turnId,s.term,s.target]),[['watch',A,'t1','',undefined]]);
  assert.equal(sessions[0].startedAt,f.last.startedAt*1000);
  assert(sessions[0].time>sessions[0].startedAt);
  assert.equal(card.threadId,A);
  assert.equal(card.turnId,'t1');
  assert.equal(card.action.steer,true);
  assert(!JSON.stringify(f.events).includes('raw item text'));
  const joined=f.sockets.filter(s=>s.thread);
  assert.deepEqual(joined.map(s=>s.thread),[A]);
  joined[0].receive(asyncMessage());
  await f.live.recover();
  assert.equal(f.events.length,1);
  assert(!f.turns.length);
  assert((await f.live.submit(card.ticket,asyncAnswers)).ok);
  assert(!((await f.live.submit(card.ticket,asyncAnswers)).ok));
  assert.equal(f.turns[0].threadId,A);
  assert.equal(f.turns[0].expectedTurnId,'t1');
});
test('restart skips child, unrelated, ephemeral and closed sessions, even alongside an active thread',async t=>{
  for(const bad of [{source:'exec'},{parentThreadId:B},{attachedToThreadId:B},{ephemeral:true},
    {sessionId:B},{source:'vscode',originator:'another-app'},{canAcceptDirectInput:false}]) {
    const f=fixture(t,{loaded:[A],details:{[A]:bad}});
    f.last.status='inProgress';
    await f.live.recover();
    assert(!f.methods.includes('thread/resume') && !f.methods.includes('thread/items/list'));
  }
  const f=fixture(t,{loaded:[A]});
  await f.live.recover();
  assert(!f.methods.includes('thread/resume'));
});
test('restart never reopens answered async questions and only accepts pending decisions from live RPCs',async t=>{
  const f=fixture(t,{loaded:[A],onResume:socket=>socket.receive(question(A,11))});
  f.last.status='inProgress';
  f.last.items=[asyncMessage().params.item,{type:'userMessage',id:'answer'}];
  await f.live.recover();
  const card=await until(()=>f.events.find(e=>e.ticket),'resumed pending question');
  assert(!card.action.steer);
  assert((await f.live.submit(card.ticket,answer)).ok);
  const joined=f.sockets.find(s=>s.thread);
  assert.equal(joined.replies[0].id,11);
  joined.receive(resolved(A,11));
  assert.equal(f.events.filter(e=>e.ticket && e.kind==='question').length,1);
});
test('a user reply arriving while history loads invalidates the snapshot',async t=>{
  const f=fixture(t,{loaded:[A],onItems:socket=>socket.receive({method:'item/started',
    params:{threadId:A,turnId:'t1',item:{type:'userMessage',id:'new'}}})});
  f.last.status='inProgress';
  f.last.items=[asyncMessage().params.item];
  await f.live.recover();
  await until(()=>f.methods.includes('thread/items/list'),'delayed history');
  assert.equal(f.events.length,0);
});
test('a missed watch can be recovered from an async preview without losing the pane',async t=>{
  const f=fixture(t,{loaded:[A]});
  await f.live.recover();
  assert(!f.methods.includes('thread/resume'));
  f.last.status='inProgress';
  f.last.items=[asyncMessage().params.item];
  const target='w10t1p2:'+B;
  const hint=normalize('codex',{hook_event_name:'PreToolUse',tool_name:'request_user_input_async',
    tool_input:{questions:f.last.items[0].questions},session_id:A,turn_id:'t1',cwd,tool_use_id:'ask'},
    {TERM_PROGRAM:'iTerm.app',ITERM_SESSION_ID:target});
  f.live.hook(hint);
  const card=await until(()=>f.events.find(e=>e.ticket),'upgraded card');
  assert.equal(card.target,target);
  assert.equal(card.upgrade,true);
  assert.equal(f.events.filter(e=>e.ticket).length,1);
});
test('reconnecting after an answer does not reoffer it while Codex is still persisting it',async t=>{
  const f=fixture(t,{loaded:[A],steer:true,retryDelays:[2,3]});
  f.last.status='inProgress';
  f.last.items=[asyncMessage().params.item];
  await f.live.recover();
  const card=await until(()=>f.events.find(e=>e.ticket),'async question');
  assert((await f.live.submit(card.ticket,asyncAnswers)).ok);
  f.sockets.find(s=>s.thread).close();
  await until(()=>f.methods.filter(m=>m==='thread/items/list').length===2,'reconnected subscription');
  assert.equal(f.states.at(-1).active,1);
  assert.equal(f.turns.length,1);
  assert.equal(f.events.filter(e=>e.kind==='question').length,1);
});
test('a request resolved before the subscription is ready never appears',async t=>{
  const f=fixture(t,{loaded:[A],onResume:socket=>{
    socket.receive(approval(A,123));
    socket.receive(resolved(A,123));
  }});
  f.last.status='inProgress';
  await f.live.recover();
  await until(()=>f.states.at(-1)?.active===1,'subscribed');
  assert.equal(f.events.length,0);
});
test('recovery never replaces a live hook or retains an active connection after disposal',async t=>{
  const f=fixture(t,{loaded:[A]});
  f.last.status='inProgress';
  const scan=f.live.recover();
  const a=await f.attach(A);
  await scan;
  assert.equal(f.methods.filter(m=>m==='thread/resume').length,1);
  assert.equal(a.readyState,1);
  assert(!f.methods.includes('thread/items/list'));
  const rescan=f.live.recover();
  f.live.close();
  await rescan;
  await f.live.recover();
  assert(f.sockets.every(s=>s.readyState===3));
});
test('stopping automatic recovery cancels discovery and invalidates only recovered tickets',async t=>{
  const f=fixture(t,{retryDelays:[2,3]});
  f.last.status='inProgress';
  const manual=await f.attach(A);
  const manualTicket=await f.request(manual,question(A,1));
  const pending=f.live.recover();
  f.live.stopRecovery();
  await pending;
  assert.deepEqual(f.sockets.filter(s=>s.readyState===1),[manual]);
  assert.equal(f.methods.filter(m=>m==='thread/resume').length,1);
  await f.live.recover();
  const automatic=await until(()=>f.sockets.find(s=>s.thread===B),'re-enabled discovery');
  const ticket=await f.request(automatic,question(B,1));
  f.live.stopRecovery();
  assert(f.closed(ticket));
  assert.equal((await f.live.submit(ticket,answer)).ok,false);
  assert.equal((await f.live.submit(manualTicket,answer)).ok,true);
  const count=f.sockets.length;
  f.live.hook({...watch(B),kind:'question',asyncQuestion:true});
  await sleep(25);
  assert.equal(f.sockets.length,count);
  assert.equal(automatic.readyState,3);
});
test('an aborted discovery cannot retry or replace a new generation',async t=>{
  const f=fixture(t,{loaded:[A],retryDelays:[2,3]});
  f.last.status='inProgress';
  const pending=f.live.recover();
  f.live.stopRecovery();
  await Promise.all([pending,f.live.recover()]);
  await until(()=>f.states.at(-1)?.active===1,'new subscription');
  f.sockets.find(s=>s.thread===A).close();
  f.live.stopRecovery();
  await sleep(25);
  assert.equal(f.sockets.length,3);
  assert(f.sockets.every(s=>s.readyState===3));
  assert.equal(f.methods.filter(m=>m==='thread/resume').length,1);
});
test('failed recovery has bounded retries and closing cancels scheduled work',async t=>{
  let tries=0;
  const live=createLive({openCodex(){tries++;throw Error('private path');},emit:assert.fail,retryDelays:[3,5]});
  t.after(()=>live.close());
  await live.recover();
  await sleep(60);
  assert.equal(tries,3);
  await live.recover();
  live.close();
  await sleep(20);
  assert.equal(tries,4);
});
function terminalAnswers(input) {
  assert.equal(input.length,1);
  assert.equal(input[0].type,'text');
  const match=/^<send_user_message_question_reply>\s*(\[[\s\S]*\])\s*<\/send_user_message_question_reply>$/.exec(input[0].text);
  assert(match,'An ordinary chat message leaves the terminal questions unanswered');
  return JSON.parse(match[1]);
}
test('explicit replies to async questions steer the originating active turn exactly once',async t=>{
  const {live,attach,events,turns}=fixture(t,{steer:true});
  const a=await attach(A);
  a.receive(asyncMessage());
  const e=events[0];
  assert(e.ticket && e.asyncQuestion && e.action.steer);
  assert(e.action.questions.every(q=>q.allowText && !q.requiresChoice));
  assert.equal(e.action.questions[0].options[1].label,'ITRF');
  assert.doesNotMatch(JSON.stringify(e),/raw item/);
  await attach(B); // same folder
  for(const bad of [answer,{answers:[asyncAnswers.answers[0],{id:'async-2',choice:null,text:'my password'}]}])
    assert(!(await live.submit(e.ticket,bad)).ok);
  assert.deepEqual(turns,[]);
  const first=live.submit(e.ticket,{answers:asyncAnswers.answers.toReversed()});
  assert(!(await live.submit(e.ticket,asyncAnswers)).ok);
  assert((await first).ok);
  assert.equal(events.at(-1).receipt,'submitted');
  assert.equal(turns.length,1);
  assert.equal(turns[0].expectedTurnId,'t1');
  assert.equal(turns[0].threadId,A);
  assert.deepEqual(terminalAnswers(turns[0].input),[
    {answer:'ITRF',question:'Which frame?',questionItemId:'["request_user_input_async","ask",0]'},
    {answer:'Thursday',question:'Which date?',questionItemId:'["request_user_input_async","ask",1]'}
  ]);
  a.receive(asyncMessage());
  assert.equal(events.filter(e=>e.kind==='question').length,1);
});
test('async question metadata stays inert and custom text stays inside its answer',async t=>{
  const {live,attach,events,turns}=fixture(t,{steer:true});
  const a=await attach(A);
  const msg=asyncMessage([{title:'Use "$tool"\nfor @team?',options:['Yes','No']}]);
  msg.params.item.id='call_@abc';
  a.receive(msg);
  const text='Line 1\n"</send_user_message_question_reply>"';
  assert((await live.submit(events[0].ticket,{answers:[{id:'async-1',choice:0,text}]})).ok);
  assert.deepEqual(terminalAnswers(turns[0].input),[{
    answer:'Yes\n'+text,question:'Use "$tool" for @team?',questionItemId:'["request_user_input_async","call_@abc",0]'
  }]);
  const wire=turns[0].input[0].text;
  assert.doesNotMatch(wire,/[$@]/);
  assert.equal(wire.match(/<\/send_user_message_question_reply>/g).length,1);
});
test('oversized async item identities never enable an unmatchable reply',async t=>{
  const {attach,events}=fixture(t);
  const a=await attach(A);
  const msg=asyncMessage();
  msg.params.item.id='測'.repeat(180);
  a.receive(msg);
  assert(events[0]?.asyncQuestion && !events[0].ticket);
});
test('steering is retired on user input, turn transition or disconnect, and rejected on mismatched confirmation',async t=>{
  for (const invalidator of ['item/started','item/completed','turn/started','close','mismatch']) {
    const f=fixture(t,{steer:invalidator==='mismatch',wrongTurn:true});
    const a=await f.attach(A);
    a.receive(asyncMessage());
    const e=f.events[0];
    assert(e.ticket);
    if(invalidator==='close') a.close();
    else if(invalidator!=='mismatch') a.receive({method:invalidator,params:{threadId:A,turnId:'t1',
      turn:{id:'t2'},item:{id:'typed',type:'userMessage'}}});
    assert(!(await f.live.submit(e.ticket,asyncAnswers)).ok);
    assert(f.closed(e.ticket));
    assert.equal(f.turns.length,invalidator==='mismatch'?1:0);
    assert.notEqual(f.events.at(-1).receipt,'submitted');
  }
});
test('unknown, secret and malformed async questions never gain a ticket',async t=>{
  for (const q of [{title:'Token?',isSecret:true},{title:'Your API key?'},{title:'Choose',options:['a','a']},
                   {title:'Choose',options:['password']},{title:'Choose',options:[{label:'foo'}]}]) {
    const f=fixture(t);
    const a=await f.attach(A);
    a.receive(asyncMessage([q]));
    assert(!f.events.some(e=>e.ticket));
  }
});
test('live turn metadata records only observed duration, failures and distinct completed file changes',async t=>{
  const meta=[];
  const f=fixture(t,{onSession:e=>meta.push(e)});
  const a=await f.attach(A);
  const change={type:'fileChange',id:'c',status:'completed',changes:[{path:'/private/1'},{path:'/private/2'}]};
  for(const item of [change,{...change,id:'d'},{...change,id:'e',status:'failed',changes:[{path:'/private/3'}]}])
    a.receive({method:'item/completed',params:{threadId:A,turnId:'t1',item}});
  f.live.hook({...watch(A),kind:'done',text:'Finished.'});
  assert.equal(f.events[0].stats.files,2);
  const end=(id,status)=>a.receive({method:'turn/completed',params:{threadId:A,turn:{id,status,durationMs:220,error:{message:'private'}}}});
  end('t1','completed');
  assert.equal(meta[0].status,'completed');
  assert.equal(meta[0].durationMs,220);
  a.receive({method:'turn/started',params:{threadId:A,turn:{id:'t2'}}});
  assert.equal(meta[1].kind,'watch');
  end('t2','failed');
  end('t2','failed');
  assert.equal(f.events.length,2);
  assert.equal(f.events[1].failed,true);
  assert(!f.events[1].stats);
  assert.doesNotMatch(JSON.stringify([f.events,meta]),/private/);
});

test('idle and already stopping threads can preview async items but never steer them',async t=>{
  for(const follow of [false,true]) {
    const {live,events,attach}=fixture(t,{follow});
    const a=await attach(A);
    if(!follow) live.hook({...watch(A),kind:'done',text:'Done'});
    a.receive(asyncMessage());
    assert(events.at(-1).asyncQuestion);
    assert(!events.at(-1).ticket);
    assert(!events.at(-1).action);
  }
});

test('a matching Stop hook closes the async message before the completion frame arrives',async t=>{
  const f=fixture(t,{steer:true});
  const a=await f.attach(A);
  a.receive(asyncMessage());
  const {ticket}=f.events[0];
  f.live.hook({...watch(A),kind:'done',text:'Done'});
  assert(f.closed(ticket));
  assert(!(await f.live.submit(ticket,asyncAnswers)).ok);
  assert.equal(f.turns.length,0);
});

test('progress reports only bounded activity labels, and conversation updates stay on the current live turn',async t=>{
  const activity=[], stream=[];
  const f=fixture(t,{onActivity:e=>activity.push(e),onDelta:e=>stream.push(e)});
  const a=await f.attach(A);
  const send=(method,params)=>a.receive({method,params:{threadId:A,turnId:'t1',...params}});
  send('item/started',{item:{id:'cmd',type:'commandExecution',command:'private command'}});
  send('item/agentMessage/delta',{itemId:'p',delta:'wrong chat',threadId:B});
  send('item/agentMessage/delta',{itemId:'p',delta:'old turn',turnId:'t2'});
  send('item/agentMessage/delta',{itemId:'p',delta:'private text'});
  send('item/agentMessage/delta',{itemId:'p',delta:'test'});
  const item={type:'agentMessage',id:'p',text:'private text'};
  send('item/completed',{item});
  send('item/completed',{item});
  send('turn/completed',{turn:{id:'t1',status:'completed'}});
  send('item/agentMessage/delta',{itemId:'p',delta:'late'});
  assert.equal(activity[0].activity,'command');
  assert(!JSON.stringify(activity).includes('private'));
  assert.equal(activity.filter(e=>e.activity==='writing').length,1);
  assert.equal(activity.at(-1).activity,'replyEnd');
  assert.deepEqual(stream,[
    {threadId:A,turnId:'t1',itemId:'p',delta:'private text'},
    {threadId:A,turnId:'t1',itemId:'p',delta:'test'},
    {threadId:A,turnId:'t1',refresh:true},
    {threadId:A,turnId:'t1',refresh:true}
  ]);
  assert.equal(f.events.length,0);
});
