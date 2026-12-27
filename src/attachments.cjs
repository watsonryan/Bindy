'use strict';
// Only the main process sees file paths. The renderer can request the exact
// ordered list of reviewed IDs or submit a flattened image for a new ID.
const { randomUUID } = require('node:crypto');
const { constants, promises:fs } = require('node:fs');
const path = require('node:path');
const { types } = require('node:util');

const maxFiles = 5, maxImages = 8*1024*1024, maxText = 64*1024;
const pngStart = Buffer.from('89504e470d0a1a0a0000000d49484452','hex');
const pngEnd = Buffer.from('0000000049454e44ae426082','hex');
const imageError = 'Choose a PNG or JPEG image up to 24 megapixels.';
const imageBudget = 'Keep all images together under 8 MiB.';
const changed = 'Attachments changed. Review your selection before sending.';
const blocked = 'Keep credentials and private keys out of attachments.';
class AttachmentError extends Error {}
const reject = message=>{ throw new AttachmentError(message); };

function imageType(bytes) {
  if (bytes.subarray(0,pngStart.length).equals(pngStart)) return 'png';
  if (bytes[0]===255 && bytes[1]===216 && bytes[2]===255) return 'jpeg';
}

// Inspect dimensions before the preview reaches Chromium. JPEG metadata
// segments vary in size; skip them until the start-of-frame marker.
function dimensions(type,bytes) {
  if (type==='png') {
    if (bytes.length>=45 && bytes.subarray(-12).equals(pngEnd))
      return [bytes.readUInt32BE(16),bytes.readUInt32BE(20)];
  } else if (bytes.at(-2)===255 && bytes.at(-1)===217) {
    let offset = 2;
    while (offset+4<=bytes.length && bytes[offset++]===255) {
      while (bytes[offset]===255) offset++;
      if (offset+3>bytes.length) break;
      const marker = bytes[offset++];
      const length = bytes.readUInt16BE(offset);
      if (length<2 || offset+length>bytes.length || marker===0xda) break;
      if ([0xc0,0xc1,0xc2].includes(marker) && length>=8)
        return [bytes.readUInt16BE(offset+5),bytes.readUInt16BE(offset+3)];
      offset += length;
    }
  }
  reject(imageError);
}

function image(name,bytes,type,budget) {
  if (bytes.length>budget.images) reject(imageBudget);
  const [w,h] = dimensions(type,bytes);
  if (!w || !h || w*h>24_000_000 || Math.max(w,h)>16384) reject(imageError);
  const preview = 'data:image/'+type+';base64,'+bytes.toString('base64');
  return {row:{id:randomUUID(),name,kind:'image',size:bytes.length,preview},
    input:{type:'image',url:preview}};
}

function checkPath(file) {
  if (typeof file!=='string' || !path.isAbsolute(file) || !file.isWellFormed() ||
      file.length>4096 || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(file))
    reject('Select a local file with a readable name.');
  if (/(?:^|\/)(?:\.ssh|\.aws|\.gnupg)(?:\/|$)/i.test(file) ||
      /^(?:\.env(?:\..*)?|\.npmrc|\.netrc|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|auth\.json|credentials(?:\.json)?|.*\.(?:pem|key|pfx|p12|kdbx))$/i.test(path.basename(file)))
    reject(blocked);
}

