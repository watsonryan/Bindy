'use strict';
// Real WebSocket smoke test. Two terminal-like clients create disposable
// threads and keep them open while Bindy joins each on its own connection.
// No existing daemon, credentials, model turn, permission or tool is needed.
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { createHash } = require('node:crypto');
const { once, on } = require('node:events');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: delay } = require('node:timers/promises');
const { createLive } = require('../src/live.cjs');
const { openCodex, socketPath } = require('../src/transport.cjs');
const { version } = require('../package.json');

async function terminal(ws, cwd, signal) {
  await once(ws, 'open', { signal });
  const messages = on(ws, 'message', { close:['close'], signal });
  const send = frame => ws.send(JSON.stringify(frame));
  async function call(id, method, params) {
    send({ id, method, params });
    for (;;) {
      const next = await messages.next();
      if (next.done) throw Error('Terminal disconnected during ' + method);
      const frame = JSON.parse(next.value[0].toString());
      if (frame.id !== id || frame.method) continue;
      if (frame.error) throw Error(method + ' failed with RPC code ' + frame.error.code);
      return frame.result;
    }
  }
  await call(1, 'initialize', {
    clientInfo:{ name:'codex-tui', version }, capabilities:{ experimentalApi:true }
  });
  send({ method:'initialized', params:{} });
  const { thread } = await call(2, 'thread/start', { cwd, config:{ project_doc_max_bytes:0 },
    sandbox:'read-only', approvalPolicy:'untrusted', ephemeral:false });
  await call(3, 'thread/inject_items', { threadId:thread.id, items:[
    { type:'message', role:'user', content:[{ type:'input_text', text:'Offline shared test fixture.' }] }
  ] });
  await messages.return();
  return thread.id;
}

async function withServer(fn, configText = '') {
  const dir = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-shared-')));
  const saved = { HOME:process.env.HOME, CODEX_HOME:process.env.CODEX_HOME,
    BINDY_CODEX_SOCKET:process.env.BINDY_CODEX_SOCKET };
  try {
    return await startServer(dir, configText, fn);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    // The optional tmux observer can still be finishing its profile cleanup
    // after kill-server returns. Retry transient ENOTEMPTY on this fixture only.
    fs.rmSync(dir, { recursive:true, force:true, maxRetries:5, retryDelay:100 });
  }
}

async function startServer(dir, configText, fn) {
  const home = path.join(dir, 'profile');
  fs.mkdirSync(home, { mode:0o700 });
  if (configText) fs.writeFileSync(path.join(home, 'config.toml'), configText, { flag:'wx', mode:0o600 });
  process.env.CODEX_HOME = home;
  process.env.HOME = dir;
  delete process.env.BINDY_CODEX_SOCKET;
  const file = socketPath();
  assert(file.startsWith(home + path.sep));
  // Codex may keep its short rendezvous socket in /tmp after server exit.
  // Only consider the exact new path derived from this fresh profile.
  const uid = process.geteuid();
  const target = path.join(fs.realpathSync.native('/tmp'), 'codex-daemon-' + uid,
    createHash('sha256').update(file).digest('hex'));
  const stat = name => fs.lstatSync(name, { throwIfNoEntry:false });
  assert(!stat(target), 'Expected an unused temporary socket.');
  const env = { HOME:dir, CODEX_HOME:home, TMPDIR:dir, PATH:process.env.PATH, LANG:'C.UTF-8' };
  const server = spawn('codex', ['app-server','--listen','unix://'], { env, cwd:dir, stdio:['ignore','ignore','pipe'] });
  const stopped = once(server,'close').catch(() => {});
  let failure = '', owned;
  server.on('error', err => { failure = err.code; });
  server.stderr.on('data', data => {
    if (/permission denied|operation not permitted/i.test(data.toString())) failure = 'Unix socket binding denied';
  });
  const sockets = [];
  const signal = AbortSignal.timeout(20000);
  function connect() {
    const ws = openCodex();
    sockets.push(ws);
    ws.on('error', () => {});
    return ws;
  }
  try {
    while (!fs.existsSync(file)) {
      if (failure || server.exitCode !== null || server.signalCode) throw Error(failure || 'Codex server exited during startup.');
      await delay(25, undefined, { signal });
    }
    return await fn({ dir, connect, sockets, signal });
  } finally {
    for (const ws of sockets) ws.terminate();
    if (stat(file)?.isSymbolicLink() && fs.readlinkSync(file) === target) owned = stat(target);
    server.kill('SIGINT');
    const force = setTimeout(() => server.kill('SIGKILL'), 2000);
    await stopped;
    clearTimeout(force);
    if (owned?.isSocket() && owned.uid === uid && stat(target)?.ino === owned.ino) fs.unlinkSync(target);
  }
}

async function verify({ dir, connect, sockets, signal }) {
  const states = [], notices = [];
  const ids = await Promise.all([terminal(connect(),dir,signal), terminal(connect(),dir,signal)]);
  assert.equal(new Set(ids).size, 2);
  const live = createLive({ openCodex:connect, emit:event => notices.push(event), onState:state => states.push(state) });
  try {
    for (const [i,threadId] of ids.entries())
      live.hook({ app:'Codex', kind:'watch', threadId, turnId:'test-turn', key:String(i).repeat(10) });
    while (states.length < 2) await delay(25, undefined, { signal });
    assert.deepEqual(states.map(s => s.active), [1,2], states.map(s => s.detail).join(' '));
    assert.equal(sockets.length, 4);
    assert(sockets.every(ws => ws.readyState === 1));
    assert.equal(notices.length, 0);
  } finally { live.close(); }
  assert.equal(states.at(-1).active, 0);
}

if (require.main === module) withServer(verify).then(() => {
  console.log('Shared Codex verified. Two independent clients, two real Bindy resumes, no model turns.');
}).catch(error => { console.error(error.message); process.exitCode = 1; });

module.exports = { withServer, terminal };
