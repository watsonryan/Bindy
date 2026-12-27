'use strict';
// Capture just the prior app PID at the user's review shortcut. On Escape,
// never pull focus back if they already switched to another application.
const {execFile}=require('node:child_process');
function call(script,run) {
  return new Promise(resolve=>run('/usr/bin/osascript',['-l','JavaScript','-e',
    'ObjC.import("AppKit");const front=$.NSWorkspace.sharedWorkspace.frontmostApplication;'+script],
    {timeout:700,maxBuffer:256},(error,output)=>resolve(error?null:output?.trim())));
}
async function previousApp(run=execFile) {
  if (process.platform!=='darwin') return;
  const id=Number(await call('front.processIdentifier',run));
  if (!Number.isSafeInteger(id) || id<2 || id===process.pid) return;
  return ()=>call('if(front.processIdentifier==='+process.pid+'){'+
    '$.NSRunningApplication.runningApplicationWithProcessIdentifier('+id+').activateWithOptions(2);}',run);
}
module.exports={previousApp};
