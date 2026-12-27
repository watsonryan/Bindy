'use strict';
// A hook is only a routing hint. Only a live, verified Codex connection can
// mint a reply ticket. No request IDs, commands or paths come from the UI.
const { randomUUID, createHash } = require('node:crypto');
const { describe, answer, safeText } = require('./decisions.cjs');
const { callDigest, normalize, projectInfo } = require('./events.cjs');
const { routeEnv } = require('./terminal.cjs');
const { withClient, loaded:loadedIds } = require('./codex-client.cjs');
const { version } = require('../package.json');

const isId = id => Number.isSafeInteger(id) || (typeof id === 'string' && id.length > 0 && id.length < 512);
const uuid = s => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const useTerminal = 'This request is no longer available. Check the original terminal.';
const fail = message => ({ok:false, error:message});
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

// Both replies and user-initiated messages require a top-level terminal chat.
function isTerminalThread(id,thread) {
  return uuid(id) && thread?.id===id && (thread.sessionId==null || thread.sessionId===id) &&
    !thread.parentThreadId && thread.status?.type!=='notLoaded' &&
    (thread.source==='cli' || (['appServer','vscode'].includes(thread.source) &&
      /^codex[_-](tui|cli|cli_rs)$/.test(thread.originator)));
}

// Codex 0.180's async_questions/state.rs identifies each question by its
// position in the original message, independent of the renderer's order.
const questionItemId = (itemId,index) => JSON.stringify(['request_user_input_async',itemId,index]);

