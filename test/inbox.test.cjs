'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Inbox } = require('../ui/inbox.js');

function event(kind, time, extra = {}) {
  return { app: 'Codex', key: '4352fab123', project: 'orbit', kind, time, text: kind, ...extra };
}

test('Stop and tentative questions cannot answer or displace decisions in the same session', () => {
  const inbox = new Inbox();
  const question = event('question', 10, { text: 'Which frame?' });
  const approval = event('approval', 20);
  const done = event('done', 30);
  const guess = event('question', 40, { guessed: true, text: 'Should I continue?' });
  for (const n of [question, approval, done]) inbox.add(n);
  assert.deepEqual(inbox.items, [approval, question, done]);
  inbox.add(guess);
  assert.deepEqual(inbox.items, [approval, question, guess]);
  inbox.dismiss(approval);
  assert.equal(inbox.items[0], question);
});

test('delayed questions survive, stale Stop events and repeated hooks do not come back', () => {
  const inbox = new Inbox();
  const done = event('done', 50);
  const pending = event('question', 10, { call: 'aa11bb22cc33', route: 'local-route' });
  inbox.add(done);
  assert.equal(inbox.add(pending), true);
  assert.equal(inbox.add({ ...pending, time: 20 }), false);
  assert.equal(inbox.add(event('question', 40, { guessed: true })), false);
  assert.equal(inbox.items[0], pending);
  assert.equal(inbox.items[1], done);
  inbox.dismiss(pending);
  inbox.dismiss(done);
  assert.equal(inbox.add({ ...pending, time: 80 }), false);
  assert.equal(inbox.add(event('done', 49)), false);
  assert.deepEqual(inbox.items, []);
});

test('redacted messages and requests from different sessions remain distinct by call and source', () => {
  const inbox = new Inbox();
  const privateQuestion = { text: '', project: '', call: 'aa11bb22cc33' };
  const a = event('question', 10, privateQuestion);
  const b = { ...a, call: 'ff22aa44bb88', time: 20 };
  const c = { ...a, key: '9309ae5a08', time: 30 };
  const d = { ...a, app: 'Claude Code', time: 40 };
  for (const n of [a, b, d, c]) inbox.add(n);
  assert.deepEqual(inbox.items, [d, c, b, a]);
});

test('legacy alerts without call or time coalesce identical prompts but retain separate questions', () => {
  const inbox = new Inbox();
  const a = event('question', undefined, { text: 'Which frame?' });
  const b = { ...a, text: 'Which epoch?' };
  inbox.add(a);
  inbox.add(b);
  assert.equal(inbox.add({ ...a }), false);
  assert.deepEqual(inbox.items, [b, a]);
  inbox.dismiss(a);
  assert.equal(inbox.add({ ...a }), true);
});

test('the same question echoed by Stop is shown once, whichever hook arrives first', () => {
  const pending = event('question', 10, { text: 'Which frame?' });
  const echo = { ...pending, guessed: true, time: 20 };
  for (const sequence of [[pending, echo], [echo, pending]]) {
    const inbox = new Inbox();
    for (const n of sequence) inbox.add(n);
    assert.deepEqual(inbox.items, [pending]);
  }
});

test('replaying the same timestamped approval after dismiss is distinct from a new request', () => {
  const inbox = new Inbox();
  const approval = event('approval', 10);
  inbox.add(approval);
  inbox.dismiss(approval);
  assert.equal(inbox.add({ ...approval }), false);
  assert.equal(inbox.add({ ...approval, time: 30 }), true);
});

test('a completion flood cannot evict pending decisions or bypass the twelve-alert bound', () => {
  const inbox = new Inbox();
  const pending = event('approval', 1);
  inbox.add(pending);
  for (let i = 2; i <= 29; i++) inbox.add(event('done', i, { key: String(i) }));
  assert.equal(inbox.items.length, 12);
  assert.equal(inbox.items[0], pending);
  assert.equal(inbox.items.at(-1).time, 19);
  for (let i = 30; i <= 41; i++) inbox.add(event('question', i, { key: String(i) }));
  assert.equal(inbox.add(event('done', 42)), false);
  assert.equal(inbox.items.length, 12);
  assert.ok(inbox.items.every(e => e.kind === 'question'));
});

test('live tickets coalesce only with verified passive echoes, in either order', () => {
  const pending = event('question', 10, { call:'a', turnId:'t1' });
  const live = { ...pending, ticket:'first' };
  for (const pair of [[pending, live], [live, pending]]) {
    const inbox = new Inbox();
    for (const n of pair) inbox.add(n);
    assert.deepEqual(inbox.items, [live]);
    assert.equal(inbox.add({ ...live, time:15 }), false);
    assert(inbox.add({ ...live, ticket:'second', time:20 }));
    assert(inbox.add({ ...pending, turnId:'t2' }));
    assert(inbox.add({ ...pending, call:undefined, time:30 }));
    assert.equal(inbox.items.length, 4);
    assert(inbox.items.slice(0,2).every(n => n.ticket));
  }
});

