'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {createPersonality,chooseReaction,asideFor,chooseIdle}=require('../ui/personality.js');
const minute=60000;
const noon=new Date(2026,2,1,12,0).getTime();
const night=new Date(2026,2,1,2,30).getTime();

function fixture(mode='friendly',chance=0) {
  let now=noon,id=0;
  const jobs=new Map(), events=[];
  const timer=(fn,ms)=>{jobs.set(++id,{at:now+ms,fn});return id;};
  const controller=createPersonality({now:()=>now,random:()=>chance,
    draw:(name,line)=>events.push({name,line}),schedule:timer,cancel:key=>jobs.delete(key)});
  controller.configure({mode,visible:true,enabled:true});
  function tick(ms) {
    const end=now+ms;
    for(let i=0;i<1000;i++) {
      const next=[...jobs].sort((a,b)=>a[1].at-b[1].at)[0];
      if (!next || next[1].at>end) {now=end;return;}
      jobs.delete(next[0]);now=next[1].at;next[1].fn();
    }
    throw Error('Unexpected timer loop');
  }
  return {controller,jobs,tick,events,names:()=>events.map(e=>e.name).filter(Boolean)};
}
test('reactions use measured duration, explicit results and local time',()=>{
  const done={kind:'done'};
  assert.equal(chooseReaction({...done,failed:true,stats:{tests:5}},noon),'slip');
  assert.equal(chooseReaction({...done,stats:{tests:42}},noon),'dance');
  assert.equal(chooseReaction({...done,text:'All tests passed.'},noon),'dance');
  assert.equal(chooseReaction({...done,text:'**All tests passed.**'},noon),'dance');
  assert.equal(chooseReaction({...done,text:'Build failed.'},noon),'slip');
  assert.equal(chooseReaction({...done,text:'Not all tests passed.'},noon),'slip');
  assert.equal(chooseReaction({...done,text:'If all tests passed, ship.'},noon),'adjust');
  assert.equal(chooseReaction({...done,text:'4 tests passed, 1 failed',stats:{tests:4}},noon),'slip');
  assert.equal(chooseReaction({...done,text:'4 tests passed, 0 failures and no errors',stats:{tests:4}},noon),'dance');
  assert.equal(chooseReaction({...done,text:'Investigated a failed build.'},noon),'adjust');
  assert.equal(asideFor('adjust',done,noon,0),'');
  const {controller,events}=fixture('chaotic');
  const mixed={...done,text:'4 tests passed, 1 failed',stats:{tests:4}};
  controller.react(mixed);
  assert.deepEqual(events.at(-1),{name:'slip',line:''});
  assert.equal(controller.completionMood(mixed),'alert');
  assert.equal(controller.completionMood({...done,text:'Investigated a failed build.'}),'idle');
  assert.equal(controller.completionMood(done),'done');
  assert.equal(chooseReaction({...done,durationMs:10*minute},noon),'sweat');
  assert.equal(chooseReaction(done,night),'night');
  assert.equal(chooseReaction({kind:'question'},noon),'curious');
  assert.equal(chooseReaction({kind:'approval'},noon),'inspect');
  assert.equal(chooseReaction(done,noon),'proud');
  assert.equal(asideFor('inspect',{kind:'approval'},noon,0),'');
  assert.equal(chooseReaction({kind:'question',count:3},noon),'scramble');
  for (const event of [{...done,silenced:true},{...done,receipt:'submitted'},{...done,uncertain:true}])
    assert.equal(chooseReaction(event,noon),'');
  assert.equal(asideFor('sweat',{durationMs:47*minute},noon,0),'That was a surprisingly productive 47 minutes.');
  assert.match(asideFor('night',done,night,0),/2:30 AM/);
  assert.match(asideFor('scramble',{count:3},noon,0),/Three agents/);
  assert.equal(asideFor('tap',{kind:'approval'},noon,0),'');
});
test('rare idle gestures remain discoverable with no immediate repeats',()=>{
  const all=new Set();
  for(let i=0;i<1000;i++) {
    const name=chooseIdle('friendly','',noon,i/1000);
    all.add(name);
    assert.notEqual(chooseIdle('friendly',name,noon,i/1000),name);
  }
  assert.deepEqual([...all].sort(),['adjust','clean','peek','sleep','suspicious','unwind','wink']);
  assert.equal(chooseIdle('professional','',noon,0),'');
  assert.equal(chooseIdle('friendly','',night,0),'night');
});
test('unchanged activity snapshots preserve the idle deadline and work cancels it',()=>{
  const {controller:c,tick,names,jobs}=fixture();
  c.fold(true);
  for(let i=0;i<5;i++) {
    tick(10000);
    c.working([]);
    assert.equal(jobs.size,1);
  }
  tick(5000);
  assert.equal(names().length,1);
  tick(10000);
  c.working([noon+65000]);
  tick(90000);
  assert.equal(names().length,1);
  c.working([]);
  tick(54999);
  assert.equal(names().length,1);
  tick(1);
  assert.equal(names().length,2);
  c.configure({visible:false});
  assert.equal(jobs.size,0);
});
test('short reactions release the gaze promptly and interrupted reactions leave no stale timers',()=>{
  const {controller:c,tick,jobs}=fixture();
  c.fold(false);
  c.react({kind:'question'});
  assert.equal(c.active(),'curious');
  tick(1300);
  c.react({kind:'approval'});
  tick(800);
  assert.equal(c.active(),'inspect');
  c.interact();
  tick(1800);
  assert(c.canLook());
  assert.equal(jobs.size,0);
  c.react({kind:'done'});
  assert.equal(c.active(),'proud');
  tick(2400);
  assert(c.canLook());
  c.preview('wink');
  tick(1500);
  assert(c.canLook());
});
test('professional, reduced motion, DND and hidden states stop timers and cancel in-flight gestures',()=>{
  const {controller:c,tick,names,jobs}=fixture();
  c.fold(true);
  tick(3*minute);
  assert(names().length>0);
  for(const disabled of [{mode:'professional'},{enabled:false},{visible:false},{paused:true}]) {
    c.configure({mode:'friendly',enabled:true,visible:true,paused:false});
    c.preview('clean');
    assert.equal(names().at(-1),'clean');
    c.configure(disabled);
    const n=names().length;
    assert(!c.preview('dance'));
    c.react({kind:'approval'});
    tick(15*minute);
    assert.equal(names().length,n);
    assert.equal(jobs.size,0);
  }
});
test('idle only when folded, one watch per long running job and no stale work after it ends',()=>{
  const {controller:c,tick,names}=fixture();
  c.fold(false);
  tick(5*minute);
  assert.deepEqual(names(),[]);
  c.fold(true);
  c.working([noon+5*minute]);
  tick(10*minute-1);
  assert(!names().includes('watch'));
  tick(1);
  assert.equal(names().at(-1),'watch');
  c.working([noon+5*minute]);
  tick(10*minute);
  assert.equal(names().filter(n=>n==='watch').length,1);
  c.working([noon+25*minute]);
  tick(minute);
  c.working([]);
  tick(10*minute);
  assert.equal(names().filter(n=>n==='watch').length,1);
});
test('ignored question leans once, interaction or a closed card cancels it',()=>{
  const {controller:c,tick,names}=fixture();
  c.fold(false);
  c.react({kind:'question'});
  tick(2*minute);
  assert.equal(names().filter(n=>n==='lean').length,1);
  c.react({kind:'approval'});
  c.interact();
  tick(2*minute);
  c.react({kind:'question'});
  c.fold(true);
  tick(2*minute);
  assert.equal(names().filter(n=>n==='lean').length,1);
});
test('only a fresh alert can play after the window first becomes visible, never after quiet mode',()=>{
  const {controller:c,tick,names}=fixture();
  c.configure({visible:false});
  c.react({kind:'approval'});
  assert.deepEqual(names(),[]);
  c.configure({visible:true});
  assert.deepEqual(names(),['inspect']);
  c.configure({paused:true});
  c.react({kind:'approval'});
  c.configure({paused:false,visible:false});
  c.react({kind:'approval'});
  tick(10*minute);
  c.configure({visible:true});
  assert.deepEqual(names(),['inspect']);
});
test('humor is rate limited, ignores silenced events and never quotes incoming messages',()=>{
  const {controller:c,tick,events,names}=fixture('chaotic');
  c.fold(false);
  c.react({kind:'done',silenced:true});
  assert.deepEqual(names(),[]);
  const done={kind:'done',stats:{tests:2},text:'sensitive data'};
  c.react(done);
  assert(events.at(-1).line);
  assert(!events.at(-1).line.includes(done.text));
  tick(5000);
  c.react(done);
  assert(!events.at(-1).line);
  c.configure({paused:true});
  assert.equal(events.at(-1).name,'');
});
