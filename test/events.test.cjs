'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { normalize, validate } = require('../src/events.cjs');
const { listen, packet } = require('../src/pipe.cjs');

const common = { cwd: '/private/work/orbit', session_id: 'private-session' };
const pre = (tool_name, q) => ({
  ...common, hook_event_name: 'PreToolUse', tool_name, tool_input: { questions: [q] }
});
const approval = {
  ...common, hook_event_name: 'PermissionRequest', tool_name: 'Bash',
  tool_input: { command: 'echo private-argument', description: 'Check the orbit' }
};

test('documented question payloads retain only preview, local time and opaque IDs', () => {
  for (const [provider, fixture] of [
    ['codex', require('./fixtures/codex-0.180-question.json')],
    ['claude', require('./fixtures/claude-question.json')]
  ]) {
    const time = Date.now();
    const e = normalize(provider, fixture, {}, time);
    assert.equal(e.provider, provider);
    assert.equal(e.kind, 'question');
    assert.equal(e.text, 'Which orbit should I plot?');
    assert.equal(e.project, 'orbit');
    assert.match(e.call, /^[a-f0-9]{12}$/);
    assert.equal(e.time, time);
    assert.deepEqual(validate(JSON.parse(packet(e))), e);
    assert.doesNotMatch(packet(e).toString(), /private|transcript|never-read/i);
    const replay = normalize(provider, fixture, {}, time + 100);
    assert.equal(replay.call, e.call);
    assert.equal(replay.key, e.key);
    const another = normalize(provider, { ...fixture, tool_use_id:'another' }, {});
    assert.notEqual(another.call, e.call);
    assert.equal(another.key, e.key);
    const next = normalize(provider, { ...fixture, session_id:'next' }, {});
    assert.notEqual(next.key, e.key);
    assert.notEqual(next.call, e.call);
    assert.equal(normalize(provider, approval, {}).call, undefined);
  }
});

test('an API display label cannot impersonate a live hook for status tracking', () => {
  const event = normalize('api', { source:'Codex', provider:'codex', kind:'done' }, {});
  const delivered = validate(JSON.parse(packet(event)));
  assert.equal(delivered.app, 'Codex');
  assert.equal(delivered.provider, 'api');
  for (const provider of [undefined, 'Codex', 'claude ', 'unknown', ['claude']])
    assert.equal(validate({ ...event, provider }).provider, undefined);
});

test('IDs, timestamps and packet extensions cannot smuggle tool data into previews', () => {
  const e = normalize('codex', approval, { BINDY_PRIVATE:'1' });
  assert.equal(e.project, '');
  assert.equal(e.text, '');
  const untrusted = { ...e, time:'private', call:'toolu_private', target:'private', command:'private' };
  const safe = validate(untrusted);
  assert.equal(safe.call, undefined);
  assert.equal(safe.time, undefined);
  assert.equal(safe.target, undefined);
  assert.doesNotMatch(packet(untrusted).toString(), /private/);
  const q=normalize('claude',pre('AskUserQuestion',{question:'Choice?'}),{});
  assert.equal(validate({...q,reviewIssue:'arbitrary private error'}).reviewIssue,undefined);
  assert.equal(validate({...q,reviewIssue:'passive'}).reviewIssue,'passive');
  assert.equal(validate({...e,reviewIssue:'passive'}).reviewIssue,undefined);
  assert.equal(validate({ ...e, term:['vscode'] }).term, '');
  assert.equal(normalize('codex', pre('AskUserQuestion', {question:'Wrong provider?'}), {}), null);
  assert.equal(normalize('claude', pre('request_user_input', {question:'Wrong provider?'}), {}), null);
});

test('MCP Elicitation IDs are opaque and URL requests never preview authentication links', () => {
  const raw = { ...common, hook_event_name:'Elicitation', elicitation_id:'private-token',
    message:'Sign in at https://example.invalid/private', url:'https://example.invalid/private' };
  const e = normalize('claude', raw, {});
  assert.equal(e.kind, 'question');
  assert.equal(e.text, '');
  assert.match(e.call, /^[a-f0-9]{12}$/);
  assert.doesNotMatch(packet(e).toString(), /private|example.invalid/);
});

