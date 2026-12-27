'use strict';
const { canTarget } = require('./terminal.cjs');

// Share simultaneous checks for the same destination. Never cache a past
// result: the user can switch tabs or Spaces between any two notifications.
function createFocusGate({probe,deliver}) {
  const checks = new Map();
  const pending = new Map();
  return function route(event, enabled) {
    if (event.kind === 'closed') {
      // A decision made in the terminal can beat an asynchronous focus check.
      pending.delete(event.ticket);
      return deliver(event,false);
    }
    if (!enabled || !canTarget(event)) return deliver(event,false);
    const {provider,term,projectId,target} = event;
    const key = JSON.stringify([provider,term,projectId,target]);
    let check = checks.get(key);
    if (!check) {
      // Limit simultaneous system queries during bursts. Uncertain alerts
      // remain visible and the CLI hook never has to wait for this process.
      if (checks.size >= 4) return deliver(event,false);
      check = Promise.resolve().then(()=>probe({provider,term,projectId,target}))
        .catch(()=>false).finally(()=>checks.delete(key));
      checks.set(key,check);
    }
    if (event.ticket) pending.set(event.ticket,event);
    check.then(focused=>{
      if (event.ticket && pending.get(event.ticket)!==event) return;
      if (event.ticket) pending.delete(event.ticket);
      deliver(event,focused===true);
    });
  };
}
module.exports = {createFocusGate};
