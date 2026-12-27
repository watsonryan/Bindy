'use strict';
// A folder snapshot is deliberately separate from the selected turn. Only
// main-process paths returned by Git can be expanded, one tracked diff at a time.
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const path=require('node:path');
const {safeText}=require('./decisions.cjs');
const {checkPath}=require('./attachments.cjs');
const {patchBody,appendPatch}=require('./conversation.cjs');
const execute=promisify(execFile);
const maxFiles=128;
const statuses={M:'Modified',T:'Type changed',A:'Added',D:'Deleted'};
const env={PATH:'/usr/bin:/bin',LC_ALL:'C',GIT_OPTIONAL_LOCKS:'0',GIT_LITERAL_PATHSPECS:'1',
  GIT_ALLOW_PROTOCOL:'',GIT_TERMINAL_PROMPT:'0',GIT_NO_LAZY_FETCH:'1',
  GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null',GIT_ATTR_NOSYSTEM:'1'};

async function repository(cwd) {
  if (typeof cwd!=='string' || !path.isAbsolute(cwd) || path.resolve(cwd)==='/' || cwd.includes('\0')) throw Error();
  const git=async (...args)=>{
    const {stdout}=await execute('/usr/bin/git',['--no-pager','-c','core.fsmonitor=false',
      '-c','core.hooksPath=/dev/null','-c','core.untrackedCache=false','-c','diff.autoRefreshIndex=false',
      '-c','status.submoduleSummary=false',...args],
      {cwd,env,timeout:3000,maxBuffer:256*1024,encoding:'buffer'});
    return new TextDecoder('utf-8',{fatal:true}).decode(stdout);
  };
  // Even a status check may invoke a clean filter. Skip repositories that
  // specify filters or redirect the worktree. Never use global Git helpers.
  const config=await git('config','--no-includes','--name-only','--list','-z');
  if (config.split('\0').some(k=>/^(filter\.|core\.worktree$|include(if)?\.|remote\..*\.promisor$|extensions\.partialclone$)/i.test(k)))
    throw Error();
  const location=await git('rev-parse','--is-inside-work-tree','--show-prefix');
  const match=/^true\n([^\n]*)\n$/.exec(location);
  if (!match) throw Error();
  return {git,prefix:match[1]};
}

function allowed(cwd,name) {
  if (!safeText(name,1024) || !name.trim() || name.split('/').some(p=>!p || p==='.' || p==='..' || p==='.git')) return false;
  try { checkPath(path.join(cwd,name)); return true; } catch { return false; }
}

async function workspaceChanges(cwd) {
  const {git,prefix}=await repository(cwd);
  // -z gives literal names relative to the repo root. Split moves so no
  // lookup of a rename source can reveal a path outside the session folder.
  const output=await git('status','--porcelain=v1','-z','--no-renames','--untracked-files=all',
    '--ignore-submodules=all','--','.');
  const groups={staged:[],unstaged:[],untracked:[]};
  let count=0,partial=false;
  for (const row of output.split('\0')) {
    if (!row) continue;
    const xy=row.slice(0,2),name=row.slice(3+prefix.length);
    if (row[2]!==' ' || !row.slice(3).startsWith(prefix) || !allowed(cwd,name) ||
        xy==='DD' || xy==='AA' || xy.includes('U')) { partial=true; continue; }
    function include(group,status) {
      if (!status || count>=maxFiles) { partial=true; return; }
      groups[group].push({group,path:name,status});
      count++;
    }
    if (xy==='??') include('untracked','Untracked');
    else {
      if (xy[0]!==' ') include('staged',statuses[xy[0]]);
      if (xy[1]!==' ') include('unstaged',statuses[xy[1]]);
    }
  }
  return {files:Object.values(groups).flat(),partial};
}

async function workspacePatch(cwd,{group,path:name}) {
  if (!['staged','unstaged'].includes(group) || !allowed(cwd,name)) throw Error();
  const {git}=await repository(cwd);
  const file={added:0,removed:0,patches:[],omitted:true};
  let output;
  try {
    output=await git('diff',...(group==='staged'?['--cached']:[]),'--no-color','--no-ext-diff',
      '--no-textconv','--relative','--ignore-submodules=all','--no-renames','--numstat','-z','--patch','--',name);
  } catch { return file; }
  // A path can have disappeared or become a directory since listing. Require
  // one exact, literal file and a text hunk before exposing any patch.
  const [stat,separator,diff,...rest]=output.split('\0');
  const match=/^\d+\t\d+\t(.+)$/.exec(stat);
  if (rest.length || separator!=='' || match?.[1]!==name || !diff?.includes('\n@@ ')) return file;
  const rows=patchBody({diff});
  if (rows?.length && rows[0].startsWith('@@ ')) {
    appendPatch(file,rows);
    file.omitted=false;
  }
  return file;
}
module.exports={workspaceChanges,workspacePatch};
