'use strict';
// Outbound messages are independent of hook reply tickets. Use a short-lived
// connection for each explicit action. Listing never resumes a chat, subscribes
// to its events, or creates a thread.
const { createHash, createHmac, randomBytes, randomUUID } = require('node:crypto');
const {provider,withClient,loaded,unavailable}=require('./codex-client.cjs');
const { isTerminalThread } = require('./live.cjs');
const { agentName, projectInfo, clean } = require('./events.cjs');
const { safeText } = require('./decisions.cjs');
const { readConversation } = require('./conversation.cjs');
const { workspaceChanges, workspacePatch } = require('./workspace.cjs');
const { createReplyFiles } = require('./reply-files.cjs');

// The same chat may be reached from the chooser, a completion or a row.
// Its short display ref is unsuitable for identifying drafts.
const key=randomBytes(32);
const threadIdentity=id=>createHmac('sha256',key).update(id).digest('base64url');

const stale = {stale:true,error:'The session changed or closed. Check the destination again before sending.'};
const uncertain = {stale:true,uncertain:true,error:'Delivery is uncertain. Check the terminal before sending again.'};

async function metadata(call,threadId) {
  const {thread}=await call('thread/read',{threadId,includeTurns:false});
  if (!isTerminalThread(threadId,thread) || thread.canAcceptDirectInput!==true) return;
  const status=thread.status;
  if (status?.type==='idle' || (status?.type==='active' && !status.activeFlags?.length)) return thread;
}

function describe(id,thread) {
  const label=safeText(thread.name)?clean(thread.name,100):'';
  return {id,app:agentName(provider),identity:threadIdentity(thread.id),ref:thread.id.slice(-8),label:label || 'Untitled chat',
    project:projectInfo(thread.cwd).project,mode:thread.status.type==='idle'?'idle':'working'};
}

async function inspect(call,id,threadId) {
  if (!threadId || !(await loaded(call,threadId)).has(threadId)) return;
  const thread=await metadata(call,threadId);
  if (!thread) return;
  // Ask only for the last turn's identity and state, never its messages.
  const page=await call('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'});
  if (!Array.isArray(page?.data)) return;
  const last=page.data[0];
  if (last && (typeof last.id!=='string' || !last.id)) return;
  if (thread.status.type==='active' ? last?.status!=='inProgress' :
      last && !['completed','interrupted','failed'].includes(last.status)) return;
  return {threadId,turn:last?.id,cwd:thread.cwd,destination:describe(id,thread)};
}

