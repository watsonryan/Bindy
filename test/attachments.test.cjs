'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { createAttachments } = require('../src/attachments.cjs');
test('Quick ask accepts only images and refuses mixed batches atomically',async t=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-quick-img-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const file=path.join(dir,'readme.txt');
  fs.writeFileSync(file,'do not turn this into a path');
  const draft=createAttachments({imagesOnly:true});
  const fixture=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
  await assert.rejects(draft.add([{png:fixture},{path:file}]),/PNG or JPEG/);
  assert.deepEqual(draft.snapshot(),[]);
  assert.equal((await draft.add([{png:fixture}]))[0].kind,'image');
});
const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bindy-attachments-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  function file(name,data) {
    const target = path.join(dir,name);
    fs.writeFileSync(target,data);
    return {path:target};
  }
  return {dir,file,draft:createAttachments()};
}

test('pasted screenshots and selected files retain their reviewed contents and order',async t=>{
  const {dir,file,draft} = fixture(t);
  const note = file('error "one".log','café\n```\nstack trace');
  const pasted = Uint8Array.from(png);
  const rows = await draft.add([{png:pasted},note,file('capture.PNG',png)]);
  assert.deepEqual(rows.map(row=>row.kind),['image','text','image']);
  assert.equal(rows[0].preview,'data:image/png;base64,'+png.toString('base64'));
  assert.equal(rows[2].preview,rows[0].preview);
  assert.equal(rows[2].name,'capture.PNG');
  assert.equal(rows[0].size,png.length);
  assert(!JSON.stringify(rows).includes(dir));
  assert(!JSON.stringify(rows).includes('stack trace'));
  const ids = rows.map(row=>row.id);
  assert.equal(new Set(ids).size,3);
  const url = rows[0].preview;
  pasted.fill(0);
  rows[0].preview = 'another image';
  fs.writeFileSync(note.path,'new contents');
  const inputs = draft.inputs(ids);
  assert.deepEqual(inputs[0],{type:'image',url});
  assert.deepEqual(inputs[2],inputs[0]);
  assert.equal(inputs[1].type,'text');
  assert.deepEqual(inputs[1].text_elements,[]);
  assert(inputs[1].text.includes(JSON.stringify('error "one".log')));
  assert(inputs[1].text.includes('café\n```\nstack trace'));
  assert(!inputs[1].text.includes(dir));
  inputs[0].url = 'changed';
  assert.equal(draft.inputs(ids)[0].url,url);
  assert.equal(draft.snapshot()[0].preview,url);
});

test('binary files and text over the shared budget are labelled local path references',async t=>{
  const {file,draft} = fixture(t);
  const sources = [file('one.txt','a'.repeat(65536)),file('two.txt','hidden body'),
    file('dump.bin',Buffer.from([0,1,2])),file('huge.log','b'.repeat(65537)),
    file('bad-utf8',Buffer.from([0xff,0xf1]))];
  const rows = await draft.add(sources);
  assert.deepEqual(rows.map(row=>row.kind),['text','path','path','path','path']);
  const inputs = draft.inputs(rows.map(row=>row.id));
  for (let i=1;i<inputs.length;i++) {
    assert.equal(inputs[i].type,'text');
    assert.match(inputs[i].text,/local path/i);
    assert(inputs[i].text.includes(JSON.stringify(sources[i].path)));
    assert(!inputs[i].text.includes('hidden body'));
    assert(inputs[i].text.length<1024);
  }
  await assert.rejects(draft.add([{png}]),/5/);
  assert.deepEqual(draft.snapshot(),rows);
});

