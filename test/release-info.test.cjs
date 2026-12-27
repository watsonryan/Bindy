'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {feedPath,releaseInfo}=require('../scripts/release-info.cjs');
const {manifest}=require('../src/updates.cjs');

const version='1.0.0-beta.2',arch='arm64';
const hash=data=>createHash('sha256').update(data).digest('hex');
function fixture(t) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-release-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const name='Bindy-'+version+'-mac-arm64.zip',file=path.join(dir,name);
  const pkg={version,bindyNativeUpdates:true};
  // Synthetic archive bytes with an injected package reader. No macOS tools.
  function stage(data) {
    fs.writeFileSync(file,data);
    fs.writeFileSync(file+'.sha256',hash(data)+'  '+name+'\n');
    return feedPath(dir,hash(data),arch);
  }
  const data='synthetic signed release',feed=stage(data);
  const meta=manifest(version,arch,data.length,hash(data));
  fs.mkdirSync(path.dirname(feed),{recursive:true});
  const write=()=>fs.writeFileSync(feed,JSON.stringify(meta));
  const inspect=()=>releaseInfo(dir,version,arch,()=>pkg);
  return {pkg,stage,file,feed,meta,write,inspect};
}

test('native updates require the feed for the current ZIP, even after rebuilding the same version',t=>{
  const {pkg,stage,feed,meta,write,inspect}=fixture(t);
  assert.throws(inspect,/ENOENT/);
  write();
  const release=inspect();
  assert.equal(release.feed,feed);
  assert.equal(release.feedSha,hash(JSON.stringify(meta)));
  pkg.bindyNativeUpdates=false;
  assert.throws(inspect,/Unexpected update feed/);
  stage('different ad-hoc release');
  assert.equal(inspect().feed,undefined);
  pkg.bindyNativeUpdates=true;
  assert.throws(inspect,/ENOENT/);
});

test('release checks reject malformed metadata, a missing update marker and changed bytes',t=>{
  const {pkg,file,meta,write,inspect}=fixture(t);
  const row=meta.releases[0].updateTo;
  for (const [key,value] of Object.entries({size:1,sha256:'abc',url:row.url.replace('arm64','x64'),
    version:'1.0.0',pub_date:'never'})) {
    const original=row[key];
    row[key]=value;
    write();
    assert.throws(inspect,/Update feed|publication date/);
    row[key]=original;
  }
  write();
  delete pkg.bindyNativeUpdates;
  assert.throws(inspect,/marker/);
  fs.appendFileSync(file,'changed');
  assert.throws(inspect,/checksum/);
});
