'use strict';
// Measure the main process work for a repeated chat refresh. No model
// connection, renderer or intermediary disk cache is involved.
const path=require('node:path');
const assert=require('node:assert/strict');
const {createReplyFiles}=require('../src/reply-files.cjs');
const target=path.resolve(process.argv[2]||'docs/assets/sessions.png');
async function timed(version) {
  const files=createReplyFiles(path.dirname(target),()=>true);
  files.index('![Plot]('+path.basename(target)+')');
  const id=files.refs()[0]?.[1];
  const start=performance.now();
  const result=await files.request({id,action:'preview',version});
  const ms=performance.now()-start;
  assert(version?result?.unchanged:result?.src?.startsWith('data:image/'));
  return {version:result.version,bytes:Buffer.byteLength(JSON.stringify(result)),ms};
}
async function run() {
  const original=await timed();
  const raw=[],reused=[];
  for (let i=0;i<21;i++) {
    raw.push((await timed()).ms);
    reused.push((await timed(original.version)).ms);
  }
  const median=values=>values.sort((a,b)=>a-b)[10].toFixed(3);
  console.log('Full transfer',median(raw),'ms',original.bytes,'bytes');
  console.log('Revalidated unchanged figure',median(reused),'ms',(await timed(original.version)).bytes,'bytes');
}
run().catch(err=>{console.error(err.message);process.exitCode=1;});