test('Codex synchronous and async questions accept namespaced tools and either prompt field', () => {
  for (const [name, field] of [['request_user_input', 'question'], ['functions.request_user_input_async','title'],
    ['functions/request_user_input', 'question'], ['tools::request_user_input_async', 'title']]) {
    const e = normalize('codex', pre(name, { [field]: 'What reference frame?' }), {});
    assert.equal(e.kind, 'question');
    assert.equal(e.text, 'What reference frame?');
    assert.equal(e.guessed, false);
  }
  assert.equal(normalize('codex', pre('request_user_input_extra', {}), {}), null);
  for (const flag of ['isSecret', 'is_secret', 'secret']) {
    const e = normalize('codex', pre('request_user_input', { [flag]: true, question: 'private' }), {});
    assert.equal(e.text, '');
  }
});

test('Claude questions and elicitation do not send a duplicate approval or a login URL', () => {
  const q = pre('AskUserQuestion', { question: 'Which test?', options: [{label:'private'}] });
  const e = normalize('claude', q, {});
  assert.equal(e.app, 'Claude Code');
  assert.equal(e.kind, 'question');
  assert.equal(e.text, 'Which test?');
  assert.equal(normalize('claude', { ...q, hook_event_name: 'PermissionRequest' }, {}), null);
  const prompt = { ...common, hook_event_name: 'Elicitation', message: 'Choose a file.' };
  assert.equal(normalize('claude', prompt, {}).text, prompt.message);
  const url = 'https://example.org/private';
  assert.equal(normalize('claude', { ...prompt, mode: 'url', message: url, url }, {}).text, '');
});

test('Approval alerts omit command, parent path and session ID. Self-generated hooks stay silent', () => {
  for (const provider of ['claude','codex']) {
    const e = normalize(provider, approval, { TERM_PROGRAM: 'Apple_Terminal' });
    assert.equal(e.kind, 'approval');
    assert.equal(e.project, 'orbit');
    assert.equal(e.text, 'Check the orbit');
    assert.equal(e.term, 'Apple_Terminal');
    assert.doesNotMatch(JSON.stringify(e), /private|echo/);
    assert.equal(normalize(provider, approval, { BINDY_INTERNAL: '1' }), null);
    const fallback = normalize(provider, { ...approval, tool_input: { command:'private-argument' } }, {});
    assert.match(fallback.text, /Bash/);
    assert.doesNotMatch(fallback.text, /private/);
  }
});

test('Stop recognizes trailing questions as guesses and ordinary completions as done', () => {
  const stop = last_assistant_message => normalize('codex', {
    ...common, hook_event_name:'Stop', last_assistant_message
  }, {});
  const q = stop('The tests passed.\n**Continue?**');
  assert.equal(q.kind, 'question');
  assert.equal(q.guessed, true);
  assert.equal(q.text, '**Continue?**');
  assert.equal(stop('继续？').kind, 'question');
  const done = stop('What changed? All tests passed.');
  assert.equal(done.kind, 'done');
  assert.equal(done.guessed, false);
  assert.equal(done.key, q.key);
  assert.equal(normalize('codex', { hook_event_name: 'Unrelated' }, {}), null);
});

test('Stop previews keep paragraph and list boundaries through the bounded notification pipe',()=>{
  for (const provider of ['codex','claude']) {
    const raw={...common,hook_event_name:'Stop',
      last_assistant_message:'\x1b[32m**Friendly**\x1b[0m   enabled.\r\n\r\n\r\n- One\r\n- Two\u202e\x00.'};
    const bytes=packet(normalize(provider,raw,{}));
    assert.equal(bytes.indexOf(10),bytes.length-1);
    assert.equal(validate(JSON.parse(bytes)).text,'**Friendly** enabled.\n\n- One\n- Two .');
    assert.equal(normalize(provider,raw,{BINDY_PRIVATE:'1'}).text,'');
    const long=packet(normalize(provider,{...raw,last_assistant_message:'- **Friendly**\n- '+'🙂'.repeat(300)},{}));
    assert(long.length<=512);
    const {text}=validate(JSON.parse(long));
    assert(text.length<=208 && text.isWellFormed() && text.endsWith('…'));
    assert(text.startsWith('- **Friendly**\n- '));
    assert.equal(normalize(provider,{...approval,tool_input:{description:'A\nB'}},{}).text,'A B');
  }
  assert.equal(normalize('api',{kind:'done',text:'A\nB'},{}).text,'A B');
});

