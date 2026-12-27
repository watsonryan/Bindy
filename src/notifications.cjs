'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { clean } = require('./events.cjs');
const { safeText } = require('./decisions.cjs');
const { privateDir } = require('./pipe.cjs');

const validId = id => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id);
const maxMuted = 128;
function load(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() &&
        !(stat.mode & 0o077) && stat.size <= 65536) {
      const {dnd,until,muted,quietFocused} = JSON.parse(fs.readFileSync(file,'utf8'));
      if (typeof dnd === 'boolean' && Number.isSafeInteger(until) && until >= 0 &&
          until <= Date.now()+240*60000 && Array.isArray(muted) && muted.length <= maxMuted &&
          muted.every(m=>validId(m?.id) && m.name && clean(m.name,42) === m.name && !m.name.includes('/'))) {
        return {dnd,until:!dnd && until > Date.now() ? until : 0,muted:muted.map(({id,name})=>({id,name})),
          quietFocused:quietFocused===true};
      }
    }
  } catch { /* No usable settings. Leave alerts enabled. */ }
  return {dnd:false,until:0,muted:[],quietFocused:false};
}

function save(dir,file,prefs) {
  privateDir(dir);
  const tmp = file+'.'+randomUUID();
  try {
    fs.writeFileSync(tmp,JSON.stringify(prefs)+'\n',{mode:0o600,flag:'wx'});
    fs.renameSync(tmp,file);
  } catch {
    try { fs.unlinkSync(tmp); } catch {}
    throw Error('Could not save notification preferences.');
  }
}

// History holds bounded, inert display data for this process only. Match a
// passive hook to a later live card without retaining a routable identifier.
function fingerprint(event) {
  const identity = event.call || event.ticket || [event.time,event.text];
  return createHash('sha256').update(JSON.stringify([event.provider,event.app,event.key,
    event.projectId,event.kind,event.turnId,identity])).digest('hex');
}

function createNotifications({dir,privateMode=false,onChange=()=>{}}) {
  const file = path.join(dir,'notifications.json');
  const history = new Map();
  let prefs = load(file), timer;
  function schedule() {
    clearTimeout(timer);
    if (!prefs.until) return;
    // Always defer callbacks until after construction, even when the
    // persisted deadline passes between reading the file and arming it.
    timer=setTimeout(()=>{
      if (prefs.until>Date.now()) return schedule();
      prefs.until=0;
      onChange();
    },Math.min(Math.max(0,prefs.until-Date.now()),2147483647));
    timer.unref?.();
  }
  schedule();

  function snapshot() {
    return {
      private:privateMode, dnd:prefs.dnd, until:prefs.until>Date.now() ? prefs.until : 0,
      quietFocused:!privateMode && prefs.quietFocused,
      muted:privateMode ? [] : prefs.muted.map(m=>({...m})),
      history:Array.from(history.values(), e=>({...e})).reverse()
    };
  }
  function muted(event) {
    return prefs.dnd || prefs.until>Date.now() || prefs.muted.some(m=>m.id===event.projectId);
  }
  function shouldCheckFocus(event) {
    return !privateMode && prefs.quietFocused && ['approval','question','done'].includes(event?.kind) && !muted(event);
  }
  function record(event,focused=false) {
    if (!['approval','question','done','closed'].includes(event?.kind)) return false;
    const quietPane=focused===true && shouldCheckFocus(event);
    const silenced=quietPane || muted(event);
    if (event.kind==='closed') return silenced;
    const key=fingerprint(event);
    if (history.has(key)) return silenced;
    const project=privateMode ? '' : path.basename(clean(event.project,42));
    const projectId=project && validId(event.projectId) ? event.projectId : '';
    const app=privateMode ? (event.provider==='codex' ? 'Codex' : event.provider==='claude' ? 'Claude Code' : 'Agent')
      : clean(event.app,22) || 'Agent';
    const text=privateMode || event.kind==='approval' || !safeText(event.text,4096) ? '' : clean(event.text,208);
    const time=Number.isSafeInteger(event.time) && event.time>0 && event.time<=8640000000000000
      ? event.time : Date.now();
    history.set(key,{id:randomUUID(),projectId,project,app,kind:event.kind,time,text,silenced,
      ...(quietPane && {focused:true})});
    if (history.size>50) history.delete(history.keys().next().value);
    onChange();
    return silenced;
  }

  function change(input) {
    const next={...prefs};
    switch (input?.type) {
      case 'clear':
        history.clear();
        onChange();
        return snapshot();
      case 'dnd':
        if (typeof input.enabled!=='boolean') throw Error('Expected a Do Not Disturb preference.');
        next.dnd=input.enabled;
        next.until=0;
        break;
      case 'quietFocused':
        if (privateMode || typeof input.enabled!=='boolean') throw Error('Focused pane setting unavailable.');
        next.quietFocused=input.enabled;
        break;
      case 'snooze':
        if (![15,30,60,240].includes(input.minutes)) throw Error('Choose a snooze duration.');
        next.dnd=false;
        next.until=Date.now()+input.minutes*60000;
        break;
      case 'resume':
        next.dnd=false;
        next.until=0;
        break;
      case 'mute':
      case 'unmute': {
        const id=input.projectId;
        if (privateMode || !validId(id)) throw Error('Project unavailable.');
        if (input.type==='unmute') next.muted=prefs.muted.filter(m=>m.id!==id);
        else if (!prefs.muted.some(m=>m.id===id)) {
          // Derive the label from a real alert, never from renderer input.
          const entry=[...history.values()].reverse().find(e=>e.projectId===id);
          if (!entry) throw Error('Project is no longer in history.');
          if (prefs.muted.length>=maxMuted) throw Error('Unmute a project before adding another.');
          next.muted=[...prefs.muted,{id,name:entry.project}];
        }
        break;
      }
      default: throw Error('Unknown notification setting.');
    }
    save(dir,file,next);
    prefs=next;
    schedule();
    onChange();
    return snapshot();
  }
  return {snapshot,shouldCheckFocus,record,change,dispose:()=>clearTimeout(timer)};
}

module.exports = {createNotifications};
