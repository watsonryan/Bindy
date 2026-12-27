'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { setImmediate: tick } = require('node:timers/promises');
const { createFocusGate } = require('../src/focus.cjs');
const { Inbox } = require('../ui/inbox.js');

const alert = {app:'Codex',provider:'codex',projectId:'a1b2c3d4e5f61234',term:'iTerm.app',
  target:'w0t0p0:11111111-2222-4333-8444-555555555555',kind:'approval',key:'123456789a',turnId:'turn1'};

test('focused approval previews retire on a quiet Stop, leaving live decisions intact',()=>{
  const inbox = new Inbox();
  const ticket = {...alert,ticket:'pending',silenced:true};
  inbox.add(ticket);
  inbox.add({...alert,silenced:true,call:'passive'});
  assert.equal(inbox.items.length,2);
  assert.equal(inbox.add({...alert,kind:'done',silenced:true}),false);
  assert.deepEqual(inbox.items,[ticket]);
  assert.equal(inbox.add({...alert,call:'delayed'}),false);
});

test('the gate only probes opted-in local terminal events and shares in-flight matches',async()=>{
  const sent=[], lookups=[];
  const gate = createFocusGate({probe:async route=>{lookups.push(route);return true;},
    deliver:(event,quiet)=>sent.push([event.kind,quiet])});
  gate(alert,false);
  gate({...alert,target:undefined},true);
  assert.deepEqual(sent,[['approval',false],['approval',false]]);
  assert.equal(lookups.length,0);
  for(const kind of ['question','approval','done'])
    gate({...alert,kind,text:'private preview',action:{command:'private command'}},true);
  await tick();
  assert.equal(lookups.length,1);
  assert.deepEqual(Object.keys(lookups[0]).sort(),['projectId','provider','target','term']);
  assert.deepEqual(sent.slice(2),[['question',true],['approval',true],['done',true]]);
  gate(alert,true);
  await tick();
  assert.equal(lookups.length,2,'future alerts get a fresh focus check');
});

test('independent panes and projects each get their own check, errors leave alerts visible',async()=>{
  const outcomes = [];
  const gate = createFocusGate({probe:async route=>{
    if (route.projectId!==alert.projectId) throw Error('no access');
    return route.target===alert.target;
  },deliver:(event,quiet)=>outcomes.push([event.key,quiet])});
  gate(alert,true);
  gate({...alert,key:'other',target:alert.target.replace('11111111','22222222')},true);
  gate({...alert,key:'different',projectId:'0000000000000000'},true);
  await tick();
  assert.deepEqual(outcomes.sort(),[[alert.key,true],['different',false],['other',false]].sort());
});

test('closing a ticket during the check never reopens an obsolete approval',async()=>{
  let finish;
  const check=new Promise(resolve=>{finish=resolve;});
  const sent=[];
  const gate=createFocusGate({probe:()=>check,deliver:event=>sent.push([event.ticket,event.kind])});
  gate({...alert,ticket:'latest'},true);
  gate({...alert,ticket:'already answered'},true);
  gate({ticket:'already answered',kind:'closed'},false);
  assert.deepEqual(sent,[['already answered','closed']]);
  finish(false);
  await tick();
  assert.deepEqual(sent,[['already answered','closed'],['latest','approval']]);
});
