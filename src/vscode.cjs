'use strict';
const fs = require('node:fs');
const path = require('node:path');
const net = require('node:net');
const {stateDir} = require('./pipe.cjs');

function select(target,tty) {
  const pid=/^code:([1-9]\d{0,7})$/.exec(target)?.[1];
  if(!pid || !/^\/dev\/ttys\d+$/.test(tty)) return false;
  const dir=stateDir(), file=path.join(dir,'code-'+pid+'.sock');
  try {
    const folder=fs.lstatSync(dir), socket=fs.lstatSync(file);
    if(!folder.isDirectory() || !socket.isSocket() ||
        [folder,socket].some(s=>s.uid!==process.getuid() || (s.mode&0o077))) return false;
  } catch { return false; }
  return new Promise(resolve=>{
    const socket=net.createConnection(file);
    let answer='';
    socket.setEncoding('utf8');
    socket.setTimeout(1800,()=>socket.destroy());
    socket.on('error',()=>resolve(false));
    socket.on('connect',()=>socket.end(tty));
    socket.on('data',data=>{
      answer+=data;
      if(answer.length>16) socket.destroy();
    });
    socket.on('end',()=>resolve(answer==='shown'));
    socket.on('close',()=>resolve(false));
  });
}
module.exports={select};
