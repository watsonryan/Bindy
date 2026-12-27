'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {commands,projectClients} = require('./iterm.cjs');
const {canTarget,terminals} = require('./terminal.cjs');
const script = path.join(__dirname,'terminal-window.js');

// Only installed executables in fixed locations. GUI launches often have
// no Homebrew directory on PATH. Never run a binary supplied by a hook.
function binary(name) {
  const paths = ['/opt/homebrew/bin/'+name,'/usr/local/bin/'+name];
  if(name==='wezterm') paths.unshift('/Applications/WezTerm.app/Contents/MacOS/wezterm');
  return paths.find(file=>fs.existsSync(file)) || paths[0];
}
const open = (run,term)=>run('/usr/bin/open',['-b',terminals[term][1]]);
async function windowAction(run,show,term,tty='',folder='') {
  const result=await run('/usr/bin/osascript',['-l','JavaScript',script,show?'show':'check',term,tty,folder],show?30000:600);
  const status=result.trim();
  if(!show) return status==='focused'?'focused':false;
  if(status==='verified') return true;
  return ['offscreen','ambiguous','missing','denied'].includes(status)?status:false;
}

async function wezterm(event,client,show,run) {
  const cli=(...args)=>run(binary('wezterm'),['cli',...args]);
  const list=JSON.parse(await cli('list','--format','json'));
  const candidates=list.filter(p=>p.tty_name===client.tty);
  if(candidates.length>1) return 'ambiguous';
  // An older WezTerm may omit tty_name. A direct click can still use the
  // supplied pane ID, but missing evidence never suppresses a notification.
  const found=candidates[0] || (show && list.find(p=>!p.tty_name && String(p.pane_id)===event.target));
  if(!found || !Number.isSafeInteger(found.pane_id) || found.pane_id<0) return 'missing';
  if(show) {
    await cli('activate-pane','--pane-id',String(found.pane_id));
    await open(run,event.term);
  }
  const clients=JSON.parse(await cli('list-clients','--format','json'));
  if(clients.length!==1 || clients[0].focused_pane_id!==found.pane_id) return 'offscreen';
  return windowAction(run,show,event.term);
}

async function tmux(event,client,show,run) {
  const [,pid,pane]=event.target.split(':');
  const cli=(...args)=>run(binary('tmux'),['-N','-L','default',...args]);
  const fields='#{pid} #{pane_id} #{pane_tty} #{session_id} #{session_attached} #{window_active} #{pane_active} #{window_id} #{window_linked}';
  async function locate() {
    const parts=(await cli('display-message','-p','-t',pane,fields)).trim().split(' ');
    if(parts[0]!==pid || parts[1]!==pane || parts[2]!==client.tty || !/^\$\d+$/.test(parts[3]) ||
        !/^@\d+$/.test(parts[7])) return null;
    return {session:parts[3],window:parts[7],linked:parts[8]==='1',attached:parts[4],active:parts[5]==='1' && parts[6]==='1'};
  }
  const match=await locate();
  if(!match || match.attached==='0') return 'missing';
  if(match.linked || match.attached!=='1') return 'ambiguous';
  const device=(await cli('list-clients','-t',match.session,'-F','#{client_tty}')).trim();
  if(!/^\/dev\/ttys\d+$/.test(device)) return 'ambiguous';
  if(show) {
    await cli('select-window','-t',match.session+':'+match.window,';','select-pane','-t',pane);
    if(!(await locate())?.active) return 'offscreen';
  } else if(!match.active) return false;
  if(event.term==='tmux') return show?'selected':false;
  return windowAction(run,show,event.term,device);
}

async function route(event,exec,show) {
  if(!canTarget(event) || !['codex','claude'].includes(event.provider) ||
      !/^[0-9a-f]{16}$/.test(event.projectId)) return false;
  if(!show && (event.term==='vscode' || event.term==='tmux')) return false;
  const signal=show?undefined:AbortSignal.timeout(600);
  const invoke=commands(exec,signal);
  const run=async(...args)=>{
    const output=await invoke(...args);
    signal?.throwIfAborted();
    return output;
  };
  try {
    const clients=await projectClients(event.projectId,run,event.provider);
    if(clients.length!==1) return clients.length?'ambiguous':'missing';
    const client=clients[0];
    if(event.target.startsWith('tmux:')) return await tmux(event,client,show,run);
    if(event.term==='WezTerm') return await wezterm(event,client,show,run);
    if(event.term==='vscode') {
      const result=await require('./vscode.cjs').select(event.target,client.tty);
      if(!result) return 'missing';
      await open(run,event.term);
      return await windowAction(run,true,event.term);
    }
    return await windowAction(run,show,event.term,client.tty,event.term==='ghostty' && show ? client.cwd : '');
  } catch { return false; }
}
module.exports = {route};
