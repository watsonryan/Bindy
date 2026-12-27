'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createNotifications}=require('../src/notifications.cjs');
const {createTiming}=require('../src/timing.cjs');
const {play}=require('../src/sounds.cjs');

const sample={kind:'done',app:'Codex',provider:'codex',sessionId:'one',project:'Example',key:'one',time:1000};
function setup(t){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-timing-'));
  const prefs=createNotifications({dir});
  t.after(()=>{prefs.dispose();fs.rmSync(dir,{recursive:true,force:true});});
  return {prefs,dir};
}
test('duration filter requires known elapsed time, preserves history and never suppresses an issue',t=>{
  const {prefs,dir}=setup(t);
  prefs.change({type:'minimumSeconds',value:10});
  prefs.change({type:'groupCompletions',value:false});
  prefs.change({type:'remindSeconds',value:5});
  prefs.change({type:'sound',kind:'failed',volume:45});
  const saved=createNotifications({dir});
  assert.equal(saved.snapshot().minimumSeconds,10);
  assert.equal(saved.snapshot().groupCompletions,false);
  assert.equal(saved.snapshot().remindSeconds,5);
  assert.deepEqual(saved.snapshot().sounds,{approval:0,question:0,done:0,failed:45});
  assert(saved.record({...sample,durationMs:9999}));
  assert(saved.snapshot().history[0].short);
  for (const item of [{durationMs:10000},{},{durationMs:120,failed:true},{durationMs:1,kind:'question'},{durationMs:1,kind:'approval'}])
    assert.equal(saved.record({...sample,...item}),false);
  for(const change of [{type:'minimumSeconds',value:-1},{type:'remindSeconds',value:'5'},{type:'groupCompletions',value:1},
      {type:'sound',kind:'done',volume:101},{type:'sound',kind:'__proto__',volume:1}]) assert.throws(()=>saved.change(change));
  saved.dispose();
});
function runner(t){
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1000});
  const {prefs}=setup(t);
  const played=[],reminded=[];
  let active=true, pending=true;
  const timing=createTiming({prefs,play:(...args)=>played.push(args),remind:e=>reminded.push(e.sessionId),
    isPending:()=>pending,focused:async()=>active});
  t.after(()=>timing.dispose());
  return {prefs,timing,played,reminded,leave:()=>{active=false;},resolve:()=>{pending=false;}};
}
test('coalesces adjacent completions without delaying or muting requests and failures',t=>{
  const {prefs,timing,played}=runner(t);
  for (const kind of ['done','question','failed']) prefs.change({type:'sound',kind,volume:26});
  const a={...sample},b={...sample,sessionId:'two'},c={...sample,kind:'question'},d={...sample,failed:true};
  for(const e of [a,b,c,d,{...sample,silenced:true}])timing.incoming(e);
  assert.equal(a.batch.id,b.batch.id);
  assert.equal(b.batch.count,2);
  assert(!c.batch && !d.batch);
  assert.deepEqual(played,[['done',26],['question',26],['failed',26]]);
  t.mock.timers.tick(2500);
  const e={...sample};timing.incoming(e);
  assert.notEqual(e.batch.id,b.batch.id);
});
test('one reminder only after leaving the pane, cancel it on resolution, mute or dismissal',async t=>{
  const r=runner(t);
  const tick=async ms=>{t.mock.timers.tick(ms);await new Promise(setImmediate);};
  for(const change of [{type:'quietFocused',enabled:true},{type:'remindSeconds',value:5}])r.prefs.change(change);
  const ask=(sessionId)=>{const event={...sample,kind:'question',sessionId,silenced:true};r.timing.incoming(event,true);return event;};
  ask('one');const dismissed=ask('dismissed');
  r.timing.cancel(dismissed.reminderId);
  await tick(6000);
  assert.deepEqual(r.reminded,[]);
  r.leave();
  await tick(6000);
  assert.deepEqual(r.reminded,[]);
  await tick(6000);
  assert.deepEqual(r.reminded,['one']);
  ask('muted');r.prefs.change({type:'dnd',enabled:true});
  await tick(7000);await tick(7000);
  r.prefs.change({type:'resume'});
  ask('resolved');r.resolve();await tick(7000);await tick(7000);
  assert.deepEqual(r.reminded,['one']);
});
test('sound previews are bounded and only use known local clips',async()=>{
  let calls=0;
  const exec=(file,args,opts,done)=>{
    assert.equal(file,'/usr/bin/afplay');
    assert.deepEqual(args.slice(0,2),['-v','0.35']);
    assert.ok(fs.readFileSync(args[2]).subarray(0,4).equals(Buffer.from('RIFF')));
    assert(!opts.shell && opts.timeout>0);
    calls++; done(null);
  };
  for(const kind of ['question','approval','done','failed'])assert(await play(kind,35,{exec,platform:'darwin'}));
  for(const kind of ['__proto__','../bad',''])assert.equal(await play(kind,10,{exec,platform:'darwin'}),false);
  assert.equal(await play('done',0,{exec,platform:'darwin'}),false);
  assert.equal(calls,4);
});
