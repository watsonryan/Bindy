'use strict';
const path = require('node:path');
const { execFile } = require('node:child_process');
const { projectInfo } = require('./events.cjs');
const { canTarget, canLocate } = require('./terminal.cjs');

// A tmux pane and its host tab have different devices. Follow the agent's
// parents to the server and the attached client's parents to its GUI host.
// Never read command arguments, terminal contents or environment variables.
async function scanClients(run, provider, wantedPid) {
  const rows = await run('/bin/ps', ['-U',String(process.getuid()),'-o','pid=,ppid=,tty=,stat=,comm=']);
  const byPid = new Map(), processes = new Map();
  const {isClaudeCLI}=require('./claude-sessions.cjs');
  for (const line of rows.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(\d+)\s+(\S+)\s+(\S+)\s+(.+)$/);
    if (!m) continue;
    const [,pid,parent,tty,state,command] = m, name=path.basename(command);
    processes.set(pid,{pid,parent,name});
    if (wantedPid!==undefined && Number(pid)!==wantedPid) continue;
    if (!/^ttys\d+$/.test(tty) || !state.includes('+') || /^[TZ]/.test(state)) continue;
    const agent=name==='codex' ? name : isClaudeCLI(command) ? 'claude' : null;
    if (agent && (!provider || agent===provider))
      byPid.set(pid,{tty:'/dev/'+tty,provider:agent,pid:Number(pid)});
  }
  function* ancestors(pid) {
    let proc=processes.get(pid);
    for (let i=0;proc && i<32;i++) {
      yield proc;
      proc=processes.get(proc.parent);
    }
  }
  function terminalHost(pid) {
    for (const {name} of ancestors(pid)) {
      if (name==='iTerm2' || name.startsWith('iTermServer-')) return 'iTerm.app';
      if (name==='Terminal') return 'Apple_Terminal';
      if (name==='ghostty') return 'ghostty';
    }
  }
  if (!byPid.size || byPid.size>256) return [];
  // NUL-separated fields keep directory names containing newlines unambiguous.
  const listing = await run('/usr/sbin/lsof',['-nP','-a','-p',[...byPid.keys()].join(','),'-d','cwd','-F0pn']);
  const devices = new Map();
  let pid;
  for (const field of listing.split('\0')) {
    const part = field.replace(/^\n/,'');
    if (part.startsWith('p')) pid = part.slice(1);
    const client=byPid.get(pid);
    if (client && part.startsWith('n/')) {
      const cwd=part.slice(1);
      const tmuxPid=[...ancestors(pid)].find(p=>p.name==='tmux')?.pid;
      devices.set(pid,{...client,cwd,projectId:projectInfo(cwd).projectId,tmuxPid,terminalHost});
    }
  }
  return [...devices.values()];
}

async function projectClients(projectId,run,provider='codex',wantedPid) {
  const matches=(await scanClients(run,provider,wantedPid)).filter(c=>c.projectId===projectId);
  return [...new Map(matches.map(c=>[c.tty,c])).values()];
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

async function reveal(event, run, devices) {
  const result = await run('/usr/bin/osascript', ['-l','JavaScript',path.join(__dirname,'reveal-iterm.js'),
    event.target.split(':')[1], ...devices], 30000);
  const code = result.trim();
  if (code === 'verified') return true;
  return ['missing','ambiguous','offscreen','denied'].includes(code) ? code : false;
}
module.exports = { reveal, isFocused, scanClients, projectClients, commands };
