'use strict';
// Claude Code publishes live CLI metadata in <profile>/sessions/<pid>.json.
// A registry file is only a hint. Never follow its socket, tmux or log paths.
const fs=require('node:fs/promises');
const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=require('node:fs').constants;
const os=require('node:os');
const path=require('node:path');
const {execFile}=require('node:child_process');

function isClaudeCLI(command) {
  return path.basename(command)==='claude' ||
    (path.dirname(command)===path.join(os.homedir(),'.local/share/claude/versions') &&
      /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(path.basename(command)));
}

const timestamp=value=>Number.isSafeInteger(value) && value>0 && value<=Date.now();
async function readEntry(dir,pid,start,uid,platform) {
  let file;
  try {
    file=await fs.open(path.join(dir,pid+'.json'),O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    const stat=await file.stat();
    if (!stat.isFile() || stat.uid!==uid || stat.nlink!==1 || (stat.mode&0o022) ||
        !stat.size || stat.size>65536) return;
    const bytes=Buffer.alloc(stat.size);
    if ((await file.read(bytes)).bytesRead!==bytes.length) return;
    const data=JSON.parse(bytes.toString('utf8'));
    if (data?.pid!==pid || data.kind!=='interactive' || data.entrypoint!=='cli') return;
    const {sessionId:id,cwd,startedAt,updatedAt,procStart}=data;
    if (typeof id!=='string' || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id) ||
        typeof cwd!=='string' || !path.isAbsolute(cwd) || cwd.length>4096 ||
        /[\x00-\x1f\x7f]/.test(cwd) || !timestamp(startedAt)) return;
    // Reject PID reuse. The macOS registry records ps lstart in UTC.
    const started=Date.parse(start+' UTC');
    if (!Number.isFinite(started) || startedAt<started) return;
    if (platform==='darwin' && procStart!=null && (typeof procStart!=='string' ||
        procStart.trim().replace(/\s+/g,' ')!==start.replace(/\s+/g,' '))) return;
    const status=data.status==='idle' ? 'idle' :
      ['working','running','busy'].includes(data.status) ? 'working' : 'unknown';
    return {id,cwd,pid,startedAt,status,
      updatedAt:timestamp(updatedAt) && updatedAt>=startedAt ? updatedAt : startedAt};
  } catch { /* A process may have exited or be rewriting its entry. */ }
  finally { await file?.close(); }
}

// Like the Codex metadata scan, [] means no sessions and undefined means the
// current snapshot could not be checked. Never query command lines or prompts.
async function discoverClaude({env=process.env,platform=process.platform,exec=execFile}={}) {
  if (!['darwin','linux'].includes(platform)) return [];
  const uid=process.getuid();
  const dir=path.resolve(env.CLAUDE_CONFIG_DIR || path.join(env.HOME || os.homedir(),'.claude'),'sessions');
  const run=(file,args)=>new Promise((resolve,reject)=>{
    exec(file,args,{encoding:'utf8',timeout:1800,env:{LC_ALL:'C',TZ:'UTC'}},
      (error,out)=>error ? reject(error) : resolve(out));
  });
  let files;
  try {
    const stat=await fs.lstat(dir);
    if (!stat.isDirectory() || stat.uid!==uid || (stat.mode&0o022)) return;
    files=new Set((await fs.readdir(dir)).filter(name=>/^[1-9]\d{0,7}\.json$/.test(name)));
  } catch (error) { return error.code==='ENOENT' ? [] : undefined; }
  if (!files.size) return [];
  try {
    const ps=await run('/bin/ps',['-U',String(uid),'-o','pid=,tty=,stat=,lstart=,comm=']);
    const reads=[];
    for (const row of ps.split('\n')) {
      const match=row.trim().match(/^(\d+)\s+(?:ttys?\d+|pts\/\d+)\s+(\S+)\s+(\w{3}\s+\w{3}\s+\d{1,2}\s+\d\d:\d\d:\d\d\s+\d{4})\s+(.+)$/);
      if (!match) continue;
      const [,pid,state,start,command]=match;
      if (files.has(pid+'.json') && state.includes('+') && !/^[TZ]/.test(state) && isClaudeCLI(command))
        reads.push(readEntry(dir,Number(pid),start,uid,platform));
    }
    const entries=(await Promise.all(reads)).filter(Boolean);
    if (!entries.length) return [];
    const folders=new Map();
    if (platform==='darwin') {
      const listing=await run('/usr/sbin/lsof',['-nP','-a','-p',entries.map(e=>e.pid).join(','),'-d','cwd','-F0pn']);
      let pid;
      for (const field of listing.split('\0')) {
        const part=field.replace(/^\n/,'');
        if (part.startsWith('p')) pid=Number(part.slice(1));
        if (part.startsWith('n/')) folders.set(pid,part.slice(1));
      }
    } else {
      await Promise.all(entries.map(async ({pid})=>{
        folders.set(pid,await fs.readlink('/proc/'+pid+'/cwd'));
      }));
    }
    const unique=new Map();
    for (const entry of entries) {
      if (folders.get(entry.pid)!==entry.cwd) continue;
      unique.set(entry.id,unique.has(entry.id) ? null : entry);
    }
    return [...unique.values()].filter(Boolean);
  } catch { return undefined; }
}

module.exports={discoverClaude,isClaudeCLI};
