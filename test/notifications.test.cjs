'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { normalize } = require('../src/events.cjs');
const { createNotifications } = require('../src/notifications.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bindy-notifications-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function open(options) {
    const store = createNotifications({dir,...options});
    t.after(()=>store.dispose());
    return store;
  }
  return {dir,file:path.join(dir,'notifications.json'),open};
}
const notice = (cwd='/private/one/orbit',time=1)=> normalize('codex',{
  hook_event_name:'Stop',session_id:'private-chat',cwd,last_assistant_message:'Checks passed.'
},{},time);

test('history contains only recent display data and never writes alert content to disk', t=>{
  const {dir,open} = fixture(t);
  const notifications = open();
  const event = notice();
  for (let time=1;time<=52;time++) notifications.record({...event,time});
  const history = notifications.snapshot().history;
  assert.equal(history.length,50);
  assert.equal(history[0].time,52);
  assert.equal(history.at(-1).time,3);
  assert.equal(history[0].text,'Checks passed.');
  history[0].project='mutated';
  assert.equal(notifications.snapshot().history[0].project,'orbit');
  assert.deepEqual(open().snapshot().history,[]);
  assert.deepEqual(fs.readdirSync(dir),[]);
});

test('live and passive echoes coalesce without leaking commands, routing IDs or secret prompts', t=>{
  const store = fixture(t).open();
  const event = {...notice(),kind:'approval',text:'run private-command',call:'private-call',
    threadId:'private-thread',turnId:'private-turn',target:'private-tab',route:'private-route'};
  store.record(event);
  store.record({...event,ticket:'private-ticket',time:2,action:{command:'private-command'}});
  store.record({...event,kind:'watch'});
  store.record({kind:'closed',ticket:'private-ticket'});
  store.record({...event,kind:'question',text:'Your password?'});
  const {history}=store.snapshot();
  assert.equal(history.length,2);
  assert.equal(history[0].text,'');
  assert.equal(history[1].text,'');
  assert.doesNotMatch(JSON.stringify(history),/private|password/);
  store.record({...event,turnId:'different-turn'});
  assert.equal(store.snapshot().history.length,3);
});

test('project mute survives restart and clear history, including same-name folders', t=>{
  const {file,open} = fixture(t);
  const store = open();
  const alert = notice();
  const other = notice('/private/two/orbit');
  assert.throws(()=>store.change({type:'mute',projectId:other.projectId}));
  assert.equal(store.record(alert),false);
  const next = store.change({type:'mute',projectId:alert.projectId,name:'forged'});
  assert.deepEqual(next.muted,[{id:alert.projectId,name:'orbit'}]);
  next.muted[0].name='mutated externally';
  assert.equal(store.snapshot().muted[0].name,'orbit');
  assert.equal(store.record({...alert,time:2}),true);
  assert.equal(store.record(other),false);
  assert.deepEqual(store.snapshot().history.map(e=>e.silenced),[false,true,false]);
  assert.equal(store.change({type:'clear'}).history.length,0);
  assert.equal(fs.statSync(file).mode & 0o777,0o600);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private|history|Checks passed/);
  const reloaded=open();
  assert.equal(reloaded.record(alert),true);
  reloaded.change({type:'unmute',projectId:alert.projectId});
  assert.equal(reloaded.record({...alert,time:3}),false);
});

test('session mutes follow valid session routes across restarts without muting siblings or leaking IDs',t=>{
  const {open,file}=fixture(t);
  const store=open(), a=notice();
  const route={provider:a.provider,key:a.key,project:a.project,threadId:'private-thread'};
  const b=normalize('codex',{hook_event_name:'Stop',cwd:'/private/one/orbit',session_id:'other'},{},2);
  const c={...a,provider:'claude',app:'Claude Code',time:3};
  store.change({type:'quietFocused',enabled:true});
  assert.equal(store.sessionMuted(a),false);
  const muted=store.setSessionMuted(route,true).mutedSessions;
  assert.equal(muted.length,1);
  assert.equal(muted[0].name,'orbit');
  assert.equal(muted[0].app,'Codex');
  assert.match(muted[0].id,/^[a-f0-9]{16}$/);
  muted[0].name='forged';
  assert.equal(store.setSessionMuted(route,true).mutedSessions.length,1);
  assert(store.sessionMuted(a));
  assert(!store.shouldCheckFocus(a));
  assert(store.record(a));
  assert.equal(store.snapshot().history[0].cause,'session');
  assert(!store.record(b));
  assert(!store.record(c));
  store.setSessionMuted(c,true);
  assert(store.record({...c,kind:'approval'}));
  assert(store.record({...a,kind:'question'}));
  store.change({type:'clear'});
  const saved=fs.readFileSync(file,'utf8');
  assert.doesNotMatch(saved,/private|Checks passed|forged/);
  assert(!saved.includes(a.key));
  const reloaded=open();
  assert(reloaded.sessionMuted(route));
  assert.equal(reloaded.snapshot().mutedSessions.length,2);
  reloaded.change({type:'unmuteSession',id:muted[0].id});
  assert(!reloaded.record(a));
  assert(reloaded.record(c));
  reloaded.setSessionMuted(c,false);
  assert.equal(open().snapshot().mutedSessions.length,0);
});