test('Unicode payloads fit a single 512-byte FIFO write and are valid after truncation', () => {
  for (const text of ['☃'.repeat(220), '😀'.repeat(130), 'ü' + '😀'.repeat(110)]) {
    const e = normalize('api', { kind:'done', text }, {});
    assert.ok(e.text.isWellFormed());
    const buf = packet(e);
    assert.ok(buf.length <= 512);
    assert.equal(buf.at(-1), 10);
    const raw = JSON.parse(buf);
    assert.ok(raw.text.isWellFormed());
    assert.ok(raw.text.endsWith('…'));
    const received = validate(raw);
    assert.ok(received.text.length > 0 && received.text.isWellFormed());
    assert.equal(received.kind, 'done');
  }
  assert.equal(validate({kind:'approval', key:'bad'}), null);
  assert.equal(normalize('api', {kind:'execute'}, {}), null);
});

test('oversize and malformed input stay neutral without a listener', () => {
  for (const input of ['{', JSON.stringify({text:'x'.repeat(2 * 1024 * 1024 + 1)})]) {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/notify.cjs'), 'codex'], {
      env: { BINDY_INTERNAL:'1' }, encoding:'utf8', input, timeout:4000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0);
    assert.equal(result.stdout, '{}\n');
    assert.equal(result.stderr, '');
  }
});

test('FIFO reassembles split UTF-8 and skips complete oversized frames before and after restart', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy frames '));
  const saved = process.env.BINDY_HOME;
  process.env.BINDY_HOME = dir;
  let close, writer;
  t.after(() => {
    if (writer !== undefined) fs.closeSync(writer);
    close?.();
    if (saved === undefined) delete process.env.BINDY_HOME;
    else process.env.BINDY_HOME = saved;
    fs.rmSync(dir, {recursive:true,force:true});
  });
  const events = [];
  const file = path.join(dir,'events.fifo');
  const start = () => {
    close = listen(e => events.push(e.text));
    writer = fs.openSync(file, fs.constants.O_WRONLY | fs.constants.O_NONBLOCK);
  };
  const line = text => packet(normalize('api', { kind:'question', text }, {}));
  const one = line('Orbit? 🧭');
  const split = one.indexOf('🧭') + 2;
  // An idle listener must allow a process with no other work to exit.
  const orphan = spawnSync(process.execPath, ['-e', "require('./src/pipe.cjs').listen(()=>{})"], {
    cwd:path.join(__dirname, '..'), env:{BINDY_HOME:dir}, timeout:4000
  });
  assert.ifError(orphan.error);
  assert.equal(orphan.status, 0);
  // The next listener recovers its stale lock.
  start();
  fs.writeSync(writer, one.subarray(0, split));
  await delay(25);
  fs.writeSync(writer, Buffer.concat([one.subarray(split), Buffer.from('\ninvalid\n'),
    Buffer.from(' '.repeat(512)), line('oversized'), line('next')]));
  for (let i = 0; events.length < 2 && i < 40; i++) await delay(25);
  assert.deepEqual(events, ['Orbit? 🧭','next']);
  fs.closeSync(writer);
  writer = undefined;
  close();
  close();
  start();
  fs.writeSync(writer, line('restarted'));
  for (let i = 0; events.length < 3 && i < 40; i++) await delay(25);
  assert.deepEqual(events, ['Orbit? 🧭','next','restarted']);
});

test('Real hooks deliver to a private FIFO and remain neutral with or without a listener', async t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy FIFO '));
  const saved = process.env.BINDY_HOME;
  process.env.BINDY_HOME = home;
  let close;
  t.after(() => {
    close?.();
    if (saved === undefined) delete process.env.BINDY_HOME;
    else process.env.BINDY_HOME = saved;
    fs.rmSync(home, {recursive:true,force:true});
  });
  const notify = (provider, payload, internal = false) => {
    const result = spawnSync(process.execPath, [path.join(__dirname, '../bin/notify.cjs'), provider], {
      env: { BINDY_HOME: home, BINDY_INTERNAL: internal ? '1' : '' },
      input: JSON.stringify(payload), encoding:'utf8', timeout:4000
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, provider === 'codex' ? '{}\n' : '');
    assert.equal(result.stderr, '');
  };
  const events = [];
  close = listen(e => events.push(e));
  const st = fs.lstatSync(path.join(home, 'events.fifo'));
  assert.ok(st.isFIFO());
  assert.equal(st.mode & 0o077, 0);
  assert.throws(() => listen(() => {}), /already listening/);
  notify('codex', approval, true);
  notify('codex', pre('functions.request_user_input_async', { title:'Next step?' }));
  notify('claude', approval);
  for (let i = 0; i < 40 && events.length < 2; i++) await delay(50);
  assert.deepEqual(events.map(e => [e.kind,e.text]), [
    ['question','Next step?'], ['approval','Check the orbit']
  ]);
  close();
  notify('codex', approval);
  notify('claude', approval);
});

