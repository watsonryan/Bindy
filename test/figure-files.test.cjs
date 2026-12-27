'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readFigure, revealPath } = require('../src/figure-files.cjs');
const {createReplyFiles}=require('../src/reply-files.cjs');

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
function fixture(t) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-figures-')));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const cwd=path.join(dir,'project');
  fs.mkdirSync(cwd);
  function write(name,bytes=png) {
    const file=path.join(cwd,name);
    fs.mkdirSync(path.dirname(file),{recursive:true});
    fs.writeFileSync(file,bytes);
    return file;
  }
  return {cwd,write};
}

test('project figures accept absolute, relative and encoded paths, preserving image bytes',async t=>{
  const {cwd,write}=fixture(t);
  const file=write('build/Statistics (Δ).PNG');
  for (const target of [file,encodeURI(file),'build/Statistics (Δ).PNG','./build/Statistics%20(%CE%94).PNG']) {
    assert.equal(await readFigure(cwd,target),'data:image/png;base64,'+png.toString('base64'));
    assert.equal(await revealPath(cwd,target),file);
  }
  for (const ext of ['pdf','zip']) {
    const doc=write('build/report.'+ext,'fixture');
    assert.equal(await revealPath(cwd,doc),doc);
    await assert.rejects(readFigure(cwd,doc));
  }
});

test('only regular local project files are eligible for preview or reveal',async t=>{
  const {cwd,write}=fixture(t);
  const file=write('results/plot.png'),outside=write('../project-other/plot.png');
  fs.symlinkSync(file,path.join(cwd,'link.png'));
  fs.symlinkSync(path.dirname(file),path.join(cwd,'alias'));
  fs.symlinkSync(path.dirname(outside),path.join(cwd,'outside'));
  fs.linkSync(outside,path.join(cwd,'hard.png'));
  fs.mkdirSync(path.join(cwd,'folder.png'));
  for (const target of [undefined,{},'','missing.png','folder.png',outside,
    '../project-other/plot.png','%2e%2e/project-other/plot.png','link.png','hard.png',
    'alias/plot.png','outside/plot.png',write('.private/plot.png'),write('.figure.png'),
    write('plot.svg'),write('run.command'),'https://example.org/plot.png','file://'+file,
    '/'+file,'results/%00plot.png','results/%FF.png','results/../results/plot.png']) {
    for (const fn of [readFigure,revealPath]) await assert.rejects(fn(cwd,target),e=>!e.message.includes(cwd));
  }
  for (const root of [undefined,'','relative','/']) await assert.rejects(readFigure(root,file));
});

test('figure previews enforce the attachment format and resource limits',async t=>{
  const {cwd,write}=fixture(t);
  const large=write('large.jpg');
  fs.truncateSync(large,8*1024*1024+1);
  const giant=Buffer.from(png);
  giant.writeUInt32BE(10000,16);
  giant.writeUInt32BE(5000,20);
  for (const file of [large,write('invalid.png','not a figure'),write('giant.png',giant)])
    await assert.rejects(readFigure(cwd,file));
});

test('only IDs from the active reply allow previews or explicit file reveals',async t=>{
  const {cwd,write}=fixture(t);
  let active=true;
  const files=createReplyFiles(cwd,()=>active);
  write('plots/test.png');
  const doc=write('paper.pdf','fixture');
  const unlisted=write('other.png');
  files.index('![Test](plots/test.png) [Report](paper.pdf) ![remote](https://example.org/a.png)');
  const refs=new Map(files.refs());
  assert.equal(refs.size,2);
  const preview={action:'preview',id:refs.get('plots/test.png')};
  assert.equal((await files.request(preview)).src,'data:image/png;base64,'+png.toString('base64'));
  const {version}=await files.request(preview);
  assert(version);
  assert.deepEqual(await files.request({...preview,version}),{unchanged:true});
  fs.renameSync(write('replacement.png'),path.join(cwd,'plots/test.png'));
  assert((await files.request({...preview,version})).src);
  assert.equal(await files.request({...preview,id:unlisted}),undefined);
  const show={action:'reveal',id:refs.get('paper.pdf')},revealed=[];
  assert.deepEqual(await files.request(show,file=>revealed.push(file)),{ok:true});
  const stale=files.request(show,file=>revealed.push(file));
  active=false;
  assert.equal(await stale,undefined);
  assert.equal(await files.request(preview),undefined);
  assert.deepEqual(revealed,[doc]);
});
