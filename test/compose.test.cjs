'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {createComposer}=require('../src/compose.cjs');
const A='0199a213-81c0-7800-8aa1-bbab2a035a53',B='0199a213-81c0-7800-8aa1-bbab2a035a54';
function fixture(t) {
  const chats=new Map([A,B].map((id,i)=>[id,{id,sessionId:id,source:'vscode',originator:'codex-tui',
    cwd:'/hidden/shared',preview:'private prompt',name:'Review',canAcceptDirectInput:true,
    status:i?{type:'idle'}:{type:'active',activeFlags:[]}}]));
  const latest=new Map([[A,{id:'work',status:'inProgress'}],[B,{id:'finished',status:'completed'}]]);
  const calls=[], sends=[], sockets=[], deltas=[];
  let files=[],route={threadId:A,provider:'codex'},reply;
  function openCodex(){
    const socket=new EventEmitter();
    sockets.push(socket);
    socket.close=socket.terminate=()=>{socket.readyState=3;socket.emit('close');};
    socket.send=bytes=>{
      const {id,method,params:p}=JSON.parse(bytes);
      calls.push(method);
      let result;
      switch(method){
        case 'initialize': result={};break;
        case 'initialized': return;
        case 'thread/loaded/list': result=p.cursor?{data:[B]}:{data:[A],nextCursor:'next'};break;
        case 'thread/read': result={thread:chats.get(p.threadId)};break;
        case 'thread/turns/list': result={data:latest.has(p.threadId)?[latest.get(p.threadId)]:[]};break;
        case 'thread/items/list': result={data:[{turnId:p.turnId,item:{type:'agentMessage',text:'Fixture reply'}}]};break;
        case 'turn/start':
        case 'turn/steer':
          sends.push({method,...p});
          if(reply==='disconnect') return queueMicrotask(socket.close);
          result=reply??(method==='turn/start'?{turn:{id:'next'}}:{turnId:'work'});
          break;
        default: throw Error('Unexpected RPC '+method);
      }
      queueMicrotask(()=>socket.emit('message',JSON.stringify({id,result})));
    };
    queueMicrotask(()=>{socket.readyState=1;socket.emit('open');});
    return socket;
  }
  const attachments={inputs:ids=>{assert.deepEqual(ids,files.map(x=>x.id));return files.map(x=>x.input);},clear:()=>{files=[];}};
  const client=createComposer({openCodex,attachments,sessionTarget:id=>id==='row'?route:null,rpcMs:250,onDelta:d=>deltas.push(d)});
  t.after(()=>client.dispose());
  return {client,calls,sends,chats,latest,sockets,route,deltas,attach(){files.push({id:'file',input:{type:'image',url:'data:image/png;base64,example'}});},
    setReply:r=>{reply=r;},get files(){return files;}};
}
const message=(ticket,text='Fix the margin',ids=[])=>({ticket,text,ids});
test('attachment receipt is tied to the acknowledged thread and does not include bytes or file paths',async t=>{
  const f=fixture(t);
  f.attach();
  const {ticket}=await f.client.prepare('row');
  const result=await f.client.send(message(ticket,'inspect',['file']));
  assert.deepEqual(result.receipt,{images:1,texts:0,paths:0,ref:A.slice(-8),mode:'working'});
});
test('dashboard discovery is metadata only, excludes child threads and does not disturb a draft',async t=>{
  const {client,chats,calls}=fixture(t);
  const {ticket}=await client.prepare('row');
  calls.length=0;
  chats.get(B).parentThreadId=A;
  const rows=await client.discover();
  assert.deepEqual(rows.map(r=>r.id),[A]);
  assert(!JSON.stringify(rows).includes('private prompt'));
  assert(calls.every(name=>['initialize','initialized','thread/loaded/list','thread/read'].includes(name)));
  assert((await client.send(message(ticket))).ok);
});
test('viewing a loaded chat preserves the draft, exposes only its stream, and closes on demand',async t=>{
  const {client,deltas,calls}=fixture(t);
  const {ticket,destination}=await client.prepare('row');
  assert(!calls.includes('thread/items/list'));
  const {destinations}=await client.destinations();
  const active=destinations.find(d=>d.mode==='working');
  assert.equal(active.app,'Codex');
  assert.equal(destination.app,active.app);
  assert(active.identity && active.identity===destination.identity);
  const data=await client.conversation({id:active.id});
  assert.equal(data.destination.app,active.app);
  assert(data.stream && data.destination.identity===active.identity);
  assert.equal(data.turns[0].messages[0].text,'Fixture reply');
  assert.doesNotMatch(JSON.stringify(data),/0199a213|private prompt|hidden/);
  const delta={threadId:A,turnId:'work',itemId:'item',delta:'Welcome'};
  client.delta({...delta,threadId:B});
  client.delta({...delta,turnId:'old'});
  client.delta(delta);
  assert.equal(deltas.length,1);
  assert.equal(deltas[0].stream,data.stream);
  assert.equal(deltas[0].delta,'Welcome');
  assert(!JSON.stringify(deltas).includes(A));
  client.closeConversation();
  client.delta(delta);
  assert.equal(deltas.length,1);
  assert((await client.send(message(ticket))).ok);
});
test('the viewer never reads another thread, stale selection or a non-terminal chat',async t=>{
  const {client,chats,calls,route}=fixture(t);
  assert((await client.conversation({id:A})).error);
  const pending=client.conversation({id:'row'});
  route.threadId=B;
  assert((await pending).error);
  chats.get(B).parentThreadId=A;
  assert((await client.conversation({id:'row'})).error);
  assert(!calls.includes('thread/resume'));
  assert(!calls.includes('thread/items/list'));
});
test('the chooser finds two loaded CLI chats across pages, even without earlier hooks, without exposing routes or prompt text',async t=>{
  const f=fixture(t);
  const {destinations}=await f.client.destinations();
  assert.equal(destinations.length,2);
  assert.equal(new Set(destinations.map(d=>d.ref)).size,2);
  assert.deepEqual(destinations.map(d=>d.mode).sort(),['idle','working']);
  assert.doesNotMatch(JSON.stringify(destinations),/0199a213|hidden|private prompt/);
  assert(!f.calls.includes('thread/resume'));
  assert(f.sockets.every(s=>s.readyState===3));
  assert((await f.client.prepare(A)).error,'Raw thread IDs cannot select a destination');
  const {ticket,destination}=await f.client.prepare(destinations.find(d=>d.mode==='idle').id);
  assert.equal(destination.project,'shared');
  assert.equal(destination.mode,'idle');
  assert.deepEqual(f.sends,[]);
  assert((await f.client.send(message(ticket))).ok);
  assert.deepEqual(f.sends,[{method:'turn/start',threadId:B,input:[{type:'text',text:'Fix the margin',text_elements:[]}]}]);
});
test('working sessions receive a single steer with original turn, text and screenshot even if submitted twice',async t=>{
  const f=fixture(t);
  const {ticket}=await f.client.prepare('row');
  f.attach();
  const msg=message(ticket,'Check screenshot',['file']);
  const first=f.client.send(msg);
  assert((await f.client.send(msg)).error);
  assert((await first).ok);
  assert((await f.client.send(msg)).error);
  assert.deepEqual(f.sends,[{method:'turn/steer',threadId:A,expectedTurnId:'work',input:[
    {type:'text',text:'Check screenshot',text_elements:[]},{type:'image',url:'data:image/png;base64,example'}]}]);
  assert.equal(f.files.length,0);
});
test('reject unverified, blocked, nested and non-CLI chats and never revive an unloaded thread',async t=>{
  const f=fixture(t),a=f.chats.get(A);
  for(const override of [{id:B},{sessionId:B},{parentThreadId:B},{originator:'editor'},{source:'exec'},
    {canAcceptDirectInput:false},{status:{type:'notLoaded'}},{status:{type:'systemError'}},
    {status:{type:'active',activeFlags:['waitingOnApproval']}}]){
    f.chats.set(A,{...a,...override});
    assert((await f.client.prepare('row')).error);
    assert.deepEqual((await f.client.destinations()).destinations.map(d=>d.mode),['idle']);
  }
  f.route.threadId=B;
  f.route.provider='claude';
  assert((await f.client.prepare('row')).error);
  assert.deepEqual(f.sends,[]);
});
test('changed turn, project, state, or session never redirects or starts a fallback turn and keeps attachments',async t=>{
  for (const change of ['work','idle','route','folder','state','canAccept','missing']) {
    const f=fixture(t);
    if(change==='idle') f.route.threadId=B;
    const {ticket}=await f.client.prepare('row');
    assert(ticket);
    if(change==='work'||change==='idle') f.latest.get(f.route.threadId).id='changed';
    if(change==='route') f.route.threadId=B;
    if(change==='folder') f.chats.get(A).cwd='/elsewhere/shared';
    if(change==='state') f.chats.get(A).status={type:'idle'};
    if(change==='canAccept') f.chats.get(A).canAcceptDirectInput=false;
    if(change==='missing') f.chats.delete(A);
    f.attach();
    assert((await f.client.send(message(ticket,'',['file']))).stale,change);
    assert.equal(f.files.length,1);
    assert.deepEqual(f.sends,[]);
  }
});
test('an empty loaded terminal can start work with just a file, but ignores no validation failures',async t=>{
  const f=fixture(t);
  f.route.threadId=B;
  f.latest.delete(B);
  const {ticket}=await f.client.prepare('row');
  for(const bad of [message(ticket,''),message(ticket,'x'.repeat(8193)),message(ticket,'\x00'),message(ticket,'hello',['bad']),
    {...message(ticket),threadId:A}]){
    assert((await f.client.send(bad)).error);
  }
  assert.equal(f.sends.length,0);
  f.attach();
  assert((await f.client.send(message(ticket,'',['file']))).ok);
  assert.equal(f.sends[0].input[0].type,'image');
});
test('ambiguous delivery is never silently retried',async t=>{
  for (const response of [{turnId:'another'},'disconnect']){
    const f=fixture(t);
    f.setReply(response);
    const {ticket}=await f.client.prepare('row');
    const msg=message(ticket);
    assert((await f.client.send(msg)).uncertain);
    assert((await f.client.send(msg)).error);
    assert.equal(f.sends.length,1);
  }
});
test('discarding or switching targets invalidates old drafts, including a send still checking its destination',async t=>{
  const f=fixture(t);
  const first=await f.client.prepare('row');
  const next=await f.client.prepare('row');
  assert((await f.client.send(message(first.ticket))).error);
  const pending=f.client.send(message(next.ticket));
  f.client.discard();
  assert((await pending).error);
  assert.deepEqual(f.sends,[]);
});
test('Git review is bound to the current verified viewer, folder and stream and accepts no supplied paths',async t=>{
  const {client,chats,calls,route}=fixture(t);
  const {stream}=await client.conversation({id:'row'});
  const request={id:'row',stream,workspace:true};
  const before=calls.length;
  for(const bad of [{...request,stream:'stale'},{...request,path:'/private'}, {...request,cwd:'/'},
    {...request,file:'not-issued'},{...request,id:B}]) assert((await client.conversation(bad)).error);
  assert.equal(calls.length,before);
  chats.get(A).cwd='/changed';
  assert((await client.conversation(request)).error);
  assert.equal(calls.at(-1),'thread/read');
  route.threadId=B;
  assert((await client.conversation(request)).error);
  client.closeConversation();
  route.threadId=A;
  assert((await client.conversation(request)).error);
});
test('Git file handles expire on refresh and never reveal untracked contents or enter the chat',async t=>{
  const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
  const {execFileSync}=require('node:child_process');
  const cwd=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-git-')));
  t.after(()=>fs.rmSync(cwd,{recursive:true,force:true}));
  const git=(...args)=>execFileSync('/usr/bin/git',args,{cwd,stdio:'pipe',
    env:{PATH:'/usr/bin:/bin',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}});
  git('init','-q','--template=');
  fs.writeFileSync(path.join(cwd,'staged'),'published change\n');
  git('add','staged');
  fs.writeFileSync(path.join(cwd,'draft'),'untracked text');
  const {client,chats,sends}=fixture(t);
  chats.get(A).cwd=cwd;
  const chat=await client.conversation({id:'row'});
  assert.doesNotMatch(JSON.stringify(chat),/published change|untracked text|staged/);
  const request={id:'row',stream:chat.stream,workspace:true};
  const list=await client.conversation(request);
  assert.deepEqual(list.files.map(f=>f.path),['staged','draft']);
  assert(!list.files[1].id);
  assert(!JSON.stringify(list).includes(cwd));
  assert.doesNotMatch(JSON.stringify(list),/published change|untracked text/);
  const read={...request,file:list.files[0].id};
  assert.match((await client.conversation(read)).patches[0],/\+published change/);
  const next=await client.conversation(request);
  assert((await client.conversation(read)).error);
  const pending=client.conversation({...request,file:next.files[0].id});
  client.closeConversation();
  assert((await pending).error);
  assert.deepEqual(sends,[]);
});
