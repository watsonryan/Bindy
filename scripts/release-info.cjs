'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {execFileSync}=require('node:child_process');
const {isDeepStrictEqual}=require('node:util');
const {feedName,manifest}=require('../src/updates.cjs');

const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const feedPath=(dist,sha,arch)=>path.join(dist,'updates',sha,feedName(arch));

function packageInfo(zip) {
  const file='Bindy.app/Contents/Resources/app/package.json';
  return JSON.parse(execFileSync('/usr/bin/unzip',['-p',zip,file],{encoding:'utf8'}));
}

// Read the actual packaged flag. A missing feed must never silently downgrade
// a notarized build, and a leftover feed cannot upgrade an ad-hoc one.
function releaseInfo(dist,version,arch,readPackage=packageInfo) {
  const archive='Bindy-'+version+'-mac-'+arch+'.zip';
  const file=path.join(dist,archive);
  const sha=digest(fs.readFileSync(file));
  if (fs.readFileSync(file+'.sha256','utf8').trim()!==sha+'  '+archive)
    throw Error('Release archive checksum mismatch.');
  const pkg=readPackage(file);
  if (pkg.version!==version || typeof pkg.bindyNativeUpdates!=='boolean')
    throw Error('Invalid packaged version or native update marker.');
  const feed=feedPath(dist,sha,arch);
  if (!pkg.bindyNativeUpdates) {
    if (fs.existsSync(feed)) throw Error('Unexpected update feed for a build without native updates.');
    return {archive,file,sha};
  }
  const bytes=fs.readFileSync(feed);
  const metadata=JSON.parse(bytes);
  const expected=manifest(version,arch,fs.statSync(file).size,sha);
  const published=metadata?.releases?.[0]?.updateTo?.pub_date;
  if (typeof published!=='string' || !Number.isFinite(Date.parse(published)) ||
      new Date(published).toISOString()!==published) throw Error('Invalid update publication date.');
  expected.releases[0].updateTo.pub_date=published;
  if (!isDeepStrictEqual(metadata,expected)) throw Error('Update feed does not match the release archive.');
  return {archive,file,sha,feed,feedSha:digest(bytes)};
}
module.exports={feedPath,releaseInfo};
