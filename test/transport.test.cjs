'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { createHash } = require('node:crypto');
const { once } = require('node:events');
const WebSocket = require('ws');
const { socketPath, openCodex } = require('../src/transport.cjs');

function fixture(t) {
  const dir = fs.realpathSync.native(fs.mkdtempSync('/tmp/bnd-'));
  const saved = { CODEX_HOME: process.env.CODEX_HOME, BINDY_CODEX_SOCKET: process.env.BINDY_CODEX_SOCKET };
  process.env.CODEX_HOME = dir;
  delete process.env.BINDY_CODEX_SOCKET;
  t.after(() => {
    for (const [key, val] of Object.entries(saved)) {
      if (val === undefined) delete process.env[key]; else process.env[key] = val;
    }
    fs.rmSync(dir, { recursive:true, force:true });
  });
  return dir;
}

test('Codex socket discovery uses the app-server control path or an absolute local override', t => {
  const dir = fixture(t);
  assert.equal(socketPath(), path.join(dir, 'app-server-control', 'app-server-control.sock'));
  delete process.env.CODEX_HOME;
  assert.equal(socketPath(), path.join(os.homedir(), '.codex/app-server-control/app-server-control.sock'));
  for (const value of ['ws://localhost/rpc', 'unix:///socket', 'sock', '']) {
    process.env.BINDY_CODEX_SOCKET = value;
    assert.throws(socketPath, /absolute/);
  }
});

test('Reject regular files, arbitrary links and writable parent directories before connecting', t => {
  const dir = fixture(t);
  const file = process.env.BINDY_CODEX_SOCKET = path.join(dir, 'control.sock');
  fs.writeFileSync(file, '', {mode:0o600});
  assert.throws(openCodex, /private Unix socket/);
  fs.unlinkSync(file);
  fs.symlinkSync(path.join(dir, 'not-codex'), file);
  assert.throws(openCodex, /Unexpected Codex/);
  fs.chmodSync(dir,0o777);
  assert.throws(openCodex, /Unsafe Codex socket directory/);
});

test('Rendezvous checks socket owner and mode, then dials only the physical Unix path', {timeout:7000}, async t => {
  const dir = fixture(t);
  const file = socketPath();
  fs.mkdirSync(path.dirname(file),{mode:0o700});
  const uid = process.geteuid();
  const parent = path.join('/fixture', 'codex-daemon-' + uid);
  const target = path.join(parent, createHash('sha256').update(file).digest('hex'));
  fs.symlinkSync(target, file);
  const realpath = fs.realpathSync.native, lstat = fs.lstatSync;
  t.mock.method(fs.realpathSync, 'native', p => p === '/tmp' ? '/fixture' : realpath(p));
  const socket = { uid:uid+1, isSocket:()=>true, mode:0o600 };
  t.mock.method(fs,'lstatSync',(p,...args) => {
    if (p === parent) return { uid, isDirectory:()=>true, mode:0o700 };
    return p === target ? socket : lstat(p,...args);
  });
  assert.throws(openCodex, /owned/);
  socket.uid = uid; socket.mode = 0o666;
  assert.throws(openCodex, /private Unix socket/);
  socket.mode = 0o600;
  // Keep this test independent of the host's ability to bind Unix sockets.
  // Run the actual HTTP upgrade and WebSocket framing over two in-memory peers.
  const { Duplex, PassThrough } = require('node:stream');
  const a = new PassThrough(), b = new PassThrough();
  const client = Duplex.from({readable:a, writable:b});
  const peer = Duplex.from({readable:b, writable:a});
  for (const stream of [client,peer]) {
    stream.setTimeout = stream.setNoDelay = stream.setKeepAlive = () => stream;
  }
  const http = require('node:http').createServer();
  const server = new WebSocket.WebSocketServer({noServer:true});
  http.on('upgrade', (req, stream, head) => {
    assert.equal(req.url, '/rpc');
    server.handleUpgrade(req, stream, head, ws => ws.send('fixture'));
  });
  http.emit('connection', peer);
  const dial = t.mock.method(net,'createConnection', () => client);
  const ws = openCodex();
  t.after(() => { ws.terminate(); server.close(); http.close(); });
  assert(ws instanceof WebSocket);
  const [body] = await once(ws,'message');
  assert.equal(body.toString(),'fixture');
  ws.close();
  await once(ws,'close');
  assert.equal(dial.mock.calls.length, 1);
  assert.deepEqual(dial.mock.calls[0].arguments,[{path:target}]);
});

test('Local WebSocket fixture upgrades at /rpc over an explicit Unix socket', {timeout:7000}, async t => {
  const dir = fixture(t);
  const file = process.env.BINDY_CODEX_SOCKET = path.join(dir, 'space : control.sock');
  const server = new WebSocket.WebSocketServer({noServer:true});
  const http = require('node:http').createServer();
  t.after(() => { for (const client of server.clients) client.terminate(); server.close(); http.close(); });
  http.on('upgrade',(req,socket,head) => {
    assert.equal(req.url,'/rpc');
    server.handleUpgrade(req,socket,head, ws => ws.send('fixture'));
  });
  try { http.listen(file); await once(http,'listening'); }
  catch (err) {
    if (err.code === 'EPERM' || err.code === 'EACCES') return t.skip('Unix socket binding unavailable');
    throw err;
  }
  fs.chmodSync(file,0o600);
  const ws = openCodex();
  t.after(() => ws.terminate());
  const [body] = await once(ws,'message');
  assert.equal(body.toString(),'fixture');
});
