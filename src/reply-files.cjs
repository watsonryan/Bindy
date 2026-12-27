'use strict';
const {randomUUID}=require('node:crypto');
const {localReferences}=require('../ui/markdown.js');
const {figurePreview,revealPath}=require('./figure-files.cjs');

// Only index agent output. The renderer can request an assigned ID, never
// supply a folder or file path. Parsing a message does no filesystem I/O.
function createReplyFiles(cwd,valid) {
  const ids=new Map(),targets=new Map();
  function index(text) {
    for (const {target,image} of localReferences(text)) {
      if (!ids.has(target)) {
        if (ids.size>=64) continue;
        const id=randomUUID();
        ids.set(target,id);
        targets.set(id,{target,image});
      } else if (image) targets.get(ids.get(target)).image=true;
    }
  }
  async function request(request,reveal) {
    const {id,action}=request||{};
    const file=targets.get(id);
    if (!file || !valid()) return;
    try {
      if (action==='preview' && file.image) {
        const result=await figurePreview(cwd,file.target,request.version);
        if (valid()) return result;
      } else if (action==='reveal') {
        const path=await revealPath(cwd,file.target);
        if (valid()) {reveal(path);return {ok:true};}
      }
    } catch { /* Unavailable paths stay inert. Never return native errors. */ }
  }
  return {index,refs:()=>[...ids],request};
}
module.exports={createReplyFiles};
