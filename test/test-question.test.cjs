'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const { createTestQuestion } = require('../src/test-question.cjs');
const { Inbox } = require('../ui/inbox.js');

const answer=(choice,text='')=>({answers:[{id:'glasses',choice,text}]});

test('local test uses an inbox card and accepts one answer without retaining the input',t=>{
  const inbox=new Inbox(), events=[], states=[];
  const q=createTestQuestion(e=>{events.push(e);inbox.add(e);},state=>states.push(state));
  t.after(()=>q.dispose());
  assert(!q.hasTest(randomUUID()));
  for (const reply of [answer(1),answer(null,'Confidential')]) {
    q.start();
    assert.throws(()=>q.start(),/already/);
    const card=inbox.items[0];
    assert.equal(card.provider,'api');
    assert(card.localTest && !card.threadId && !card.sessionId && !card.target);
    assert.equal(card.ticket.length,36);
    assert(q.hasTest(card.ticket));
    assert.equal(card.action.questions[0].options[1].label,'Purple');
    assert.equal(card.action.questions[0].allowText,true);
    for (const bad of [{decision:'accept'},answer(3),answer(null,'  '),answer(null,'a'.repeat(8193))])
      assert(!q.submitTest(card.ticket,bad).ok);
    assert(!q.submitTest(randomUUID(),reply).ok);
    assert.equal(q.state(),'pending');
    assert(q.submitTest(card.ticket,reply).ok);
    assert.equal(inbox.items[0].kind,'done');
    assert(q.hasTest(card.ticket));
    assert(!q.submitTest(card.ticket,reply).ok);
  }
  assert.deepEqual(states,['pending','answered','pending','answered']);
  assert.doesNotMatch(JSON.stringify(events),/Confidential/);
});

test('test tickets stay reserved after expiry, disposal and stale replies',t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1_800_000_000_000});
  const events=[];
  const q=createTestQuestion(e=>events.push(e),()=>{});
  q.start();
  const first=events[0].ticket;
  t.mock.timers.tick(120000);
  assert.equal(q.state(),'expired');
  assert.equal(events[1].kind,'closed');
  assert.equal(events[1].sent,false);
  assert(q.hasTest(first));
  q.start();
  assert(!q.submitTest(first,answer(0)).ok);
  assert.equal(q.state(),'pending');
  const second=events.at(-1).ticket;
  q.dispose();
  assert(q.hasTest(second));
  assert(!q.submitTest(second,answer(0)).ok);
  t.mock.timers.tick(120000);
  assert.equal(events.length,3);
});

test('a local test cannot be started in alerts-only mode or leak delivery errors',()=>{
  const off=createTestQuestion(null,()=>{});
  assert.equal(off.state(),'unavailable');
  assert.throws(()=>off.start(),/unavailable/);
  const unavailable=createTestQuestion(()=>{throw Error('private');},()=>{});
  assert.throws(()=>unavailable.start(),/^Error: Could not open/);
  assert.equal(unavailable.state(),'failed');
});
