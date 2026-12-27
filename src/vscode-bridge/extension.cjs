'use strict';
// Optional local VS Code extension. The only accepted request is a tty device.
// Never execute commands, inject keystrokes, inspect buffers or return text.
const {execFile} = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');

async function reveal(window,device,exec=execFile) {
  if(!/^\/dev\/ttys\d+$/.test(device)) return false;
  const candidates=await Promise.all(window.terminals.map(async terminal=>{
    const pid=await terminal.processId;
    if(!Number.isSafeInteger(pid) || pid<=0) return;
    const tty=await new Promise(resolve=>{
      exec('/bin/ps',['-p',String(pid),'-o','tty='],{timeout:500,encoding:'utf8'},(err,out)=>resolve(err?'':out.trim()));
    });
    if('/dev/'+tty===device) return terminal;
  }));
  const matches=candidates.filter(Boolean);
  if(matches.length!==1 || !window.terminals.includes(matches[0])) return false;
  matches[0].show(false);
  return true;
}

function activate(context) {
  const vscode=require('vscode');
  if(process.platform!=='darwin' || vscode.env.remoteName) return;
  const dir=path.resolve(process.env.BINDY_HOME || path.join(os.homedir(),'.bindy'));
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  const stat=fs.lstatSync(dir);
  if(!stat.isDirectory() || stat.uid!==process.getuid() || (stat.mode&0o077)) return;
  const file=path.join(dir,'code-'+process.pid+'.sock');
  let active=true;
  const server=net.createServer({allowHalfOpen:true},socket=>{
    socket.on('error',()=>socket.destroy());
    socket.setTimeout(1500,()=>socket.destroy());
    socket.setEncoding('utf8');
    let value='';
    socket.on('data',data=>{
      value+=data;
      if(value.length>24) socket.destroy();
    });
    socket.on('end',()=>{
      if(!active || socket.destroyed) return socket.destroy();
      reveal(vscode.window,value).then(ok=>socket.end(ok?'shown':'missing'),()=>socket.end('missing'));
    });
  });
  server.maxConnections=4;
  server.on('error',()=>server.close());
  server.listen(file,()=>{
    if(!active) return server.close();
    fs.chmodSync(file,0o600);
    context.environmentVariableCollection.persistent=false;
    context.environmentVariableCollection.replace('BINDY_VSCODE_PID',String(process.pid));
  });
  context.subscriptions.push({dispose(){
    active=false;
    server.close();
    context.environmentVariableCollection.delete('BINDY_VSCODE_PID');
  }});
}
module.exports={activate,reveal};
