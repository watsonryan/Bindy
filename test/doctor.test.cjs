'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { doctor } = require('../bin/doctor.cjs');
const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { inspectHooks } = require('../bin/setup.cjs');

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-doctor-'));
  t.after(() => fs.rmSync(home,{recursive:true,force:true}));
  const env = { HOME:home, CODEX_HOME:path.join(home,'profile'), PATH:process.env.PATH };
  execFileSync(process.execPath, [path.resolve(__dirname,'../bin/setup.cjs')], {env,cwd:home});
  const cfg = inspectHooks('codex',env);
  const hooks = Object.entries(cfg.events).map(([event, matcher]) => ({
    eventName:event[0].toLowerCase() + event.slice(1), handlerType:'command', command:cfg.command,
    matcher, source:'user', sourcePath:fs.realpathSync(cfg.file), timeoutSec:3, trustStatus:'trusted', enabled:true
  }));
  return { env, hooks };
}

async function check(result, env) {
  const ws = new EventEmitter(), calls = [], logs = [];
  let ended = false;
  ws.terminate = () => { ended = true; ws.emit('close'); };
  ws.send = data => {
    const msg = JSON.parse(data);
    calls.push(msg);
    if (!msg.id) return;
    ws.emit('message',JSON.stringify({method:'thread/status/changed',params:{threadId:'private'}}));
    ws.emit('message', JSON.stringify(msg.id === 1 ? { id:1,result:{} } : {id:2, ...result}));
  };
  const pending = doctor(() => ws, s => logs.push(s), '/fixture', env);
  ws.emit('open');
  const ok = await pending;
  assert(ended);
  assert.deepEqual(calls.map(c => c.method), ['initialize','initialized','hooks/list']);
  assert.deepEqual(calls[2].params, env.CODEX_THREAD_ID ? {threadId:env.CODEX_THREAD_ID} : {cwds:['/fixture']});
  const output = logs.join('\n');
  assert.doesNotMatch(output, /private/);
  return {ok, output};
}

test('Doctor lists only the four Bindy hooks and never accesses threads', async t => {
  const { hooks, env } = fixture(t);
  const all = [...hooks,{...hooks[0], command:'private unrelated command', enabled:false}];
  const {ok,output} = await check({result:{data:[{hooks:all}]}},env);
  assert(ok);
  assert.equal(output.match(/enabled  trusted/g).length,4);
});

test('Doctor gives safe setup and review instructions for missing, modified or disabled hooks', async t => {
  const { hooks, env } = fixture(t);
  const incomplete = [{...hooks[0],enabled:false},{...hooks[1],trustStatus:'modified'},{...hooks[2],trustStatus:'untrusted'}];
  const {ok,output} = await check({result:{data:[{hooks:incomplete}]}},env);
  assert(!ok);
  for (const text of ['disabled','modified','untrusted','missing','npm run setup','/hooks']) assert(output.includes(text));
});

test('Doctor rejects a mismatched source, marker lookalike, malformed report and stale configuration', async t => {
  const { hooks, env } = fixture(t);
  for (const change of [{ source:'project' },{sourcePath:'/wrong/hooks.json'}, {matcher:'wrong'},
    { command:'echo codex --bindy-hook-v2' },{timeoutSec:1},{async:true}]) {
    const changed = [{...hooks[0], ...change}, ...hooks.slice(1)];
    assert(!(await check({result:{data:[{hooks:changed}]}},env)).ok);
  }
  assert(!(await check({result:{data:[{hooks,errors:[{message:'private details'}]}]}},env)).ok);
  fs.writeFileSync(path.join(env.CODEX_HOME,'hooks.json'),'{}');
  assert(!(await check({result:{data:[{hooks}]}},env)).ok);
});

test('Doctor handles unavailable daemons and RPC errors without disclosing raw details', async t => {
  const { env } = fixture(t);
  const log = [];
  const ok = await doctor(() => { throw Error('path-sentinel'); }, s => log.push(s), '/fixture', env);
  assert(!ok);
  assert.match(log.join(' '),/daemon start/);
  assert.doesNotMatch(log.join(' '),/path-sentinel/);
  const failed = await check({error:{message:'private diagnostic'}},env);
  assert(!failed.ok);
  assert.match(failed.output,/\/hooks/);
});

test('Doctor prioritizes completions and handles legacy, disabled and already trusted entries', async t=>{
  const {hooks,env}=fixture(t);
  const run=()=>check({result:{data:[{hooks}]}},env);
  for (const h of hooks) h.trustStatus='untrusted';
  const stop=hooks.find(h=>h.eventName==='stop');
  const legacy=await run();
  assert.match(legacy.output,/select Stop and press Enter/);
  assert.match(legacy.output,/Unnamed hook/);
  assert.match(legacy.output,/Press t on that entry/);
  stop.statusMessage='Bindy · Turn finished';
  stop.enabled=false;
  stop.trustStatus='trusted';
  const disabled=await run();
  assert.match(disabled.output,/Bindy · Turn finished/);
  assert.match(disabled.output,/Use Space/);
  assert.doesNotMatch(disabled.output,/Press t /);
  stop.enabled=true;
  const partial=await run();
  assert.match(partial.output,/Turn finished alerts are ready/);
  assert.match(partial.output,/select PreToolUse/);
});

test('Doctor checks the active conversation when a thread exists and suggests a reload for an empty menu', async t=>{
  const {env}=fixture(t);
  env.CODEX_THREAD_ID='944f8584-1111-4444-9999-333333333333';
  const {ok,output}=await check({result:{data:[{hooks:[],errors:[]}]}},env);
  assert.equal(ok,false);
  assert.match(output,/Reload open chats/);
  assert.doesNotMatch(output,/npm run setup|944f8584/);
});