test('acknowledged active-turn replies clear quietly while uncertain replies still warn', () => {
  const inbox = new Inbox();
  const other = event('approval', 1, { ticket:'other' });
  const question = event('question', 2, { ticket:'q', action:{steer:true}, sending:true });
  inbox.add(other);
  inbox.add(question);
  assert.equal(inbox.close({ticket:'q', sent:true, receipt:'submitted', time:3}), undefined);
  assert.deepEqual(inbox.items, [other]);
  assert(!inbox.add(question));
  inbox.add({...question, ticket:'q2'});
  assert(inbox.close({ticket:'q2', sent:true, receipt:'uncertain', time:4}).uncertain);
});

test('acknowledged replies close quietly and an expired Claude question keeps its terminal jump', () => {
  const inbox=new Inbox();
  for (const receipt of ['resolved','forwarded','submitted']) {
    inbox.add(event('question',1,{ticket:receipt,sending:true}));
    assert.equal(inbox.close({ticket:receipt,sent:true,receipt,time:2}),undefined);
    assert.deepEqual(inbox.items,[]);
  }
  inbox.add(event('question',3,{ticket:'exp',provider:'claude',route:'jump',terminal:'tmux pane',
    action:{},drafts:[{text:'private draft'}]}));
  const expired=inbox.close({ticket:'exp',sent:false,receipt:'expired',time:4});
  assert.equal(expired.route,'jump');
  assert.equal(expired.provider,'claude');
  assert.equal(expired.ticket,undefined);
  assert.equal(expired.action,undefined);
  assert.equal(expired.drafts,undefined);
  assert.equal(expired.expired,true);
  inbox.add(event('done',5,{provider:'claude',silenced:true}));
  assert.deepEqual(inbox.items,[],'a later turn completion retires the handoff even when silenced');
});

test('uncertain deliveries survive other tickets, completions and delayed updates', () => {
  const inbox = new Inbox();
  const a = event('approval', 1, { ticket:'a', route:'route-a', call:'call-a' });
  const b = event('approval', 2, { ticket:'b', key:'other' });
  inbox.add(a);
  inbox.add(b);
  inbox.add({ kind:'closed', ticket:'a', receipt:'uncertain', reason:'No confirmation', sent:true, time:3 });
  for (let i = 4; i <= 40; i++) inbox.add(event('done', i, { key:String(i) }));
  const receipt = inbox.items.find(n => n.uncertain);
  assert.equal(receipt.route, a.route);
  assert.equal(receipt.key, a.key);
  assert.equal(receipt.ticket, undefined);
  assert(inbox.items.includes(b));
  assert.equal(inbox.add(a), false);
  assert.equal(inbox.add({...a,ticket:undefined}), false);
  inbox.dismiss(receipt);
  assert(!inbox.items.includes(receipt));
});

test('a close racing ahead of a request prevents a stale action', () => {
  const inbox = new Inbox();
  inbox.add({ kind:'closed', ticket:'t', receipt:'resolved', sent:false, time:10 });
  assert.equal(inbox.add(event('approval', 1, { ticket:'t' })), false);
  assert.deepEqual(inbox.items, []);
});

test('Codex Stop retires passive approval previews only for its own session and turn', () => {
  const current = { provider:'codex', turnId:'t1' };
  for (const stop of [
    event('done', 20, current),
    event('question', 20, {...current, guessed:true, text:'Anything else?'})
  ]) {
    const inbox = new Inbox();
    const keep = [
      event('approval', 1, {...current, ticket:'live', call:'review'}),
      event('question', 2, {...current, text:'Which frame?'}),
      event('approval', 3, {...current, call:'other-session', key:'another'}),
      event('approval', 4, {...current, call:'other-turn', turnId:'t2'}),
      event('approval', 5, {...current, call:'no-turn', turnId:undefined}),
      event('approval', 6, {...current, call:'other-provider', provider:'api'})
    ];
    for (const item of keep) assert(inbox.add(item));
    assert(inbox.add(event('approval', 7, {...current, call:'first'})));
    assert(inbox.add(event('approval', 8, current)));
    assert(inbox.add(stop));
    assert.deepEqual(new Set(inbox.items), new Set([...keep, stop]));
    inbox.dismiss(stop);
    assert.equal(inbox.add(event('approval', 30, {...current, call:'late'})), false);
    assert.equal(inbox.add(event('approval', 31, current)), false);
    assert(inbox.add(event('approval', 32, {...current, ticket:'still-live'})));
    assert(inbox.add(event('question', 33, {...current, call:'real-question'})));
    assert(inbox.add(event('approval', 34, {...current, turnId:'t3'})));
  }
});

test('only an identified Codex Stop suppresses late passive approvals, even when the Stop is an echo', () => {
  const inbox = new Inbox();
  const current = {provider:'codex', turnId:'t1'};
  const approval = event('approval', 1, current);
  const question = event('question', 2, {...current, text:'Which frame?'});
  inbox.add(approval);
  inbox.add(question);
  inbox.add(event('done', 3, {...current, provider:'api'}));
  inbox.add(event('done', 4, {provider:'codex'}));
  assert(inbox.items.includes(approval));
  assert.equal(inbox.add({...question, guessed:true, time:5}), false);
  assert(inbox.items.includes(question));
  assert(!inbox.items.includes(approval));
  assert.equal(inbox.add({...approval, time:6}), false);
});
