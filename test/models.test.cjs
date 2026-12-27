'use strict';
const assert=require('node:assert/strict');
const {test}=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {modelPicker}=require('../src/models.cjs');

function temp(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-choice-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}
test('Quick ask lists visible text models only, uses the slug, and refreshes without switching', async t=>{
  let calls=0;
  const dir=temp(t);
  const list=async()=>{ calls++; return [
    {model:'codex-test',id:'picker-item',displayName:'Example',inputModalities:['text']},
    {model:'codex-test'}, {model:'secret',hidden:true}, {model:'image',inputModalities:['image']},
    {model:'--unsupported'}, {model:'no spaces allowed'}, null
  ]; };
  const p=modelPicker(dir,list);
  assert.equal(p.selected().codex,'');
  const [a,b]=await Promise.all([p.list(),p.list()]);
  assert.deepEqual(a,[{value:'codex-test',label:'Example'}]);
  assert.deepEqual(a,b);
  assert.equal(calls,1);
  assert.throws(()=>p.choose('codex','secret'));
  assert.throws(()=>p.choose('custom','codex-test'));
  p.choose('codex','codex-test');
  p.choose('claude','sonnet');
  const q=modelPicker(dir,async()=>[]);
  assert.deepEqual(q.selected(),{codex:'codex-test',claude:'sonnet'});
  assert.equal(fs.statSync(path.join(dir,'models.json')).mode & 0o077,0);
  assert.deepEqual(await q.list(),[]);
  assert.equal(q.selected().codex,'codex-test');
  q.choose('codex','');
  assert.deepEqual(modelPicker(dir,list).selected(),{codex:'',claude:'sonnet'});
});
test('ignores malformed preferences and does not write on discovery or failed choices', async t=>{
  const dir=temp(t);
  const file=path.join(dir,'models.json');
  fs.writeFileSync(file,'{"codex":"--help","claude":"unsupported"}');
  const p=modelPicker(dir, async()=>{ throw Error('Unavailable') });
  assert.deepEqual(p.selected(),{codex:'',claude:''});
  assert.deepEqual(await p.list(),[]);
  assert.throws(()=>p.choose('codex','--model'));
  assert.equal(fs.readFileSync(file,'utf8'),'{"codex":"--help","claude":"unsupported"}');
});
