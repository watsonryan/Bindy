'use strict';
const { randomUUID } = require('node:crypto');
const { agentName, clean, normalize } = require('./events.cjs');
const { id:claudeId } = require('./claude-actions.cjs');
const { isTerminalThread } = require('./live.cjs');
const { safeText } = require('./decisions.cjs');
const { createSessionPrefs, sessionKey, validAlias } = require('./session-prefs.cjs');

const limit = 64, staleMs = 30 * 60 * 1000, quietMs = 10 * 60 * 1000;
const preview = (value,max) => safeText(value) ? clean(value,max) : '';
const activities = {command:'Running a command',editing:'Editing files',thinking:'Thinking',
  writing:'Writing a reply',tool:'Using a tool',progress:'Working',starting:'Turn started',
  commandEnd:'Command ended',editEnd:'File change observed',replyEnd:'Reply updated',toolEnd:'Tool finished'};

// Counts are observations, never inferred from the number of commands or
// from the absence of failures. Omit ambiguous or truncated descriptions.
function summary(event) {
  const stats = {};
  const text = preview(event.text,208);
  for (const [key,pattern] of [
    ['tests', /(?:^|[^\w.,/-])(\d{1,7}) tests? passed\b/gi],
    ['files', /(?:^|[^\w.,/-])(\d{1,7}) files? changed\b/gi]
  ]) {
    const matches = [...text.matchAll(pattern)];
    const n = event.stats?.[key] ?? (matches.length === 1 ? Number(matches[0][1]) : undefined);
    if (Number.isSafeInteger(n) && n >= 0) stats[key] = n;
  }
  if (Object.keys(stats).length) return stats;
}