function createComposer({openCodex,attachments,sessionTarget=()=>null,rpcMs=5000,onDelta}) {
  let prepared,revision=0,sending=false,disposed=false,viewer;
  const choices=new Map();
  const connect=run=>withClient(openCodex,rpcMs,run);
  function resolve(id) {
    if (choices.has(id)) return choices.get(id);
    const route=sessionTarget(id);
    if (route?.provider===provider) return route.threadId;
  }
  // Stable digest for main-process storage only. Renderer IDs stay ephemeral.
  function draftKey(id) {
    const thread=resolve(id);
    if (thread) return createHash('sha256').update('bindy:codex:draft:'+thread).digest('hex');
  }
  function closeConversation() { viewer=null; }
  function replyFile(request,reveal) { return viewer?.replyFiles?.request(request,reveal); }
  async function workspace(request) {
    const current=viewer;
    const {id,stream,file}=request;
    const unavailable={error:'Git review is unavailable. Check the session folder and repository in the terminal.'};
    const selected=current?.files?.get(file);
    if (!current?.ready || current.id!==id || current.stream!==stream || request.workspace!==true ||
        Object.keys(request).some(k=>!['id','stream','workspace','file'].includes(k)) ||
        (Object.hasOwn(request,'file') && !selected) || current.scanning || current.reading>=4) return unavailable;
    const {cwd,threadId}=current;
    const valid=()=>!disposed && viewer===current && resolve(id)===threadId &&
      (!selected || current.files.get(file)===selected);
    if (!valid()) return unavailable;
    if (selected) current.reading++;
    else { current.scanning=true; current.files=new Map(); }
    try {
      const verified=await connect(async call=>{
        if (!valid() || !(await loaded(call,threadId)).has(threadId)) return false;
        const {thread}=await call('thread/read',{threadId,includeTurns:false});
        return isTerminalThread(threadId,thread) && thread.cwd===cwd && ['idle','active'].includes(thread.status?.type);
      });
      if (!verified || !valid()) return unavailable;
      if (selected) {
        const patch=await workspacePatch(cwd,selected);
        return valid()?patch:unavailable;
      }
      const result=await workspaceChanges(cwd);
      if (!valid()) return unavailable;
      for (const entry of result.files) {
        if (entry.group==='untracked') continue;
        entry.id=randomUUID();
        current.files.set(entry.id,entry);
      }
      return result;
    } catch { return unavailable; }
    finally {
      if (selected) current.reading--;
      else current.scanning=false;
    }
  }
  async function conversation(request) {
    if (request && Object.hasOwn(request,'workspace')) return workspace(request);
    const {id,turnId}=request || {};
    const threadId=typeof id==='string' && resolve(id);
    const missing={error:'This chat is unavailable. Check the original terminal.'};
    const current=viewer={id,threadId,stream:randomUUID()};
    const valid=()=>!disposed && viewer===current && resolve(id)===threadId;
    if (disposed || !threadId || (turnId!=null && (typeof turnId!=='string' || !turnId))) return missing;
    try {
      return await connect(async call=>{
        if (!valid() || !(await loaded(call,threadId)).has(threadId)) return missing;
        const {thread}=await call('thread/read',{threadId,includeTurns:false});
        if (!valid() || !isTerminalThread(threadId,thread) || !['idle','active'].includes(thread.status?.type)) return missing;
        const {turns,selected,activeTurn}=await readConversation(call,thread,turnId);
        if (!valid()) return missing;
        const destination=describe(id,thread);
        destination.readOnly=thread.canAcceptDirectInput!==true || !!thread.status.activeFlags?.length;
        current.cwd=thread.cwd;
        current.replyFiles=createReplyFiles(thread.cwd,valid);
        for (const turn of turns.toReversed()) {
          for (const m of turn.messages.toReversed()) if (m.role==='agent') current.replyFiles.index(m.text);
        }
        current.reading=0;
        current.ready=true;
        if (thread.status.type==='active') current.turn=activeTurn;
        return {destination,turns,selected,stream:current.stream,refs:current.replyFiles.refs()};
      });
    } catch { return {error:unavailable}; }
  }
  // Only relay a verified, visible chat's public response. Never subscribe a
  // second client for observation, and never forward terminal or routing IDs.
  function delta(event) {
    if (!viewer?.ready || viewer.threadId!==event.threadId || resolve(viewer.id)!==viewer.threadId) return;
    const {stream}=viewer;
    if (event.refresh) onDelta?.({stream,refresh:true});
    else if (viewer.turn && event.turnId===viewer.turn && typeof event.itemId==='string' &&
        event.itemId && safeText(event.delta,32768)) {
      onDelta?.({stream,item:threadIdentity(event.itemId),delta:event.delta});
    }
  }
  function listThreads(requireComplete=false) {
    return connect(async call=>{
      const ids=[...await loaded(call)];
      const threads=[];
      // A partial chooser is useful. A partial discovery snapshot could
      // incorrectly remove chats that still have drafts in the dashboard.
      for (let i=0;i<ids.length;i+=8) {
        const batch=await Promise.allSettled(ids.slice(i,i+8).map(id=>metadata(call,id)));
        for (const result of batch) {
          if (requireComplete && result.status==='rejected') throw Error(unavailable);
          if (result.value) threads.push(result.value);
        }
      }
      return threads.sort((a,b)=>(b.updatedAt??0)-(a.updatedAt??0));
    });
  }
  // Main process only. Do not keep prompt previews or change any draft tickets.
  async function discover() {
    if (disposed) return;
    try {
      const threads=await listThreads(true);
      if (!disposed) return threads.map(({id,source,originator,name,cwd,status,updatedAt,canAcceptDirectInput})=>
        ({id,source,originator,name,cwd,status:{type:status.type},updatedAt,canAcceptDirectInput}));
    } catch { return undefined; }
  }
  async function destinations() {
    if (disposed) return {error:unavailable};
    const generation=revision;
    try {
      const results=await listThreads();
      if (disposed || generation!==revision) return stale;
      const previous=new Map([...choices].map(([key,id])=>[id,key]));
      choices.clear();
      const destinations=results.map(thread=>{
        const id=previous.get(thread.id) || randomUUID();
        choices.set(id,thread.id);
        return describe(id,thread);
      });
      return {destinations};
    } catch { return {error:unavailable}; }
  }
  async function prepare(id) {
    if (sending || disposed || typeof id!=='string') return stale;
    const generation=++revision;
    prepared=null;
    const threadId=resolve(id);
    if (!threadId) return stale;
    try {
      const target=await connect(call=>inspect(call,id,threadId));
      if (generation!==revision || !target || resolve(id)!==threadId)
        return {error:'This chat is unavailable or waiting for a decision. Check the original terminal.'};
      prepared={...target,ticket:randomUUID()};
      return {ticket:prepared.ticket,destination:{...target.destination}};
    } catch { return {error:unavailable}; }
  }
  async function send(request) {
    const original=prepared;
    if (disposed || sending || !original || request?.ticket!==original.ticket) return stale;
    const {text,ids}=request;
    if (Object.keys(request).some(k=>!['ticket','text','ids'].includes(k)) ||
        typeof text!=='string' || text.length>8192 || !text.isWellFormed() || /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text) ||
        !Array.isArray(ids) || (!text.trim() && !ids.length)) return {error:'Enter a message or attach a file.'};
    let input;
    try { input=attachments.inputs(ids); }
    catch { return {error:'Attachments changed. Review them before sending.'}; }
    const {threadId,turn,cwd,destination:{id,mode}}=original;
    // Count exactly the inputs approved for this RPC, before the prompt
    // joins them. An acknowledgement only confirms acceptance by Codex.
    const receipt={images:0,texts:0,paths:0,ref:threadId.slice(-8),mode};
    for (const file of input) {
      if (file.type==='image') receipt.images++;
      else if (file.text.startsWith('Local path only.')) receipt.paths++;
      else receipt.texts++;
    }
    if (text.trim()) input.unshift({type:'text',text:text.trim(),text_elements:[]});
    sending=true;
    let sent=false;
    try {
      const result=await connect(async call=>{
        const current=await inspect(call,id,threadId);
        if (prepared!==original || !current || resolve(id)!==threadId || current.cwd!==cwd ||
            current.turn!==turn || current.destination.mode!==mode) return stale;
        // One explicit send, one RPC. Never fall back to starting a new turn
        // when a steer loses the race with completion, or retry after timeout.
        sent=true;
        if (mode==='working') {
          const response=await call('turn/steer',{threadId,expectedTurnId:turn,input});
          return response?.turnId===turn ? {ok:true} : uncertain;
        }
        const response=await call('turn/start',{threadId,input});
        return response?.turn?.id && response.turn.id!==turn ? {ok:true} : uncertain;
      });
      if (result.ok) {
        if (prepared===original) attachments.clear();
        result.receipt=receipt;
      }
      return result;
    } catch { return sent?uncertain:stale; }
    finally {
      if (prepared===original) prepared=null;
      sending=false;
    }
  }
  function discard() {
    revision++;
    prepared=null;
    attachments.clear();
    return {ok:true};
  }
  return {draftKey,discover,destinations,prepare,send,discard,conversation,closeConversation,replyFile,delta,
    dispose(){disposed=true;closeConversation();choices.clear();discard();}};
}
module.exports={createComposer,threadIdentity};
