'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {workspaceChanges,workspacePatch}=require('../src/workspace.cjs');

function fixture(t) {
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-review-')));
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const cwd=path.join(root,'app');
  fs.mkdirSync(cwd);
  const git=(...args)=>execFileSync('/usr/bin/git',args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe'],
    env:{PATH:'/usr/bin:/bin',GIT_CONFIG_GLOBAL:'/dev/null',GIT_CONFIG_NOSYSTEM:'1'}});
  git('init','-q','--template=');
  const write=(file,text)=>fs.writeFileSync(path.join(cwd,file),text);
  return {git,root,cwd,write};
}
test('Git review scopes shell changes to the session folder and separates the index from the worktree',async t=>{
  const {git,cwd,write}=fixture(t);
  write('edited file','original\n');
  write('old','old\n');
  write('gone','gone\n');
  write('../sibling','other folder\n');
  write('.gitignore','*.ignore\n');
  git('add','.');
  git('-c','user.email=fixture@example.invalid','-c','user.name=Fixture','commit','--quiet','-m','base');
  git('mv','app/old','app/new');
  write('edited file','stage\n');
  git('add','app/edited file');
  write('edited file','working\n');
  fs.unlinkSync(path.join(cwd,'gone'));
  write('created','untracked body');
  write('private.ignore','ignored');
  write('../sibling','unrelated\n');
  const index=git('ls-files','--stage');
  const result=await workspaceChanges(cwd);
  assert(!result.partial);
  assert.deepEqual(result.files.map(f=>[f.group,f.path,f.status]),[
    ['staged','edited file','Modified'],['staged','new','Added'],['staged','old','Deleted'],
    ['unstaged','edited file','Modified'],['unstaged','gone','Deleted'],['untracked','created','Untracked']
  ]);
  assert.doesNotMatch(JSON.stringify(result),/folder|sibling|body|working|ignore/);
  const [staged,added,removed,unstaged,deleted,untracked]=result.files;
  assert.match((await workspacePatch(cwd,staged)).patches[0],/-original\n\+stage/);
  assert.match((await workspacePatch(cwd,unstaged)).patches[0],/-stage\n\+working/);
  assert.equal((await workspacePatch(cwd,added)).added,1);
  for (const file of [removed,deleted]) assert.equal((await workspacePatch(cwd,file)).removed,1);
  await assert.rejects(workspacePatch(cwd,untracked));
  assert.equal(git('ls-files','--stage'),index);
});
test('Git review omits unsafe names and patches, treats pathspecs literally, and limits large diffs',async t=>{
  const {cwd,git,write}=fixture(t);
  write('*.js','one\n');
  write('unrelated.js','unrelated\n');
  write('danger','private key: hidden-value\n');
  write('.env.local','missing');
  write('binary',Buffer.from([0,128]));
  write('large','huge'.repeat(100000));
  git('add','.');
  write('hidden\nname','missing');
  write('id_rsa','missing');
  const result=await workspaceChanges(cwd);
  assert(result.partial);
  assert.doesNotMatch(JSON.stringify(result),/env|id_rsa|hidden/);
  const read=name=>workspacePatch(cwd,result.files.find(f=>f.path===name));
  const js=await read('*.js');
  assert.match(js.patches[0],/\+one/);
  assert.doesNotMatch(JSON.stringify(js),/unrelated/);
  for (const name of ['large','danger','binary']) {
    const data=await read(name);
    assert(data.omitted);
    assert.doesNotMatch(JSON.stringify(data),/huge|hidden/);
  }
  for (const name of ['../sibling','.env.local','/tmp/private','foo\nbar'])
    await assert.rejects(workspacePatch(cwd,{group:'unstaged',path:name}));
});
test('Git review has bounded rows and rejects non-repositories and configured clean filters',async t=>{
  const {cwd,git,write}=fixture(t);
  await assert.rejects(workspaceChanges(''));
  await assert.rejects(workspaceChanges('relative'));
  for(let i=0;i<200;i++) write('file'+i,'a');
  const data=await workspaceChanges(cwd);
  assert(data.partial && data.files.length<=128);
  git('config','filter.example.clean','false');
  await assert.rejects(workspaceChanges(cwd));
  fs.renameSync(path.join(cwd,'..','.git'),path.join(cwd,'..','metadata'));
  await assert.rejects(workspaceChanges(cwd));
});
