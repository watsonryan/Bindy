'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {captureScreenshot,selectedText}=require('../src/capture.cjs');
const {createAttachments}=require('../src/attachments.cjs');
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');

test('interactive capture uses a private, ephemeral file and leaves the clipboard alone',async()=>{
  let target;
  const result=await captureScreenshot({platform:'darwin',run:async (file,args)=>{
    assert.equal(file,'/usr/sbin/screencapture');
    assert(args.includes('-i'));
    assert(!args.includes('-c'));
    target=args.at(-1);
    assert.equal(fs.statSync(path.dirname(target)).mode & 0o077,0);
    fs.writeFileSync(target,png);
  }});
  assert.deepEqual(result,{sources:[{png}]});
  assert(!fs.existsSync(path.dirname(target)));
});
test('cancelled, failed and oversized captures leave no file, path or sensitive error text',async()=>{
  for(const type of ['cancel','error','large']) {
    let target;
    const result=await captureScreenshot({platform:'darwin',run:async(file,args)=>{
      target=args.at(-1);
      if (type==='cancel') throw Object.assign(Error('cancel'),{code:1,stderr:''});
      fs.writeFileSync(target,png);
      if (type==='error') throw Error('private screen');
      fs.truncateSync(target,8*1024*1024+1);
    }});
    if (type==='cancel') assert(result.cancelled);
    else assert(result.error);
    assert.doesNotMatch(JSON.stringify(result),/private screen|bindy-capture/);
    assert(!fs.existsSync(path.dirname(target)));
  }
});
test('selection is exact text and failures suggest manual paste without reading the clipboard',async()=>{
  const sample='  hello\n$(literal)\t';
  const ok=await selectedText({platform:'darwin',run:async (file,args)=>{
    assert.equal(file,'/usr/bin/osascript');
    assert.doesNotMatch(args.join(' '),/pasteboard|clipboard|keystroke/i);
    assert.match(args.join(' '),/AXSelectedText/);
    return {stdout:JSON.stringify({text:sample})+'\n'};
  }});
  assert.deepEqual(ok,{text:sample});
  for(const data of [{error:'access'},{error:'secure'},{text:''},{text:'x'.repeat(8193)},{text:'x\x00y'}]){
    const result=await selectedText({platform:'darwin',run:async()=>({stdout:JSON.stringify(data)})});
    assert(result.error && !result.text);
  }
  for(const fn of [captureScreenshot,selectedText]) {
    let called=false;
    assert((await fn({platform:'linux',run:()=>{called=true;}})).error);
    assert(!called);
  }
});
test('a process-scoped selection never falls back to the foreground app',async()=>{
  // Run the generated script against an AX bridge with distinct focus roots.
  const ObjC={import(){},unwrap:v=>v,castRefToObject:v=>v};
  const $=Object.assign(key=>key,{
    AXIsProcessTrusted:()=>true,
    AXUIElementCreateSystemWide:()=>({AXFocusedUIElement:{AXSelectedText:'unrelated'}}),
    AXUIElementCreateApplication:pid=>pid===123?{AXFocusedUIElement:{AXSelectedText:'fixture'}}:{},
    AXUIElementCopyAttributeValue:(node,key,out)=>{
      if (!(key in node)) return -1;
      out[0]=node[key];
      return 0;
    }
  });
  const run=async(_,args)=>({stdout:vm.runInNewContext(args.at(-1),{ObjC,$,Ref:()=>[]})});
  const read=pid=>selectedText({platform:'darwin',pid,run});
  assert.deepEqual(await read(123),{text:'fixture'});
  for (const pid of [0,null,1.5,456,'123',-1,2**31]) assert((await read(pid)).error);
  assert.deepEqual(await read(undefined),{text:'unrelated'});
  $.AXIsProcessTrusted=()=>false;
  assert.match((await read(123)).error,/Accessibility/);
});
test('applying markup retires the original ID and sends only the replacement data',async()=>{
  const draft=createAttachments();
  const [first,second]=await draft.add([{png},{png}]);
  assert.throws(()=>draft.replaceImage(first.id,new Uint8Array()));
  assert.deepEqual(draft.snapshot(),[first,second]);
  const changed=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/a8kAAAAASUVORK5CYII=','base64');
  const [marked,other]=draft.replaceImage(first.id,changed);
  assert.equal(other.id,second.id);
  assert.notEqual(first.id,marked.id);
  assert.throws(()=>draft.inputs([first.id,other.id]));
  assert.throws(()=>draft.replaceImage(first.id,png));
  const items=draft.inputs([marked.id,other.id]);
  assert.equal(items[0].url,'data:image/png;base64,'+changed.toString('base64'));
  assert.equal(items[1].url,second.preview);
});
test('saved attachment drafts restore only to their own identity and never overwrite another draft',async()=>{
  const draft=createAttachments();
  const [file]=await draft.add([{png}]);
  draft.save('A','First',[file.id]);
  assert(draft.hasDraft('A'));
  assert.deepEqual(draft.snapshot(),[]);
  assert.throws(()=>draft.save('A','Second',[]));
  assert.throws(()=>draft.restore('B'));
  const [next]=await draft.add([{png}]);
  assert.throws(()=>draft.restore('A'));
  assert.equal(draft.inputs([next.id]).length,1);
  draft.save('B','Second',[next.id]);
  draft.clear();
  assert.deepEqual(draft.restore('A'),{text:'First',files:[file]});
  assert(!draft.hasDraft('A'));
  assert.throws(()=>draft.inputs([next.id]));
  draft.clear();
  assert.deepEqual(draft.restore('B'),{text:'Second',files:[next]});
  draft.save('B','Text',[next.id]);
  draft.dispose();
  assert(!draft.hasDraft('B'));
});
