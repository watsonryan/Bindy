'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { describe, answer } = require('../src/decisions.cjs');

const question = 'item/tool/requestUserInput';
const command = 'item/commandExecution/requestApproval';
const file = 'item/fileChange/requestApproval';
const permission = 'item/permissions/requestApproval';
const common = { threadId:'thread-1', turnId:'turn-2', itemId:'call-3', startedAtMs:1 };
const accept = {decision:'accept'};
const decline = {decision:'decline'};
const cancel = {decision:'cancel'};
const selection = {
  id:'frame', header:'Reference frame', question:'Which frame should I use?',
  options:[{label:'ECI',description:'Inertial'}, {label:'ECEF',description:'Rotating'}],
  isOther:false, isSecret:false
};
const freeform = { id:'label', header:'Run label', question:'What is the run label?', options:null };
const batch = {...common, questions:[selection,freeform], isBlocking:true, autoResolutionMs:null};
const reply = { id:'frame', choice:1, text:'  Use ITRF2014. ' };
const comment = { id:'label', choice:null, text:'orbit-7' };
const cmd = { ...common, kind:'command', command:'ctest --test-dir build --output-on-failure',
  cwd:'/home/me/flight', reason:'Run the integration test.', environmentId:'dev' };

test('v2 batch maps by question ID, with exact option labels and TUI-compatible notes', () => {
  const d = describe(question, batch);
  assert.equal(d.kind,'question');
  assert.equal(d.questions[0].requiresChoice,true);
  assert.equal(d.questions[0].allowText,true);
  assert.equal(d.questions[1].requiresChoice,false);
  assert.deepEqual(answer(question,batch,null,{answers:[comment,reply]}),{
    answers:{frame:{answers:['ECEF','user_note: Use ITRF2014.']},label:{answers:['user_note: orbit-7']}}
  });
  const p = {...common,questions:[{...selection,isOther:true}]};
  assert.deepEqual(answer(question,p,null,{answers:[{id:'frame',choice:null,text:'TEME'}]}),
    {answers:{frame:{answers:['user_note: TEME']}}});
  assert.deepEqual(answer(question,p,null,{answers:[{id:'frame',choice:0,text:''}]}),
    {answers:{frame:{answers:['ECI']}}});
});

test('reject incomplete, duplicate, unknown, out-of-range and injected answers', () => {
  for (const answers of [[reply], [reply,reply], [reply,{...comment,text:'  '}],
    [reply,{...comment,id:'other'}], [reply,{...comment,text:'a'.repeat(8193)}],
    [reply,{...comment,decision:'accept'}], ...[-1,2,'1',null,0.1].map(choice=>[{...reply,choice},comment])]) {
    assert.throws(() => answer(question,batch,null,{answers}));
  }
  assert.throws(() => answer(question,batch,null,{answers:[reply,comment],threadId:'different-thread'}));
  for (const questions of [[selection,selection],[{...selection,id:'__proto__'}],
    [{...selection,isSecret:true}], [{...freeform,question:'Enter your password.'}],
    [{...selection,options:[selection.options[0],selection.options[0]]}]]) {
    assert.equal(describe(question,{...common,questions}),null);
  }
});

test('command details retain context and never admit unoffered decisions or policy changes', () => {
  const p = {...cmd,approvalId:'sub-1',proposedExecpolicyAmendment:['ctest'],
    availableDecisions:['accept','decline','acceptForSession']};
  const d = describe(command,p);
  assert.equal(d.kind,'approval');
  assert(d.details.includes(p.command) && d.details.includes(p.cwd) && d.details.includes(p.environmentId));
  assert.equal(d.reason,p.reason);
  assert.equal(d.cancel,false);
  for (const choice of [accept,decline]) assert.deepEqual(answer(command,p,null,choice),choice);
  for (const input of [cancel,{decision:'acceptForSession'},{...accept,scope:'session'},
    {decision:{acceptWithExecpolicyAmendment:{execpolicy_amendment:['ctest']}}}])
    assert.throws(()=>answer(command,p,null,input));
  const restricted = {...cmd,availableDecisions:['decline','cancel']};
  assert.equal(describe(command,restricted).accept,false);
  assert.throws(()=>answer(command,restricted,null,accept));
  assert.deepEqual(answer(command,restricted,null,cancel),cancel);
});

test('sensitive, malformed, unrenderable and unknown requests remain in the terminal', () => {
  for (const diff of [{kind:'humanCommand'},{kind:'writeStdin'},{itemId:null},{reason:'\x1b[32mtext'},
    {command:'a'.repeat(32769)},{command:'echo a\u202Ebc'},{command:'printenv API_KEY'},
    {newScope:'always'},{additionalPermissions:{newScope:true}},{availableDecisions:['acceptForSession']}]) {
    const p = {...cmd,...diff};
    assert.equal(describe(command,p),null);
    assert.throws(()=>answer(command,p,null,accept));
  }
  for (const method of ['account/chatgptAuthTokens/refresh','mcpServer/elicitation/request','execCommandApproval'])
    assert.equal(describe(method,common),null);
  assert.equal(describe(command,{...cmd,command:null}).accept,false);
  assert.equal(describe(command,{...cmd,cwd:null}).accept,false);
  assert.equal(describe(command,cmd,{type:'commandExecution',id:'other'}),null);
});

