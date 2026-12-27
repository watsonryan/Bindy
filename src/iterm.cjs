'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const { projectInfo } = require('./events.cjs');
const { canTarget, canLocate } = require('./terminal.cjs');

// Only inspect this user's foreground agent clients, without arguments,
// terminal contents or environment variables. Folder paths stay in this process.
async function projectClients(projectId, run, provider='codex') {
  const rows = await run('/bin/ps', ['-U',String(process.getuid()),'-o','pid=,tty=,stat=,comm=']);
  const byPid = new Map();
  for (const line of rows.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(ttys\d+)\s+(\S+)\s+(?:.*\/)?(codex|claude)$/);
    if (m && m[4]===provider && m[3].includes('+')) byPid.set(m[1],'/dev/'+m[2]);
  }
  if (!byPid.size) return [];
  // NUL-separated fields keep directory names containing newlines unambiguous.
  const listing = await run('/usr/sbin/lsof',['-nP','-a','-p',[...byPid.keys()].join(','),'-d','cwd','-F0pn']);
  const devices = new Map();
  let tty;
  for (const field of listing.split('\0')) {
    const part = field.replace(/^\n/,'');
    if (part.startsWith('p')) tty = byPid.get(part.slice(1));
    if (tty && part.startsWith('n/') && projectInfo(part.slice(1)).projectId === projectId)
      devices.set(tty,part.slice(1));
  }
  return [...devices].map(([tty,cwd])=>({tty,cwd}));
}

async function clients(projectId,run) {
  return (await projectClients(projectId,run)).map(c=>c.tty);
}

function commands(exec, signal) {
  return (file,args,timeout=1800) => new Promise((resolve,reject)=>{
    signal?.throwIfAborted();
    exec(file,args,{timeout,signal,encoding:'utf8'},(error,out)=>error ? reject(error) : resolve(out));
  });
}

// The shared server can report the same ID for several Codex clients. Only
// silence an alert if the project also identifies one foreground terminal.
async function isFocused(event, exec=execFile) {
  if (!canTarget(event) || event.term!=='iTerm.app' || event.target.startsWith('tmux:') ||
      !(canLocate(event) || event.provider==='claude')) return false;
  const signal = AbortSignal.timeout(600);
  const run = commands(exec, signal);
  try {
    const devices = event.provider==='codex' ? await clients(event.projectId,run) : [];
    if (event.provider==='codex' && devices.length !== 1) return false;
    const result = await run('/usr/bin/osascript', ['-l','JavaScript',path.join(__dirname,'focused-iterm.js'),
      event.target.split(':')[1], ...devices]);
    return !signal.aborted && result.trim() === 'focused';
  } catch { return false; }
}

async function reveal(event, exec) {
  const run = commands(exec);
  try {
    const devices = await clients(event.projectId,run).catch(()=>[]);
    const result = await run('/usr/bin/osascript', ['-l','JavaScript',path.join(__dirname,'reveal-iterm.js'),
      event.target.split(':')[1], ...devices], 30000);
    const code = result.trim();
    if (code === 'verified') return true;
    return ['missing','ambiguous','offscreen','denied'].includes(code) ? code : false;
  } catch { return false; }
}
module.exports = { reveal, isFocused, projectClients, commands };
