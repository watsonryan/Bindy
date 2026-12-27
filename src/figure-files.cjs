'use strict';
const fs=require('node:fs/promises');
const path=require('node:path');
const {createHash}=require('node:crypto');
const {checkPath,imagePreview}=require('./attachments.cjs');

// The caller supplies the verified chat folder. A Markdown destination is
// untrusted even when it came directly from a local agent.
async function resolveFile(cwd,target,preview,previous) {
  checkPath(cwd);
  if (typeof target!=='string' || target.length>4096) throw Error();
  const name=decodeURIComponent(target);
  if (/^(?:[a-z][\w+.-]*:|\/\/)/i.test(name) || name.includes('\\') ||
      name.split('/').includes('..') || !/\.(?:png|jpe?g|pdf|zip)$/i.test(name) ||
      (preview && !/\.(?:png|jpe?g)$/i.test(name))) throw Error();
  const base=path.resolve(cwd);
  const relative=path.relative(base,path.resolve(base,name));
  if (base==='/' || !relative || relative.split('/').some(part=>part.startsWith('.'))) throw Error();
  // macOS can supply a folder under /var or /tmp. Resolve that trusted
  // prefix once, then refuse any link underneath it, including parent links.
  const root=await fs.realpath(base);
  if (root==='/' || !(await fs.lstat(base)).isDirectory()) throw Error();
  const file=path.join(root,relative);
  checkPath(file);
  const info=await fs.lstat(file);
  if (!info.isFile() || info.nlink!==1 || await fs.realpath(file)!==file) throw Error();
  if (!preview) return file;
  // A dashboard refresh issues new file IDs. Recheck scope and identity
  // every time, then avoid retransferring unchanged full-resolution data.
  const version=createHash('sha256').update(JSON.stringify([file,info.dev,info.ino,
    info.size,info.mtimeMs,info.ctimeMs])).digest('base64url');
  if (previous===version) return {unchanged:true};
  return {version,src:await imagePreview(file,info)};
}

// Keep OS errors, private parent paths and raw input out of the renderer.
async function figurePreview(cwd,target,previous) {
  try { return await resolveFile(cwd,target,true,previous); }
  catch { throw Error('No preview available for this project image.'); }
}
async function readFigure(cwd,target) {return (await figurePreview(cwd,target)).src;}
async function revealPath(cwd,target) {
  try { return await resolveFile(cwd,target,false); }
  catch { throw Error('This project file is unavailable.'); }
}
module.exports={readFigure,revealPath,figurePreview};
