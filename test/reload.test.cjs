'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { version } = require('../package.json');
const { reloadCodex } = require('../src/reload.cjs');

function fixture(timeout = 500) {
  const socket = new EventEmitter(), calls = [];
  let closed = 0;
  socket.send = raw => calls.push(JSON.parse(raw));
  socket.terminate = () => { closed++; socket.emit('close'); };
  const pending = reloadCodex(() => socket, timeout);
  const reply = message => socket.emit('message', Buffer.from(JSON.stringify(message)));
  function initialize() {
    socket.emit('open');
    reply({id:1, result:{userAgent:'fixture', codexHome:'/test', platformFamily:'unix', platformOs:'macos'}});
  }
  return { socket, calls, pending, reply, initialize, closed:()=>closed };
}

const ok = {status:'ok', version:'example', filePath:'/test/config.toml', overriddenMetadata:null};

test('reload requests a settings refresh with no edits, thread access or trust decisions', async () => {
  const f = fixture();
  f.initialize();
  assert.deepEqual(f.calls, [
    {id:1, method:'initialize', params:{clientInfo:{name:'bindy_setup',version}, capabilities:{experimentalApi:true}}},
    {method:'initialized'},
    {id:2, method:'config/batchWrite', params:{edits:[],reloadUserConfig:true}}
  ]);
  f.reply({id:2, result:ok});
  assert.equal(await f.pending,true);
  assert.equal(f.closed(),1);
  assert.equal(f.calls.length,3);
});

test('reload ignores unrelated replies, notifications and server requests with the same ID', async () => {
  const f = fixture();
  f.initialize();
  f.reply({id:1,result:ok});
  f.reply({id:3,result:ok});
  f.reply({method:'notification',params:{}});
  f.reply({method:'request',id:2,result:ok});
  assert.equal(f.closed(),0);
  f.reply({id:2,error:{code:-32601,message:'Method unavailable'}});
  assert.equal(await f.pending,false);
  assert.equal(f.calls.length,3);
  assert.equal(f.closed(),1);
});

test('reload stops on invalid replies, disconnects and transport failures', async () => {
  assert.equal(await reloadCodex(()=>{throw Error('No socket');}),false);
  assert.equal(await reloadCodex(()=>null,10),false);
  for (const fail of [
    f=>f.socket.emit('message','{'),
    f=>f.reply({id:2,result:{}}),
    f=>f.reply({id:2,result:{...ok,status:'okOverridden'}}),
    f=>f.socket.emit('error',Error('Disconnected')),
    f=>f.socket.emit('close')
  ]) {
    const f = fixture();
    f.initialize();
    fail(f);
    f.reply({id:2,result:ok});
    assert.equal(await f.pending,false);
    assert.equal(f.closed(),1);
  }
  const f = fixture();
  f.socket.send=()=>{throw Error('Write failed');};
  f.initialize();
  assert.equal(await f.pending,false);
  assert.equal(f.closed(),1);
});

test('failed initialization and late events never trigger a reload', async () => {
  const f = fixture();
  f.socket.emit('open');
  f.reply({id:1,error:{code:-1,message:'Rejected'}});
  assert.equal(await f.pending,false);
  f.initialize();
  assert.equal(f.calls.length,1);
  assert.equal(f.closed(),1);
});

test('the deadline covers both opening and answering, even with late frames', {timeout:1000}, async () => {
  for (const started of [false,true]) {
    const f = fixture(10);
    if (started) f.initialize();
    assert.equal(await f.pending,false);
    f.initialize();
    f.reply({id:2,result:ok});
    assert.equal(f.calls.length,started?3:0);
    assert.equal(f.closed(),1);
  }
});
