'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {turnView,readConversation}=require('../src/conversation.cjs');
const cwd='/Users/test/mission';
const header={id:'target',status:'completed',durationMs:9577};
const patch=(path,diff,type='update')=>({path,diff,kind:{type}});
const message=(text,phase='final_answer')=>({type:'agentMessage',phase,text});

test('only user text and agent messages appear, in order, with Markdown and formulas intact',()=>{
  const text=String.raw`**Total** \(x^2\)`;
  const view=turnView(header,[
    {type:'userMessage',content:[{type:'image',url:'hidden-pixels'},{type:'text',text:'My question'}]},
    {type:'reasoning',content:['hidden-analysis']},{type:'commandExecution',aggregatedOutput:'hidden-output'},
    message('Starting','commentary'),message(text)
  ],cwd);
  assert.deepEqual(view.messages.map(m=>m.role),['user','agent','agent']);
  assert.match(view.messages[0].text,/My question/);
  assert.equal(view.messages[2].text,text);
  assert.doesNotMatch(JSON.stringify(view),/hidden-/);
});
test('counts only completed file changes, merges repeated paths, and distinguishes edits from diff headers',()=>{
  const a='--- a/a.c\n+++ b/a.c\n@@ -1 +1,2 @@\n-old\n+new\n+++counter;\n';
  const view=turnView(header,[
    {type:'fileChange',status:'declined',changes:[patch('hidden.c','+bad')]},
    {type:'fileChange',status:'completed',changes:[patch(cwd+'/a.c',a),patch('b.c','first\nsecond\n','add')]},
    {type:'fileChange',status:'completed',changes:[patch('a.c','@@ -2,1 +2,0 @@\n-removed'),patch('c.c','bye\n','delete')]},
    message('12 tests passed. 99 files changed.')
  ],cwd);
  assert.equal(view.durationMs,9577);
  assert.equal(view.tests,12);
  assert.deepEqual(view.files.map(f=>[f.path,f.added,f.removed]),[['a.c',2,2],['b.c',2,0],['c.c',0,1]]);
  assert.equal(view.files[0].patches.length,2);
  assert.doesNotMatch(JSON.stringify(view),/hidden|Users/);
});
test('limits history and marks omitted/unsafe patches without inventing counts',()=>{
  const view=turnView(header,[
    {type:'fileChange',status:'completed',changes:[patch('large.txt','+'+'a'.repeat(256000)),
      patch('empty.txt',''),patch('secret.txt','+private key: hidden-value')]},
    message('Long text '+'m'.repeat(150000))
  ],cwd);
  assert(view.partial);
  assert(view.files.every(f=>!f.patches.length));
  assert.doesNotMatch(JSON.stringify(view),/hidden-value/);
  assert(JSON.stringify(view).length<70000);
});
test('normalizes line endings and keeps separate outside-project paths with the same name distinct',()=>{
  const view=turnView(header,[
    {type:'fileChange',status:'completed',changes:[patch('../aux/log','first\r\nsecond\r\n','add'),
      patch('/Users/test/tmp/log','@@ -2 +2 @@\r\n-old\r\n+new\r\n')]},
    message('First\r\nsecond')
  ],cwd);
  assert.equal(view.messages[0].text,'First\nsecond');
  assert.deepEqual(view.files.map(f=>[f.added,f.removed]),[[2,0],[1,1]]);
  assert.notEqual(view.files[0].path,view.files[1].path);
  assert.doesNotMatch(JSON.stringify(view),/Users|aux|tmp/);
});
test('requests a bounded recent window with deferred images and ignores entries from other turns',async()=>{
  const calls=[];
  const call=async(method,params)=>{
    calls.push([method,params]);
    assert.equal(params.threadId,'selected');
    assert(params.limit>0 && params.limit<=80);
    if (method==='thread/turns/list') {
      assert.equal(params.itemsView,'notLoaded');
      return {data:[{id:'new',status:'inProgress'},header]};
    }
    assert.equal(method,'thread/items/list');
    assert.equal(params.deferImages,true);
    assert.equal(params.sortDirection,'desc');
    return {data:[
      {turnId:params.turnId,item:message('Second')},
      {turnId:'other',item:message('Wrong chat')},
      {turnId:params.turnId,item:message('First')}
    ],nextCursor:'earlier'};
  };
  const result=await readConversation(call,{id:'selected',cwd},'target');
  assert.equal(result.turns.length,2);
  assert.equal(result.turns[result.selected].durationMs,9577);
  assert(result.turns.every(t=>t.partial));
  assert.deepEqual(result.turns[0].messages.map(m=>m.text),['First','Second']);
  assert.equal(calls.length,3);
  const missing=await readConversation(call,{id:'selected',cwd},'absent');
  assert.equal(missing.selected,-1,'Never silently replace a requested turn with a newer one.');
});
