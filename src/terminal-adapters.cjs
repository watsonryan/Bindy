'use strict';
const fs = require('node:fs');
const path = require('node:path');
const {commands,projectClients,reveal,listITermPanes,scanClients} = require('./iterm.cjs');
const {safeText}=require('./decisions.cjs');
const {clean}=require('./events.cjs');
const {canTarget,canLocate,canFindTmux,canFindClaude,terminals} = require('./terminal.cjs');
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

// Labels are for display only. Always target the live device and IDs.
async function tmuxInventory(run) {
  const fields='#{pid}\t#{pane_id}\t#{pane_tty}\t#{window_linked}\t#{window_index}\t#{pane_index}\t#{session_name}\t#{window_name}';
  const output=await run(binary('tmux'),['-N','-L','default','list-panes','-a','-F',fields]);
  const lines=output.replace(/\n$/,'').split('\n');
  if (!output || lines.length>512) return new Map();
  const panes=new Map();
  for (const line of lines) {
    const [pid,pane,tty,linked,index,number,session,name,...rest]=line.split('\t');
    if (rest.length || name===undefined) return new Map();
    if (!/^[1-9]\d{0,7}$/.test(pid) || !/^%\d{1,10}$/.test(pane) || !/^\/dev\/ttys\d+$/.test(tty) ||
        !/^\d{1,10}$/.test(index) || !/^\d{1,10}$/.test(number) || linked!=='0' ||
        !safeText(session,256) || !safeText(name,256) || !session.trim() || !name.trim()) continue;
    const label='tmux · '+clean(session,32)+' / '+index+':'+clean(name,48)+' / pane '+number;
    panes.set(tty,panes.has(tty)?null:{pid,pane,label});
  }
  return panes;
}

async function tmuxLabels(targets,exec) {
  const labels=new Map();
  const routes=[...targets].slice(0,64).filter(([,e])=>e && /^[a-f0-9]{16}$/.test(e.projectId) &&
    (canTarget(e) || canFindTmux(e) || canFindClaude(e)));
  if (!routes.length) return labels;
  const run=commands(exec,AbortSignal.timeout(1800));
  try {
    const panes=await tmuxInventory(run);
    if (!panes.size) return labels;
    const clients=await scanClients(run);
    for (const [id,event] of routes) {
      const candidates=clients.filter(c=>c.provider===event.provider && c.projectId===event.projectId &&
        (!event.claudePid || c.pid===event.claudePid));
      if(candidates.length!==1) continue;
      const client=candidates[0], row=panes.get(client.tty);
      if(!row || row.pid!==client.tmuxPid) continue;
      if(event.provider==='claude' && !event.claudePid && event.target!=='tmux:'+row.pid+':'+row.pane) continue;
      labels.set(id,row.label);
    }
  } catch { /* Closed or unavailable servers leave the ordinary label in place. */ }
  return labels;
}

async function tmux(event,client,show,run,sharesProject,selectedPane) {
  const explicit=event.target?.startsWith('tmux:');
  const [,server,hint]=explicit ? event.target.split(':') : [];
  if(server && client.tmuxPid && server!==client.tmuxPid) {
    if(!show || event.provider!=='codex' || !event.threadId || !sharesProject) return 'missing';
  }
  const pid=client.tmuxPid || server;
  if(!pid) return 'missing';
  const cli=(...args)=>run(binary('tmux'),['-N','-L','default',...args]);
  const fields='#{pid} #{pane_id} #{pane_tty} #{session_id} #{session_attached} #{window_active} #{pane_active} #{window_id} #{window_linked}';
  // The shared Codex server can inherit a different pane's environment.
  // On a click the live foreground tty identifies the pane on this server.
  const lookup=show && (event.provider==='codex' || !explicit) && client.tmuxPid && !selectedPane;
  const output=lookup ? await cli('list-panes','-a','-F',fields) :
    await cli('display-message','-p','-t',selectedPane || hint,fields);
  const matches=output.trim().split('\n').map(line=>line.split(' '))
    .filter(parts=>parts[0]===pid && parts[2]===client.tty && (lookup || parts[1]===(selectedPane || hint)));
  if(!matches.length) return 'missing';
  if(matches.length!==1) return 'ambiguous';
  const [,pane,,session,attached,windowActive,paneActive,win,linked]=matches[0];
  if(lookup && event.provider==='codex' && (server!==pid || hint!==pane) && sharesProject?.(event))
    return 'ambiguous';
  if(!/^%\d+$/.test(pane) || !/^\$\d+$/.test(session) || !/^@\d+$/.test(win)) return 'missing';
  if(linked!=='0' || !/^\d+$/.test(attached)) return 'ambiguous';
  const detached=attached==='0';
  if(!show && (detached || windowActive!=='1' || paneActive!=='1')) return false;

  // Every client on an attached session shows the same window, so a click only
  // has to choose which one to bring forward. A detached session still needs
  // the sole client on the server, and a passive check never picks between
  // several. Never use a control-mode or read-only client.
  const clients=(await cli('list-clients',...detached?[]:['-t',session],
    '-F','#{client_tty} #{client_pid} #{client_control_mode} #{client_readonly} #{client_activity}')).trim();
  if(!clients) return detached?'detached':'missing';
  const rows=clients.split('\n');
  if(rows.length>1 && (detached || !show)) return show?'clients':false;
  const usable=rows.map(row=>row.match(/^(\/dev\/ttys\d+) (\d+) 0 0 (\d+)$/)).filter(Boolean)
    .map(([,device,clientPid,activity])=>({device,host:client.terminalHost(clientPid),activity:Number(activity)}));
  if(!usable.length) return show?'clients':false;
  // Prefer a terminal Bindy can raise, then the one used most recently.
  usable.sort((a,b)=>!!b.host-!!a.host || b.activity-a.activity);
  const {device}=usable[0];
  if(show) {
    if(detached) await cli('switch-client','-c',device,'-t',session+':'+win+'.'+pane);
    else await cli('select-window','-t',session+':'+win,';','select-pane','-t',pane);
    const selected=(await cli('display-message','-p','-t',pane,fields)).trim();
    const now=selected.split(' '), count=now.splice(4,1)[0];
    if(!/^[1-9]\d*$/.test(count) || now.join(' ')!==[pid,pane,client.tty,session,1,1,win,0].join(' ')) return 'offscreen';
  }
  const host=usable[0].host || (explicit && event.term!=='tmux' ? event.term : '');
  if(!host) return show?'selected':false;
  return windowAction(run,show,host,device);
}

