'use strict';
const fs=require('node:fs/promises');
const os=require('node:os');
const path=require('node:path');
const runFile=require('node:util').promisify(require('node:child_process').execFile);

// Start the system picker only on an explicit action. No permanent file or
// clipboard is used as the handoff between the picker and Bindy.
async function captureScreenshot({platform=process.platform,run=runFile}={}) {
  if (platform!=='darwin') return {error:'Paste a screenshot or attach an image file.'};
  const failed={error:'Couldn’t capture. Check Screen Recording access in System Settings or paste a screenshot.'};
  let dir;
  try {
    dir=await fs.mkdtemp(path.join(os.tmpdir(),'bindy-capture-'));
    const file=path.join(dir,'selection.png');
    try {
      await run('/usr/sbin/screencapture',['-i','-x','-t','png',file],{timeout:120000,maxBuffer:8192});
    } catch (err) {
      if (err.code===1 && !err.stderr?.trim()) return {cancelled:true};
      return failed;
    }
    const stat=await fs.lstat(file).catch(err=>{if (err.code!=='ENOENT') throw err;});
    if (!stat) return {cancelled:true};
    if (!stat.isFile() || !stat.size) return failed;
    if (stat.size>8*1024*1024) return {error:'That image exceeds 8 MiB. Capture a smaller region.'};
    return {sources:[{png:await fs.readFile(file)}]};
  } catch { return failed; }
  finally {
    if (dir) await fs.rm(dir,{recursive:true,force:true,maxRetries:3}).catch(()=>{});
  }
}

// Run the read-only accessibility lookup before focusing any Bindy window.
// Return only the focused selection. Never request the field's entire value.
function readSelection(pid) {
  ObjC.import('ApplicationServices');
  if (!$.AXIsProcessTrusted()) return {error:'access'};
  function get(node,key) {
    const value=Ref();
    return $.AXUIElementCopyAttributeValue(node,$(key),value)===0?value[0]:null;
  }
  function string(node,key) {
    const ref=get(node,key);
    if (!ref) return '';
    const value=ObjC.unwrap(ObjC.castRefToObject(ref));
    return typeof value==='string'?value:'';
  }
  // A scoped request must stay inside its target even if focus changes.
  const root=pid===undefined?$.AXUIElementCreateSystemWide():$.AXUIElementCreateApplication(pid);
  const focus=get(root,'AXFocusedUIElement');
  if (!focus) return {error:'empty'};
  if (string(focus,'AXSubrole')==='AXSecureTextField') return {error:'secure'};
  const text=string(focus,'AXSelectedText');
  return text.length>8192?{error:'length'}:{text};
}

async function selectedText({platform=process.platform,run=runFile,pid}={}) {
  const manual={error:'Select text in the original app and try again, or paste it here.'};
  if (platform!=='darwin') return manual;
  if (pid!==undefined && (!Number.isInteger(pid) || pid<=0 || pid>2147483647)) return manual;
  try {
    const script='JSON.stringify(('+readSelection.toString()+')('+(pid??'')+'))';
    const {stdout}=await run('/usr/bin/osascript',['-l','JavaScript','-e',script],
      {encoding:'utf8',timeout:2500,maxBuffer:65536});
    const {text,error}=JSON.parse(stdout);
    if (error==='access') return {error:'To read selected text, allow Accessibility in System Settings → Privacy & Security, or paste it here.'};
    if (error==='secure') return {error:'Bindy skips selections in secure fields.'};
    if (error==='length' || text?.length>8192) return {error:'Select up to 8,192 characters or attach a text file.'};
    if (typeof text==='string' && text.trim() && text.isWellFormed() &&
        !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) return {text};
  } catch { /* Some apps do not expose selections to accessibility clients. */ }
  return manual;
}
module.exports={captureScreenshot,selectedText};
