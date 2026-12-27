'use strict';
// Only the selected CLI thread is queried, on demand. This reader never
// inspects the worktree, command output, hook/skill instructions or reasoning.
const path=require('node:path');
const {safeText}=require('./decisions.cjs');
const {summary}=require('./sessions.cjs');

const maxTurns=6, maxItems=48, maxPatch=64*1024, maxMessages=32*1024;
const statuses=new Set(['completed','inProgress','interrupted','failed']);

function userText(content) {
  if (!Array.isArray(content)) return '';
  const text=content.slice(0,16).map(part=>{
    if (part?.type==='image' || part?.type==='localImage') return '[Image]';
    if (part?.type!=='text' || typeof part.text!=='string') return '';
    if (part.text.startsWith('Local path only. Contents are not attached.\n')) return '[File reference]';
    if (part.text.startsWith('Attached file "')) return '[File attachment]';
    return part.text.slice(0,maxMessages+1);
  }).filter(Boolean).join('\n');
  const reply=/^<send_user_message_question_reply>([\s\S]*)<\/send_user_message_question_reply>$/.exec(text);
  if (!reply) return text;
  try {
    const entries=JSON.parse(reply[1]);
    return [entries].flat().slice(0,3).map(q=>[q.question,q.answer].filter(v=>typeof v==='string').join('\n')).join('\n\n');
  } catch { return '[Question reply]'; }
}

function displayPath(name,cwd,outside) {
  if (!safeText(name,1024) || !name.trim() || /[\n\t]/.test(name)) return;
  const full=path.resolve(cwd,name),relative=path.relative(cwd,full);
  if (relative!=='..' && !relative.startsWith('..'+path.sep)) return relative;
  const dir=path.dirname(full);
  if (!outside.has(dir)) outside.set(dir,outside.size+1);
  return '[outside project '+outside.get(dir)+']/'+path.basename(full);
}

// Added or deleted files may be supplied as raw bodies. Updates use hunks
// with context. Count edits per patch, never claim this is a net Git diff.
function patchBody(change) {
  const {kind}=change;
  const diff=typeof change.diff==='string' && change.diff.replace(/\r\n/g,'\n');
  if (!safeText(diff,maxPatch) || !diff) return;
  const rows=diff.split('\n');
  if (rows.at(-1)==='') rows.pop();
  if (rows.length>2000) return;
  const hunk=rows.findIndex(r=>r.startsWith('@@ '));
  if (hunk>=0) return rows.slice(hunk);
  if (kind?.type==='add' || kind?.type==='delete') {
    const sign=kind.type==='add'?'+':'-';
    return rows.map(r=>sign+r);
  }
  return rows;
}

function appendPatch(file,rows) {
  let hunk=false;
  for (const row of rows) {
    if (row.startsWith('@@ ')) hunk=true;
    if (!hunk && /^(---|\+\+\+) /.test(row)) continue;
    if (row.startsWith('+')) file.added++;
    if (row.startsWith('-')) file.removed++;
  }
  file.patches.push(rows.join('\n'));
}

function turnView(turn,items,cwd,partial=false) {
  const files=new Map(),outside=new Map(),messages=[];
  let room=maxMessages,patchRoom=maxPatch,lines=8192;
  for (const item of items) {
    if (item?.type!=='fileChange' || item.status!=='completed') continue;
    if (!Array.isArray(item.changes)) { partial=true; continue; }
    if (item.changes.length>64) partial=true;
    for (const change of item.changes.slice(0,64)) {
      const name=displayPath(change?.path,cwd,outside);
      const key=name && path.resolve(cwd,change.path);
      if (!name || (files.size>=32 && !files.has(key))) { partial=true; continue; }
      const file=files.get(key) || {path:name,added:0,removed:0,patches:[]};
      files.set(key,file);
      if (change.kind?.move_path) file.movedTo=displayPath(change.kind.move_path,cwd,outside);
      const rows=change.diff?.length<=patchRoom && patchBody(change);
      if (!rows || !rows.length || rows.length>lines) { file.omitted=partial=true; continue; }
      patchRoom-=change.diff.length;
      lines-=rows.length;
      appendPatch(file,rows);
    }
  }
  // Reserve space for the newest answers before earlier progress updates.
  for (let i=items.length-1;i>=0;i--) {
    const item=items[i], user=item?.type==='userMessage';
    if (!user && item?.type!=='agentMessage') continue;
    if (room<=0) { partial=true; break; }
    let text=user ? userText(item.content) : item.text;
    if (typeof text!=='string' || !text.trim()) continue;
    text=text.replace(/\r\n/g,'\n');
    if (text.length>room) { partial=true; text=text.slice(0,room).toWellFormed()+'…'; }
    if (!safeText(text,maxMessages+1)) { text='[Message omitted]'; partial=true; }
    room-=text.length;
    messages.unshift({role:user?'user':'agent',text,progress:item.phase==='commentary'});
  }
  const final=messages.findLast(m=>m.role==='agent' && !m.progress);
  const durationMs=Number.isSafeInteger(turn.durationMs) && turn.durationMs>=0 ? turn.durationMs : undefined;
  const tests=final && summary({text:final.text})?.tests;
  return {messages,files:[...files.values()],partial,tests,durationMs,status:turn.status,
    startedAt:Number.isSafeInteger(turn.startedAt)?turn.startedAt:undefined};
}

async function readConversation(call,thread,turnId) {
  const threadId=thread.id;
  const page=await call('thread/turns/list',{threadId,limit:maxTurns,sortDirection:'desc',itemsView:'notLoaded'});
  const turns=page.data.slice(0,maxTurns).filter(t=>t?.id && typeof t.id==='string' && statuses.has(t.status)).reverse();
  const selected=turnId==null ? turns.length-1 : turns.findIndex(t=>t.id===turnId);
  const data=await Promise.all(turns.map(async turn=>{
    const page=await call('thread/items/list',{threadId,turnId:turn.id,sortDirection:'desc',limit:maxItems,
      deferImages:true,deferOutput:{commandExecution:true,mcpToolCall:true}});
    const items=page.data.slice(0,maxItems).filter(e=>e?.turnId===turn.id).map(e=>e.item).reverse();
    return turnView(turn,items,thread.cwd,!!page.nextCursor || page.data.length!==items.length);
  }));
  return {turns:data,selected,activeTurn:turns.at(-1)?.id};
}

module.exports={readConversation,turnView,appendPatch,patchBody};