function asyncReply(params,input) {
  answer('item/tool/requestUserInput',params,null,input);
  const replies = params.questions.map((q,index)=>{
    const a = input.answers.find(x=>x.id===q.id);
    // Match Codex's AnsweredQuestion title budget at a UTF-8 boundary.
    const bytes = Buffer.from(q.question).subarray(0,512);
    const question = new TextDecoder().decode(bytes,{stream:true}).replace(/[\r\n]/g,' ');
    return {questionItemId:questionItemId(params.itemId,index),question,
      answer:[q.options[a.choice]?.label,a.text?.trim()].filter(Boolean).join('\n')};
  });
  // Keep delimiters and mentions inside JSON data, even in model-owned fields.
  const json = JSON.stringify(replies).replace(/[<>$@]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0'));
  return '<send_user_message_question_reply>\n'+json+'\n</send_user_message_question_reply>';
}

function createLive({ openCodex, emit, onState, onSession, onActivity, onDelta, rpcMs = 5000, idleMs = 30 * 60 * 1000,
  confirmMs = 15000, fallbackMs = 900, retryDelays=[500,2000,8000] }) {
  const links = new Map(), tickets = new Map();
  let auto, recovering, retryTimer, retryNeeded=false, attempts=0, disposed=false;
  // Discovery is opt-in at startup and wake. Never infer a pane from the
  // environment Bindy happened to inherit, even for a single loaded chat.
  function eligible(id,thread) {
    return isTerminalThread(id,thread) && !thread.ephemeral && !thread.attachedToThreadId &&
      thread.canAcceptDirectInput===true && thread.status?.type==='active';
  }
  async function activeTurn(rpc,threadId) {
    const page=await rpc('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
    const turn=page?.data?.[0];
    if (turn?.status==='inProgress' && typeof turn.id==='string' && /^[a-zA-Z0-9_-]{1,96}$/.test(turn.id)) return turn;
  }
  function retry() {
    if (!auto || retryTimer || attempts>=retryDelays.length) return;
    if (recovering) { retryNeeded=true; return; }
    retryTimer=setTimeout(()=>{
      retryTimer=null;
      void scan();
    },retryDelays[attempts++]);
    retryTimer.unref();
  }
  async function findActive(rpc,signal) {
    const ids=[...await loadedIds(rpc)].filter(uuid).slice(0,128);
    for (let i=0;i<ids.length && links.size<16 && !signal.aborted;i+=8) {
      const results=await Promise.allSettled(ids.slice(i,i+8).map(async id=>{
        if (links.has(id)) return;
        const {thread}=await rpc('thread/read',{threadId:id,includeTurns:false});
        if (signal.aborted || !eligible(id,thread)) return;
        const turn=await activeTurn(rpc,id);
        if (!turn || signal.aborted || links.has(id) || links.size>=16) return;
        const hint=normalize('codex',{hook_event_name:'UserPromptSubmit',session_id:id,
          turn_id:turn.id,cwd:thread.cwd},{});
        if (!connect(hint,undefined,true)) retry();
      }));
      if (!signal.aborted && results.some(result=>result.status==='rejected')) retry();
    }
  }
  function scan() {
    if (!auto || links.size>=16) return;
    if (!recovering) {
      // Capture this generation. A later opt-in may already be scanning by
      // the time the previous socket finishes closing.
      const {signal}=auto;
      recovering=withClient(openCodex,rpcMs,rpc=>findActive(rpc,signal),signal).catch(()=>{
        if (!signal.aborted) { state('Couldn’t check active Codex terminals.'); retry(); }
      }).finally(()=>{
        if (signal.aborted) return;
        recovering=null;
        if (retryNeeded) { retryNeeded=false; retry(); }
      });
    }
    return recovering;
  }
  function recover() {
    if (disposed) return;
    auto??=new AbortController();
    attempts=0;
    clearTimeout(retryTimer);
    retryTimer=null;
    return scan();
  }
  function stopRecovery() {
    auto?.abort();
    auto=null;
    recovering=null;
    clearTimeout(retryTimer);
    retryTimer=null;
    retryNeeded=false;
    for (const link of links.values()) {
      if (link.recovering) closeLink(link,'Automatic reconnection disabled',false);
    }
  }
  // Async Codex questions are completed agent messages. They have no
  // pending answer RPC. Only a verified live message can offer to send
  // a desktop-compatible question reply to the same active turn.
  const previews = new Set(), answered = new Set();
  const replyKey = (link,itemId) => JSON.stringify([link.id,link.turn,itemId]);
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
    if (answered.has(replyKey(link,item.id))) return;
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
    if (item.questions.length > 3 || Buffer.byteLength(questionItemId(item.id,0)) > 512)
      return asyncAlert(notice);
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
    if (fallback && reason==='Disconnected' && (link.active || !link.ready)) {
      // Re-arm after a stable subscription, never for a loop of immediate disconnects.
      if (link.readyAt && Date.now()-link.readyAt>30000) attempts=0;
      retry();
    }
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
    const ids=await loadedIds((method,params)=>call(link,method,params),link.id);
    return ids.has(link.id);
  }
  function verify(link,thread) {
    if (!isTerminalThread(link.id,thread))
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
  function progress(link,activity) {
    if (!onActivity || !link.active || link.stopTurn===link.turn) return;
    const time=Date.now();
    if (link.lastActivity===activity && time-link.lastSeen<5000) return;
    link.lastSeen=time;
    link.lastActivity=activity;
    // The dashboard never needs message fragments, output, command arguments or paths.
    onActivity({kind:'activity',provider:'codex',key:link.hint.key,threadId:link.id,turnId:link.turn,time,activity});
  }
  function refreshChat(link) {
    onDelta?.({threadId:link.id,turnId:link.turn,refresh:true});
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
      if (link.reportedStart!==link.turn) {
        link.reportedStart=link.turn;
        link.lastActivity=null;
        refreshChat(link);
      }
      return;
    }
    if (m.method === 'turn/completed') {
      if (!p.turn?.id || link.finished.has(p.turn.id)) return;
      if (p.turn.id === link.turn) {
        finish(link,p.turn);
        refreshChat(link);
      }
      retireTurn(link,p.turn.id,'Turn ended',true);
      if (p.turn?.id === link.turn) touch(link, 60000);
      return;
    }
    if (p.turnId !== link.turn || link.finished.has(p.turnId)) return;
    if (m.method==='item/agentMessage/delta') {
      if (link.active && isId(p.itemId) && !link.completed.has(p.itemId) && typeof p.delta==='string' && p.delta) {
        progress(link,'writing');
        onDelta?.({threadId:link.id,turnId:link.turn,itemId:p.itemId,delta:p.delta});
      }
      return;
    }
    if (m.method==='item/started' && p.item) {
      switch (p.item.type) {
        case 'commandExecution': progress(link,'command'); break;
        case 'fileChange': progress(link,'editing'); break;
        case 'agentMessage': progress(link,'writing'); break;
        case 'reasoning': progress(link,'thinking'); break;
        case 'mcpToolCall': case 'dynamicToolCall': case 'webSearch': progress(link,'tool'); break;
        default: progress(link,'progress');
      }
    }
    if ((m.method === 'item/started' || m.method === 'item/completed') && p.item?.type === 'userMessage') {
      link.sawUserInput = true;
      for (const rec of link.steers.values()) if (!rec.sent) remove(rec,'The chat changed');
    }
    if (m.method === 'item/completed' && !link.completed.has(p.item?.id)) {
      if (['userMessage','agentMessage','fileChange'].includes(p.item?.type)) refreshChat(link);
      switch (p.item?.type) {
        case 'commandExecution': progress(link,'commandEnd'); break;
        case 'fileChange': progress(link,'editEnd'); break;
        case 'agentMessage': progress(link,'replyEnd'); break;
        case 'mcpToolCall': case 'dynamicToolCall': case 'webSearch': progress(link,'toolEnd'); break;
        default: progress(link,'progress');
      }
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
  // Asynchronous questions have no outstanding server RPC. Rebuild only
  // questions on the current active turn after its last user input. Never
  // synthesize an approval or a blocking request from stored messages.
  async function restoreQuestions(link) {
    const turn=link.turn;
    const page=await call(link,'thread/items/list',{threadId:link.id,turnId:turn,
      limit:32,sortDirection:'desc',deferImages:true,deferOutput:{commandExecution:true,mcpToolCall:true}});
    if (link.closed || link.sawUserInput || !link.active || link.turn!==turn || link.stopTurn===turn ||
        link.finished.has(turn) || !Array.isArray(page?.data)) return;
    const questions=[];
    for (const row of page.data.slice(0,32)) {
      const item=row?.item;
      if (row?.turnId!==turn || !item || item.type==='userMessage' || item.isSteer) break;
      if (item.type==='agentMessage' && item.delivery==='async' && Array.isArray(item.questions)) questions.push(item);
    }
    for (const item of questions.reverse()) {
      if (link.completed.has(item.id)) continue;
      link.completed.add(item.id);
      agentQuestions(link,item,true);
    }
  }
  async function start(link) {
    await call(link,'initialize',{clientInfo:{name:'bindy',title:'Bindy',version},
      capabilities:{experimentalApi:true,optOutNotificationMethods:[...(onDelta||onActivity?[]:['item/agentMessage/delta']),
        'item/commandExecution/outputDelta','item/reasoning/textDelta','item/reasoning/summaryTextDelta']}});
    send(link,{method:'initialized',params:{}});
    if (!await loaded(link)) throw Error('Thread is not loaded in this local server.');
    const thread = await metadata(link);
    if (link.recovering && !eligible(link.id,thread)) return closeLink(link,'No active terminal',false);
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
    if (link.recovering) {
      if (!eligible(link.id,joined)) return closeLink(link,'No active terminal',false);
      // Recheck after the subscription. A different turn could have started
      // during discovery. Leave its controls to fresh, verified events.
      const active=await activeTurn((method,params)=>call(link,method,params),link.id);
      if (link.closed || active?.id!==link.turn) return closeLink(link);
      if (Number.isSafeInteger(active.startedAt) && active.startedAt>0 && active.startedAt*1000<=Date.now())
        link.startedAt=active.startedAt*1000;
    }
    link.autoReview = ['auto_review','guardian_subagent'].includes(result.approvalsReviewer);
    link.cwd = joined.cwd ?? thread.cwd;
    link.projectInfo = projectInfo(link.cwd);
    if (!link.projectInfo.projectId)
      link.projectInfo = {project:link.hint.project, projectId:link.hint.projectId};
    link.ready = true;
    link.readyAt = Date.now();
    state('Connected to Codex.');
    if (link.recovering) onSession?.({...turnEvent(link,'watch'),startedAt:link.startedAt});
    // A terminal can resolve a pending review during the handshake. Avoid
    // flashing a card that the rest of the same batch would immediately close.
    for (const event of link.waiting) {
      if (event.method==='serverRequest/resolved' && event.params.threadId===link.id)
        link.resolved.add(event.params.requestId);
    }
    for (const event of link.waiting.splice(0)) incoming(link,event);
    if (link.recovering && !link.closed && !link.sawUserInput && link.active && link.turn===link.hint.turnId)
      void restoreQuestions(link).catch(()=>{ /* Keep live delivery on older servers. */ });
  }
  function connect(hint, finished = new Set(), recovering=false) {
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
      resolved:new Set(), finished, waiting:[], recovering };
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
    if (disposed) return;
    if (hint.app !== 'Codex' || (hint.provider && hint.provider !== 'codex') ||
        !uuid(hint.threadId) || !hint.turnId) {
      if (hint.kind !== 'watch') emit(hint);
      return;
    }
    let link = links.get(hint.threadId), finished;
    if (hint.asyncQuestion && hint.kind === 'question') {
      const generation=auto;
      function route() {
        const joined=links.get(hint.threadId);
        if (auto===generation && joined?.recovering && joined.turn===hint.turnId && hint.target)
          Object.assign(joined.hint,{term:hint.term,target:hint.target});
      }
      if (auto && !link) void scan()?.then(route);
      else route();
      return asyncAlert(hint);
    }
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
      else if (link.recovering && hint.target) Object.assign(link.hint,{term:hint.term,target:hint.target});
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
        const text = asyncReply(rec.steer,input);
        rec.sent = true;
        // The item snapshot can lag a submitted (or uncertain) reply after a
        // dropped socket. Never turn that snapshot into a second reply ticket.
        if (answered.size>=256) answered.delete(answered.values().next().value);
        answered.add(replyKey(link,rec.steer.itemId));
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
  function close() {
    disposed=true;
    stopRecovery();
    for (const link of links.values()) closeLink(link,'Disconnected',false);
  }
  return {hook,submit,recover,stopRecovery,close};
}
module.exports = { createLive, isTerminalThread };