test('session mutes respect private mode, invalid inputs and persisted project mutes',t=>{
  const {open}=fixture(t),store=open(),a=notice();
  assert.throws(()=>store.setSessionMuted({provider:'api',key:a.key},true));
  assert.throws(()=>store.setSessionMuted({},true));
  assert.throws(()=>store.setSessionMuted(a,1));
  assert.throws(()=>store.change({type:'unmuteSession',id:'invalid'}));
  store.record(a);
  store.change({type:'mute',projectId:a.projectId});
  const {mutedSessions}=store.setSessionMuted(a,true);
  const hidden=open({privateMode:true});
  assert.deepEqual(hidden.snapshot().mutedSessions,[]);
  assert.throws(()=>hidden.setSessionMuted(a,false));
  assert.throws(()=>hidden.change({type:'unmuteSession',id:mutedSessions[0].id}));
  assert(hidden.record({...a,project:'',projectId:undefined}));
  assert.equal(hidden.snapshot().history[0].cause,'session');
  hidden.change({type:'groupCompletions',value:false});
  const reloaded=open();
  assert(reloaded.sessionMuted(a));
  reloaded.setSessionMuted(a,false);
  assert(reloaded.record(a));
  assert.equal(reloaded.snapshot().history[0].cause,'muted');
});

test('invalid saved session mutes do not remove valid mutes or other preferences',t=>{
  const {open,file}=fixture(t),store=open(),a=notice();
  const {mutedSessions}=store.setSessionMuted(a,true);
  const saved=JSON.parse(fs.readFileSync(file,'utf8'));
  const [valid]=saved.mutedSessions;
  saved.mutedSessions.unshift(null,{...valid,provider:'api'},{...valid,name:'/path'},{...valid,id:'bad'});
  fs.writeFileSync(file,JSON.stringify({...saved,showCompletions:false}));
  const reloaded=open().snapshot();
  assert.deepEqual(reloaded.mutedSessions,mutedSessions);
  assert.equal(reloaded.showCompletions,false);
});

test('successful completion pop-ups can be disabled without filtering issues or changing timing preferences',t=>{
  const {open,file}=fixture(t);
  fs.writeFileSync(file,JSON.stringify({dnd:false,until:0,muted:[],minimumSeconds:30}),{mode:0o600});
  const old=open();
  assert.equal(old.snapshot().showCompletions,true);
  assert.throws(()=>old.change({type:'showCompletions',value:'no'}));
  old.change({type:'showCompletions',value:false});
  old.change({type:'quietFocused',enabled:true});
  const store=open(),a=notice();
  assert.equal(store.snapshot().showCompletions,false);
  assert.equal(store.shouldCheckFocus(a),false);
  assert(store.record(a));
  assert(store.record({...a,time:2,durationMs:500}));
  assert(store.record({...a,time:3,durationMs:90000}));
  assert(store.snapshot().history.every(e=>e.cause==='completions' && !e.short));
  for (const item of [{failed:true},{kind:'question'},{kind:'approval'},{ticket:'t'},{receipt:'uncertain'}]) {
    assert(!store.record({...a,time:4,...item}));
  }
  store.change({type:'showCompletions',value:true});
  assert(!store.record({...a,time:5}));
  assert(store.record({...a,time:6,durationMs:500}));
  assert.equal(store.snapshot().history[0].cause,'short');
});

