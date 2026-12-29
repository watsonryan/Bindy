'use strict';
// All inputs are synthetic. No CLI, profile, model, GUI or command under review runs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const net = require('node:net');
const { once } = require('node:events');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { listen } = require('../src/pipe.cjs');
const { describe, response, reviewIssue } = require('../src/claude-actions.cjs');
const { createClaude } = require('../src/claude.cjs');

const ask = require('./fixtures/claude-question.json');
const command = {
  session_id:'example-session', cwd:'/work/orbit', permission_mode:'default',
  hook_event_name:'PermissionRequest', tool_name:'Bash',
  tool_input:{command:'npm test',description:'Run the tests'},
  permission_suggestions:[{type:'addRules',behavior:'allow',destination:'localSettings'}]
};
const answer = {answers:[{id:'q0',choice:1,text:''}]};

test('AskUserQuestion uses exact original question text and labels, without trusting a renderer answer map', () => {
  const q = ask.tool_input.questions[0];
  const next = {...q,question:'Which color?',options:[{label:'C'},{label:'D'}]};
  const both = {...ask, tool_input:{questions:[q,next]}};
  const action = describe(both);
  assert.equal(action.kind,'question');
  assert(action.questions.every(q=>q.allowText && !q.requiresChoice && !q.multiSelect));
  assert.deepEqual(response(both,{answers:[...answer.answers,{id:'q1',choice:0,text:''}]}),{
    hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow',updatedInput:{
      questions:[q,next],answers:{'Which orbit should I plot?':'B','Which color?':'C'}
    }}
  });
  assert.equal(response(both,answer),null);
  for (const input of [null,{}, {decision:'accept'}, {answers:[{id:'q0',choice:-1}]},
    {answers:[{id:'q0',choice:2}]}, {answers:[{id:'q0',choice:'1'}]},
    {answers:[{id:'q0',choice:0,text:'different'}]}, {answers:[{id:'q1',choice:0}]},
    {...answer,updatedInput:{answers:{}}}]) assert.equal(response(ask,input),null);
});

test('Claude answers include only validated selections or a separate custom response', () => {
  const first = {...ask.tool_input.questions[0],multiSelect:true};
  const next = {...first,question:'Any other instructions?',multiSelect:false};
  const event = {...ask,permission_mode:'auto',tool_input:{questions:[first,next]}};
  assert.deepEqual(describe(event)?.questions.map(q=>q.multiSelect),[true,false]);
  const multi = {id:'q0',choice:[1,0],text:''};
  const custom = {id:'q1',choice:null,text:'  Plot both.  '};
  const result = (a,b=custom)=>response(event,{answers:[a,b]});
  assert.deepEqual(result(multi).hookSpecificOutput.updatedInput,{
    questions:[first,next],answers:{'Which orbit should I plot?':'A, B','Any other instructions?':'Plot both.'}
  });
  assert.equal(result({...custom,id:'q0'}).hookSpecificOutput.updatedInput.answers[first.question],'Plot both.');
  for (const choice of [0,[],[1,1],[-1],[0,2],['0'],[null],null])
    assert.equal(result({...multi,choice}),null);
  for (const text of ['  ','Password?','a\u202eb','x'.repeat(2049)]) assert.equal(result(multi,{...custom,text}),null);
  assert.equal(result({...multi,text:'extra'}),null);
  assert.equal(result(multi,{...custom,choice:0}),null);
  assert.equal(result(multi,{id:'q1',choice:[0]}),null);
});

test('Auto mode accepts single-choice questions without enabling Bash review', () => {
  const question = {...ask,permission_mode:'auto'};
  assert.equal(describe(question)?.kind,'question');
  assert.deepEqual(response(question,answer),{hookSpecificOutput:{
    hookEventName:'PreToolUse',permissionDecision:'allow',
    updatedInput:{questions:ask.tool_input.questions,answers:{'Which orbit should I plot?':'B'}}
  }});
  const bash = {...command,permission_mode:'auto'};
  assert.equal(describe(bash),null);
  assert.equal(response(bash,{decision:'accept'}),null);
  for (const invalid of [
    {...question,agent_id:'child'}, {...question,tool_use_id:''},
    {...question,permission_mode:'bypassPermissions'}, {...question,permission_mode:'unknown'},
    {...question,tool_input:{questions:[{...ask.tool_input.questions[0],multiSelect:'true'}]}}
  ]) assert.equal(response(invalid,answer),null);
});

