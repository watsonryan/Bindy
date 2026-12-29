'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {discoverClaude,isClaudeCLI}=require('../src/claude-sessions.cjs');

const start='Mon Jan  6 08:20:30 2025';
const entry={
  kind:'interactive',entrypoint:'cli',sessionId:'0199a213-81c0-7800-8aa1-bbab2a035a53',
  cwd:'/work/project',procStart:start,startedAt:Date.parse(start+' UTC')+3000,status:'idle',
  name:'private auto title',messagingSocketPath:'/not/a/socket',tmux:'never forwarded'
};
function fixture(t) {
  const home=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-claude-'));
  t.after(()=>fs.rmSync(home,{recursive:true,force:true}));
  const dir=path.join(home,'.claude','sessions');
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const calls=[],rows=[],folders=[];
  const options={platform:'darwin',env:{HOME:home},exec(file,args,opts,done) {
    calls.push({file,args,opts});
    if (file==='/bin/ps') return done(null,rows.join('\n'));
    if (file==='/usr/sbin/lsof') return done(null,folders.join(''));
    done(Error('Unexpected subprocess'));
  }};
  function add(pid,changes={},command='claude',state='S+',tty='ttys008') {
    const file=path.join(dir,pid+'.json');
    fs.writeFileSync(file,JSON.stringify({...entry,pid,...changes}),{mode:0o644});
    rows.push(' '+pid+' '+tty+'  '+state+'   '+start+'    '+command);
    folders.push('p'+pid+'\0\nfcwd\0n'+entry.cwd+'\0\n');
    return file;
  }
  return {dir,add,options,calls,folders,rows};
}

test('Claude registry returns only verified CLI metadata, without names or socket hints',async t=>{
  const {add,options,calls}=fixture(t);
  const updatedAt=entry.startedAt+1000;
  add(42,{updatedAt},'/some app/bin/claude');
  add(43,{sessionId:'0199a213-81c0-7800-8aa1-bbab2a035a54',status:'working'});
  const list=await discoverClaude(options);
  assert.deepEqual(list[0],{id:entry.sessionId,pid:42,cwd:entry.cwd,startedAt:entry.startedAt,status:'idle',updatedAt});
  assert.equal(list[1].status,'working');
  assert.equal(list[1].updatedAt,entry.startedAt);
  assert.deepEqual(calls.map(c=>c.file),['/bin/ps','/usr/sbin/lsof']);
  assert.deepEqual(calls[0].args,['-U',String(process.getuid()),'-o','pid=,tty=,stat=,lstart=,comm=']);
  assert.deepEqual(calls[1].args,['-nP','-a','-p','42,43','-d','cwd','-F0pn']);
  assert.equal(calls[0].opts.env.TZ,'UTC');
  assert(calls.every(c=>!c.opts.shell && c.opts.timeout>0));
  assert(isClaudeCLI(path.join(os.homedir(),'.local/share/claude/versions/2.1.358')));
  assert(!isClaudeCLI('/tmp/2.1.358'));
});

test('Claude drops stale PIDs, mismatched projects, noninteractive processes and ambiguous IDs',async t=>{
  const {add,options,rows}=fixture(t);
  add(1,{procStart:'Mon Jan  6 08:19:30 2025'});
  add(2,{pid:222});
  add(3,{cwd:'/different/project'});
  add(4,{kind:'background'});
  add(5,{entrypoint:'sdk'});
  add(6,{sessionId:'../invalid'});
  add(7,{startedAt:entry.startedAt-10000});
  add(8,{},'/opt/bin/notclaude');
  add(9,{},'claude','S');
  add(10,{},'claude','T+');
  add(11,{},'claude','S+','??');
  add(12);
  rows.pop();
  assert.deepEqual(await discoverClaude(options),[]);
  add(13);
  add(14);
  assert.deepEqual(await discoverClaude(options),[]);
});

test('Claude ignores malformed, writable, linked or oversized registry files',async t=>{
  const {dir,add,options,calls}=fixture(t);
  fs.writeFileSync(add(1),'{bad json');
  fs.chmodSync(add(2),0o666);
  fs.linkSync(add(3),path.join(dir,'duplicate'));
  add(4,{padding:'a'.repeat(70000)});
  const name=add(5);
  fs.renameSync(name,name+'.real');
  fs.symlinkSync(name+'.real',name);
  assert.deepEqual(await discoverClaude(options),[]);
  assert.equal(calls.length,1);
  fs.chmodSync(dir,0o777);
  assert.equal(await discoverClaude(options),undefined);
});

test('Linux terminal discovery checks the active CLI working directory',async t=>{
  const {add,options,calls}=fixture(t);
  add(9,{},'claude','S+','pts/8');
  add(10,{},'claude','S+','pts/9');
  t.mock.method(fs.promises,'readlink',async file=>file==='/proc/9/cwd'?entry.cwd:'/other');
  const sessions=await discoverClaude({...options,platform:'linux'});
  assert.deepEqual(sessions.map(s=>s.pid),[9]);
  assert.equal(calls.length,1);
});

test('Claude respects alternate profiles and distinguishes an empty registry from a failed probe',async t=>{
  const {add,options,calls,dir}=fixture(t);
  add(17,{status:'unrecognized'});
  const profile=path.dirname(dir);
  const env={HOME:profile,CLAUDE_CONFIG_DIR:path.join(profile,'other')};
  assert.deepEqual(await discoverClaude({...options,env}),[]);
  assert.equal(calls.length,0);
  env.CLAUDE_CONFIG_DIR=profile;
  assert.equal((await discoverClaude({...options,env}))[0].status,'unknown');
  assert.equal(await discoverClaude({...options,exec:(_f,_a,_o,done)=>done(Error('denied'))}),undefined);
});