// The Codex server can pass one tab ID to multiple clients in a folder.
// Keep identities here. The chooser sees only display labels and returns
// an index into this click's candidates.
async function chooseCodexPane(event,clients,run,choosePane) {
  const direct=clients.filter(c=>!c.tmuxPid &&
    (canLocate(event) || c.terminalHost(String(c.pid))==='iTerm.app'));
  const multiplexed=clients.filter(c=>c.tmuxPid);
  // One unavailable host should not remove the other host's choices.
  const [tabs,inventory]=await Promise.all([
    direct.length ? listITermPanes(run,direct).catch(()=>[]) : [],
    multiplexed.length ? tmuxInventory(run).catch(()=>null) : null
  ]);
  const choices=tabs==='denied' ? [] : tabs;
  for (const client of multiplexed) {
    const row=inventory?.get(client.tty);
    if (row && row.pid===client.tmuxPid) choices.push({client,pane:row.pane,label:row.label});
  }
  if (!choices.length) return tabs==='denied' ? 'denied' : 'missing';
  const index=await choosePane(choices.map(x=>x.label));
  if (!Number.isSafeInteger(index) || !choices[index]) return 'cancelled';
  const {client,guid,pane}=choices[index];
  const [live]=await projectClients(event.projectId,run,'codex',client.pid);
  if (!live || live.tty!==client.tty || live.tmuxPid!==client.tmuxPid) return 'missing';
  if (guid) return reveal(event,run,[live.tty],guid);
  return tmux({term:'tmux',provider:'codex'},live,true,run,undefined,pane);
}

async function route(event,exec,show,sharesProject,choosePane) {
  const findClaude=show && canFindClaude(event);
  if(!(canTarget(event) || findClaude || (show && canFindTmux(event))) || !['codex','claude'].includes(event.provider) ||
      !/^[0-9a-f]{16}$/.test(event.projectId)) return false;
  if(!show && event.term==='vscode') return false;
  const signal=show?undefined:AbortSignal.timeout(600);
  const invoke=commands(exec,signal);
  const run=async(...args)=>{
    const output=await invoke(...args);
    signal?.throwIfAborted();
    return output;
  };
  try {
    const iterm=show && canLocate(event);
    const pid=show && event.provider==='claude' ? event.claudePid : undefined;
    const clients=await projectClients(event.projectId,run,event.provider,pid).catch(error=>{
      if(iterm) return [];
      throw error;
    });
    const inTmux=show && (event.provider==='codex' || findClaude) && clients.some(c=>c.tmuxPid);
    if (show && event.provider==='codex' && (iterm || event.target?.startsWith('tmux:')) &&
        (clients.length>1 || sharesProject?.(event))) {
      if (!clients.length) return 'missing';
      return choosePane ? await chooseCodexPane(event,clients,run,choosePane) : 'ambiguous';
    }
    if(iterm && !inTmux) return await reveal(event,run,clients.map(c=>c.tty));
    if(clients.length!==1) return clients.length?'ambiguous':'missing';
    const client=clients[0];
    if(inTmux || canFindTmux(event) || event.target?.startsWith('tmux:')) return await tmux(event,client,show,run,sharesProject);
    if(findClaude) {
      const host=client.terminalHost(String(pid));
      return host ? await windowAction(run,true,host,client.tty) : 'missing';
    }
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
module.exports = {route,tmuxLabels};