async function fileItem(file,budget,info) {
  checkPath(file);
  info ??= await fs.lstat(file);
  if (!info.isFile()) reject('Choose a regular file. Folders and links are unsupported.');
  checkPath(await fs.realpath(file));
  const {size} = info;
  const name = path.basename(file);
  const picture = /\.(?:png|jpe?g)$/i.test(name);
  const asPath = ()=>({row:{id:randomUUID(),name,kind:'path',size},
    input:{type:'text',text:'Local path only. Contents are not attached.\n'+JSON.stringify(file)}});
  if (picture && size>budget.images) reject(imageBudget);
  if (!picture && size>budget.text) return asPath();

  // Pin the reviewed file. Never follow a swapped symlink, block on a
  // pipe, or read more than the explicitly budgeted size if the file grows.
  const handle = await fs.open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try {
    const current = await handle.stat();
    if (!current.isFile() || current.ino!==info.ino || current.dev!==info.dev || current.size!==size)
      reject('The file changed. Select it again.');
    const bytes = Buffer.alloc(size);
    let offset = 0;
    while (offset<size) {
      const {bytesRead} = await handle.read(bytes,offset,size-offset,offset);
      if (!bytesRead) reject('The file changed. Select it again.');
      offset += bytesRead;
    }
    const type = imageType(bytes);
    if (type) return image(name,bytes,type,budget);
    if (picture) reject(imageError);
    let body;
    try { body = new TextDecoder('utf-8',{fatal:true}).decode(bytes); }
    catch { return asPath(); }
    if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(body)) return asPath();
    if (/-----BEGIN [^\r\n]{0,32}PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{16,}/i.test(body)) reject(blocked);
    // A source file can contain Markdown fences of its own.
    let width = 3;
    for (const match of body.matchAll(/`{3,}/g)) width = Math.max(width,match[0].length+1);
    const fence = '`'.repeat(width);
    const text = ['Attached file '+JSON.stringify(name),fence,body,fence].join('\n');
    return {row:{id:randomUUID(),name,kind:'text',size},input:{type:'text',text}};
  } finally { await handle.close(); }
}

async function prepare(source,budget) {
  if (!source || Object.keys(source).length!==1) reject('Select a file or paste a screenshot.');
  if (Object.hasOwn(source,'path')) return fileItem(source.path,budget);
  if (!types.isUint8Array(source.png)) reject(imageError);
  if (source.png.byteLength>budget.images) reject(imageBudget);
  const bytes = Buffer.from(source.png);
  if (imageType(bytes)!=='png') reject(imageError);
  return image('Screenshot.png',bytes,'png',budget);
}

function createAttachments({imagesOnly=false}={}) {
  let items = [], pending;
  const saved=new Map();
  function snapshot() { return items.map(item=>({...item.row})); }
  async function add(sources) {
    if (pending) reject('Finish adding the current files first.');
    if (!Array.isArray(sources) || !sources.length || items.length+sources.length>maxFiles)
      reject('Choose up to 5 attachments per message.');
    const operation = pending = Symbol();
    const next = items.slice();
    const budget = {images:maxImages,text:maxText};
    function count({row}) {
      if (row.kind==='image') budget.images -= row.size;
      if (row.kind==='text') budget.text -= row.size;
    }
    next.forEach(count);
    try {
      for (const source of sources) {
        if (imagesOnly && source?.path && !/\.(?:png|jpe?g)$/i.test(source.path)) reject(imageError);
        const item = await prepare(source,budget);
        if (imagesOnly && item.row.kind!=='image') reject(imageError);
        if (operation!==pending) reject(changed);
        count(item);
        next.push(item);
      }
      items = next;
      return snapshot();
    } catch (error) {
      if (error instanceof AttachmentError) throw error;
      reject('Couldn’t read that file. Check its location and permissions.');
    } finally {
      if (pending===operation) pending = undefined;
    }
  }
  function remove(id) {
    pending = undefined;
    items = items.filter(item=>item.row.id!==id);
    return snapshot();
  }
  function replaceImage(id,png) {
    const index=items.findIndex(item=>item.row.id===id && item.row.kind==='image');
    if (pending || index<0) reject(changed);
    const budget={images:maxImages};
    for (const [i,item] of items.entries()) if (i!==index && item.row.kind==='image') budget.images-=item.row.size;
    if (!types.isUint8Array(png) || png.byteLength>budget.images) reject(imageBudget);
    const bytes=Buffer.from(png);
    if (imageType(bytes)!=='png') reject(imageError);
    // Replace, rather than append, so redaction cannot leave an original in
    // the outgoing attachment list. A stale send using the old ID fails.
    items[index]=image('Marked screenshot.png',bytes,'png',budget);
    return snapshot();
  }
  function inputs(ids) {
    if (pending || !Array.isArray(ids) || ids.length!==items.length || items.some((item,i)=>item.row.id!==ids[i]))
      reject(changed);
    return items.map(({input})=>input.type==='text' ? {...input,text_elements:[]} : {...input});
  }
  function clear() { pending=undefined; items=[]; }
  function save(identity,text,ids) {
    if (!identity || typeof text!=='string' || text.length>8192 || (!text.trim() && !items.length))
      reject('Choose a session and add a message or file to save.');
    inputs(ids);
    if (saved.has(identity)) reject('This session already has a saved draft. Open it first.');
    if (saved.size>=8) reject('Eight drafts are saved. Send or discard one before saving another.');
    saved.set(identity,{text,items});
    clear();
  }
  function restore(identity) {
    const previous=saved.get(identity);
    if (!previous || pending || items.length) reject('Finish the current draft first.');
    items=previous.items;
    saved.delete(identity);
    return {text:previous.text,files:snapshot()};
  }
  return {add,snapshot,remove,replaceImage,inputs,clear,save,restore,
    hasDraft:identity=>saved.has(identity),dispose(){ clear();saved.clear(); }};
}

// Reuse the size, image format and open-file checks for an inline figure.
// Preserve the inode from the project containment check across the open.
async function imagePreview(file,info) {
  const {row}=await fileItem(file,{images:maxImages,text:0},info);
  if (row.kind!=='image') reject(imageError);
  return row.preview;
}

module.exports = { createAttachments, checkPath, imagePreview };
