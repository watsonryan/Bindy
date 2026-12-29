'use strict';
// One private Unix connection per synchronous Claude hook. A ticket belongs
// only to that connection. The FIFO remains a one-way, passive notification path.
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const { isUtf8 } = require('node:buffer');
const { randomUUID } = require('node:crypto');
const { stateDir } = require('./pipe.cjs');
const { normalize } = require('./events.cjs');
const { origin, routeEnv } = require('./terminal.cjs');
const { describe, response, id } = require('./claude-actions.cjs');

const maxBytes = 64 * 1024, budget = 55000, handshake = 1500;
const stopping = e => e.hook_event_name === 'Interrupt' || e.hook_event_name === 'SessionEnd';
const encode = obj => Buffer.from(JSON.stringify(obj) + '\n');
const unavailable = () => ({ok:false,error:'This request is no longer available. Check Claude Code.'});

// Discover the endpoint through the existing FIFO listener lock. An old
// socket cannot receive requests after a resident restart with a new PID.
function endpoint(resident) {
  const dir = stateDir();
  const check = file => {
    const st = fs.lstatSync(file);
    if (st.uid !== process.geteuid() || (st.mode & 0o077)) throw Error('Expected a private file.');
    return st;
  };
  if (!check(dir).isDirectory()) return null;
  const lock = path.join(dir,'listener.pid');
  const info = check(lock);
  if (!info.isFile() || info.nlink !== 1 || info.size > 12) return null;
  const pid = fs.readFileSync(lock,'utf8');
  if (!/^[1-9]\d{0,10}$/.test(pid) || (resident && pid !== String(process.pid))) return null;
  const file = path.join(dir,'claude-' + pid + '.sock');
  if (Buffer.byteLength(file) > (process.platform === 'darwin' ? 103 : 107)) return null;
  if (!resident && !check(file).isSocket()) return null;
  return file;
}

function frames(socket, handle) {
  let pending = Buffer.alloc(0);
  socket.on('data', chunk => {
    try {
      pending = Buffer.concat([pending,chunk]);
      while (!socket.destroyed) {
        const end = pending.indexOf(10);
        if (end >= maxBytes || (end < 0 && pending.length >= maxBytes)) return socket.destroy();
        if (end < 0) return;
        const line = pending.subarray(0,end);
        pending = pending.subarray(end+1);
        if (!isUtf8(line)) return socket.destroy();
        handle(JSON.parse(line.toString('utf8')));
      }
    } catch { socket.destroy(); }
  });
  socket.on('error', () => socket.destroy());
}

