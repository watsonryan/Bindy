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
test('review, screenshot and selection each have a configurable binding and can be turned off',t=>{
  const {start,keys}=fixture(t);
  const controller=start();
  for (const [name,key] of Object.entries({review:'CommandOrControl+Alt+B',
    capture:'CommandOrControl+Alt+4',selection:'CommandOrControl+Shift+S'})) {
    const binding=controller.addAction(name,()=>{});
    assert.equal(binding.shortcut,key);
    assert(keys.has(key));
    assert.throws(()=>binding.change(DEFAULT),/unavailable/);
    binding.change('');
    assert(!keys.has(key));
    binding.change(binding.standard);
  }
  controller.dispose();
  assert.equal(keys.size,0);
});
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

test('the dashboard and jump shortcuts register independently and release only their own keys',t=>{
  const {start,keys}=fixture(t);
  const quick=start(), jump=quick.addAction('jump',()=>{}), dashboard=quick.addAction('dashboard',()=>{});
  assert.equal(jump.shortcut,'CommandOrControl+Shift+Enter');
  assert.equal(dashboard.shortcut,'CommandOrControl+Shift+B');
  assert.equal(keys.size,3);
  assert.throws(()=>dashboard.change('Shift+CommandOrControl+Enter'),/already|unavailable/i);
  assert.throws(()=>jump.change(DEFAULT),/already|unavailable/i);
  assert.throws(()=>quick.change(dashboard.shortcut),/already|unavailable/i);
  assert.equal(keys.size,3);
  jump.change('Control+Alt+Enter');
  dashboard.change('');
  assert(!dashboard.registered);
  assert.deepEqual([...keys],[DEFAULT,'Control+Alt+Enter']);
  quick.dispose();
  assert.equal(keys.size,0);
  const next=start();
  const stored=next.addAction('dashboard',()=>{});
  assert(!stored.registered);
  assert.equal(stored.shortcut,'');
  assert(next.addAction('jump',()=>{}).registered);
  assert(keys.has('Control+Alt+Enter'));
  stored.change(stored.standard);
  assert(keys.has('CommandOrControl+Shift+B'));
  next.dispose();
  assert.equal(keys.size,0);
});
test('startup conflicts, quick overrides, and disabling a shortcut are scoped to that action',t=>{
  const {keys,start}=fixture(t);
  const quick=start('CommandOrControl+Shift+B');
  const dashboard=quick.addAction('dashboard',()=>{});
  assert.equal(dashboard.registered,false);
  dashboard.change('Alt+Shift+Enter');
  assert.equal(dashboard.registered,true);
  assert.throws(()=>quick.change(''),/BINDY_SHORTCUT/);
  dashboard.dispose();
  assert.deepEqual([...keys],['CommandOrControl+Shift+B']);
  quick.dispose();
  const restored=start();
  restored.change('');
  assert.equal(restored.registered,false);
  assert(!keys.has(DEFAULT));
  restored.dispose();
  assert.equal(start().shortcut,'');
});
