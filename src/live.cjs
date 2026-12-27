'use strict';
// A hook is only a routing hint. Only a live, verified Codex connection can
// mint a reply ticket. No request IDs, commands or paths come from the UI.
const { randomUUID, createHash } = require('node:crypto');
const { describe, answer, safeText } = require('./decisions.cjs');
const { callDigest, normalize, projectInfo } = require('./events.cjs');
const { routeEnv } = require('./terminal.cjs');
const { version } = require('../package.json');

const isId = id => Number.isSafeInteger(id) || (typeof id === 'string' && id.length > 0 && id.length < 512);
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const useTerminal = 'This request is no longer available. Check the original terminal.';
const fail = message => ({ok:false, error:message});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

function createLive({ openCodex, emit, onState, onSession, rpcMs = 5000, idleMs = 30 * 60 * 1000,
  confirmMs = 15000, fallbackMs = 900 }) {
  const links = new Map(), tickets = new Map();
  // Async Codex questions are completed agent messages. They have no
  // pending answer RPC. Only a verified live message can offer to send
  // ordinary user text to the same active turn.
  const previews = new Set();
  function asyncAlert(hint,upgrade=false) {
    if (hint.call) {
      const id = JSON.stringify([hint.threadId,hint.turnId,hint.call]);
      if (previews.has(id)) {
        if (!upgrade) return;
        hint.upgrade = true;
      }
      if (previews.size >= 256) previews.delete(previews.values().next().value);
      previews.add(id);
    }
    emit(hint);
  }
  function agentQuestions(link,item,live=false) {
    if (typeof item.id !== 'string' || !isId(item.id) || !Array.isArray(item.questions)) return;
    const notice = normalize('codex',{
      hook_event_name:'PreToolUse',tool_name:'request_user_input_async',tool_use_id:item.id,
      tool_input:{questions:item.questions},session_id:link.id,turn_id:link.turn,cwd:link.cwd
    },routeEnv(link.hint));
    if (!notice?.text || notice.threadId !== link.id) return;
    if (!live || !link.active || link.stopTurn === link.turn || link.steers.size >= 32)
      return asyncAlert(notice);
    // Adapt the declared async schema to the existing question validator.
    // Missing titles, sensitive input, unknown fields and unsupported shapes
    // leave the passive preview intact. Never use raw agent message text.
    const questions = [];
    if (item.questions.length > 3) return asyncAlert(notice);
    for (const q of item.questions) {
      if (!q || Object.keys(q).some(k=>!['title','options'].includes(k)) ||
          (q.options != null && (!Array.isArray(q.options) || q.options.length > 12))) return asyncAlert(notice);
      questions.push({id:'async-'+(questions.length+1),question:q.title,isOther:true,
        options:(q.options ?? []).map(label=>({label}))});
    }
    const params = {threadId:link.id,turnId:link.turn,itemId:item.id,questions};
    const action = describe('item/tool/requestUserInput',params);
    if (!action) return asyncAlert(notice);
    card(link,{turn:link.turn,steer:params,notice},{...action,steer:true});
  }
  function state(detail) {
    onState?.({active:[...links.values()].filter(l => l.ready).length, detail});
  }
  function remove(rec, reason, receipt = 'uncertain') {
    if (!rec || !tickets.delete(rec.ticket)) return;
    clearTimeout(rec.timer);
    if (rec.steer) rec.link.steers.delete(rec.steer.itemId);
    else if (rec.follow) rec.link.follow = null;
    else {
      rec.link.requests.delete(rec.rpc.id);
      rec.link.resolved.add(rec.rpc.id);
    }
    emit({kind:'closed', ticket:rec.ticket, reason, sent:!!rec.sent,
      receipt:rec.sent ? receipt : 'closed', time:Date.now()});
  }
  function needsPreview(link,hint) {
    // PermissionRequest runs *before* Codex selects a reviewer. An automatic
    // review needs no human response. Only filter passive hints here, never
    // actual approval RPCs, even if several share a reason or parent item.
    if (hint.kind==='approval' && link.autoReview) return false;
    return !hint.call || !link.seen.has(hint.call);
  }
  function clearHints(link, deliver = false, keepProse = false) {
    for (const [timer,hint] of link.pending) {
      clearTimeout(timer);
      if (deliver && needsPreview(link,hint)) emit(hint);
    }
    link.pending.clear();
    if (!keepProse) {
      if (deliver && link.prose) emit(link.prose);
      clearTimeout(link.proseTimer);
      link.prose = null;
    }
  }
  function closeLink(link, reason = 'Disconnected', fallback = true) {
    if (link.closed) return;
    link.closed = true;
    if (links.get(link.id) === link) links.delete(link.id);
    clearTimeout(link.idle);
    clearHints(link, fallback);
    for (const rec of [...link.requests.values(), ...link.steers.values(), link.follow]) remove(rec, reason);
    for (const call of link.calls.values()) call.reject(Error(reason));
    link.calls.clear();
    try { link.ws.close(); } catch {}
    state(link.ready ? reason : 'Could not join the terminal. Alerts only.');
  }
  function touch(link, ms = idleMs) {
    clearTimeout(link.idle);
    link.idle = setTimeout(() => closeLink(link, 'Expired'), ms);
    link.idle.unref();
  }
  function send(link, frame, callback) {
    if (link.closed || link.ws.readyState !== 1 || links.get(link.id) !== link) throw Error(useTerminal);
    link.ws.send(JSON.stringify(frame), callback);
  }
  function call(link, method, params) {
    return new Promise((resolve,reject) => {
      const id = 'bindy-' + randomUUID();
      const timer = setTimeout(() => {
        link.calls.delete(id);
        reject(Error('No response from Codex.'));
      },rpcMs);
      link.calls.set(id, {
        resolve: result => { clearTimeout(timer); resolve(result); },
        reject: err => { clearTimeout(timer); reject(err); }
      });
      try { send(link, {id,method,params}); }
      catch (err) { clearTimeout(timer); link.calls.delete(id); reject(err); }
    });
  }
  async function loaded(link) {
    const seen = new Set();
    let cursor;
    do {
      const page = await call(link,'thread/loaded/list',cursor ? {cursor} : {});
      if (!Array.isArray(page?.data)) return false;
      if (page.data.includes(link.id)) return true;
      cursor = page.nextCursor;
      if (typeof cursor !== 'string' || !cursor || seen.has(cursor)) return false;
      seen.add(cursor);
    } while (seen.size < 64);
    return false;
  }
  function verify(link,thread) {
    if (thread?.id !== link.id || (thread.sessionId != null && thread.sessionId !== link.id) ||
      thread.parentThreadId || thread.status?.type === 'notLoaded' ||
      !(thread.source === 'cli' || (['appServer','vscode'].includes(thread.source) &&
        /^codex[_-](tui|cli|cli_rs)$/.test(thread.originator))))
      throw Error('The local terminal does not own this thread.');
    return thread;
  }
  async function metadata(link) {
    const {thread} = await call(link,'thread/read',{threadId:link.id,includeTurns:false});
    return verify(link,thread);
  }
  function card(link, rec, action) {
    const ticket = randomUUID();
    rec.ticket = ticket;
    rec.link = link;
    rec.action = action;
    tickets.set(ticket, rec);
    if (rec.steer) {
      link.steers.set(rec.steer.itemId,rec);
      return asyncAlert({...rec.notice,ticket,action,label:link.label},true);
    }
    if (rec.follow) link.follow = rec;
    else link.requests.set(rec.rpc.id, rec);
    const event = {
      app:'Codex', provider:'codex', time:Date.now(), threadId:link.id, turnId:rec.turn, key:link.hint.key,
      ...link.projectInfo, term:link.hint.term, ticket, kind:action.kind, action,
      text:action.kind === 'question' ? action.questions[0].question : action.reason,
      guessed:!!rec.follow, label:link.label
    };
    if (link.hint.target) event.target = link.hint.target;
    if (rec.rpc) {
      event.call = callDigest(event.key,action.kind,rec.rpc.params.itemId);
      link.seen.add(event.call);
    }
    emit(event);
  }
  function retireTurn(link, turn, why, keepProse = false) {
    for (const r of link.requests.values()) if (r.turn === turn) remove(r,why);
    for (const r of link.steers.values()) if (r.turn === turn) remove(r,why);
    // turn/started can arrive before the reply to our own turn/start.
    // A submitted follow-up is locked until its RPC settles.
    if (link.follow?.turn === turn && !link.follow.sent) remove(link.follow,why);
    if (link.turn === turn) {
      link.items.clear();
      link.completed.clear();
      clearHints(link,false,keepProse);
    }
    link.finished.add(turn);
  }
  function turnEvent(link,kind) {
    return {app:'Codex',provider:'codex',kind,threadId:link.id,turnId:link.turn,key:link.hint.key,
      ...link.projectInfo,term:link.hint.term,target:link.hint.target,label:link.label,time:Date.now()};
  }
  function finish(link,turn) {
    link.active = false;
    const event = {...turnEvent(link,'ended'),status:turn.status};
    if (Number.isSafeInteger(turn.durationMs) && turn.durationMs >= 0) event.durationMs = turn.durationMs;
    if (link.files?.size) event.stats = {files:link.files.size};
    if (turn.status === 'failed' && link.stopTurn !== link.turn) {
      link.reportedFailure = link.turn;
      emit({...event,kind:'done',failed:true,text:'Codex reported an error. Check the terminal for details.'});
    } else onSession?.(event);
  }
  function recordChanges(link,item) {
    if (!link.files || item.status !== 'completed' || !Array.isArray(item.changes)) return;
    for (const change of item.changes) {
      if (typeof change?.path !== 'string' || !change.path) { link.files = null; return; }
      link.files.add(createHash('sha256').update(change.path).digest('hex'));
      // Omit a count rather than report a truncated total.
      if (link.files.size > 512) { link.files = null; return; }
    }
  }
  function incoming(link, m) {
    const p = m.params;
    if (link.closed || !p) return;
    const threadId = p.threadId ?? p.thread?.id;
    if (threadId !== link.id) return;
    touch(link);
    if (m.method === 'serverRequest/resolved') {
      link.resolved.add(p.requestId);
      remove(link.requests.get(p.requestId), 'Request closed', 'resolved');
      return;
    }
    if (m.method === 'thread/closed' || m.method === 'thread/archived' || m.method === 'thread/deleted')
      return closeLink(link,'Thread closed',false);
    if (m.method === 'turn/started' && p.turn?.id && !link.finished.has(p.turn.id)) {
      link.active = true;
      if (link.turn !== p.turn.id) {
        retireTurn(link,link.turn,'A new turn started');
        link.turn = p.turn.id;
        if (link.nextHint?.turnId === link.turn) link.hint = link.nextHint;
        link.nextHint = null;
        link.seen.clear();
        link.files = new Set();
        onSession?.(turnEvent(link,'watch'));
      }
      return;
    }
    if (m.method === 'turn/completed') {
      if (!p.turn?.id || link.finished.has(p.turn.id)) return;
      if (p.turn.id === link.turn) finish(link,p.turn);
      retireTurn(link,p.turn.id,'Turn ended',true);
      if (p.turn?.id === link.turn) touch(link, 60000);
      return;
    }
    if (p.turnId !== link.turn || link.finished.has(p.turnId)) return;
    if ((m.method === 'item/started' || m.method === 'item/completed') && p.item?.type === 'userMessage') {
      for (const rec of link.steers.values()) if (!rec.sent) remove(rec,'The chat changed');
    }
    if (m.method === 'item/completed' && !link.completed.has(p.item?.id)) {
      if (p.item?.type === 'agentMessage' && p.item.delivery === 'async') agentQuestions(link,p.item,true);
      if (p.item?.type === 'fileChange') recordChanges(link,p.item);
    }
    if (m.method === 'item/started' && ['fileChange','commandExecution'].includes(p.item?.type)) {
      if (link.items.size >= 100) link.items.delete(link.items.keys().next().value);
      link.items.set(p.item.id,p.item);
      return;
    }
    if (m.method === 'item/completed' || m.method === 'item/fileChange/patchUpdated') {
      const id = p.item?.id ?? p.itemId;
      link.items.delete(id);
      if (m.method === 'item/completed') {
        link.completed.add(id);
        if (isId(id)) link.seen.add(callDigest(link.hint.key,'approval',id));
      }
      for (const rec of link.requests.values()) {
        if (rec.rpc.params.itemId === id) remove(rec, m.method === 'item/completed' ? 'Item finished' : 'Patch changed');
      }
      return;
    }
    if (!isId(m.id) || link.requests.has(m.id) || link.resolved.has(m.id) ||
        link.completed.has(p.itemId) || link.requests.size >= 32) return;
    const item = link.items.get(p.itemId);
    const action = describe(m.method,p,item,link.cwd);
    if (!action) return; // Unknown schemas, secrets and broader grants stay in the terminal.
    if (m.method === 'item/permissions/requestApproval') action.turnScope = true;
    card(link,{turn:p.turnId,rpc:m,item},action);
  }
  function frame(link, bytes) {
    if (link.closed) return;
    let m;
    try { m = JSON.parse(bytes.toString()); } catch { return; }
    if (!m || typeof m !== 'object') return;
    if (!m.method) {
      const c = link.calls.get(m.id);
      if (!c) return;
      link.calls.delete(m.id);
      if (m.error) {
        const err = Error('Codex rejected the request.');
        err.unwritten = m.error.code === -32600 && /no rollout found|not materialized/i.test(m.error.message);
        c.reject(err);
      }
      else c.resolve(m.result);
      return;
    }
    // A resume can deliver a pending request immediately, including before
    // its response has arrived. Preserve ordering, including invalidations.
    if (!link.ready) {
      if (link.resuming && (m.params?.threadId === link.id || m.params?.thread?.id === link.id)) {
        if (link.waiting.length >= 256) return closeLink(link);
        link.waiting.push(m);
      }
      return;
    }
    incoming(link,m);
  }
  async function start(link) {
    await call(link,'initialize',{clientInfo:{name:'bindy',title:'Bindy',version},
      capabilities:{experimentalApi:true,optOutNotificationMethods:['item/agentMessage/delta',
        'item/commandExecution/outputDelta','item/reasoning/textDelta','item/reasoning/summaryTextDelta']}});
    send(link,{method:'initialized',params:{}});
    if (!await loaded(link)) throw Error('Thread is not loaded in this local server.');
    const thread = await metadata(link);
    link.label = typeof thread.name === 'string' ? thread.name.slice(0,100) : '';
    link.resuming = true;
    // The first UserPromptSubmit hook may precede persistence of a brand
    // new thread. Only retry this explicit rejection and re-check liveness.
    let result;
    for (const wait of [0,150,400,900]) {
      if (wait) {
        await delay(wait);
        if (link.closed || !await loaded(link)) return closeLink(link);
        await metadata(link);
      }
      try {
        result = await call(link,'thread/resume',{threadId:link.id,excludeTurns:true});
        break;
      } catch (err) {
        if (!err.unwritten) throw err;
      }
    }
    if (link.closed) return;
    const joined = verify(link,result?.thread);
    link.active = joined.status?.type === 'active';
    link.autoReview = ['auto_review','guardian_subagent'].includes(result.approvalsReviewer);
    link.cwd = joined.cwd ?? thread.cwd;
    link.projectInfo = projectInfo(link.cwd);
    if (!link.projectInfo.projectId)
      link.projectInfo = {project:link.hint.project, projectId:link.hint.projectId};
    link.ready = true;
    state('Connected to Codex.');
    for (const event of link.waiting.splice(0)) incoming(link,event);
  }
  function connect(hint, finished = new Set()) {
    if (links.size >= 16) {
      state('Connection limit reached. Alerts only for additional chats.');
      return null;
    }
    let ws;
    try { ws = openCodex(); } catch {
      state('Codex connection unavailable. Alerts only.');
      return null;
    }
    const link = { id:hint.threadId, turn:hint.turnId, hint, ws, requests:new Map(), calls:new Map(),
      items:new Map(), seen:new Set(), pending:new Map(), completed:new Set(), steers:new Map(), files:new Set(),
      resolved:new Set(), finished, waiting:[] };
    links.set(link.id,link);
    touch(link);
    ws.on('message', bytes => { try { frame(link,bytes); } catch { closeLink(link); } });
    ws.on('error', () => closeLink(link));
    ws.on('close', () => closeLink(link));
    ws.once('open', () => { start(link).catch(() => closeLink(link)); });
    return link;
  }
  async function latest(link, turn) {
    const status = await metadata(link);
    if (status.status.type !== 'idle' || status.canAcceptDirectInput === false || link.turn !== turn) return null;
    const res = await call(link, 'thread/turns/list', {threadId:link.id,limit:1,sortDirection:'desc',itemsView:'full'});
    const t = res?.data?.[0];
    if (t?.id !== turn || t.status !== 'completed' || link.turn !== turn || link.closed) return null;
    const item = t.items?.findLast(i => i.type === 'agentMessage' && i.phase !== 'commentary');
    if (item?.delivery === 'async') return {asyncItem:item};
    const msg = item?.text;
    if (!safeText(msg,65536) || !/[?？][\s"'’”)*_\x60]*$/.test(msg.trim())) return null;
    const digest = createHash('sha256').update(JSON.stringify([item.id,msg])).digest('hex');
    return { text:msg.trim().split(/\n+/).at(-1), digest };
  }
  function followUp(link, hint) {
    // Stop is a pre-completion hook. Wait briefly for the host to mark the
    // exact turn complete, then use the verified last message, not hook text.
    if (link.prose || link.follow || link.followed === hint.turnId) return;
    link.prose = hint;
    function schedule(attempt) {
      link.proseTimer = setTimeout(async () => {
        let message;
        try { if (link.ready) message = await latest(link,hint.turnId); } catch {}
        if (link.closed || link.prose !== hint || link.turn !== hint.turnId) return;
        if (!message && attempt < 4) return schedule(attempt+1);
        link.prose = null;
        if (message?.asyncItem) return agentQuestions(link,message.asyncItem);
        if (!message || message.text.length > 4000) return emit(hint);
        touch(link, 10*60*1000);
        card(link, {follow:true,turn:hint.turnId,original:message.digest}, {
          kind:'question', follow:true, questions:[{id:'follow',header:'Follow-up',question:message.text,
            options:[],allowText:true,requiresChoice:false}]
        });
      },100 * 2 ** attempt);
      link.proseTimer.unref();
    }
    schedule(0);
  }
  function hook(hint) {
    if (hint.app !== 'Codex' || (hint.provider && hint.provider !== 'codex') ||
        !uuid(hint.threadId) || !hint.turnId) {
      if (hint.kind !== 'watch') emit(hint);
      return;
    }
    if (hint.asyncQuestion && hint.kind === 'question') return asyncAlert(hint);
    let link = links.get(hint.threadId), finished;
    if (link && link.turn !== hint.turnId) {
      // A late notice from a previous turn must never reassign an open prompt.
      if (link.finished.has(hint.turnId)) return;
      if (hint.kind !== 'watch') {
        if (hint.kind!=='approval' || !link.autoReview) emit(hint);
        return;
      }
      if (hint.time < link.hint.time) return;
      // An old hook process may finish late. Only the live server can
      // supersede a still-pending ticket, even within the same thread.
      if (link.requests.size || link.follow) {
        link.nextHint = hint;
        return;
      }
      finished = link.finished;
      finished.add(link.turn);
      closeLink(link,'New terminal turn',false);
      link = null;
    }
    if (!link && hint.kind !== 'done') link = connect(hint, finished);
    if (link) {
      if (link.finished.has(hint.turnId) && !hint.guessed && hint.kind !== 'done') return;
      touch(link);
      if (hint.kind === 'watch') link.hint = hint;
      if (hint.kind === 'done' || hint.guessed) {
        if (link.reportedFailure === hint.turnId) return;
        link.stopTurn = hint.turnId;
        // Stop can arrive before the server's turn/completed event.
        for (const rec of link.steers.values()) {
          if (rec.turn===hint.turnId && !rec.sent) remove(rec,'Turn ended');
        }
        if (link.files?.size) hint.stats = {files:link.files.size};
        if (link.label) hint.label = link.label;
      }
    }
    if (hint.kind === 'watch') return;
    if (link && hint.guessed) { void followUp(link,hint); return; }
    if (link && hint.kind !== 'done') {
      if (!needsPreview(link,hint)) return;
      const timer = setTimeout(() => {
        // A cold resume can take longer than the preview delay. The socket
        // and RPC timeouts will close the link and flush on a real failure.
        if (hint.kind==='approval' && !link.ready && !link.closed) return timer.refresh();
        link.pending.delete(timer);
        if (!link.closed && link.turn === hint.turnId && needsPreview(link,hint)) emit(hint);
      },fallbackMs);
      link.pending.set(timer,hint);
      timer.unref();
      return;
    }
    emit(hint);
    if (link && hint.kind === 'done') touch(link, 60000);
  }
  async function submit(ticket,input) {
    const rec = tickets.get(ticket);
    if (!rec || rec.sent || rec.sending || rec.link.closed || rec.link.turn !== rec.turn) return fail(useTerminal);
    const {link} = rec;
    try {
      if (rec.steer) {
        if (!link.active || link.steers.get(rec.steer.itemId) !== rec) return fail(useTerminal);
        // Validate against the verified options and IDs. Send ordinary text,
        // without the user_note markers used by structured RPC responses.
        answer('item/tool/requestUserInput',rec.steer,null,input);
        const text = rec.steer.questions.map(q=>{
          const a = input.answers.find(x=>x.id===q.id);
          return [q.question,q.options[a.choice]?.label,a.text?.trim()].filter(Boolean).join('\n');
        }).join('\n\n');
        rec.sent = true;
        const accepted = await call(link,'turn/steer',{threadId:link.id,expectedTurnId:rec.turn,
          input:[{type:'text',text,text_elements:[]}]});
        if (accepted?.turnId !== rec.turn || tickets.get(ticket) !== rec) throw Error(useTerminal);
        remove(rec,'Reply submitted','submitted');
      } else if (rec.follow) {
        const a = input?.answers;
        const text = a?.[0]?.text;
        if (!Array.isArray(a) || a.length !== 1 || a[0]?.id !== 'follow' ||
            !safeText(text,8192) || !text.trim()) return fail('Enter a reply without sensitive information.');
        rec.sending = true;
        const last = await latest(link,rec.turn);
        if (last?.digest !== rec.original || tickets.get(ticket) !== rec || link.turn !== rec.turn) {
          remove(rec,'The chat changed'); return fail(useTerminal);
        }
        rec.sent = true;
        link.followed = rec.turn;
        const started = await call(link,'turn/start',{threadId:link.id,input:[{type:'text',text:text.trim(),text_elements:[]}]});
        if (!started?.turn?.id) throw Error('No turn confirmation.');
        remove(rec,'Follow-up submitted','submitted');
      } else {
        const {method,params,id} = rec.rpc;
        if (link.requests.get(id) !== rec || link.resolved.has(id)) return fail(useTerminal);
        const result = answer(method,params,rec.item,input,link.cwd);
        rec.sent = true;
        rec.timer = setTimeout(() => remove(rec,'No confirmation. Check the terminal'),confirmMs);
        rec.timer.unref();
        send(link,{id,result}, err => {
          if (err) remove(rec,'Delivery uncertain. Check the terminal');
        });
      }
      return {ok:true};
    } catch (err) {
      if (rec.sent) { remove(rec,'Delivery uncertain. Check the terminal'); return fail('Delivery uncertain. Check the terminal.'); }
      if (rec.sending) { remove(rec,'Could not verify the chat'); return fail(useTerminal); }
      return fail(err.message);
    }
  }
  return {hook,submit,close:() => { for (const link of links.values()) closeLink(link,'Disconnected',false); }};
}
module.exports = { createLive };