function createClaude({emit, onObserved, onUnavailable, timeoutMs = budget}) {
  const tickets = new Map(), sockets = new Set();
  const stopped = new Map();
  let server;

  function finish(rec, reason, receipt = rec.sent ? 'uncertain' : 'closed') {
    if (!tickets.delete(rec.ticket)) return;
    clearTimeout(rec.timer);
    rec.socket.destroy();
    emit({kind:'closed',ticket:rec.ticket,reason,receipt,sent:!!rec.sent,time:Date.now()});
  }
  function connected(socket) {
    sockets.add(socket);
    let rec;
    socket.setTimeout(handshake, () => socket.destroy());
    socket.on('close', () => {
      sockets.delete(socket);
      if (rec && !rec.sent && Date.now()>=rec.expires) finish(rec,'Continue in Claude Code.','expired');
      else if (rec) finish(rec,rec.sent ? 'Check delivery in Claude Code.' : 'Claude Code closed the request.');
    });
    frames(socket, frame => {
      if (rec) {
        if (rec.sent && frame?.ack === rec.nonce) finish(rec,'Reply returned to the Claude Code hook.','forwarded');
        else socket.destroy();
        return;
      }
      const { nonce, event, route, time } = frame;
      const now = Date.now();
      if (!id(nonce) || !id(event?.session_id) || !Number.isSafeInteger(time) ||
          time > now || now-time > handshake) return socket.destroy();
      if (stopping(event)) {
        // An earlier hook process may still be opening its connection.
        // Keep this boundary only for the maximum handshake window.
        const previous = stopped.get(event.session_id);
        if (!previous || previous.time < time) {
          if (previous) clearTimeout(previous.timer);
          const timer = setTimeout(()=>stopped.delete(event.session_id),handshake);
          timer.unref();
          stopped.set(event.session_id,{time,timer});
        }
        for (const pending of tickets.values()) {
          if (pending.event.session_id === event.session_id && pending.time <= time)
            finish(pending,'Claude Code ended or interrupted this request.');
        }
        return socket.end();
      }
      if (time <= stopped.get(event.session_id)?.time)
        return socket.end(encode({nonce,ready:true}));
      const action = describe(event);
      const expires = time + Math.min(budget,timeoutMs);
      if (!action || expires <= now || tickets.size >= 32) return socket.destroy();
      const hint = normalize('claude',event,routeEnv(route),time);
      if (!hint || hint.kind !== action.kind) return socket.destroy();
      socket.setTimeout(0);
      const ticket = randomUUID();
      rec = {ticket, socket, event, time, nonce, expires};
      tickets.set(ticket,rec);
      rec.timer = setTimeout(()=>finish(rec,'Continue in Claude Code.','expired'),expires-now);
      rec.timer.unref();
      socket.write(encode({nonce,ready:true}));
      onObserved?.(hint);
      emit({...hint,ticket,action,expires});
    });
  }

  function listen() {
    return new Promise(resolve => {
      try {
        const file = endpoint(true);
        if (!file || server) return resolve(false);
        server = net.createServer(connected);
        server.maxConnections = 40;
      server.on('error', () => { close(); resolve(false); onUnavailable?.(); });
        server.listen(file, () => {
          try {
            fs.chmodSync(file,0o600);
            server.unref();
            resolve(true);
          } catch { close(); resolve(false); }
        });
      } catch { close(); resolve(false); }
    });
  }

  function submit(ticket,input) {
    const rec = tickets.get(ticket);
    if (!rec || rec.sent || rec.socket.destroyed || !rec.socket.writable || Date.now() >= rec.expires)
      return unavailable();
    if (input?.decision === 'terminal') {
      finish(rec,'Continue in the original terminal.');
      return {ok:true};
    }
    if (!response(rec.event,input)) return {ok:false,error:'Check your answer or continue in Claude Code. Sensitive text stays in the terminal.'};
    rec.sent = true;
    clearTimeout(rec.timer);
    rec.timer = setTimeout(()=>finish(rec,'No confirmation. Check Claude Code.'),handshake);
    rec.timer.unref();
    try {
      rec.socket.write(encode({nonce:rec.nonce,input}));
      return {ok:true};
    } catch {
      finish(rec,'Delivery uncertain. Check Claude Code.');
      return unavailable();
    }
  }

  function close() {
    server?.close();
    server = null;
    for (const rec of tickets.values()) finish(rec,'Bindy disconnected. Check Claude Code.');
    for (const socket of sockets) socket.destroy();
    for (const entry of stopped.values()) clearTimeout(entry.timer);
    stopped.clear();
  }
  return {listen,submit,close,has:ticket=>tickets.has(ticket),get listening(){return !!server?.listening;}};
}

// Runs only in a flagged synchronous hook. The desktop returns a choice,
// never a hook response, policy change, replacement command or question.
async function review(raw, time) {
  if (process.env.BINDY_INTERNAL === '1' || process.env.BINDY_PRIVATE === '1' ||
      process.env.BINDY_ALERTS_ONLY === '1' || !id(raw?.session_id)) return false;
  const { session_id, hook_event_name, cwd, permission_mode, tool_name, tool_input, tool_use_id } = raw;
  const event = {session_id,hook_event_name};
  if (!stopping(event)) {
    if (!describe(raw)) return false;
    Object.assign(event,{cwd,permission_mode,tool_name,tool_input,tool_use_id});
  }
  const nonce = randomUUID();
  const packet = encode({nonce,event,route:origin(process.env),time});
  if (packet.length > maxBytes) return false;
  let file;
  try { file = endpoint(false); } catch { return false; }
  if (!file) return false;
  return new Promise(resolve => {
    const socket = net.createConnection({path:file});
    const parent = process.ppid;
    let ready = false, sent = false;
    const timer = setTimeout(()=>socket.destroy(), Math.max(1,time + budget-Date.now()));
    const check = setInterval(()=>{ if (process.ppid !== parent) socket.destroy(); },500);
    socket.setTimeout(handshake,()=>socket.destroy());
    socket.on('connect',()=>socket.write(packet));
    socket.on('close',()=>{
      clearTimeout(timer);
      clearInterval(check);
      resolve(ready || stopping(event));
    });
    frames(socket, frame => {
      if (frame?.nonce !== nonce || stopping(event)) return socket.destroy();
      if (!ready && frame.ready === true) {
        ready = true;
        socket.setTimeout(0);
        return;
      }
      if (!ready || sent || process.ppid !== parent || Date.now() >= time + budget) return socket.destroy();
      const decision = response(raw,frame.input);
      if (!decision) return socket.destroy();
      sent = true;
      process.stdout.once('error',()=>socket.destroy());
      process.stdout.write(encode(decision),err=>{
        if (err) socket.destroy();
        else if (socket.writable) socket.end(encode({ack:nonce}));
      });
    });
  });
}
module.exports = {createClaude,review};