test('managed-network approvals show the actual target and additional command permissions', () => {
  const p = {...common,networkApprovalContext:{host:'example.org',protocol:'https'},
    additionalPermissions:{fileSystem:{read:['/data/ephemeris']}}};
  const d = describe(command,p);
  for (const text of ['https','example.org','multiple pending','/data/ephemeris']) assert(d.details.includes(text));
  assert.deepEqual(answer(command,p,null,accept),accept);
  assert.equal(describe(command,{...p,networkApprovalContext:{protocol:'unknown'}}),null);
});

test('file approvals require the original item and full patch including moves', () => {
  const item = {type:'fileChange',id:common.itemId,status:'inProgress',changes:[
    {path:'/src/orbit.cpp',kind:{type:'update',move_path:'/src/state.cpp'},diff:'@@ -1 +1 @@\n-int a;\n+double a;\n'},
    {path:'/src/test.cpp',kind:{type:'add'},diff:'test();\n'}
  ]};
  const d = describe(file,common,item);
  assert.equal(d.accept,true);
  for (const c of item.changes) assert(d.details.includes(c.path) && d.details.includes(c.diff));
  assert(d.details.includes('/src/state.cpp'));
  assert.deepEqual(answer(file,common,item,accept),accept);
  assert.equal(describe(file,common).accept,false);
  assert.throws(()=>answer(file,common,null,accept));
  assert.deepEqual(answer(file,common,null,decline),decline);
  assert.equal(describe(file,common,{...item,id:'different'}),null);
  assert.equal(describe(file,{...common,grantRoot:'/src'},item),null);
  assert.equal(describe(file,common,{...item,status:'completed'}),null);
  assert.equal(describe(file,common,{...item,changes:[{...item.changes[0],diff:'a'.repeat(65537)}]}),null);
});

test('turn permission grants are reconstructed from explicit paths only, decline grants nothing', () => {
  const p = {...common,cwd:'/project',permissions:{network:null,fileSystem:{
    read:['/input/orbit'],write:null,entries:[{path:{type:'path',path:'/tmp/run'},access:'write'}]
  }}};
  const view = describe(permission,p);
  assert.match(view.details,/this turn only/);
  for (const k of ['/input/orbit','/tmp/run','/project']) assert(view.details.includes(k));
  assert.deepEqual(answer(permission,p,null,accept),{permissions:{fileSystem:p.permissions.fileSystem},scope:'turn'});
  assert.deepEqual(answer(permission,p,null,decline),{permissions:{},scope:'turn'});
  assert.throws(()=>answer(permission,p,null,cancel));
  assert.throws(()=>answer(permission,p,null,{...accept,permissions:{network:{enabled:true}}}));
  for (const fs of [{read:['/']},{write:['relative']},{entries:[{path:{type:'special'},access:'read'}]},
    {read:['/data/..']},{read:['/data/**']},{allowEverything:true}])
    assert.equal(describe(permission,{...p,permissions:{fileSystem:fs}}),null);
  const network = {...p,permissions:{network:{enabled:true}}};
  assert.match(describe(permission,network).details,/Network access/);
  assert.deepEqual(answer(permission,network,null,accept),{permissions:network.permissions,scope:'turn'});
});

test('approval fields keep command, context, managed destination and extra grants distinct', () => {
  const p = {...cmd,networkApprovalContext:{host:'example.org',protocol:'https'},
    additionalPermissions:{ network:{enabled:true}, fileSystem:{
      read:['/read'], write:['/write'], entries:[{access:'write',path:{type:'path',path:'/output'}}]
    }}};
  const d = describe(command,p);
  assert.equal(d.command,p.command);
  assert.equal(d.environmentId,p.environmentId);
  assert.equal(d.cwd,p.cwd);
  assert.deepEqual(d.network,p.networkApprovalContext);
  assert.deepEqual(d.permissions,{network:true,read:['/read'],write:['/write','/output']});
  assert(d.warnings.some(w => w.includes('multiple pending')));
  assert(d.warnings.some(w => w.includes('not restricted')));
  assert.deepEqual(answer(command,p,null,accept),accept);
  const turn = describe(permission,{...common,permissions:p.additionalPermissions,cwd:p.cwd});
  assert.deepEqual(turn.permissions,d.permissions);
  assert.equal(turn.turnScope,true);
});

test('an incomplete patch never enables approval or fabricates a source directory', () => {
  const change = {path:'old.cpp',kind:{type:'update',move_path:'new.cpp'},diff:'-old\n+new'};
  const item = {id:common.itemId,type:'fileChange',status:'inProgress',changes:[change]};
  const dir = '/work/flight';
  assert.equal(describe(file,common,item).accept,false);
  assert.throws(() => answer(file,common,item,accept));
  const d = describe(file,common,item,dir);
  assert.equal(d.cwd,dir);
  assert.deepEqual(d.changes,[{type:'update',path:'/work/flight/old.cpp',movePath:'/work/flight/new.cpp',diff:change.diff}]);
  assert.deepEqual(answer(file,common,item,accept,dir),accept);
  for (const status of [null,undefined,'','completed']) {
    assert.throws(() => answer(file,common,{...item,status},accept,dir));
  }
  for (const type of ['add','update','delete']) {
    for (const diff of ['', '  ', null, undefined]) {
      const missing = {...item,changes:[{path:'/work/a',kind:{type},diff}]};
      assert.throws(() => answer(file,common,missing,accept,dir));
    }
  }
  const ambiguous = {...item,changes:[{...change,path:'../other'}]};
  assert.throws(() => answer(file,common,ambiguous,accept,dir));
});
