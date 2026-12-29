'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { agentName, clean } = require('./events.cjs');
const { sessionKey } = require('./session-prefs.cjs');
const { safeText } = require('./decisions.cjs');
const { privateDir } = require('./pipe.cjs');
const { canTarget } = require('./terminal.cjs');

const validId = id => typeof id === 'string' && /^[a-f0-9]{16}$/.test(id);
// Match the same provider and hook key that Sessions uses for pins. The
// dashboard row UUID changes on restart and a thread ID can address a chat.
function muteId(route) {
  return agentName(route?.provider) && typeof route.key==='string' && route.key.length>0 &&
    route.key.length<=128 ? sessionKey(route).slice(0,16) : '';
}
const maxMuted = 128;
const delays = [0,5,10,30,60];
const soundKinds = ['done','question','approval','failed'];
// Renderer acknowledgments carry only an opaque history id and a known state.
const outcomes = new Set(['shown','grouped','chat','pinned','inbox','review','duplicate',
  'reminder','reminderQueued','failed','restored']);
const ticketHash = ticket => createHash('sha256').update(ticket).digest('hex');
const validVolume = n=>Number.isInteger(n) && n>=0 && n<=100;
function options(prefs={}) {
  return {
    minimumSeconds:delays.includes(prefs.minimumSeconds) ? prefs.minimumSeconds : 0,
    remindSeconds:delays.includes(prefs.remindSeconds) ? prefs.remindSeconds : 0,
    showCompletions:prefs.showCompletions!==false,
    groupCompletions:prefs.groupCompletions!==false,
    sounds:Object.fromEntries(soundKinds.map(k=>[k,validVolume(prefs.sounds?.[k]) ? prefs.sounds[k] : 0]))
  };
}
function load(file) {
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() &&
        !(stat.mode & 0o077) && stat.size <= 65536) {
      const stored = JSON.parse(fs.readFileSync(file,'utf8'));
      const {dnd,until,muted,quietFocused}=stored;
      if (typeof dnd === 'boolean' && Number.isSafeInteger(until) && until >= 0 &&
          until <= Date.now()+240*60000 && Array.isArray(muted) && muted.length <= maxMuted &&
          muted.every(m=>validId(m?.id) && m.name && clean(m.name,42) === m.name && !m.name.includes('/'))) {
        const mutedSessions=Array.isArray(stored.mutedSessions) ? stored.mutedSessions
          .filter(m=>validId(m?.id) && agentName(m.provider) &&
            typeof m.name==='string' && clean(m.name,42)===m.name && !m.name.includes('/'))
          .slice(0,maxMuted).map(({id,provider,name})=>({id,provider,name})) : [];
        return {dnd,until:!dnd && until > Date.now() ? until : 0,muted:muted.map(({id,name})=>({id,name})),mutedSessions,
          ...options(stored),quietFocused:quietFocused===true};
      }
    }
  } catch { /* No usable settings. Leave alerts enabled. */ }
  return {dnd:false,until:0,muted:[],mutedSessions:[],quietFocused:false,...options()};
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
  const tickets = new WeakMap();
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
      ...options(prefs),private:privateMode, dnd:prefs.dnd, until:prefs.until>Date.now() ? prefs.until : 0,
      quietFocused:!privateMode && prefs.quietFocused,
      muted:privateMode ? [] : prefs.muted.map(m=>({...m})),
      mutedSessions:privateMode ? [] : prefs.mutedSessions.map(({id,provider,name})=>({id,app:agentName(provider),name})),
      history:Array.from(history.values(), e=>({...e})).reverse()
    };
  }
  function sessionMuted(route) {
    if (!prefs.mutedSessions.length) return false;
    const id=muteId(route);
    return prefs.mutedSessions.some(m=>m.id===id);
  }
  function completion(event) {
    return event.kind==='done' && !event.failed && !event.ticket && !event.receipt && !event.localTest;
  }
  function pauseReason(event) {
    if (prefs.dnd) return 'dnd';
    if (prefs.until>Date.now()) return 'snooze';
    if (prefs.muted.some(m=>m.id===event.projectId)) return 'muted';
    if (sessionMuted(event)) return 'session';
    return !prefs.showCompletions && completion(event) ? 'completions' : '';
  }
  function brief(event) {
    return prefs.showCompletions && completion(event) &&
      Number.isFinite(event.durationMs) && event.durationMs>=0 && event.durationMs < prefs.minimumSeconds*1000;
  }
  function shouldCheckFocus(event) {
    return !privateMode && !event?.localTest && prefs.quietFocused && ['approval','question','done'].includes(event?.kind) && !pauseReason(event) && !brief(event);
  }
  function outcome(id,value) {
    if (!id || !outcomes.has(value)) return;
    const entry=[...history.values()].find(e=>e.id===id);
    if (!entry || entry.outcome===value) return;
    const reminder=value==='reminder' || value==='reminderQueued';
    if (reminder ? !entry.focused : entry.silenced) return;
    // A duplicate or a later reload must not undo the original confirmation.
    if (entry.outcome!=='unconfirmed' && ['duplicate','restored'].includes(value)) return;
    entry.outcome=value;
    onChange();
  }
  function record(event,focused=false) {
    if (!['approval','question','done','closed'].includes(event?.kind)) return false;
    const quietPane=focused===true && shouldCheckFocus(event);
    const short=brief(event);
    const cause=pauseReason(event) || (short?'short':quietPane?'focused':'');
    const silenced=!!cause;
    const hash=typeof event.ticket==='string' && event.ticket ? ticketHash(event.ticket) : null;
    if (event.kind==='closed') {
      if (hash && event.receipt==='uncertain') {
        const entry=[...history.values()].find(e=>tickets.get(e)===hash);
        if (entry) { entry.uncertain=true; onChange(); }
      }
      return silenced;
    }
    const key=fingerprint(event);
    const previous=history.get(key);
    if (previous) {
      event.noticeId=previous.id;
      if (hash) tickets.set(previous,hash);
      return silenced;
    }
    const project=privateMode ? '' : path.basename(clean(event.project,42));
    const projectId=project && validId(event.projectId) ? event.projectId : '';
    const app=privateMode ? agentName(event.provider) || 'Agent'
      : clean(event.app,22) || 'Agent';
    const text=privateMode || event.kind==='approval' || !safeText(event.text,4096) ? '' : clean(event.text,208);
    const time=Number.isSafeInteger(event.time) && event.time>0 && event.time<=8640000000000000
      ? event.time : Date.now();
    const entry={id:randomUUID(),projectId,project,app,kind:event.kind,time,text,silenced,
      cause,outcome:silenced?'suppressed':'unconfirmed',
      ...(cause==='snooze' && {until:prefs.until}),...(quietPane && {focused:true}),
      ...(short && {short:true}),...(event.failed && {failed:true}),
      ...(prefs.minimumSeconds && {minimumSeconds:prefs.minimumSeconds,
        knownDuration:Number.isFinite(event.durationMs) && event.durationMs>=0}),
      ...(!silenced && shouldCheckFocus(event) && {focus:canTarget(event)?'unconfirmed':'unavailable'}),
      ...(event.localTest && {localTest:true})};
    event.noticeId=entry.id;
    if (hash) tickets.set(entry,hash);
    history.set(key,entry);
    if (history.size>50) history.delete(history.keys().next().value);
    onChange();
    return silenced;
  }

  function commit(next) {
    save(dir,file,next);
    prefs=next;
    schedule();
    onChange();
    return snapshot();
  }
  // Only the main process can supply a route. Settings can remove a mute
  // after the session has closed, but cannot invent a session to mute.
  function setSessionMuted(route,enabled) {
    const id=muteId(route);
    if (privateMode || !id || typeof enabled!=='boolean') throw Error('Session unavailable.');
    if (!enabled) return change({type:'unmuteSession',id});
    if (sessionMuted(route)) return snapshot();
    if (prefs.mutedSessions.length>=maxMuted) throw Error('Unmute a session before adding another.');
    const name=clean(path.basename(route.project || ''),42);
    return commit({...prefs,mutedSessions:[...prefs.mutedSessions,{id,provider:route.provider,name}]});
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
      case 'minimumSeconds':
      case 'remindSeconds':
        if (!delays.includes(input.value)) throw Error('Choose a supported delay.');
        next[input.type]=input.value;
        break;
      case 'groupCompletions':
      case 'showCompletions':
        if (typeof input.value!=='boolean') throw Error('Invalid completion preference.');
        next[input.type]=input.value;
        break;
      case 'sound':
        if (!soundKinds.includes(input.kind) || !validVolume(input.volume)) throw Error('Choose a sound and volume.');
        next.sounds={...prefs.sounds,[input.kind]:input.volume};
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
      case 'unmuteSession':
        if (privateMode || !validId(input.id)) throw Error('Session unavailable.');
        next.mutedSessions=prefs.mutedSessions.filter(m=>m.id!==input.id);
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
    return commit(next);
  }
  return {snapshot,shouldCheckFocus,record,outcome,change,sessionMuted,setSessionMuted,
    options:()=>options(prefs),dispose:()=>clearTimeout(timer)};
}

module.exports = {createNotifications};