test('private mode hides mute names, project identifiers, user-defined sources and previews', t=>{
  const {open} = fixture(t);
  const alert = notice();
  const store = open();
  store.record(alert);
  store.change({type:'mute',projectId:alert.projectId});
  const hidden = open({privateMode:true});
  assert.equal(hidden.record({...alert,provider:'api',app:'private-agent'}),true);
  const snap = hidden.snapshot();
  assert(snap.private);
  assert.deepEqual(snap.muted,[]);
  assert.equal(snap.history[0].project,'');
  assert.equal(snap.history[0].projectId,'');
  assert.equal(snap.history[0].text,'');
  assert(!JSON.stringify(snap).includes(alert.projectId));
  assert.doesNotMatch(JSON.stringify(snap.history),/private|orbit|Checks passed/);
  assert.throws(()=>hidden.change({type:'unmute',projectId:alert.projectId}));
  hidden.change({type:'dnd',enabled:true});
  assert.equal(open().snapshot().muted.length,1);
});

test('snooze supersedes Do Not Disturb, resumes after restart and expires exactly once', t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1_800_000_000_000});
  const {open} = fixture(t);
  const store = open();
  assert(store.change({type:'dnd',enabled:true}).dnd);
  assert(store.record(notice()));
  assert(open().snapshot().dnd);
  const {dnd,until}=store.change({type:'snooze',minutes:15});
  assert(!dnd);
  assert.equal(until,Date.now()+900000);
  store.dispose();
  let changes=0;
  const restarted = open({onChange:()=>changes++});
  assert.equal(restarted.snapshot().until,until);
  t.mock.timers.tick(899999);
  assert(restarted.record(notice()));
  assert.equal(changes,1);
  t.mock.timers.tick(1);
  assert.equal(changes,2);
  assert.equal(restarted.snapshot().until,0);
  assert.equal(open().snapshot().until,0);
  assert.equal(restarted.record({...notice(),time:3}),false);
  assert.deepEqual(restarted.snapshot().history.map(e=>e.silenced),[false,true]);
  t.mock.timers.tick(1000);
  assert.equal(changes,3);
});

test('resume cancels snooze and DND independently of project mutes', t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1_800_000_000_000});
  let changes=0;
  const store=fixture(t).open({onChange:()=>changes++});
  for (const minutes of [15,30,60,240])
    assert.equal(store.change({type:'snooze',minutes}).until,Date.now()+minutes*60000);
  store.change({type:'resume'});
  assert(!store.record(notice()));
  store.change({type:'snooze',minutes:30});
  store.change({type:'dnd',enabled:true});
  assert.equal(store.snapshot().until,0);
  assert(!store.change({type:'resume'}).dnd);
  const before=changes;
  t.mock.timers.tick(4*3600000);
  assert.equal(changes,before);
});

test('focused pane silence is opt-in for all alert types and keeps history', t=>{
  const {open,file}=fixture(t);
  const alert=notice();
  fs.writeFileSync(file,JSON.stringify({dnd:false,until:0,muted:[]}),{mode:0o600});
  const old=open();
  assert.equal(old.snapshot().quietFocused,false);
  assert.equal(old.shouldCheckFocus(alert),false);
  assert.equal(old.record(alert,true),false);
  old.change({type:'quietFocused',enabled:true});
  const store=open();
  assert.equal(store.snapshot().quietFocused,true);
  for (const kind of ['approval','question','done']) {
    const event={...alert,kind};
    assert.equal(store.shouldCheckFocus(event),true);
    assert.equal(store.record(event,true),true);
  }
  assert.equal(store.snapshot().history.length,3);
  assert(store.snapshot().history.every(entry=>entry.silenced && entry.focused));
  for (const kind of ['watch','closed']) assert.equal(store.shouldCheckFocus({kind}),false);
  assert.equal(store.record({...alert,time:2},'maybe'),false);
  assert.equal(store.record({...alert,time:3}),false);
  assert.equal(store.snapshot().history[0].focused,undefined);
  const priv=open({privateMode:true});
  assert.equal(priv.snapshot().quietFocused,false);
  assert.equal(priv.shouldCheckFocus(alert),false);
  assert.equal(priv.record(alert,true),false);
  assert.throws(()=>priv.change({type:'quietFocused',enabled:true}));
  assert(!store.change({type:'quietFocused',enabled:false}).quietFocused);
  assert.equal(store.record({...alert,time:4},true),false);
  assert.equal(open().snapshot().quietFocused,false);
  assert.doesNotMatch(fs.readFileSync(file,'utf8'),/private|history|Checks passed/);
});