function createSessions({dir, privateMode=false, alertsOnly=false, onChange=()=>{}, now=Date.now}={}) {
  // Restore only user preferences. Routes, tickets and observed activity
  // belong to this process and must always come from fresh events.
  const prefs=dir && !privateMode ? createSessionPrefs(dir,limit) : null;
  const rows = new Map();
  let disposed=false;
  const action = row => row.live.size ? [...row.live.values()].at(-1) : row.passive;
  // A recent active check guards against abandonment. Only actual progress
  // moves the quiet deadline. Neither deadline applies to live requests.
  const staleAt=row=>Math.max(row.updatedAt,row.passive?0:row.confirmedAt??0)+staleMs;
  function expire(row) {
    if (now()<staleAt(row) || row.live.size) return;
    const waiting=!!row.passive;
    row.passive = null;
    if (row.status === 'working') {
      row.status = 'unknown';
      row.stale = !waiting;
    }
  }
  function schedule(row) {
    clearTimeout(row.timer);
    if (!row.live.size && (row.status === 'working' || row.passive)) {
      const quietAt=row.updatedAt+quietMs;
      const next=!row.passive && now()<quietAt ? quietAt : staleAt(row);
      row.timer = setTimeout(()=>{
        expire(row);
        schedule(row);
        onChange();
      },Math.max(0,Math.min(staleMs,next-now()))+1);
      row.timer.unref();
    }
  }
  function changed(row) {
    schedule(row);
    onChange();
  }
  function requestEnded(row,activity) {
    if (!action(row) && row.status==='working') {
      row.updatedAt=now();
      row.activity=activity;
    }
    changed(row);
  }
  function find(id) {
    const row = rows.get(id);
    if (row) expire(row);
    return row;
  }
  function allocate(e) {
    if (rows.size >= limit) {
      const candidates = [...rows.values()].filter(r=>!r.live.size)
        .sort((a,b)=>Number(a.pinned)-Number(b.pinned) || Number(!!a.alias)-Number(!!b.alias) ||
          Number(!!a.passive)-Number(!!b.passive) ||
          Number(!!b.discovered)-Number(!!a.discovered) || a.updatedAt-b.updatedAt);
      if (!candidates.length) return;
      clearTimeout(candidates[0].timer);
      rows.delete(candidates[0].id);
    }
    const digest=e.digest??sessionKey(e);
    const row = {id:randomUUID(),key:e.key,digest,provider:e.provider,app:agentName(e.provider),
      project:'',label:'',alias:'',pinned:false,...prefs?.get(digest),lastEvent:0,
      text:'',status:'unknown',live:new Map(),pastTurns:new Set(),updatedAt:0};
    rows.set(row.id,row);
    return row;
  }
  if (prefs) for (const saved of prefs.entries()) allocate(saved).status='saved';
  // Keep the registry PID separate from hook data so a scan can refresh
  // terminal navigation without replacing a live request or its ticket.
  function discoverClaude(entries) {
    if (disposed || privateMode || alertsOnly || (entries!==undefined && !Array.isArray(entries))) return;
    const loaded=new Map(), time=now();
    for (const entry of entries??[]) {
      if (!claudeId(entry?.id) || !Number.isSafeInteger(entry.pid) || entry.pid<=0) continue;
      const hint=normalize('claude',{hook_event_name:'UserPromptSubmit',session_id:entry.id,cwd:entry.cwd},{},time);
      if (!hint.projectId) continue;
      loaded.set(sessionKey(hint),{hint,entry});
    }
    let dirty=false;
    for (const row of rows.values()) {
      if (!row.claudeProcess || loaded.has(row.digest)) continue;
      if (!entries) {
        if (row.discovered && !row.monitor) {
          row.monitor='disconnected';
          dirty=true;
        }
        continue;
      }
      delete row.claudeProcess;
      dirty=true;
      if (!row.discovered) continue;
      clearTimeout(row.timer);
      if (row.pinned || row.alias) {
        Object.assign(row,{status:'saved',discovered:false,route:undefined,monitor:undefined,stale:false,
          confirmedAt:undefined,updatedAt:0,project:''});
      } else rows.delete(row.id);
    }
    for (const [digest,{hint,entry}] of loaded) {
      let row=[...rows.values()].find(r=>r.digest===digest);
      if (!row) {
        if (rows.size>=limit) continue;
        row=allocate(hint);
        row.discovered=true;
      }
      const {projectId,project,key}=hint;
      if (row.claudeProcess?.pid!==entry.pid || row.claudeProcess.projectId!==projectId) {
        row.claudeProcess={pid:entry.pid,projectId};
        dirty=true;
      }
      if (!row.discovered && row.status!=='saved') continue;
      const status=['working','idle'].includes(entry.status)?entry.status:'running';
      const stamp=[entry.updatedAt,entry.startedAt].find(t=>Number.isSafeInteger(t) && t>0 && t<=time);
      const updatedAt=Math.max(row.updatedAt,stamp || 0) || time;
      row.confirmedAt=status==='working'?time:undefined;
      if (row.status===status && row.updatedAt===updatedAt && row.route?.projectId===projectId && !row.monitor) continue;
      Object.assign(row,{key,discovered:true,project:preview(project,42),status,updatedAt,
        monitor:undefined,stale:false,route:{term:'',provider:'claude',key,projectId}});
      schedule(row);
      dirty=true;
    }
    if (dirty) onChange();
  }
  // A successful snapshot of loaded terminal metadata is only a hint. It
  // supplies no pane, active turn, request or permission to answer one.
  function discover(threads) {
    if (disposed || privateMode || alertsOnly || (threads!==undefined && !Array.isArray(threads))) return;
    const loaded=new Map(), time=now();
    for (const thread of threads??[]) {
      if (!isTerminalThread(thread?.id,thread) || thread.canAcceptDirectInput!==true ||
          !['idle','active'].includes(thread.status?.type) || thread.status.activeFlags?.length) continue;
      // Use the hook's exact key derivation, never the project name or title.
      const {key,project,projectId}=normalize('codex',{hook_event_name:'UserPromptSubmit',
        session_id:thread.id,cwd:thread.cwd},{},time);
      const updated=Number.isSafeInteger(thread.updatedAt) && thread.updatedAt>0 &&
        thread.updatedAt*1000<=time ? thread.updatedAt*1000 : 0;
      loaded.set(thread.id,{key,project,projectId,thread,updated});
    }
    let dirty=false;
    for (const row of rows.values()) {
      if (row.provider!=='codex' || !row.route?.threadId || action(row)) continue;
      const listed=loaded.get(row.route.threadId);
      if (!row.discovered && row.status!=='working' && !row.stale) continue;
      if (listed) {
        row.listed=true;
        if (listed.thread.status.type==='active') {
          row.confirmedAt=time;
          if (row.stale || listed.updated>row.updatedAt) {
            row.updatedAt=Math.max(row.updatedAt,listed.updated);
            row.activity='Seen working';
            row.status='working';
            row.stale=false;
            dirty=true;
            schedule(row);
          }
        }
      }
      const monitor=threads===undefined?'disconnected':!listed && row.listed?'unavailable':undefined;
      if (row.monitor!==monitor) {
        row.monitor=monitor;
        dirty=true;
      }
      if (!row.discovered || listed || !threads) continue;
      clearTimeout(row.timer);
      if (row.pinned || row.alias) {
        row.status='unknown';
        row.stale=false;
        delete row.route.threadId;
      } else rows.delete(row.id);
      dirty=true;
    }
    for (const {key,project,projectId,thread,updated} of loaded.values()) {
      const digest=sessionKey({provider:'codex',key});
      let row=[...rows.values()].find(r=>r.provider==='codex' && (r.digest===digest || r.route?.threadId===thread.id));
      if (row && !row.discovered && row.status!=='saved') continue;
      if (!row) {
        if (rows.size>=limit) continue; // Discovery must never evict observed hooks.
        row=allocate({provider:'codex',key});
      }
      const working=thread.status.type==='active';
      const status=working?'working':'idle';
      // Repeated reads of unchanged metadata are not evidence of progress.
      const updatedAt=working ? row.status===status ? Math.max(row.updatedAt,updated) : time :
        updated || row.updatedAt || time;
      const label=preview(thread.name,100),name=preview(project,42);
      if (row.status===status && row.updatedAt===updatedAt && row.label===label && row.project===name &&
          row.route?.projectId===projectId) continue;
      Object.assign(row,{key,discovered:true,listed:true,monitor:undefined,project:name,label,
        status,stale:false,activity:working?'Seen working':undefined,confirmedAt:working?time:undefined,
        updatedAt,route:{term:'',provider:'codex',key,threadId:thread.id,projectId}});
      schedule(row);
      dirty=true;
    }
    if (dirty) onChange();
  }
  function observe(e) {
    if (e.kind==='activity') {
      // Progress is strictly observational. It cannot establish or replace a route,
      // mint a ticket, or make a late completion look older than the last hook.
      if (privateMode || !e.turnId || !Object.hasOwn(activities,e.activity)) return;
      const row=[...rows.values()].find(r=>r.key===e.key && r.provider===e.provider);
      if (!row || (!row.stale && row.status!=='working') || row.turnId!==e.turnId ||
          row.route?.threadId!==e.threadId) return;
      const time=Math.min(e.time??now(),now());
      if (time<row.updatedAt) return;
      row.updatedAt=time;
      row.activity=activities[e.activity];
      row.status='working';
      row.stale=false;
      row.monitor=undefined;
      changed(row);
      return;
    }
    if (e.kind === 'closed') {
      const row = [...rows.values()].find(r=>r.live.has(e.ticket));
      if (!row) return;
      e.sessionId = row.id;
      row.live.delete(e.ticket);
      requestEnded(row,'Request closed');
      return;
    }
    if (!['codex','claude'].includes(e.provider) || !e.key ||
        !['watch','approval','question','done','ended'].includes(e.kind)) return;
    const digest=sessionKey(e);
    const row = [...rows.values()].find(r=>r.provider===e.provider && r.digest===digest) ||
      allocate({provider:e.provider,key:e.key,digest});
    if (!row) return;
    if (row.discovered || row.status==='saved') {
      // A hook can have been in transit during discovery. Let it supply
      // authoritative timing and routing without losing the local identity.
      Object.assign(row,{key:e.key,discovered:false,status:'unknown',updatedAt:0,activity:undefined});
    }
    const time = Math.min(e.time ?? now(),now());
    // A socket completion can beat the matching Stop hook through the FIFO.
    // Also support a profile which trusts only Stop, without a start hook.
    const sameTurn = e.turnId && e.turnId===row.turnId;
    const final = e.kind === 'done' || e.kind === 'ended' || e.guessed;
    if (!e.ticket && (row.pastTurns.has(e.turnId) ||
        (time < row.lastEvent && !(sameTurn && final)))) return;
    if (row.turnId && e.turnId && !sameTurn) {
      row.pastTurns.add(row.turnId);
      if (row.pastTurns.size > 16) row.pastTurns.delete(row.pastTurns.values().next().value);
      Object.assign(row,{startedAt:undefined,status:'unknown',passive:null,text:'',stats:undefined,durationMs:undefined});
    }
    e.sessionId = row.id;
    const route = {term:e.term,provider:e.provider,key:e.key};
    if (!privateMode) Object.assign(route,{target:e.target,threadId:e.threadId,turnId:e.turnId,projectId:e.projectId});
    row.route = route;
    if (!privateMode) {
      row.project = preview(e.project,42) || row.project;
      row.label = preview(e.label,100) || row.label;
      row.turnId = e.turnId ?? row.turnId;
    }
    row.lastEvent = Math.max(time,row.lastEvent);
    row.updatedAt = Math.max(time,row.updatedAt);
    const wasStale=row.stale;
    row.stale=false;
    row.monitor=undefined;
    row.confirmedAt=undefined;
    if (e.kind === 'watch') {
      if (sameTurn && wasStale) {
        Object.assign(row,{status:'working',activity:activities.progress});
      } else if (!sameTurn || row.startedAt==null) {
        Object.assign(row,{startedAt:e.startedAt??time,status:'working',activity:activities.starting,passive:null,text:'',stats:undefined,durationMs:undefined});
      }
    } else {
      if (sameTurn && row.durationMs != null) e.durationMs ??= row.durationMs;
      if (row.startedAt != null && time >= row.startedAt) e.durationMs ??= time-row.startedAt;
      if (final) {
        const failed = e.failed === true || e.status === 'failed';
        const status = failed ? 'failed' : e.kind === 'ended' && e.status !== 'completed' ? 'unknown' : 'done';
        if (e.kind !== 'ended' || !row.passive?.guessed) row.passive = null;
        if (e.kind !== 'ended' || failed || !['done','failed'].includes(row.status)) {
          row.status = status;
          row.text = privateMode || e.guessed ? '' : preview(e.text,160);
        }
        row.durationMs = e.durationMs;
        if (!sameTurn) row.stats = undefined;
        const stats = !privateMode && summary(e);
        if (stats) row.stats = e.stats = {...row.stats,...stats};
      }
      if (e.kind === 'question' || e.kind === 'approval') {
        const request = {status:e.kind,time,guessed:e.guessed,route,
          text:!privateMode && e.kind === 'question' ? preview(e.text,160) : ''};
        if (e.ticket) {
          row.passive = null;
          if (e.provider==='claude' && Number.isSafeInteger(e.expires)) request.expires=e.expires;
          row.live.set(e.ticket,{...request,ticket:e.ticket});
        } else row.passive = request;
      }
    }
    changed(row);
  }
  function snapshot() {
    return [...rows.values()].map(row=>{
      expire(row);
      const request = action(row);
      const {id,app,project,alias,pinned,startedAt,updatedAt,durationMs,stats} = row;
      const status=request?.status ?? row.status;
      const working=status==='working';
      const health=request?undefined:row.monitor ?? (row.stale?'abandoned':
        working && now()>=updatedAt+quietMs?'stalled':undefined);
      return {id,app,project,label:alias || row.label,alias,pinned,status,health,startedAt,expires:request?.expires,
        updatedAt:status==='saved'?undefined:request?.time??updatedAt,durationMs,
        stale:!!row.stale,quietAt:working?updatedAt+quietMs:undefined,
        activity:working&&!privateMode?row.activity:undefined,
        stats:stats && {...stats},text:request?.text ?? row.text,term:(request?.route ?? row.route)?.term};
    }).sort((a,b)=>Number(b.pinned)-Number(a.pinned) || (b.updatedAt??0)-(a.updatedAt??0));
  }
  function edit(input) {
    const row=find(input?.id);
    if (!row) return {error:'Session is no longer available.'};
    if (Object.keys(input).some(k=>!['id','label','pinned'].includes(k)) ||
        (input.pinned!==undefined && typeof input.pinned!=='boolean'))
      return {error:'Choose a session to edit.'};
    if (input.label!==undefined) {
      if (privateMode || !validAlias(input.label))
        return {error:'Use a short name without sensitive information.'};
    }
    const alias=input.label?.trim()??row.alias, pinned=input.pinned??row.pinned;
    const error=prefs?.save(row,alias,pinned);
    if (error) return {error};
    Object.assign(row,{alias,pinned});
    if (!alias && !pinned && (row.status==='saved' || (row.discovered && !row.route.threadId && !row.claudeProcess)))
      rows.delete(row.id);
    onChange();
    return {ok:true};
  }
  function target(id) {
    const row = find(id);
    if (!row?.route) return;
    const request = action(row);
    const route={...(request?.route ?? row.route),ticket:request?.ticket};
    if (row.claudeProcess && row.claudeProcess.projectId===route.projectId)
      route.claudePid=row.claudeProcess.pid;
    return route;
  }
  // A recovered thread has no pane ID. Two chats in the same folder
  // cannot be distinguished by the foreground process's directory.
  function sharesProject({provider,projectId,threadId}) {
    for (const {route} of rows.values()) {
      if (route?.provider===provider && route.projectId===projectId &&
          route.threadId && route.threadId!==threadId) return true;
    }
    return false;
  }
  function latestAction() {
    let latest, time = -1;
    for (const row of rows.values()) {
      expire(row);
      const request = action(row);
      if (request && request.time >= time) { latest = row.id; time = request.time; }
    }
    return latest;
  }
  function pending(id,time) {
    const row = find(id);
    if (time !== undefined) return !!row && !row.live.size && row.passive?.time === time;
    return !!(row && action(row));
  }
  function dismiss(id,time) {
    const row = find(id);
    if (!row?.passive || row.live.size || row.passive.time !== time) return false;
    row.passive = null;
    requestEnded(row,'Request dismissed');
    return true;
  }
  function dispose() {
    disposed=true;
    for (const row of rows.values()) clearTimeout(row.timer);
    rows.clear();
  }
  return {observe,discover,discoverClaude,snapshot,target,sharesProject,latestAction,pending,dismiss,dispose,edit,canRename:!privateMode};
}

module.exports = { createSessions, summary };
