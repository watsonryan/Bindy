'use strict';
const $=id=>document.getElementById(id);
const api=window.sessions;
const labels={working:'Working',approval:'Approval',question:'Question',done:'Finished',failed:'Failed',idle:'Idle',unknown:'Unknown',
  saved:'Saved',stalled:'Possibly stalled',abandoned:'Possibly abandoned',disconnected:'Monitor offline',unavailable:'Not listed'};
const category={working:'working',approval:'waiting',question:'waiting',done:'finished',failed:'finished',idle:'idle',unknown:'unknown',saved:'saved'};
const groupFor=row=>row.health?'check':category[row.status];
const order=['waiting','check','working','finished','idle','unknown','saved'];
const groups={waiting:'Needs you',check:'Check sessions',working:'Working',finished:'Finished',idle:'Idle',unknown:'Unknown',saved:'Saved'};
let rows=[],filter='all',info='',clocks=[],privateMode=false,renaming;
function el(tag,name,text) {
  const node=document.createElement(tag);
  if (name) node.className=name;
  if (text) node.textContent=text;
  return node;
}
function elapsed(ms) {
  const s=Math.max(0,Math.floor(ms/1000));
  if (s<60) return s+'s';
  if (s<3600) return Math.floor(s/60)+'m '+s%60+'s';
  return Math.floor(s/3600)+'h '+Math.floor(s/60)%60+'m';
}
function updateTime() {
  const now=Date.now();
  for (const {clock,row} of clocks) {
    if (row.status==='saved') {
      clock.textContent='Waiting for this session to reconnect';
      continue;
    }
    const age=now-row.updatedAt;
    const running=row.status==='working';
    const parts=[];
    if (row.health==='disconnected') parts.push('Last update '+elapsed(age)+' ago · Check the Codex app server');
    else if (row.health==='unavailable') parts.push('Missing from the Codex list · Check terminal');
    else if (row.health) parts.push('No update for '+elapsed(age)+' · Check terminal');
    else {
      if (running && row.startedAt!=null) parts.push(elapsed(now-row.startedAt)+' elapsed');
      const ago=age<5000?'just now':elapsed(age)+' ago';
      parts.push((running?row.activity||'Activity':row.status==='question'||row.status==='approval'?'Requested':'Updated')+' '+ago);
    }
    clock.textContent=parts.join(' · ');
    clock.classList.toggle('quiet',!!row.health);
    clock.title=new Date(row.updatedAt).toLocaleString();
  }
}
function message(value,success=false) {
  $('info').textContent=value;
  $('info').hidden=!value;
  $('info').classList.toggle('success',success);
}
const composer=createComposer(api,message);
function rename(row) {
  renaming=row.id;
  $('renameDetail').textContent=[row.app,row.project,row.ref].filter(Boolean).join(' · ');
  $('renameText').value=row.alias;
  $('renameText').placeholder=row.label || 'Session name';
  $('renameError').hidden=true;
  $('renameSession').showModal();
  $('renameText').select();
}
$('cancelRename').onclick=()=>$('renameSession').close();
$('renameText').onkeydown=e=>{
  if (e.key==='Enter' && !e.isComposing && !e.repeat) $('saveName').click();
};
$('saveName').onclick=async()=>{
  const id=renaming;
  $('saveName').disabled=true;
  try {
    const result=await api.edit({id,label:$('renameText').value});
    if (id!==renaming) return;
    if (result.ok) $('renameSession').close();
    else {
      $('renameError').textContent=result.error;
      $('renameError').hidden=false;
    }
  } catch {
    if (id===renaming) {
      $('renameError').textContent='Couldn’t save this name. Check the session and avoid sensitive information.';
      $('renameError').hidden=false;
    }
  } finally { $('saveName').disabled=false; }
};
function action(text,type,id) {
  const button=el('button',type==='review'?'primary':'',text);
  button.dataset.action=type;
  button.onclick=async()=>{
    if (type==='compose') return composer.open(id);
    button.disabled=true;
    try {
      if (type==='chat' || type==='changes') return await window.openConversation(id,type);
      if (type==='pin' || type==='rename') {
        const row=rows.find(r=>r.id===id);
        if (!row) return;
        if (type==='rename') return rename(row);
        const result=await api.edit({id,pinned:!row.pinned});
        return message(result.error||'');
      }
      message(await api[type](id));
    }
    catch {message('Couldn’t open this session. Try the original terminal.');}
    finally {button.disabled=false;}
  };
  return button;
}
function render() {
  const focus=document.activeElement;
  const selected=focus.closest('article')?.dataset.id;
  const term=$('search').value.trim().toLowerCase();
  const list=rows.filter(row=>[row.app,row.project,row.label,row.ref].join(' ').toLowerCase().includes(term));
  const visible=list.filter(row=>filter==='all'||groupFor(row)===filter);
  const count=key=>key==='all'?list.length:list.filter(r=>groupFor(r)===key).length;
  for (const b of document.querySelectorAll('nav button')) {
    const key=b.dataset.filter;
    if (['idle','check','saved'].includes(key)) b.hidden=filter!==key && !rows.some(r=>groupFor(r)===key);
    b.dataset.name??=b.textContent;
    b.textContent=b.dataset.name+'  '+count(b.dataset.filter);
    b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
  }
  $('summary').textContent=rows.length+' session'+(rows.length===1?'':'s');
  clocks=[];
  const host=$('rows');
  host.replaceChildren();
  if (!visible.length) {
    const empty=el('div','empty');
    empty.append(el('strong',null,rows.length?'No matching sessions':'Waiting for your first session'),
      el('span',null,rows.length?'Try another filter or search.':'Run a prompt in Codex or Claude Code. Sessions appear here when Bindy receives an event.'));
    host.append(empty);
  }
  let group;
  for (const row of visible) {
    if (groupFor(row)!==group) {
      group=groupFor(row);
      host.append(el('h2','groupTitle',groups[group]));
    }
    const waiting=group==='waiting';
    const article=el('article',waiting?'waiting':row.health?'check':'');
    article.dataset.id=row.id;
    const body=el('div','details'),top=el('div','top'),meta=el('div','meta');
    const title=el('strong',null,row.alias||row.project||row.app);
    title.title=title.textContent;
    const pin=action(row.pinned?'Pinned':'Pin','pin',row.id);
    pin.setAttribute('aria-pressed',String(row.pinned));
    pin.title=row.pinned?'Unpin session':'Keep at the top of this group';
    const badge=row.health||row.status;
    top.append(title,el('span','badge '+badge,labels[badge]),pin);
    if (!privateMode) top.append(action('Rename','rename',row.id));
    const clock=el('div','activity');
    clocks.push({clock,row});
    const parts=[(row.project||row.alias)&&row.app,row.alias?row.project:row.label,row.ref||(!row.label && row.id.slice(0,6))];
    if (category[row.status]==='finished' && row.durationMs!=null) parts.push(elapsed(row.durationMs));
    if (row.stats?.files!=null) parts.push(row.stats.files+(row.stats.files===1?' file':' files')+' changed');
    if (row.stats?.tests!=null) parts.push(row.stats.tests+(row.stats.tests===1?' test':' tests')+' passed');
    for (const part of parts.filter(Boolean)) meta.append(el('span',null,part));
    body.append(top,meta,clock);
    if (row.text) body.append(el('p',null,row.text));
    const buttons=el('div','controls');
    if (waiting) buttons.append(action('Review','review',row.id));
    if (row.canChat) buttons.append(action('Open chat','chat',row.id),action('Changes','changes',row.id));
    if (row.composable) buttons.append(action(row.hasDraft?'Resume draft':'Message','compose',row.id));
    if (row.terminal) buttons.append(action(row.terminal+' ↗','jump',row.id));
    article.append(body);
    if (buttons.childElementCount) article.append(buttons);
    host.append(article);
    if (row.id===selected) for (const b of article.querySelectorAll('button'))
      if (b.dataset.action===focus.dataset.action) b.focus({preventScroll:true});
  }
  updateTime();
}
function openRequested({id,view,turnId}) {
  window.openConversation(id,view,turnId);
}
function receive(data) {
  rows=data.rows.sort((a,b)=>order.indexOf(groupFor(a))-order.indexOf(groupFor(b)) ||
    Number(b.pinned)-Number(a.pinned));
  privateMode=!!data.privateMode;
  $('refreshSessions').hidden=!data.canDiscover;
  const {theme,accent}=data.appearance;
  Object.assign(document.documentElement.dataset,{theme,accent});
  if (info!==data.info) message(info=data.info);
  composer.update(data);
  render();
  if (data.conversationRequest) openRequested(data.conversationRequest);
}
for (const button of document.querySelectorAll('nav button')) button.onclick=()=>{
  filter=button.dataset.filter;
  render();
};
$('setup').onclick=()=>api.setup();
$('refreshSessions').onclick=async()=>{
  const button=$('refreshSessions');
  button.disabled=true;
  button.textContent='Refreshing…';
  try {
    const ok=await api.refresh();
    message(ok?'':'Couldn’t refresh Codex sessions. Check the local app server.');
  } finally {
    button.disabled=false;
    button.textContent='Refresh';
  }
};
$('search').oninput=render;
document.onkeydown=e=>{
  if (e.key==='Escape' && !e.defaultPrevented && !document.querySelector('dialog[open]') && !$('search').value) api.close();
};
api.conversationRequested?.(openRequested);
api.changed(receive);
api.list().then(receive);
setInterval(updateTime,1000);
