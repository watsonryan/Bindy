'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const {createUpdates,newest,manifest}=require('../src/updates.cjs');
const release=version=>({tag_name:'v'+version,assets:[{name:'Bindy-mac-arm64.json'}]});
function setup(t,native=false){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-update-'));
  const updater=new EventEmitter(), feeds=[],calls=[],opened=[];
  updater.setFeedURL=options=>feeds.push(options);
  updater.checkForUpdates=()=>updater.emit('update-available');
  const create=(useNative=native)=>createUpdates({version:'0.7.0-beta.1',arch:'arm64',dir,native:useNative,updater,
    releases:async()=>{calls.push('check');return [release('0.8.0-beta.1')];},
    open:url=>opened.push(url)});
  const service=create();
  t.after(()=>{service.dispose();fs.rmSync(dir,{recursive:true,force:true});});
  return {create,service,feeds,calls,opened,updater};
}
test('release selection handles numeric beta counters, stable precedence and unknown versions',()=>{
  const list=['0.8.0-beta.10','0.8.0-beta.9','0.8.0-beta.1','1.0.0/bad'].map(release);
  list.push({...release('1.1.0'),draft:true});
  assert.equal(newest(list,'0.8.0-beta.1').tag_name,'v0.8.0-beta.10');
  assert.equal(newest(list,'0.8.0'),undefined);
  list.push(release('0.8.0'));
  assert.equal(newest(list,'0.8.0-beta.10').tag_name,'v0.8.0');
});
test('source checks are opt-in, persist separately and cannot start an installer',async t=>{
  const {create,service,feeds,calls,opened}=setup(t);
  assert.equal(service.status().automatic,false);
  assert.equal(calls.length,0);
  await service.check();
  assert.equal(service.status().state,'available');
  assert.deepEqual(feeds,[]);
  assert.deepEqual(opened,[]);
  await service.view();
  assert.deepEqual(opened,['https://github.com/watsonryan/Bindy/releases/tag/v0.8.0-beta.1']);
  assert.throws(()=>service.configure(1));
  service.configure(true);
  service.dispose();
  const other=create();
  assert.equal(other.status().automatic,true);
  const signed=create(true);
  assert.equal(signed.status().automatic,false,'opting in to checks must not enable automatic downloads');
  signed.dispose();
  other.configure(false);
  other.dispose();
});
test('switching off automatic updates cancels an in-progress lookup before download',async t=>{
  const {service,feeds}=setup(t,true);
  service.configure(true);
  const pending=service.check(true);
  service.configure(false);
  assert.equal((await pending).state,'idle');
  assert.deepEqual(feeds,[]);
});
test('native distribution uses the packaged release feed and never forces a restart',async t=>{
  const {service,feeds,updater}=setup(t,true);
  await service.check();
  assert.deepEqual(feeds,[{serverType:'json',url:'https://github.com/watsonryan/Bindy/releases/download/v0.8.0-beta.1/Bindy-mac-arm64.json'}]);
  assert.equal(service.status().state,'downloading');
  updater.emit('update-downloaded');
  assert.equal(service.status().state,'ready');
  await service.check();
  assert.equal(feeds.length,1);
  const feed=manifest('0.8.0-beta.1','arm64',1234,'0'.repeat(64));
  assert.equal(feed.currentRelease,feed.releases[0].version);
  assert.equal(feed.releases[0].updateTo.size,1234);
  assert.equal(feed.releases[0].updateTo.url,'https://github.com/watsonryan/Bindy/releases/download/v0.8.0-beta.1/Bindy-0.8.0-beta.1-mac-arm64.zip');
});
