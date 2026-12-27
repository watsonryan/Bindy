'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { shortcuts, DEFAULT } = require('../src/shortcut.cjs');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-key-'));
  t.after(() => fs.rmSync(dir, { recursive:true, force:true }));
  const keys = new Set(), unavailable = 'Alt+Shift+X';
  const platform = {
    register(key) {
      if (key === unavailable || keys.has(key)) return false;
      if (key === 'invalid') throw Error('Bad accelerator');
      keys.add(key);
      return true;
    },
    unregister(key) { keys.delete(key); }
  };
  return {dir,keys,unavailable,start:override => shortcuts(platform, () => {},dir,override)};
}
test('recorded shortcut replaces the old key only after registration, survives restart and never saves on conflict', t=>{
  const {keys,unavailable,start,dir}=fixture(t);
  const key = 'CommandOrControl+Alt+P';
  const controller=start();
  assert.deepEqual([...keys],[DEFAULT]);
  assert.throws(()=>controller.change(unavailable),/unavailable/i);
  assert.deepEqual([...keys],[DEFAULT]);
  assert.deepEqual(fs.readdirSync(dir),[]);
  for (const invalid of ['Q','Shift+Q','Control+Meta+CapsLock','Alt+Alt+T','Alt+D\n',null,{}])
    assert.throws(()=>controller.change(invalid));
  controller.change(key);
  assert.equal(controller.shortcut,key);
  assert.deepEqual([...keys],[key]);
  controller.dispose();
  assert.equal(keys.size,0);
  const next=start();
  assert.equal(next.shortcut,key);
  next.dispose();
  const override=start('invalid');
  assert.equal(override.registered,false);
  assert.throws(()=>override.change(DEFAULT),/BINDY_SHORTCUT/);
  override.dispose();
  assert.equal(start().shortcut,key);
});
test('shortcuts recover after a startup conflict and retain their working registration on a save error', t=>{
  const {keys,start,dir}=fixture(t);
  keys.add(DEFAULT);
  const controller=start();
  assert.equal(controller.registered,false);
  controller.change('Alt+Shift+Q');
  assert.equal(controller.registered,true);
  fs.renameSync(dir,path.join(dir,'..',path.basename(dir)+'-saved'));
  const saved=dir+'-saved';
  t.after(()=>fs.rmSync(saved,{recursive:true,force:true}));
  fs.writeFileSync(dir,'unrelated');
  assert.throws(()=>controller.change('Alt+Shift+F'));
  assert.deepEqual([...keys],[DEFAULT,'Alt+Shift+Q']);
  assert.equal(fs.readFileSync(dir,'utf8'),'unrelated');
});