const watch = { hook_event_name:'UserPromptSubmit', session_id:'0199a213-81c0-7800-8aa1-bbab2a035a53',
  turn_id:'t1', cwd:'/private/orbit', prompt:'Do not forward this text' };

test('only Codex hooks convey routing identities, private mode drops both thread and turn', () => {
  const e = normalize('codex', watch, {});
  assert.equal(e.kind, 'watch');
  assert.equal(e.threadId, watch.session_id);
  assert.equal(e.turnId, watch.turn_id);
  assert.deepEqual(validate(JSON.parse(packet(e))), e);
  assert.doesNotMatch(packet(e).toString(), /private|forward/);
  const claude = normalize('claude', {...watch,attachments:[{file_path:'/private/example'}]}, {});
  assert.equal(claude.kind,'watch');
  assert.equal(claude.threadId,undefined);
  assert.equal(claude.turnId,undefined);
  assert.doesNotMatch(packet(claude).toString(),/private|forward|attachment|0199a/);
  assert.equal(normalize('api', {kind:'watch'}, {}), null);
  const hidden = normalize('codex', { ...watch, ...approval, session_id:watch.session_id }, { BINDY_PRIVATE:'1' });
  assert.equal(hidden.threadId, undefined);
  assert.equal(hidden.turnId, undefined);
  for (const provider of ['api','claude']) {
    const passive = validate({...e,provider,kind:'question'});
    assert.equal(passive.threadId, undefined);
    assert.equal(passive.turnId, undefined);
  }
});

test('worst-case Codex routing metadata survives the 512-byte cap before preview text', () => {
  const env = { TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:'w123456t123456p123456:' + watch.session_id };
  const event = normalize('codex', { ...watch, ...approval, session_id:watch.session_id,
    turn_id:'t'.repeat(96), cwd:'/private/' + '界'.repeat(42), tool_use_id:'original',
    tool_input:{description:'😀'.repeat(150)} }, env);
  const bytes = packet(event);
  assert.ok(bytes.length <= 512);
  const copy = validate(JSON.parse(bytes));
  for (const field of ['call','threadId','turnId','target','time']) {
    assert.ok(copy[field]);
    assert.equal(copy[field], event[field]);
  }
});

test('private mode does not forward terminal tab identity', () => {
  const e = normalize('codex', watch, { TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:'w1t1p0:'+watch.session_id,
    BINDY_PRIVATE:'1' });
  assert.equal(e.term,'iTerm.app');
  assert.equal(e.target,undefined);
  assert(!packet(e).toString().includes(watch.session_id));
});

test('a Codex 0.180 async question batch previews both titles without exposing choices or creating a ticket', () => {
  const event = normalize('codex', {...watch, hook_event_name:'PreToolUse',tool_name:'request_user_input_async',
    tool_use_id:'call_x',tool_input:{questions:[
      {title:'Which frame?',options:['Private option A','Private option B']},
      {title:'Which cadence?'}
    ]}},{});
  const received = validate(JSON.parse(packet(event)));
  assert.equal(received.text,'1. Which frame? · 2. Which cadence?');
  assert.equal(received.asyncQuestion,true);
  assert.equal(received.ticket,undefined);
  assert.doesNotMatch(JSON.stringify(received),/Private option|call_x/);
});

test('numbered previews reserve space for each title under UTF-8 and metadata limits', () => {
  const batch = {...watch, hook_event_name:'PreToolUse',tool_name:'message_user.request_user_input_async',
    turn_id:'t'.repeat(96),cwd:'/tmp/'+ '界'.repeat(42),tool_use_id:'call_x',tool_input:{questions:[
      {title:'Alpha'+'😀'.repeat(220)},{title:'Beta'+'基'.repeat(200)},
      {title:'Hidden',is_secret:true}, {title:'Tell me your password?'}
    ]}};
  const env = {TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:'w1t0p2:' + watch.session_id};
  const event = normalize('codex',batch,env);
  const bytes = packet(event);
  const copy = validate(JSON.parse(bytes));
  assert(bytes.length <= 512);
  assert(copy.text.isWellFormed());
  assert.match(copy.text,/^1\. Alpha.+2\. Beta/u);
  assert.doesNotMatch(copy.text,/Hidden|password/);
  assert.equal(copy.target,env.ITERM_SESSION_ID);
  assert.equal(copy.turnId,batch.turn_id);
  assert.equal(normalize('codex',batch,{...env,BINDY_PRIVATE:'1'}).text,'');
});

