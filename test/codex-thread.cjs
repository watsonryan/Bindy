'use strict';
// Exercise the actual Bindy handshake and join on an isolated local Codex
// over stdio. Seed just one history item so the empty thread is materialized.
// The temporary test never starts a model turn, runs a tool or joins a user session.
const { spawn } = require('node:child_process');
const { EventEmitter, once } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createInterface } = require('node:readline');
const assert = require('node:assert/strict');
const { createLive } = require('../src/live.cjs');

async function verify(dir) {
  const home = path.join(dir,'profile');
  fs.mkdirSync(home,{mode:0o700});
  const env = { HOME:dir,CODEX_HOME:home,PATH:process.env.PATH, LANG:'C.UTF-8' };
  const child = spawn('codex',['app-server','--stdio'],{cwd:dir,env,stdio:['pipe','pipe','ignore']});
  const done = once(child,'close').catch(()=>{});
  child.stdin.on('error',()=>{});
  const lines = createInterface({input:child.stdout});
  const stream = lines[Symbol.asyncIterator]();
  const deadline = setTimeout(()=>child.kill('SIGKILL'),16000);
  const send = msg => child.stdin.write(JSON.stringify(msg)+'\n');
  async function request(id,method,params) {
    send({id,method,params});
    while (true) {
      const line = await stream.next();
      if (line.done) throw Error('App server closed during '+method);
      const frame = JSON.parse(line.value);
      if (frame.id !== id || frame.method) continue;
      if (frame.error) throw Error(method+' failed. '+frame.error.message);
      return frame.result;
    }
  }
  let live, received;
  try {
    // Emulate the terminal on the one transport supplied by --stdio.
    await request(1,'initialize',{clientInfo:{name:'codex-tui',version:'0.3.0'},capabilities:{experimentalApi:true}});
    send({method:'initialized',params:{}});
    const {thread} = await request(2,'thread/start',{cwd:dir,config:{project_doc_max_bytes:0},
      sandbox:'read-only',approvalPolicy:'untrusted',ephemeral:false});
    const threadId = thread.id;
    await request(3,'thread/inject_items',{threadId,items:[
      {type:'message',role:'user',content:[{type:'input_text',text:'Offline local test fixture.'}]}
    ]});
    const ws = new EventEmitter();
    ws.readyState = 1;
    ws.close = () => { ws.readyState = 3; };
    const methods = [];
    ws.send = json => {
      const frame = JSON.parse(json);
      // Stdio is already initialized as the fixture terminal. Forward all
      // actual thread requests from Bindy to this running server unchanged.
      if (frame.method === 'initialize') {
        queueMicrotask(()=>ws.emit('message',JSON.stringify({id:frame.id,result:{}})));
      } else if (frame.method !== 'initialized') {
        methods.push(frame.method);
        void request(frame.id,frame.method,frame.params).then(result=>{
          ws.emit('message',JSON.stringify({id:frame.id,result}));
        }).catch(err=>ws.emit('error',err));
      }
    };
    live = createLive({openCodex:()=>ws,emit:event=>{received=event;}});
    live.hook({app:'Codex',kind:'watch',threadId,turnId:'turn-test',key:'0000000000'});
    ws.emit('open');
    // Prove that the join response was accepted by exercising link readiness
    // through a simulated incoming card, without sending any answer.
    const simulated = {method:'item/tool/requestUserInput',id:'local-sample',params:{
      threadId,turnId:'turn-test',itemId:'test-q',isBlocking:true,
      questions:[{id:'x',header:'Frame',question:'Which frame?',isSecret:false,isOther:true,options:null}]
    }};
    for (let i=0;i<300 && ws.readyState===1 && !methods.includes('thread/resume');i++)
      await new Promise(resolve=>setTimeout(resolve,20));
    assert.deepEqual(methods,['thread/loaded/list','thread/read','thread/resume']);
    ws.emit('message',JSON.stringify(simulated));
    for (let i=0;i<300 && ws.readyState===1 && !received;i++)
      await new Promise(resolve=>setTimeout(resolve,20));
    assert(received && received.threadId===threadId && received.ticket,'Server join failed');
    console.log('Isolated Codex accepted loaded/list, read and resume for the same test thread. No user profile or model turn.');
  } finally {
    live?.close();
    child.kill(); await done;
    clearTimeout(deadline);
  }
}
const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bindy-thread-'));
verify(dir).catch(e=>{console.error(e.message);process.exitCode=1;})
  .finally(()=>fs.rmSync(dir,{recursive:true,force:true}));
