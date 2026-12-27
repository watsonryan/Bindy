'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {createSessions}=require('../src/sessions.cjs');
const {normalize}=require('../src/events.cjs');
const id='0199a213-81c0-7800-8aa1-bbab2a035a53';
const tab={TERM_PROGRAM:'iTerm.app',ITERM_SESSION_ID:'w0t0p0:'+id};
function fixture(t,opts) {
  let now=1000, changes=0;
  const sessions=createSessions({now:()=>now,onChange:()=>changes++,...opts});
  t.after(()=>sessions.dispose());
  function event(kind,fields={},session=id) {
    const hook={session_id:session,hook_event_name:'UserPromptSubmit',prompt:'raw prompt',turn_id:'t1',cwd:'/private/orbit'};
    const e={...normalize('codex',hook,tab,now),kind,...fields};
    sessions.observe(e);
    return e;
  }
  return {sessions,event,advance:ms=>now+=ms,row:()=>sessions.snapshot()[0],changes:()=>changes};
}
test('independent sessions share a folder, never a route, duration or raw prompt',t=>{
  const {sessions,event,advance,row}=fixture(t);
  const a=event('watch',{text:'raw prompt'});
  assert.equal(row().status,'working');
  assert.equal(row().startedAt,1000);
  advance(300);
  const b=event('watch',{target:undefined},id.slice(0,-1)+'4');
  assert.notEqual(b.sessionId,a.sessionId);
  advance(3500);
  const end=event('done',{text:'12 tests passed. 2 files changed.'});
  assert.equal(end.sessionId,a.sessionId);
  assert.equal(end.durationMs,3800);
  assert.deepEqual(end.stats,{tests:12,files:2});
  assert.equal(row().status,'done');
  assert.equal(row().durationMs,3800);
  assert.equal(sessions.snapshot()[1].status,'working');
  const data=JSON.stringify(sessions.snapshot());
  assert.doesNotMatch(data,/raw prompt|private|threadId|target|w0t0p0|0199a213/);
  assert.equal(sessions.target(a.sessionId).target,tab.ITERM_SESSION_ID);
  assert.equal(sessions.target(b.sessionId).target,undefined);
  assert(!sessions.target('bad'));
  assert.equal(sessions.snapshot().length,2);
});
test('parallel pending requests survive a completion and close independently',t=>{
  const {sessions,event,advance,row}=fixture(t);
  const a=event('watch');
  event('question',{ticket:'first',text:'Which orbit?'});
  advance(30);
  event('approval',{ticket:'second',text:'raw command',action:{command:'sensitive'}});
  advance(10);
  event('done',{text:'All done.'});
  assert.equal(row().status,'approval');
  assert.doesNotMatch(JSON.stringify(row()),/raw command|sensitive|first|second/);
  assert.equal(sessions.target(a.sessionId).ticket,'second');
  assert.equal(sessions.latestAction(),a.sessionId);
  assert(!sessions.dismiss(a.sessionId,1030));
  sessions.observe({kind:'closed',ticket:'second'});
  assert.equal(row().status,'question');
  assert.equal(sessions.target(a.sessionId).ticket,'first');
  assert.equal(row().text,'Which orbit?');
  sessions.observe({kind:'closed',ticket:'first'});
  assert.equal(row().status,'done');
  assert(!sessions.pending(a.sessionId));
  assert(!sessions.latestAction());
});
test('passive notices retire by exact time and old turns cannot replace the current request',t=>{
  const {sessions,event,advance,row}=fixture(t);
  const a=event('question',{text:'One?'});
  advance(20);
  const b=event('approval',{text:'Sensitive'});
  assert(!sessions.dismiss(a.sessionId,a.time));
  assert(sessions.pending(b.sessionId));
  assert(sessions.dismiss(b.sessionId,b.time));
  assert.equal(row().status,'unknown');
  assert(!sessions.pending(a.sessionId));
  advance(200);
  event('watch',{turnId:'next'});
  advance(10);
  event('question',{turnId:'next',text:'Current?'});
  event('done',{text:'Old.'});
  assert.equal(row().text,'Current?');
  assert(sessions.pending(a.sessionId));
});
test('failed, guessed, and missing starts are distinct, without inferred success',t=>{
  const {event,row,advance}=fixture(t);
  const noStart=event('done',{text:'The code runs. No tests reported.'});
  assert.equal(noStart.durationMs,undefined);
  assert.equal(noStart.stats,undefined);
  advance(10);
  event('watch',{turnId:'next'});
  advance(100);
  const failed=event('done',{turnId:'next',failed:true,text:'Failed.'});
  assert.equal(failed.durationMs,100);
  assert.equal(row().status,'failed');
  advance(10);
  event('watch',{turnId:'third'});
  event('question',{turnId:'third',guessed:true,text:'Ready?'});
  event('ended',{turnId:'third',status:'completed'});
  assert.equal(row().status,'question');
});
test('private mode keeps state only, no identifying session details',t=>{
  const {sessions,event,row}=fixture(t,{privateMode:true});
  const e=event('question',{label:'Sensitive title',text:'private question'});
  assert.equal(row().status,'question');
  assert.doesNotMatch(JSON.stringify([row(),sessions.target(e.sessionId)]),/Sensitive|private|orbit|w0t0p0|0199a213/);
});
test('stale sessions become unknown, snapshots are bounded and inactive rows are evicted first',t=>{
  const {sessions,event,advance,row}=fixture(t);
  event('watch');
  advance(3600000);
  assert.equal(row().status,'unknown');
  const id1=event('approval',{ticket:'active'}).sessionId;
  for(let i=0;i<140;i++)event('done',{},'fixture-'+i);
  assert(sessions.snapshot().length<=64);
  assert(sessions.pending(id1));
  assert.equal(sessions.latestAction(),id1);
});


