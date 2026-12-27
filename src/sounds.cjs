'use strict';
const {execFile}=require('node:child_process');
const path=require('node:path');
const kinds=['done','question','approval','failed'];
function play(kind,volume,{exec=execFile,platform=process.platform}={}){
  if(!kinds.includes(kind) || !Number.isInteger(volume) || volume<1 || volume>100) return Promise.resolve(false);
  const file=path.join(__dirname,'tones',kind+'.wav');
  const cmd=platform==='darwin'?['/usr/bin/afplay',['-v',String(volume/100),file]]:
    platform==='linux'?['/usr/bin/paplay',['--volume='+Math.round(volume*655.36),file]]:null;
  if (!cmd) return Promise.resolve(false);
  return new Promise(resolve=>{
    try {exec(...cmd,{timeout:2500},err=>resolve(!err));} catch { resolve(false); }
  });
}
module.exports={play};
