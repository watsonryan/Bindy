'use strict';
const $=id=>document.getElementById(id);
const api=window.sessions;
const labels={working:'Working',approval:'Approval',question:'Question',done:'Finished',failed:'Failed',unknown:'Unknown'};
const category={working:'working',approval:'waiting',question:'waiting',done:'finished',failed:'finished',unknown:'unknown'};
const order=['waiting','working','finished','unknown'];
let rows=[],filter='all',info='',clocks=[];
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
  for (const {clock,row} of clocks) {
    const running=row.status==='working' && row.startedAt!=null;
    const age=Date.now()-(running?row.startedAt:row.updatedAt);
    clock.textContent=running?elapsed(age):age<5000?'just now':elapsed(age)+' ago';
  }
}
function message(value) {
  $('info').textContent=value;
  $('info').hidden=!value;
}
function action(text,type,id) {
  const button=el('button',type==='review'?'primary':'',text);
  button.dataset.action=type;
  button.onclick=async()=>{
    button.disabled=true;
    try {message(await api[type](id));}
    catch {message('Couldn’t open this session. Try the original terminal.');}
    finally {button.disabled=false;}
  };
  return button;
}
function render() {
  const focus=document.activeElement;
  const selected=focus.closest('article')?.dataset.id;
  const term=$('search').value.trim().toLowerCase();
  const list=rows.filter(row=>[row.app,row.project,row.label].join(' ').toLowerCase().includes(term));
  const visible=list.filter(row=>filter==='all'||category[row.status]===filter);
  const count=key=>key==='all'?list.length:list.filter(r=>category[r.status]===key).length;
  for (const b of document.querySelectorAll('nav button')) {
    b.dataset.name??=b.textContent;
    b.textContent=b.dataset.name+'  '+count(b.dataset.filter);
    b.setAttribute('aria-pressed',String(b.dataset.filter===filter));
  }
  $('summary').textContent=rows.length+' session'+(rows.length===1?'':'s')+' observed since launch';
  clocks=[];
  const host=$('rows');
  host.replaceChildren();
  if (!visible.length) {
    const empty=el('div','empty');
    empty.append(el('strong',null,rows.length?'No matching sessions':'Waiting for your first session'),
      el('span',null,rows.length?'Try another filter or search.':'Run a prompt in Codex or Claude Code. Sessions appear here when Bindy receives an event.'));
    host.append(empty);
  }
  for (const row of visible) {
    const waiting=category[row.status]==='waiting';
    const article=el('article',waiting?'waiting':'');
    article.dataset.id=row.id;
    const body=el('div','details'),top=el('div','top'),meta=el('div','meta');
    top.append(el('strong',null,row.project||row.app),el('span','badge '+row.status,labels[row.status]));
    const clock=el('span');
    clocks.push({clock,row});
    const parts=[row.project && row.app,row.label||row.id.slice(0,6)];
    if (category[row.status]==='finished' && row.durationMs!=null) parts.push(elapsed(row.durationMs));
    if (row.stats?.files!=null) parts.push(row.stats.files+(row.stats.files===1?' file':' files')+' changed');
    if (row.stats?.tests!=null) parts.push(row.stats.tests+(row.stats.tests===1?' test':' tests')+' passed');
    for (const part of parts.filter(Boolean)) meta.append(el('span',null,part));
    meta.append(clock);
    body.append(top,meta);
    if (row.text) body.append(el('p',null,row.text));
    const buttons=el('div','controls');
    if (waiting) buttons.append(action('Review','review',row.id));
    if (row.terminal) buttons.append(action(row.terminal+' ↗','jump',row.id));
    article.append(body,buttons);
    host.append(article);
    if (row.id===selected) for (const b of buttons.children)
      if (b.dataset.action===focus.dataset.action) b.focus({preventScroll:true});
  }
  updateTime();
}
function receive(data) {
  rows=data.rows.sort((a,b)=>order.indexOf(category[a.status])-order.indexOf(category[b.status]));
  const {theme,accent}=data.appearance;
  Object.assign(document.documentElement.dataset,{theme,accent});
  if (info!==data.info) message(info=data.info);
  render();
}
for (const button of document.querySelectorAll('nav button')) button.onclick=()=>{
  filter=button.dataset.filter;
  render();
};
$('setup').onclick=()=>api.setup();
$('search').oninput=render;
document.onkeydown=e=>{ if (e.key==='Escape' && !$('search').value) api.close(); };
api.changed(receive);
api.list().then(receive);
setInterval(updateTime,1000);
