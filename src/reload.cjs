'use strict';
const { openCodex } = require('./transport.cjs');
const { version } = require('../package.json');

async function reloadCodex(connect = openCodex, timeoutMs = 3000) {
  return new Promise(resolve => {
    let socket, expected = 0, finished = false;
    const timer = setTimeout(fail, timeoutMs);
    function finish(ok) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      try { socket?.terminate(); } catch { /* Already disconnected. */ }
      resolve(ok);
    }
    function fail() { finish(false); }
    function send(message) {
      if (finished) return;
      expected = message.id;
      try { socket.send(JSON.stringify(message)); } catch { fail(); }
    }
    try { socket = connect(); } catch { return fail(); }
    if (!socket) return fail();
    socket.on('error', fail);
    socket.once('close', fail);
    socket.once('open', () => send({id:1, method:'initialize', params:{
      clientInfo:{name:'bindy_setup',version}, capabilities:{experimentalApi:true}
    }}));
    socket.on('message', bytes => {
      if (finished || !expected) return;
      let reply;
      try { reply = JSON.parse(bytes.toString()); } catch { return fail(); }
      if (!reply || typeof reply !== 'object' || Array.isArray(reply)) return fail();
      if ('method' in reply || reply.id !== expected) return;
      const {result} = reply;
      if (reply.error || !result || typeof result !== 'object' || Array.isArray(result)) return fail();
      if (expected === 2) return finish(result.status === 'ok');
      send({method:'initialized'});
      // Codex caches hooks per open thread. Refresh that cache without
      // changing any configuration values or recording trust decisions.
      send({id:2, method:'config/batchWrite', params:{edits:[],reloadUserConfig:true}});
    });
  });
}
module.exports = { reloadCodex };
