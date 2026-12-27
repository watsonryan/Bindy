'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {appearanceStore} = require('../src/appearance.cjs');
const {runInNewContext} = require('node:vm');

const defaults = {theme:'auto', accent:'blue', animate:true, hideIdle:false, personality:'friendly'};
const choice = {theme:'dark', accent:'teal', animate:false, hideIdle:true, personality:'chaotic'};
function folder(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bindy-appearance-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  return dir;
}

test('appearance defaults follow the system without writing on launch', t=>{
  const dir = folder(t);
  const store = appearanceStore(dir);
  assert.deepEqual(store.get(), defaults);
  store.get().theme = 'dark';
  assert.deepEqual(store.get(), defaults);
  assert.deepEqual(fs.readdirSync(dir), []);
});

test('old appearance files retain their choices and show the clip', t=>{
  const dir = folder(t);
  fs.writeFileSync(path.join(dir,'appearance.json'),JSON.stringify({theme:'dark',accent:'teal',animate:false}));
  assert.deepEqual(appearanceStore(dir).get(), {...choice, hideIdle:false, personality:'friendly'});
});

test('upgrading to personality modes preserves appearance, motion and hidden idle preferences', t=>{
  const dir=folder(t), file=path.join(dir,'appearance.json');
  const legacy={theme:'dark',accent:'teal',animate:false,hideIdle:true};
  fs.writeFileSync(file,JSON.stringify(legacy));
  const store=appearanceStore(dir);
  assert.deepEqual(store.get(),{...legacy,personality:'friendly'});
  assert.deepEqual(JSON.parse(fs.readFileSync(file,'utf8')),legacy);
  for (const personality of ['professional','chaotic','friendly']) {
    store.set({...store.get(),personality});
    assert.deepEqual(appearanceStore(dir).get(),{...legacy,personality});
  }
});

test('appearance choices persist privately and can be reset', t=>{
  const dir = folder(t), file = path.join(dir,'appearance.json');
  const store = appearanceStore(dir);
  store.set(choice);
  assert.deepEqual(appearanceStore(dir).get(), choice);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  store.set({...choice,theme:'light',accent:'plum'});
  assert.equal(appearanceStore(dir).get().theme,'light');
  store.set(defaults);
  assert.deepEqual(appearanceStore(dir).get(), defaults);
});

test('malformed settings and untrusted values cannot override preferences', t=>{
  const dir = folder(t), file = path.join(dir,'appearance.json');
  for (const raw of ['bad json', 'null', '{"theme":"pink"}', ' '.repeat(2048)]) {
    fs.writeFileSync(file,raw);
    assert.deepEqual(appearanceStore(dir).get(), defaults);
  }
  const store = appearanceStore(dir);
  store.set(choice);
  for (const bad of [null,{}, {...choice,accent:'pink'}, {...choice,animate:1}, {...choice,hideIdle:'yes'}, {...choice,theme:'other'},
    {...choice,personality:'extra'}, {...choice,personality:null}, {...choice,personality:['professional']}])
    assert.throws(()=>store.set(bad));
  assert.deepEqual(store.get(), choice);
  assert.deepEqual(appearanceStore(dir).get(), choice);
});

test('a failed save leaves the current theme unchanged', t=>{
  const dir = folder(t), store = appearanceStore(dir);
  fs.mkdirSync(path.join(dir,'appearance.json'));
  assert.throws(()=>store.set(choice));
  assert.deepEqual(store.get(), defaults);
  assert.deepEqual(fs.readdirSync(dir), ['appearance.json']);
});

test('idle motion uses one delayed blink and sleeps when disabled, hidden or reduced', ()=>{
  let pending, visibility, motion;
  const classes = new Set();
  const root = {dataset:{}}, widget = {dataset:{mood:'idle'}};
  const eyes = {classList:{add:key=>classes.add(key),remove:key=>classes.delete(key)}};
  const reduced = {matches:false,addEventListener:(_,fn)=>{motion=fn;}};
  const document = {documentElement:root, hidden:false, getElementById:key=>({widget,eyes})[key],
    addEventListener:(_,fn)=>{visibility=fn;}};
  const window = {bindy:{}};
  runInNewContext(fs.readFileSync(path.resolve(__dirname,'../ui/appearance.js'),'utf8'),{
    window,document,matchMedia:()=>reduced,
    setTimeout:(fn,ms)=>{ pending={fn,ms}; return 1; }, clearTimeout:()=>{ pending=null; }
  });
  window.configureAppearance(defaults);
  assert(pending.ms>=8000);
  pending.fn();
  assert(classes.has('blink'));
  assert(pending.ms<500);
  pending.fn();
  assert(!classes.has('blink'));
  document.hidden=true; visibility();
  assert.equal(pending,null);
  document.hidden=false; visibility();
  assert(pending.ms>=8000);
  reduced.matches=true; motion();
  assert.equal(pending,null);
  window.configureAppearance(choice);
  reduced.matches=false; motion();
  assert.equal(pending,null);
  assert.equal(root.dataset.still,'true');
});
