'use strict';
const fs = require('node:fs');
const os = require('node:os');
const net = require('node:net');
const path = require('node:path');
const { createHash } = require('node:crypto');

function socketPath() {
  const home = process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
  const file = process.env.BINDY_CODEX_SOCKET ??
    path.join(home, 'app-server-control', 'app-server-control.sock');
  if (!path.isAbsolute(file) || file.includes('\0')) throw Error('Expected an absolute Codex socket path.');
  return file;
}

function localSocket(file) {
  const uid = process.geteuid();
  const parent = fs.realpathSync.native(path.dirname(file));
  const dir = fs.lstatSync(parent);
  if (!dir.isDirectory() || (dir.uid !== uid && dir.uid !== 0) ||
      ((dir.mode & 0o022) && !(dir.mode & 0o1000))) throw Error('Unsafe Codex socket directory.');

  let target = path.join(parent, path.basename(file));
  const entry = fs.lstatSync(target);
  if (entry.isSymbolicLink()) {
    // Codex advertises a rendezvous link, even for short paths. Verify the
    // daemon's canonical path convention, then dial the physical socket only.
    const shared = path.join(fs.realpathSync.native('/tmp'), 'codex-daemon-' + uid);
    const expected = path.join(shared, createHash('sha256').update(target).digest('hex'));
    if (entry.uid !== uid || fs.readlinkSync(target) !== expected)
      throw Error('Unexpected Codex daemon link.');
    const base = fs.lstatSync(shared);
    if (!base.isDirectory() || base.uid !== uid || (base.mode & 0o777) !== 0o700)
      throw Error('Unsafe Codex daemon directory.');
    target = expected;
  } else if (!process.env.BINDY_CODEX_SOCKET) {
    // Direct sockets can also be SSH forwards. Require explicit selection.
    throw Error('Expected the local Codex daemon link. Select an owned socket explicitly with BINDY_CODEX_SOCKET.');
  }
  const socket = fs.lstatSync(target);
  if (!socket.isSocket() || socket.uid !== uid || (socket.mode & 0o777) !== 0o600)
    throw Error('Expected a private Unix socket owned by the current user (0600).');
  if (Buffer.byteLength(target) > (process.platform === 'darwin' ? 103 : 107))
    throw Error('Codex socket path too long.');
  return target;
}

function openCodex() {
  const file = localSocket(socketPath());
  const WebSocket=require('ws');
  // The URL supplies the HTTP upgrade path and Host only. A custom
  // createConnection bypasses Node's global HTTP agent and proxy settings.
  return new WebSocket('ws://localhost/rpc', {
    createConnection: () => net.createConnection({ path: file }),
    followRedirects: false,
    perMessageDeflate: false,
    handshakeTimeout: 4000,
    maxPayload: 16 * 1024 * 1024
  });
}

module.exports = { openCodex, socketPath };
