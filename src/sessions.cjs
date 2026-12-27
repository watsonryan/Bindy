'use strict';
const { randomUUID } = require('node:crypto');
const { clean } = require('./events.cjs');
const { safeText } = require('./decisions.cjs');

const limit = 64, staleMs = 30 * 60 * 1000;
const preview = (value,max) => safeText(value) ? clean(value,max) : '';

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

function createSessions({privateMode=false, onChange=()=>{}, now=Date.now}={}) {
  // Process-local only. Keep the route and active tickets separate from
  // displayed fields. A finished turn can still have a live follow-up.
  const rows = new Map();
  const action = row => row.live.size ? [...row.live.values()].at(-1) : row.passive;
  function expire(row) {
    if (now()-row.updatedAt < staleMs || row.live.size) return;
    row.passive = null;
    if (row.status === 'working') row.status = 'unknown';
  }
  function changed(row) {
    clearTimeout(row.timer);
    if (!row.live.size && (row.status === 'working' || row.passive)) {
      row.timer = setTimeout(()=>{
        expire(row);
        onChange();
      },Math.max(0,Math.min(staleMs,row.updatedAt+staleMs-now()))+1);
      row.timer.unref();
    }
    onChange();
  }
  function find(id) {
    const row = rows.get(id);
    if (row) expire(row);
    return row;
  }
  function allocate(e) {
    if (rows.size >= limit) {
      const candidates = [...rows.values()].filter(r=>!r.live.size)
        .sort((a,b)=>Number(!!a.passive)-Number(!!b.passive) || a.updatedAt-b.updatedAt);
      if (!candidates.length) return;
      clearTimeout(candidates[0].timer);
      rows.delete(candidates[0].id);
    }
    const row = {id:randomUUID(),key:e.key,provider:e.provider,app:e.provider==='codex'?'Codex':'Claude Code',
      project:'',label:'',
      text:'',status:'unknown',live:new Map(),pastTurns:new Set(),updatedAt:0};
    rows.set(row.id,row);
    return row;
  }
  function observe(e) {
    if (e.kind === 'closed') {
      const row = [...rows.values()].find(r=>r.live.has(e.ticket));
      if (!row) return;
      e.sessionId = row.id;
      row.live.delete(e.ticket);
      changed(row);
      return;
    }
    if (!['codex','claude'].includes(e.provider) || !e.key ||
        !['watch','approval','question','done','ended'].includes(e.kind)) return;
    const row = [...rows.values()].find(r=>r.provider===e.provider && r.key===e.key) || allocate(e);
    if (!row) return;
    const time = Math.min(e.time ?? now(),now());
    // A socket completion can beat the matching Stop hook through the FIFO.
    // Also support a profile which trusts only Stop, without a start hook.
    const sameTurn = e.turnId && e.turnId===row.turnId;
    const final = e.kind === 'done' || e.kind === 'ended' || e.guessed;
    if (!e.ticket && (row.pastTurns.has(e.turnId) ||
        (time < row.updatedAt && !(sameTurn && final)))) return;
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
    row.updatedAt = Math.max(time,row.updatedAt);
    if (e.kind === 'watch') {
      if (!sameTurn || !row.startedAt) {
        Object.assign(row,{startedAt:time,status:'working',passive:null,text:'',stats:undefined,durationMs:undefined});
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
      const {id,app,project,label,startedAt,updatedAt,durationMs,stats} = row;
      return {id,app,project,label,status:request?.status ?? row.status,startedAt,updatedAt,durationMs,
        stats:stats && {...stats},text:request?.text ?? row.text,term:(request?.route ?? row.route).term};
    }).sort((a,b)=>b.updatedAt-a.updatedAt);
  }
  function target(id) {
    const row = find(id);
    if (!row) return;
    const request = action(row);
    return {...(request?.route ?? row.route),ticket:request?.ticket};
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
    changed(row);
    return true;
  }
  function dispose() {
    for (const row of rows.values()) clearTimeout(row.timer);
    rows.clear();
  }
  return {observe,snapshot,target,latestAction,pending,dismiss,dispose};
}

module.exports = { createSessions };
