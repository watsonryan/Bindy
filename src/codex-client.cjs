'use strict';
// Shared short-lived metadata client used by Sessions and startup discovery.
const { once } = require('node:events');
const { version } = require('../package.json');
const unavailable = 'Couldn’t reach Codex. Check that the terminal uses the local shared app server.';

async function withClient(openCodex,rpcMs,run,signal) {
  signal?.throwIfAborted();
  const socket = openCodex();
  const waiting = new Map();
  let counter = 0;
  function disconnect() {
    for (const request of waiting.values()) request.reject(Error(unavailable));
    waiting.clear();
  }
  socket.on('close',disconnect);
  socket.on('error',disconnect);
  signal?.addEventListener('abort',disconnect,{once:true});
  socket.on('message',bytes=>{
    let m;
    try { m=JSON.parse(bytes.toString()); } catch { return; }
    if (!m || m.method || !waiting.has(m.id)) return;
    const request=waiting.get(m.id);
    if (m.error) request.reject(Error('Codex rejected the request.'));
    else request.resolve(m.result);
  });
  function call(method,params) {
    const id=++counter;
    let timer;
    return new Promise((resolve,reject)=>{
      if (signal?.aborted || socket.readyState!==1) throw Error(unavailable);
      timer=setTimeout(()=>reject(Error(unavailable)),rpcMs);
      waiting.set(id,{resolve,reject});
      socket.send(JSON.stringify({id,method,params}));
    }).finally(()=>{clearTimeout(timer); waiting.delete(id);});
  }
  try {
    if (socket.readyState!==1) {
      const timeout=AbortSignal.timeout(rpcMs);
      await once(socket,'open',{signal:signal?AbortSignal.any([signal,timeout]):timeout});
    }
    await call('initialize',{clientInfo:{name:'bindy',title:'Bindy',version},capabilities:{experimentalApi:true}});
    socket.send(JSON.stringify({method:'initialized',params:{}}));
    return await run(call);
  } finally {
    signal?.removeEventListener('abort',disconnect);
    disconnect();
    socket.close();
  }
}

async function loaded(call,wanted) {
  const ids=new Set(),seen=new Set();
  let cursor;
  do {
    const page=await call('thread/loaded/list',cursor?{cursor}:{});
    if (!Array.isArray(page?.data)) throw Error(unavailable);
    for (const id of page.data) if (typeof id==='string') ids.add(id);
    cursor=page.nextCursor;
    if (!cursor || (wanted && ids.has(wanted))) break;
    if (typeof cursor!=='string' || seen.has(cursor) || seen.size>=64) throw Error(unavailable);
    seen.add(cursor);
  } while (true);
  return ids;
}

module.exports={provider:'codex',withClient,loaded,unavailable};
