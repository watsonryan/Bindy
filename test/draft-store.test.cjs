'use strict';
const {test}=require('node:test');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {randomUUID}=require('node:crypto');
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-saved-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const records=new Map();
  const vault={isEncryptionAvailable:()=>true,
    encryptString:text=>{const token=randomUUID();records.set(token,text);return Buffer.from(token);},
    decryptString:bytes=>records.get(bytes.toString())};
  const open=()=>require('../src/draft-store.cjs').createDraftStore({dir,vault,platform:'darwin'});
  return {dir,vault,open};
}
test('opted-in draft text stays opaque and bound to the original chat after reopening',t=>{
  const {dir,open}=fixture(t);
  const store=open(),a='a'.repeat(64),b='b'.repeat(64);
  assert.equal(store.size,0);
  assert.deepEqual(fs.readdirSync(dir),[]);
  store.save(a,'Fix the crop');
  const file=path.join(dir,'drafts.json');
  assert.equal(fs.statSync(file).mode & 0o077,0);
  const data=fs.readFileSync(file,'utf8');
  assert(!data.includes('Fix the crop'));
  assert.equal(open().read(a),'Fix the crop');
  assert.equal(open().has(b),false);
  fs.writeFileSync(file,data.replace(a,b));
  assert.throws(()=>open().read(b));
  open().clear();
  assert.equal(open().size,0);
});
test('a locked OS vault, a ninth draft or a failed write never lose a previous draft',t=>{
  const {open,vault}=fixture(t);
  const store=open();
  for (let i=0;i<8;i++) store.save(String(i).repeat(64),'Draft '+i);
  assert.throws(()=>store.save('8'.repeat(64),'one more'));
  store.remove('7'.repeat(64));
  vault.isEncryptionAvailable=()=>false;
  assert.throws(()=>store.save('0'.repeat(64),'changed'));
  assert.throws(()=>store.read('0'.repeat(64)));
  vault.isEncryptionAvailable=()=>true;
  assert.equal(open().size,7);
  assert.equal(open().read('0'.repeat(64)),'Draft 0');
});