test('only a single Bash permission decision is ever granted, never permission suggestions', () => {
  const action = describe(command);
  assert.equal(action.command,'npm test');
  assert.equal(action.cwd,'/work/orbit');
  for (const [decision,behavior] of [['accept','allow'],['decline','deny']]) {
    assert.deepEqual(response(command,{decision}),{
      hookSpecificOutput:{hookEventName:'PermissionRequest',decision:{behavior}}
    });
  }
  for (const input of [{decision:'always'},{decision:'terminal'},{decision:'accept',updatedPermissions:[]},answer])
    assert.equal(response(command,input),null);
});

test('passive previews distinguish unavailable hooks from tool, mode and request restrictions',()=>{
  assert.equal(reviewIssue(ask),'connection');
  assert.equal(reviewIssue({...ask,agent_id:'other'}),'agent');
  assert.equal(reviewIssue({...command,tool_name:'Edit'}),'tool');
  assert.equal(reviewIssue({...command,permission_mode:'auto'}),'mode');
  assert.equal(reviewIssue({...ask,tool_input:{questions:[],answers:{}}}),'unsupported');
});

test('unknown, sensitive, preanswered, ambiguous or privileged requests stay in the terminal', () => {
  const q = ask.tool_input.questions[0];
  const badQuestions = [
    {...q, multiSelect:1}, {...q, isSecret:true}, {...q, question:'Password?'},
    {...q, options:[{label:'A'},{label:'A'}]}, {...q, options:[]},
    {...q, question:'__proto__'}, {...q, header:'\x1b[2J'}, {...q, options:[...q.options,{label:'x',preview:'y'}]}
  ];
  const invalid = [
    ...badQuestions.map(bad=>({...ask,tool_input:{questions:[bad]}})),
    {...ask,tool_input:{questions:[q,q]}}, {...ask,tool_input:{questions:[q],answers:{}}},
    {...ask,tool_use_id:''}, {...ask,hook_event_name:'PermissionRequest'},
    {...command,session_id:''}, {...command,tool_name:'Edit'}, {...command,cwd:'relative'},
    {...command,mcp_server:{}}, {...command,agent_id:'agent'}, {...command,permission_mode:'bypassPermissions'},
    {...command,hook_event_name:'PreToolUse'}, {...command,tool_input:{command:'echo \u202ehi'}},
    {...command,tool_input:{command:'echo hi',run_in_background:true}},
    {...command,tool_input:{command:'echo hi',dangerouslyDisableSandbox:true}},
    {...command,tool_input:{command:'echo hi',other:true}}, {...command,tool_input:{command:'x'.repeat(40000)}}
  ];
  for (const event of invalid) {
    assert.equal(describe(event),null);
    assert.equal(response(event,{decision:'accept'}),null);
  }
});

async function fixture(t,options={}) {
  const dir = fs.realpathSync.native(fs.mkdtempSync('/tmp/bdy-'));
  const saved = process.env.BINDY_HOME;
  process.env.BINDY_HOME = dir;
  const cards=[], passive=[], observed=[], children=new Set();
  const close = listen(e=>passive.push(e));
  const app = createClaude({ emit:e=>cards.push(e), onObserved:e=>observed.push(e), ...options });
  t.after(()=>{
    app.close();
    close();
    for (const child of children) child.kill();
    if (saved === undefined) delete process.env.BINDY_HOME;
    else process.env.BINDY_HOME=saved;
    fs.rmSync(dir,{recursive:true,force:true});
  });
  if (!await app.listen()) {
    // Skip only if the host forbids binding. A broken listener must fail.
    const probe = net.createServer();
    try {
      probe.listen(path.join(dir,'probe.sock'));
      await once(probe,'listening');
    } catch (err) {
      if (['EPERM','EACCES'].includes(err.code)) {
        t.skip('Unix socket binding unavailable');
        return;
      }
      throw err;
    } finally { probe.close(); }
    assert.fail('Cannot open isolated Unix socket');
  }
  function run(payload,flag='--bindy-claude-review',env={}) {
    const proc = spawn(process.execPath,[path.join(__dirname,'../bin/notify.cjs'),'claude',flag], {
      env:{HOME:dir,BINDY_HOME:dir,...env},cwd:dir,timeout:5000
    });
    children.add(proc);
    let out='',err='';
    proc.stdout.on('data',b=>out+=b);
    proc.stderr.on('data',b=>err+=b);
    proc.stdin.end(JSON.stringify(payload));
    const result = new Promise((resolve,reject)=>{
      proc.on('error',reject);
      proc.on('close',(code,signal)=>{
        children.delete(proc);
        if (err || code !== 0 && !signal) reject(Error('Hook exited with a diagnostic'));
        else resolve(out ? JSON.parse(out) : null);
      });
    });
    return {proc,result};
  }
  return {app,cards,passive,observed,run,dir};
}
async function until(fn) {
  for (let i=0;i<150;i++) {
    const result=fn();
    if (result) return result;
    await delay(10);
  }
  assert.fail('Expected isolated hook activity');
}