test('single previews keep their unnumbered text and only Codex async questions are marked', () => {
  const batch={...watch,hook_event_name:'PreToolUse',tool_name:'request_user_input',
    tool_input:{questions:[{question:'One?'},{question:'Two?'}]}};
  assert.equal(normalize('codex',batch,{}).text,'1. One? · 2. Two?');
  batch.tool_input.questions.pop();
  const event=normalize('codex',batch,{});
  assert.equal(event.text,'One?');
  assert(!event.asyncQuestion);
  assert(!validate({...event,asyncQuestion:true,provider:'api'}).asyncQuestion);
});

test('opaque project IDs use normalized absolute working directories across providers and sessions', () => {
  const e = normalize('codex', approval, {});
  assert.match(e.projectId, /^[a-f0-9]{16}$/);
  const same = normalize('claude', {...approval, session_id:'second',cwd:'/private//work/member/../orbit/'}, {});
  const other = normalize('codex', {...approval,cwd:'/different/orbit'}, {});
  assert.equal(same.projectId, e.projectId);
  assert.equal(same.project, other.project);
  assert.notEqual(other.projectId, e.projectId);
  assert.equal(validate(JSON.parse(packet(e))).projectId, e.projectId);
  assert.equal(normalize('codex', approval, {BINDY_PRIVATE:'1'}).projectId, undefined);
  assert.equal(normalize('codex', {...approval,cwd:'relative'}, {}).projectId, undefined);
  for (const projectId of [null, 42, e.projectId+'X', [e.projectId], 'private'])
    assert.equal(validate({...e,projectId}).projectId, undefined);
  assert.doesNotMatch(packet(same).toString(), /private|work|member/);
});

test('named API projects are stable across sessions and cannot mute a matching CLI folder by name', () => {
  const api = fields => normalize('api',{kind:'done',source:'Agent',...fields},{});
  const codex = normalize('codex',approval,{});
  const named = api({project:'orbit'});
  assert.match(named.projectId,/^[a-f0-9]{16}$/);
  assert.equal(named.projectId,api({project:'orbit',session_id:'next'}).projectId);
  assert.notEqual(named.projectId,codex.projectId);
  assert.equal(api({cwd:approval.cwd}).projectId,codex.projectId);
  assert.equal(api({project:approval.cwd}).projectId,codex.projectId);
  assert.equal(api({project:approval.cwd}).project,'orbit');
  assert.equal(api({}).projectId,undefined);
});

test('a burst of repeated terminal-only approvals gets one alert per command, chat and turn',()=>{
  const { createApprovalFilter }=require('../src/events.cjs');
  const allow=createApprovalFilter();
  const hint=(fields={})=>validate(JSON.parse(packet(normalize('codex',{
    ...approval,...watch,hook_event_name:'PermissionRequest',...fields
  },{}))));
  const sample=hint();
  assert.doesNotMatch(JSON.stringify(sample),/private-argument/);
  assert.equal(allow(sample,100),true);
  for(let i=1;i<=20;i++) assert.equal(allow(hint(),100+i*100),false);
  assert.equal(allow(hint({tool_input:{...approval.tool_input,command:'other'}}),3000),true);
  assert.equal(allow(hint({turn_id:'next-turn'}),3000),true);
  assert.equal(allow(hint({session_id:'0199a213-81c0-7800-8aa1-bbab2a035a54'}),3000),true);
  assert.equal(allow({...sample,ticket:'live'},3000),true);
  assert.equal(allow({...sample,ticket:'live2'},3000),true);
  assert.equal(allow(hint({tool_use_id:'call-one'}),3000),true);
  assert.equal(allow(hint({tool_use_id:'call-two'}),3000),true);
  assert.equal(allow(hint({tool_use_id:'call-one'}),3001),false);
  assert.equal(allow(sample,65000),true);
});

test('Claude failure is explicit without copying raw error details',()=>{
  const failed={...common,hook_event_name:'StopFailure',error:'api_error',
    error_details:'private details',last_assistant_message:'private reason?'};
  const alert=validate(JSON.parse(packet(normalize('claude',failed,{}))));
  assert.equal(alert.kind,'done');
  assert.equal(alert.failed,true);
  assert.equal(alert.guessed,false);
  assert.doesNotMatch(JSON.stringify(alert),/private|api_error/);
  assert.equal(normalize('codex',failed,{}),null);
  assert.equal(validate({...alert,failed:'yes'}).failed,undefined);
  assert.equal(validate({...alert,kind:'question'}).failed,undefined);
});
