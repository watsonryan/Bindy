'use strict';
const { randomUUID } = require('node:crypto');

// Present the first completion immediately. Consecutive arrivals update its
// bubble in place, while history and the session list retain each result.
function createTiming({prefs,play,remind,isPending,focused}) {
  const pending = new Map();
  let batch;
  function cancel(id) {
    const rec=pending.get(id);
    if (rec) clearTimeout(rec.timer);
    pending.delete(id);
  }
  function sound(event) {
    const kind=event.failed?'failed':event.kind;
    const level=prefs.options().sounds[kind];
    if (level) void play(kind,level);
  }
  function schedule(event) {
    const id=event.reminderId=randomUUID();
    const started=Date.now();
    const rec={event,leftAt:0};
    pending.set(id,rec);
    const valid=()=>pending.has(id) && prefs.options().remindSeconds && prefs.shouldCheckFocus(event) &&
      isPending(event) && Date.now()-started<30*60000;
    function arm() {
      rec.timer=setTimeout(check,Math.min(5000,prefs.options().remindSeconds*1000));
      rec.timer.unref?.();
    }
    async function check() {
      if (!valid()) return cancel(id);
      let here;
      try { here=await focused(event); } catch { return cancel(id); }
      if (!valid()) return cancel(id);
      if (here) rec.leftAt=0;
      else if (!rec.leftAt) rec.leftAt=Date.now();
      else if (Date.now()-rec.leftAt>=prefs.options().remindSeconds*1000) {
        cancel(id);
        if (remind(event)!==false) sound(event);
        return;
      }
      arm();
    }
    arm();
    if (pending.size>16) cancel(pending.keys().next().value);
  }
  function incoming(event,wasFocused) {
    for (const [id,rec] of pending) {
      if ((rec.event.ticket && rec.event.ticket===event.ticket) ||
          (rec.event.sessionId===event.sessionId && !isPending(rec.event))) cancel(id);
    }
    if (event.kind==='closed') return;
    const settings=prefs.options();
    if (event.silenced) {
      if (wasFocused && settings.remindSeconds && prefs.shouldCheckFocus(event) &&
          event.sessionId && (event.kind==='question'|| event.kind==='approval') && isPending(event)) schedule(event);
      return;
    }
    if (event.kind==='done' && !event.failed && !event.ticket && settings.groupCompletions && event.sessionId) {
      const now=Date.now();
      if (!batch || now-batch.start>1800) batch={id:randomUUID(),start:now,ids:new Set()};
      batch.ids.add(event.sessionId);
      event.batch={id:batch.id,count:batch.ids.size};
      if (event.batch.count>1) return;
    } else batch=null;
    if (!event.upgrade) sound(event);
  }
  function dispose(){ for (const id of pending.keys()) cancel(id); }
  return {incoming,cancel,dispose};
}
module.exports={createTiming};