test('only the exact current selection can be sent and clearing cancels pending additions',async t=>{
  const {file,draft} = fixture(t);
  const note = file('example.md','test');
  const rows = await draft.add([note,{png}]);
  const [a,b] = rows.map(row=>row.id);
  for (const ids of [[a],[b,a],[a,a],[a,b,b],null,{},['a','b'],[a,{id:b}]])
    assert.throws(()=>draft.inputs(ids));
  assert.deepEqual(draft.remove(a),[rows[1]]);
  assert.throws(()=>draft.inputs([a,b]));
  const pending = draft.add([note]);
  await assert.rejects(draft.add([{png}]));
  draft.clear();
  await assert.rejects(pending);
  assert.deepEqual(draft.snapshot(),[]);
  assert.throws(()=>draft.inputs([b]));
  assert.deepEqual(draft.inputs([]),[]);
});

test('unsafe, secret and unreadable files fail the whole batch without exposing paths or text',async t=>{
  const {dir,file,draft} = fixture(t);
  const valid = file('safe.txt','visible');
  const link = path.join(dir,'linked');
  fs.symlinkSync(valid.path,link);
  const rows = await draft.add([valid]);
  for (const source of [{path:dir},{path:link},{path:path.join(dir,'missing')},{path:'relative'},
      {path:'/dev/null'},file('.env.production','secret-data'),file('server.pem','secret-data'),
      file('id_ed25519','secret-data'),file('auth.json','secret-data'),
      file('plain.log','-----BEGIN PRIVATE KEY-----\nsecret-data'),
      {path:valid.path,png},{png:'secret-data'},null]) {
    await assert.rejects(draft.add([valid,source]),error=>error instanceof Error &&
      !error.message.includes(dir) && !error.message.includes('secret-data'));
    assert.deepEqual(draft.snapshot(),rows);
  }
});

test('screenshots reject invalid bytes, oversized dimensions and files over the image budget',async t=>{
  const {file,draft} = fixture(t);
  const giant = Buffer.from(png);
  giant.writeUInt32BE(6000,16);
  giant.writeUInt32BE(5000,20);
  const rows = await draft.add([{png}]);
  for (const source of [{png:giant},{png:png.subarray(0,16)},{png:new Uint8Array(0)},
      file('wrong.png','some text'),file('empty.jpg','')]) {
    await assert.rejects(draft.add([source]));
    assert.deepEqual(draft.snapshot(),rows);
  }
  const large = file('large.png',png);
  fs.truncateSync(large.path,8*1024*1024);
  await assert.rejects(draft.add([large]),/8 MiB/);
  await assert.rejects(draft.add([{png:new Uint8Array(8*1024*1024)}]),/8 MiB/);
  assert.deepEqual(draft.snapshot(),rows);
});

test('file JPEGs are inline images and oversized frames after metadata are rejected',async t=>{
  const {file,draft} = fixture(t);
  // Single grayscale pixel with JFIF metadata, quantization and Huffman tables.
  const jpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000'+
    'ffdb004300'+'01'.repeat(64)+'ffc0000b080001000101011100'+
    'ffc400140001'+'00'.repeat(16)+'ffc400141001'+'00'.repeat(16)+
    'ffda0008010100003f003fffd9','hex');
  const rows = await draft.add([file('image.jpeg',jpeg)]);
  const url='data:image/jpeg;base64,'+jpeg.toString('base64');
  assert.equal(rows[0].preview,url);
  assert.deepEqual(draft.inputs([rows[0].id]),[{type:'image',url}]);
  const frame = jpeg.indexOf(Buffer.from('ffc0','hex'));
  jpeg.writeUInt16BE(6500,frame+5);
  jpeg.writeUInt16BE(4000,frame+7);
  await assert.rejects(draft.add([file('giant.jpg',jpeg)]),/megapixels/);
  assert.deepEqual(draft.snapshot(),rows);
});

test('cancelled file reads cannot resurrect a selection or unlock the next batch',async t=>{
  const {file,draft} = fixture(t);
  const abandoned = draft.add([file('old.log','old')]);
  assert.throws(()=>draft.inputs([]));
  draft.clear();
  const accepted = draft.add([file('new.log','new')]);
  await assert.rejects(abandoned);
  const rows = await accepted;
  assert.deepEqual(draft.snapshot().map(item=>item.name),['new.log']);
  assert.deepEqual(draft.remove(rows[0].id),[]);
});