test('simultaneous sessions and same-session requests are bound to independent hook processes', async t=>{
  const f=await fixture(t);
  if (!f) return;
  const {run,app,cards,observed}=f;
  const r1=run(ask);
  const q=await until(()=>cards[0]);
  const r2=run(command);
  const a=await until(()=>cards[1]);
  const r3=run(command);
  const b=await until(()=>cards[2]);
  assert.equal(new Set(cards.map(c=>c.ticket)).size,3);
  assert.equal(a.key,b.key);
  assert.notEqual(q.key,a.key);
  assert(observed.every(e=>e.provider==='claude'));
  assert.doesNotMatch(JSON.stringify(cards),/claude-private-session|transcript|toolu_private/);
  assert(app.has(q.ticket));
  assert(q.expires>Date.now());
  assert.equal((await app.submit('missing',answer)).ok,false);
  assert.equal((await app.submit(a.ticket,answer)).ok,false);
  assert.equal((await app.submit(b.ticket,{decision:'decline'})).ok,true);
  assert.equal((await app.submit(b.ticket,{decision:'accept'})).ok,false);
  assert.deepEqual(await r3.result,response(command,{decision:'decline'}));
  assert.equal((await app.submit(q.ticket,answer)).ok,true);
  assert.deepEqual(await r1.result,response(ask,answer));
  assert.equal((await app.submit(a.ticket,{decision:'accept'})).ok,true);
  assert.deepEqual(await r2.result,response(command,{decision:'accept'}));
  await until(()=>cards.filter(c=>c.receipt==='forwarded').length===3);
  assert(!app.has(q.ticket));
});

test('Use terminal, timeout, shutdown, closed hooks and interruptions never return a decision', async t=>{
  const f=await fixture(t,{timeoutMs:750});
  if (!f) return;
  for(const how of ['terminal','Interrupt','SessionEnd','timeout','killed','shutdown']) {
    const start=f.cards.length;
    const r=f.run(command);
    const q=await until(()=>f.cards[start]);
    if(how==='terminal') assert((await f.app.submit(q.ticket,{decision:'terminal'})).ok);
    if(['Interrupt','SessionEnd'].includes(how)) {
      const close=session_id=>f.run({session_id,hook_event_name:how,reason:'stop'}).result;
      await close('other-session');
      assert(f.app.has(q.ticket));
      await close(command.session_id);
    }
    if(how==='killed') r.proc.kill();
    if(how==='shutdown') f.app.close();
    assert.equal(await r.result,null);
    await until(()=>!f.app.has(q.ticket));
    assert.equal((await f.app.submit(q.ticket,{decision:'accept'})).ok,false);
    assert.equal(f.cards.at(-1).sent,false);
  }
});

test('a delayed hook which started before session close cannot reopen an actionable card', async t=>{
  const f=await fixture(t);
  if (!f) return;
  const time = Date.now()-100;
  await f.run({session_id:command.session_id,hook_event_name:'SessionEnd'}).result;
  const file = path.join(f.dir,'claude-'+process.pid+'.sock');
  const client = net.createConnection({path:file});
  t.after(()=>client.destroy());
  client.on('data',()=>{});
  client.end(JSON.stringify({nonce:'late',event:command,time})+'\n');
  await once(client,'close');
  assert.equal(f.cards.length,0);
});

test('unflagged, unsupported and private hooks stay passive. Internal sessions stay silent', async t=>{
  const f=await fixture(t);
  if (!f) return;
  for(const args of [[command,'--bindy-hook-v2'],[ask,''],[{...command,tool_name:'Edit'}],
    [command,undefined,{BINDY_PRIVATE:'1'}],[command,undefined,{BINDY_ALERTS_ONLY:'1'}],
    [ask,undefined,{BINDY_INTERNAL:'1'}]]) assert.equal(await f.run(...args).result,null);
  await until(()=>f.passive.length===5);
  assert.deepEqual(f.passive.map(e=>e.reviewIssue),['passive','passive','tool',undefined,'alerts']);
  assert.equal(f.cards.length,0);
  assert.doesNotMatch(JSON.stringify(f.passive),/npm test/);
  f.app.close();
  assert.equal(await f.run(command).result,null);
  await until(()=>f.passive.length===6);
  assert.equal(f.passive.at(-1).reviewIssue,'connection');
});