test('server completion preserves a late Stop preview and authoritative turn duration in either order',t=>{
  const {event,row,advance}=fixture(t);
  event('watch');
  advance(450);
  event('ended',{durationMs:417,status:'completed',stats:{files:2}});
  const delayed=event('done',{text:'4 tests passed.',time:1390});
  assert.equal(row().text,'4 tests passed.');
  assert.deepEqual(row().stats,{files:2,tests:4});
  assert.equal(row().durationMs,417);
  assert.equal(delayed.durationMs,417);
  advance(20);
  event('watch',{turnId:'t2'});
  advance(300);
  event('done',{turnId:'t2',text:'2 tests passed.'});
  advance(50);
  event('ended',{turnId:'t2',status:'completed',durationMs:338,stats:{files:1}});
  assert.equal(row().text,'2 tests passed.');
  assert.deepEqual(row().stats,{files:1,tests:2});
  assert.equal(row().durationMs,338);
});
test('a Stop-only installation tracks further turns without fabricating starts or reviving a retired turn',t=>{
  const {event,row,advance}=fixture(t);
  event('done',{text:'One'});
  advance(10);
  event('done',{turnId:'t2',text:'Two'});
  assert.equal(row().text,'Two');
  assert.equal(row().durationMs,undefined);
  advance(10);
  event('watch');
  assert.equal(row().text,'Two');
});
test('a passive final question stays independently dismissible through server completion',t=>{
  const {sessions,event,advance}=fixture(t);
  const q=event('question',{guessed:true,text:'Next?'});
  advance(5);
  event('ended',{status:'completed'});
  assert(sessions.pending(q.sessionId,q.time));
  assert(!sessions.pending(q.sessionId,q.time+5));
  assert(sessions.dismiss(q.sessionId,q.time));
  event('question',{ticket:'ask'});
  assert(!sessions.pending(q.sessionId,q.time+5));
  assert(sessions.pending(q.sessionId));
});
test('private durations and status updates never forward summary counts or titles',t=>{
  const {sessions,event,advance,row}=fixture(t,{privateMode:true});
  event('watch');
  advance(20);
  const end=event('done',{text:'3 tests passed.',label:'Confidential'});
  assert.equal(end.durationMs,20);
  assert(!row().stats);
  assert.equal(row().label,'');
  assert(!sessions.target(end.sessionId).threadId);
});

test('legacy Claude Stop hooks without a turn start never copy totals across completions',t=>{
  const {sessions,advance,row}=fixture(t);
  const stop = text => normalize('claude',{session_id:id,hook_event_name:'Stop',last_assistant_message:text},tab,1000);
  sessions.observe(stop('3 tests passed.'));
  assert.equal(row().stats.tests,3);
  advance(100);
  sessions.observe({...stop('Docs updated.'),time:1100});
  assert(!row().stats);
  assert.equal(row().text,'Docs updated.');
});