test('DND, snooze and project mute skip focus checks independently', t=>{
  t.mock.timers.enable({apis:['Date','setTimeout'],now:1_800_000_000_000});
  const store=fixture(t).open();
  const alert=notice();
  store.change({type:'quietFocused',enabled:true});
  store.change({type:'dnd',enabled:true});
  assert(!store.shouldCheckFocus(alert));
  store.record(alert,true);
  assert.equal(store.snapshot().history[0].focused,undefined);
  store.change({type:'resume'});
  assert(store.shouldCheckFocus(alert));
  store.change({type:'snooze',minutes:15});
  assert(!store.shouldCheckFocus(alert));
  t.mock.timers.tick(900000);
  assert(store.shouldCheckFocus(alert));
  store.change({type:'mute',projectId:alert.projectId});
  assert(!store.shouldCheckFocus(alert));
  assert(store.shouldCheckFocus(notice('/private/two/orbit')));
  store.change({type:'unmute',projectId:alert.projectId});
  assert(store.shouldCheckFocus(alert));
});

test('invalid edits and failed writes do not change active preferences', t=>{
  const {open,file} = fixture(t);
  const store=open();
  const before=store.snapshot();
  for (const value of [null,'yes',{type:'dnd',enabled:1},{type:'snooze',minutes:'15'},
    {type:'snooze',minutes:1},{type:'mute',projectId:''},{type:'restart'},{type:'quietFocused',enabled:'yes'}])
    assert.throws(()=>store.change(value));
  fs.mkdirSync(file);
  assert.throws(()=>store.change({type:'dnd',enabled:true}));
  assert.deepEqual(store.snapshot(),before);
  assert.deepEqual(open().snapshot(),before);
});

test('diagnostics preserve the original silence rule after preferences change', t=>{
  const store=fixture(t).open();
  const alert=notice();
  store.change({type:'minimumSeconds',value:10});
  store.record({...alert,durationMs:9300});
  store.change({type:'dnd',enabled:true});
  store.record({...alert,time:2});
  const {until}=store.change({type:'snooze',minutes:15});
  store.record({...alert,time:3});
  store.change({type:'resume'});
  store.change({type:'quietFocused',enabled:true});
  const request={...alert,kind:'question',time:4};
  store.record(request,true);
  store.outcome(request.noticeId,'reminder');
  store.change({type:'mute',projectId:alert.projectId});
  const muted={...alert,time:5};
  store.record(muted);
  store.change({type:'unmute',projectId:alert.projectId});
  store.change({type:'minimumSeconds',value:0});
  store.outcome(muted.noticeId,'shown');
  const {history}=store.snapshot();
  assert.deepEqual(history.map(e=>e.cause),['muted','focused','snooze','dnd','short']);
  assert.equal(history[0].outcome,'suppressed');
  assert.equal(history[1].outcome,'reminder');
  assert.equal(history[2].until,until);
  assert.equal(history[4].minimumSeconds,10);
});

test('only bounded display outcomes are accepted and late receipts are inert',t=>{
  const store=fixture(t).open({privateMode:true});
  const event={...notice(),kind:'question',ticket:'private-ticket'};
  store.record(event);
  const status=()=>store.snapshot().history[0].outcome;
  store.outcome(event.noticeId,'arbitrary text');
  store.outcome('unknown','shown');
  assert.equal(status(),'unconfirmed');
  for (const state of ['pinned','chat','review','inbox','failed','shown','grouped']) {
    store.outcome(event.noticeId,state);
    assert.equal(status(),state);
  }
  store.outcome(event.noticeId,'duplicate');
  store.outcome(event.noticeId,'restored');
  assert.equal(status(),'grouped');
  store.record({kind:'closed',ticket:event.ticket,receipt:'uncertain',reason:'private response'});
  assert(store.snapshot().history[0].uncertain);
  assert.doesNotMatch(JSON.stringify(store.snapshot().history),/private|arbitrary|orbit/);
  store.change({type:'clear'});
  store.outcome(event.noticeId,'failed');
  assert.deepEqual(store.snapshot().history,[]);
});

test('diagnostics explain focus and duration checks without retaining pane addresses',t=>{
  const store=fixture(t).open();
  store.change({type:'minimumSeconds',value:30});
  store.change({type:'quietFocused',enabled:true});
  store.record(notice());
  store.record({...notice(),time:2,durationMs:30000,term:'WezTerm',target:'946281'});
  const [targeted,unknown]=store.snapshot().history;
  assert.equal(targeted.focus,'unconfirmed');
  assert.equal(unknown.focus,'unavailable');
  assert.equal(targeted.minimumSeconds,30);
  assert(targeted.knownDuration);
  assert(!unknown.knownDuration);
  assert.doesNotMatch(JSON.stringify(targeted),/WezTerm|946281/);
});
