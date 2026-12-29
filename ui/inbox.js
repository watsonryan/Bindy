'use strict';

// Shared by the resident's startup backlog, the renderer and the offline demo.
// A Stop is a status update. It cannot resolve a pending request.
class Inbox {
  items = [];
  #time = new WeakMap();
  #recent = new Map();
  #ended = new Set();

  #priority(n) {
    if (n.uncertain) return 4;
    if (n.action?.follow) return 1;
    if (n.ticket) return 3;
    if (n.kind === 'done') return 0;
    return n.kind === 'question' && n.guessed ? 1 : 2;
  }

  #request(n) {
    if (!n.call && !Number.isSafeInteger(n.time)) return null;
    return JSON.stringify([n.app, n.key, n.turnId, n.kind, n.call || n.time]);
  }

  // Keep only bounded identifiers and timestamps after dismissal, never text.
  #remember(key, time) {
    this.#recent.delete(key);
    this.#recent.set(key, time);
    if (this.#recent.size > 64) this.#recent.delete(this.#recent.keys().next().value);
  }

  close(event) {
    if (!event.ticket) return;
    this.#remember('ticket:' + event.ticket, event.time);
    const old = this.items.find(x => x.ticket === event.ticket);
    if (!old) return;
    this.dismiss(old);
    if (old.kind === 'question' && !old.localTest && event.sent &&
        ['submitted','resolved','forwarded'].includes(event.receipt)) return;
    const uncertain = event.receipt === 'uncertain';
    const expired = old.provider === 'claude' && event.receipt === 'expired';
    if (!uncertain && !expired && !event.sent && !old.sending) return;
    // No answer drafts or command details live on in a receipt.
    const {provider, app, project, projectId, key, threadId, term, terminal, route, target, label, sessionId} = old;
    const receipt = {provider, app, project, projectId, sessionId, expired, silenced:!!(event.silenced || old.silenced), key, threadId, term, terminal, route, target, label,
      kind:'done', time:event.time, uncertain, text:event.reason,
      receipt: expired ? 'Reply in Claude Code' : uncertain ? 'Delivery uncertain.' : !event.sent ? 'Request closed.' :
        event.receipt === 'forwarded' ? 'Reply sent to hook.' :
        event.receipt === 'submitted' ? 'New turn submitted.' : 'Request resolved.'};
    if (this.add(receipt)) return receipt;
  }

  add(n) {
    if (n.kind === 'closed') return !!this.close(n);
    const sameSession = x => x.app === n.app && x.key === n.key;
    const passive = x => sameSession(x) && !x.ticket && !x.receipt;
    const timed = Number.isSafeInteger(n.time);
    const time = timed ? n.time : Date.now();
    if (n.provider==='claude' && !n.receipt && timed && (n.kind==='done' || n.guessed)) {
      for (const x of this.items.filter(x=>x.expired && sameSession(x) && x.time<=time)) this.dismiss(x);
    }
    // A Stop can arrive before a delayed permission hook, or echo a question
    // we already displayed. Retire only previews, never a live decision.
    if (n.provider === 'codex' && n.app === 'Codex' && n.key && n.turnId && !n.receipt) {
      const turn = JSON.stringify([n.key, n.turnId]);
      if (n.kind === 'approval' && !n.ticket && this.#ended.has(turn)) return false;
      if (n.kind === 'done' || (n.kind === 'question' && n.guessed)) {
        this.#ended.add(turn);
        if (this.#ended.size > 64) this.#ended.delete(this.#ended.values().next().value);
        for (const x of this.items.filter(x => passive(x) && x.provider === 'codex' &&
          x.turnId === n.turnId && x.kind === 'approval')) this.dismiss(x);
      }
    }
    // A quiet completion belongs in history only. Process its turn above so
    // an obsolete approval preview cannot linger or reappear afterwards.
    if (n.silenced && n.kind === 'done' && !n.ticket && !n.receipt) return false;
    if (n.ticket) {
      if (this.#recent.has('ticket:' + n.ticket) || this.items.some(x => x.ticket === n.ticket)) return false;
      // Only a matching call within the same turn identifies a passive echo.
      for (const x of this.items.filter(x => passive(x) && this.#matchesCall(n,x))) this.dismiss(x);
    } else if (!n.receipt) {
      if (this.items.some(x => x.ticket && sameSession(x) && this.#matchesCall(n,x))) return false;
      if (!this.#acceptPassive(n, passive, timed, time)) return false;
    }
    this.#time.set(n, time);
    this.items.unshift(n);
    this.items.sort((a, b) => this.#priority(b) - this.#priority(a) || this.#time.get(b) - this.#time.get(a));
    // The passive history budget never silently closes a live request or
    // discards a delivery warning, even if many other sessions finish.
    const history = this.items.filter(x => !x.ticket && !x.uncertain);
    if (history.length > 12) this.dismiss(history.at(-1));
    return this.items.includes(n);
  }

  #matchesCall(a,b) {
    return a.call && a.call === b.call && a.kind === b.kind && a.turnId === b.turnId;
  }

  #acceptPassive(n, passive, timed, time) {
    // A matching nonempty preview can link a Stop echo to a real question.
    // Never use a blank private preview as evidence of a match.
    const echo = n.kind === 'question' && n.text && this.items.find(x =>
      passive(x) && x.kind === 'question' && !!x.guessed !== !!n.guessed && x.text === n.text &&
      !(n.call && x.call && !this.#matchesCall(n,x)));
    if (this.#priority(n) === 2) {
      const id = this.#request(n);
      if (id && this.#recent.has(id)) return false;
      if (this.items.some(x => passive(x) && this.#priority(x) === 2 && x.kind === n.kind &&
          (x.call || n.call ? this.#matchesCall(n,x) : x.text === n.text))) return false;
      if (echo) this.dismiss(echo);
    } else {
      // Only the latest routine update from this session remains relevant.
      const id = JSON.stringify([n.app, n.key]);
      const prior = this.items.find(x => passive(x) && this.#priority(x) < 2);
      if (timed && (this.#recent.get(id) >= time || (prior && prior.time >= time))) return false;
      if (timed) this.#remember(id, time);
      if (echo) return false;
      if (prior && prior.kind === n.kind && prior.text === n.text) return false;
      if (prior) this.dismiss(prior);
    }
    return true;
  }

  dismiss(n) {
    const i = this.items.indexOf(n);
    if (i < 0) return;
    this.items.splice(i, 1);
    if (this.#priority(n) === 2 || (n.ticket && n.call)) {
      const id = this.#request(n);
      if (id) this.#remember(id, this.#time.get(n));
    }
  }
}

if (typeof module !== 'undefined') module.exports = { Inbox };
