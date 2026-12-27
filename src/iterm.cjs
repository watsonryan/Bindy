'use strict';
const path = require('node:path');
const { projectInfo } = require('./events.cjs');

// Only inspect this user's foreground Codex clients, without arguments,
// terminal contents or environment variables. Folder paths stay in this process.
async function clients(projectId, run) {
  const rows = await run('/bin/ps', ['-U',String(process.getuid()),'-o','pid=,tty=,stat=,comm=']);
  const byPid = new Map();
  for (const line of rows.split('\n')) {
    const m = line.trim().match(/^(\d+)\s+(ttys\d+)\s+(\S+)\s+(?:.*\/)?codex$/);
    if (m && m[3].includes('+')) byPid.set(m[1],'/dev/'+m[2]);
  }
  if (!byPid.size) return [];
  // NUL-separated fields keep directory names containing newlines unambiguous.
  const listing = await run('/usr/sbin/lsof',['-nP','-a','-p',[...byPid.keys()].join(','),'-d','cwd','-F0pn']);
  const devices = new Set();
  let tty;
  for (const field of listing.split('\0')) {
    const part = field.replace(/^\n/,'');
    if (part.startsWith('p')) tty = byPid.get(part.slice(1));
    if (tty && part.startsWith('n/') && projectInfo(part.slice(1)).projectId === projectId)
      devices.add(tty);
  }
  return [...devices];
}

async function reveal(event, exec) {
  const run = (file,args,timeout=1800) => new Promise((resolve,reject)=>{
    exec(file,args,{timeout,encoding:'utf8'},(error,out)=>error ? reject(error) : resolve(out));
  });
  try {
    const devices = await clients(event.projectId,run).catch(()=>[]);
    const result = await run('/usr/bin/osascript', ['-l','JavaScript',path.join(__dirname,'reveal-iterm.js'),
      event.target.split(':')[1], ...devices], 30000);
    const code = result.trim();
    if (code === 'verified') return true;
    return ['missing','ambiguous','offscreen','denied'].includes(code) ? code : false;
  } catch { return false; }
}
module.exports = { reveal };
