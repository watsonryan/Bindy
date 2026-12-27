'use strict';
// POSIX FIFO. No TCP listener, persistent message queue, or terminal transcript.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { validate, frameLimit:limit } = require('./events.cjs');
const C = fs.constants;
function stateDir() {
  return path.resolve(process.env.BINDY_HOME || path.join(os.homedir(), '.bindy'));
}
function privateDir(dir) {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (!stat.isDirectory() || stat.uid !== process.getuid() || (stat.mode & 0o077))
    throw Error('Expected a private directory owned by you (0700) at ' + dir);
  return dir;
}
function check(st) {
  if (!st.isFIFO() || st.uid !== process.getuid() || (st.mode & 0o077))
    throw Error('Invalid Bindy notification pipe.');
}
function packet(event) {
  const o = validate(event);
  if (!o) throw Error('Invalid Bindy event.');
  // One write within the POSIX minimum PIPE_BUF. Retain all routing fields.
  const encode = () => Buffer.from(JSON.stringify(o) + '\n');
  let frame = encode();
  for (const field of ['text','project']) {
    if (frame.length <= limit) return frame;
    if (!o[field]) continue;
    const chars = Array.from(o[field]);
    let lo = 0, hi = chars.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      o[field] = chars.slice(0, mid).join('') + '…';
      if (encode().length <= limit) lo = mid;
      else hi = mid - 1;
    }
    o[field] = lo ? chars.slice(0, lo).join('').trimEnd() + '…' : '';
    frame = encode();
  }
  if (frame.length > limit) throw Error('Oversized Bindy event.');
  return frame;
}
function send(event) {
  const dir = stateDir(), file = path.join(dir, 'events.fifo');
  const folder = fs.lstatSync(dir);
  if (!folder.isDirectory() || folder.uid !== process.getuid() || (folder.mode & 0o077)) return false;
  check(fs.lstatSync(file));
  const fd = fs.openSync(file, C.O_WRONLY | C.O_NONBLOCK | C.O_NOFOLLOW);
  try {
    check(fs.fstatSync(fd));
    const bytes = packet(event);
    return bytes.length <= limit && fs.writeSync(fd, bytes) === bytes.length;
  } finally { fs.closeSync(fd); }
}
function listen(callback) {
  const dir = privateDir(stateDir());
  const file = path.join(dir,'events.fifo');
  const lock = path.join(dir,'listener.pid');
  // Only one resident instance reads the pipe. A legacy build popup is separate.
  try {
    const st = fs.lstatSync(lock);
    if (!st.isFile() || st.uid !== process.getuid() || st.size > 24) throw Error('Invalid listener lock.');
    const pid = Number(fs.readFileSync(lock,'utf8'));
    if (!Number.isSafeInteger(pid) || pid < 1) throw Error('Invalid listener PID.');
    try { process.kill(pid,0); throw Error('Bindy is already listening.'); }
    catch (e) { if (e.code !== 'ESRCH') throw e; }
    fs.unlinkSync(lock);
  } catch (e) { if (e.code !== 'ENOENT') throw e; }
  fs.writeFileSync(lock, String(process.pid), {flag:'wx', mode:0o600});
  let fd, socket, closed = false;
  function close() {
    if (closed) return;
    closed = true;
    if (socket) socket.destroy();
    else if (fd !== undefined) fs.closeSync(fd);
    fs.rmSync(lock, { force:true });
  }
  try {
    if (!fs.existsSync(file)) {
      const exe = ['/usr/bin/mkfifo','/bin/mkfifo'].find(p => fs.existsSync(p));
      if (!exe) throw Error('mkfifo is required for alerts.');
      execFileSync(exe, ['-m','600',file]);
    }
    check(fs.lstatSync(file));
    // On macOS and Linux an open write end keeps the reader alive across
    // short-lived hook processes. The socket owns the descriptor after setup.
    fd = fs.openSync(file, C.O_RDWR | C.O_NONBLOCK | C.O_NOFOLLOW);
    check(fs.fstatSync(fd));
    const { Socket } = require('node:net');
    socket = new Socket({ fd, readable:true, writable:false });
    socket.on('error', err => console.warn('Bindy pipe:', err.code));
    socket.on('close', close);
    const frame = Buffer.alloc(limit);
    let used = 0;
    socket.on('data', chunk => {
      // A read can contain fragments or many frames. Decode only complete
      // lines and discard a malformed oversized frame through its newline.
      for (let start = 0; !closed && start < chunk.length;) {
        const nl = chunk.indexOf(10, start);
        const end = nl === -1 ? chunk.length : nl;
        const size = end - start;
        if (used + size < limit) chunk.copy(frame, used, start, end);
        used = Math.min(limit, used + size);
        if (nl === -1) return;
        start = nl + 1;
        const length = used;
        used = 0;
        if (!length || length === limit) continue;
        let event;
        try { event = validate(JSON.parse(frame.toString('utf8', 0, length))); } catch { continue; }
        if (event) callback(event);
      }
    });
    socket.unref();
    return close;
  } catch (err) {
    close();
    throw err;
  }
}
module.exports = { stateDir, privateDir, listen, send, packet };
