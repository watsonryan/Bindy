'use strict';
const api=window.preferences, $=id=>document.getElementById(id);
let state, recording=false;
let notificationState, changing=false;
function error(message='') {
  $('error').textContent=message;
  $('error').hidden=!message;
}
function pill(element,label,tone='') {
  element.dataset.tone=tone;
  element.textContent=label;
}
function label(key) {
  if (!state.mac) return key.replace('CommandOrControl','Ctrl');
  return key.replace('CommandOrControl+','⌘').replace('Control+','⌃').replace('Alt+','⌥').replace('Shift+','⇧');
}
function showKey() {
  $('record').textContent=recording ? 'Press keys…' : label(state.shortcut);
  $('record').classList.toggle('recording',recording);
  $('record').disabled=$('reset').disabled=state.override;
  $('keyhelp').textContent = state.override ? (state.registered ? 'Set by BINDY_SHORTCUT.' : 'BINDY_SHORTCUT unavailable.')
    : recording ? 'Use a modifier and a letter, digit or Space.'
    : state.registered ? 'Click the shortcut to change it.' : 'Shortcut unavailable. Choose another.';
}
function observed(seen) {
  for (const name of ['codex','claude']) {
    const last=seen[name];
    $(name).querySelector('small').textContent = last
      ? 'Last alert · '+({done:'Turn ended',question:'Question',approval:'Approval'})[last.kind]+' · '+new Date(last.time).toLocaleString()
      : 'No alerts since Bindy started';
  }
}
function showConnection(connection) {
  const label={interactive:'Interactive',alerts:'Notifications only',offline:'Alerts offline'}[connection.state];
  pill($('online'),connection.needsReview?'Finish setup':label,!connection.needsReview && connection.state==='interactive'?'ok':'warn');
  $('connection').textContent=connection.detail;
}
function render(next) {
  state=next;
  showAppearance(state.appearance);
  showConnection(state.connection);
  $('login').checked=state.login;
  $('login').disabled=!!state.loginError;
  $('privacy').textContent=state.private?'Previews are hidden.':'';
  showKey();
  observed(state.seen);
  error(state.loginError);
}
function showAppearance({theme,accent,animate,hideIdle}) {
  const root = document.documentElement;
  root.dataset.theme=theme;
  root.dataset.accent=accent;
  for (const radio of $('appearance').querySelectorAll('[type=radio]'))
    radio.checked=radio.value===(radio.name==='theme' ? theme : accent);
  $('animate').checked=animate;
  $('hideIdle').checked=!!hideIdle;
  $('hideIdle').closest('label').hidden=hideIdle===undefined;
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
function motionHint() {
  $('motionHint').textContent=reduced.matches?'Motion is off in your system settings.':'Turn off for a still companion.';
}
motionHint();
reduced.addEventListener('change',motionHint);
$('appearance').onchange=async ({target})=>{
  const key=target.name;
  const next={...state.appearance,[key]:target.type==='checkbox'?target.checked:target.value};
  const fields=$('appearance').querySelectorAll('input');
  for (const field of fields) field.disabled=true;
  try { state.appearance=await api.appearance(next); error(); }
  catch(e) { error(e.message); }
  finally {
    showAppearance(state.appearance);
    for (const field of fields) field.disabled=false;
    target.focus({preventScroll:true});
  }
};
const eventNames={
  Stop:'Turn finished', PreToolUse:'Questions',
  PermissionRequest:'Approvals', UserPromptSubmit:'Connect session'
};
function showGuide(info) {
  const checks=info.checks || [];
  $('hookGuide').hidden=!checks.length;
  if (!checks.length) return;
  const ready=h=>!h.issue && h.enabled && h.trust==='trusted';
  const count=checks.filter(ready).length;
  const complete=count===checks.length;
  const codex=$('codex');
  pill(codex.querySelector('.pill'),count+' of '+checks.length+' ready',complete?'ok':'warn');
  const next=checks.find(h=>!ready(h) && !h.issue && h.trust!=='unknown');
  const detail=codex.querySelector('p');
  detail.textContent=complete ? 'Try a prompt in Codex. Bindy will let you know when it finishes.'
    : ready(checks[0]) ? 'Turn finished alerts are ready. You can add the others below.'
    : info.detail;
  $('nextStep').hidden=!next;
  if (next) {
    $('stepTitle').textContent=next.event==='Stop'?'Get a pop-up when Codex finishes':eventNames[next.event];
    $('stepEvent').textContent=next.event;
    $('stepLabel').textContent=next.label || 'Unnamed hook';
    const keys=$('stepKeys');
    keys.replaceChildren();
    if (next.trust!=='trusted') keys.append('Press ',element('kbd','','t'),' on that entry to trust it.');
    if (!next.enabled) keys.append(next.trust!=='trusted'?' Then press ':'Press ',element('kbd','','Space'),' to enable it.');
    keys.append(' Return here to check.');
  }
  const list=$('checklist');
  list.replaceChildren();
  for (const h of checks) {
    const li=element('li','','');
    const status=ready(h)?'Ready':h.issue || h.trust==='unknown'?'Check':!h.enabled?'Disabled':h.trust==='modified'?'Changed':'Review';
    const badge=element('span','checkStatus',status);
    if (ready(h)) badge.classList.add('ready');
    li.append(element('span','',eventNames[h.event]),element('code','',h.event),badge);
    list.append(li);
  }
}

let copyTimer, previewTimer;
$('copyHooks').onclick=async()=>{
  try {
    await api.copyHooks();
    $('copyHooks').textContent='Copied';
    clearTimeout(copyTimer);
    copyTimer=setTimeout(()=>{ $('copyHooks').textContent='Copy /hooks'; },1800);
  } catch (e) { error(e.message); }
};
$('testPopup').onclick=async()=>{
  $('testPopup').disabled=true;
  clearTimeout(previewTimer);
  try {
    await api.testPopup();
    $('testResult').textContent='Sample sent. Try a real Codex prompt to check alerts.';
  } catch (e) { $('testResult').textContent=e.message; }
  finally {
    previewTimer=setTimeout(()=>{
      $('testPopup').disabled=false;
      $('testResult').textContent='Local preview only. No prompt is sent.';
    },2500);
  }
};
function lockHooks(disabled) {
  $('refresh').disabled=disabled;
  for (const button of document.querySelectorAll('[data-hook]')) button.disabled=disabled;
}
$('providers').onclick=async event=>{
  const request=event.target.dataset.hook;
  if (!request || !state?.canManageHooks) return;
  lockHooks(true);
  error();
  try {
    const result=$(event.target.closest('#codex')?'codexResult':'hookResult');
    result.textContent=request==='reloadCodex'?'Reloading Codex settings…':'';
    result.textContent=await api.hooks(request);
    await refresh();
  } catch(e) { $('codexResult').textContent=''; error(e.message); }
  finally { lockHooks(false); }
};
let previousTrust;
async function refresh() {
  lockHooks(true);
  $('refresh').textContent='Checking…';
  try {
    const statuses=await api.providers();
    for (const [name,info] of Object.entries(statuses)) {
      const row=$(name), installed=info.configured==='installed';
      row.querySelector('b span').textContent=info.version||(!info.path?'CLI not found':'');
      const text = {absent:'Not installed',partial:'Incomplete',unknown:'Check settings'}[info.configured] ||
        {trusted:'Trusted',disabled:'Disabled',untrusted:'Review in /hooks',partial:'Partial trust',unknown:'Trust unknown'}[info.trust];
      pill(row.querySelector('.pill'),(installed?'Installed · ':'')+text,
        info.trust==='trusted'?'ok':info.configured==='absent'?'':'warn');
      row.querySelector('p').textContent=name==='codex' && info.configured==='absent' && info.path
        ? 'Install to get alerts when Codex finishes or needs your input.' : info.detail;
      if (name==='codex') {
        showGuide(info);
        $('reloadHelp').hidden=!installed || !state.canReloadCodex;
        if (info.trust==='trusted' && previousTrust!=='trusted') $('codexResult').textContent='';
        previousTrust=info.trust;
      }
      const actions=row.querySelector('.actions');
      actions.hidden=!state.canManageHooks || !api.hooks;
      const install=actions.querySelector('button');
      install.hidden=name==='codex' && installed && info.trust!=='unknown';
      install.textContent=name==='codex' ? (installed || info.configured==='partial'?'Repair':'Install') :
        installed && info.interactive ? 'Use alerts only' : installed ? 'Reinstall alerts' : 'Install alerts';
      actions.lastElementChild.hidden=info.configured==='absent';
      if (name==='claude') actions.children[1].hidden=installed && info.interactive;
    }
  } catch(e) { error(e.message); }
  finally { lockHooks(false); $('refresh').textContent='Check again'; }
}
async function change(next) {
  recording=false;
  showKey();
  try { render(await api.shortcut(next)); } catch(e) { error(e.message); }
}
$('record').onclick=()=>{ recording=!recording; error(); showKey(); };
$('record').onblur=()=>{ if (recording) { recording=false; showKey(); } };
$('record').onkeydown=e=>{
  if (!recording || e.key==='Tab') return;
  e.preventDefault(); e.stopPropagation();
  if (e.key==='Escape') { recording=false; showKey(); return; }
  if (e.repeat || e.isComposing || ['Meta','Shift','Control','Alt'].includes(e.key)) return;
  const key=e.code==='Space'?'Space':e.code.match(/^(?:Key|Digit)([A-Z0-9])$/)?.[1];
  const mods=[];
  if (state.mac ? e.metaKey : e.ctrlKey) mods.push('CommandOrControl');
  if (state.mac && e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (!key || !mods.length) { error('Hold '+(state.mac?'Command, Option or Control':'Control or Alt')+' with a letter, digit or Space.'); return; }
  if (e.shiftKey) mods.push('Shift');
  change([...mods,key].join('+'));
};
$('login').onchange=async()=>{
  const desired=$('login').checked;
  $('login').disabled=true;
  try { render(await api.login(desired)); } catch(e) { render(state); error(e.message); }
};
$('reset').onclick=()=>change(state.standard);
$('done').onclick=()=>api.close();
$('refresh').onclick=refresh;
const tabs=['general','setup','notifications'];
function selectTab(tab) {
  if (!tabs.includes(tab) || (tab==='notifications' && !notificationState)) tab='general';
  for (const section of tabs) {
    const active=section===tab;
    $(section).hidden=$(section+'Help').hidden=!active;
    $(section+'Tab').setAttribute('aria-selected',String(active));
    $(section+'Tab').tabIndex=active?0:-1;
  }
  document.querySelector('main').scrollTop=0;
  if (tab==='notifications') showNotifications(notificationState);
  else $('history').replaceChildren();
  if (tab==='setup' && !$('refresh').disabled) refresh();
}
// Recheck once when the user comes back from Codex. No background polling.
window.addEventListener('focus',()=>{
  if (state && !$('setup').hidden && !$('refresh').disabled) refresh();
});
$('online').onclick=()=>selectTab('setup');
$('pausedSetup').onclick=()=>selectTab('notifications');
$('tabs').onclick=e=>{
  if (e.target.role==='tab') selectTab(e.target.getAttribute('aria-controls'));
};
$('tabs').onkeydown=e=>{
  if (!['ArrowLeft','ArrowRight','Home','End'].includes(e.key)) return;
  e.preventDefault();
  const index=tabs.indexOf(e.target.getAttribute('aria-controls'));
  const tab=e.key==='Home'?tabs[0]:e.key==='End'?tabs.at(-1)
    : tabs[(index+(e.key==='ArrowRight'?1:-1)+tabs.length)%tabs.length];
  selectTab(tab);
  $(tab+'Tab').focus();
};
const clock=new Intl.DateTimeFormat([], {hour:'numeric',minute:'2-digit'});
const day=new Intl.DateTimeFormat([], {month:'short',day:'numeric'});
const kinds={question:['?','Question'],approval:['!','Approval'],done:['■','Turn ended']};
function element(tag,cls,text) {
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
}
function historyRow(entry) {
  const li=document.createElement('li');
  const [symbol,label]=kinds[entry.kind];
  const icon=element('span','kind '+entry.kind,symbol);
  icon.setAttribute('aria-hidden','true');
  const body=element('div','entry','');
  const top=element('div','row','');
  const stamp=new Date(entry.time);
  const sameDay=new Date().toDateString()===stamp.toDateString();
  const when=element('time','',(sameDay?'':day.format(stamp)+' · ')+clock.format(stamp));
  when.dateTime=stamp.toISOString();
  when.title=stamp.toLocaleString();
  top.append(element('b','',label),when);
  const meta=element('div','meta',entry.app);
  if (entry.silenced) meta.append(element('span','quiet',entry.focused?'Focused pane':'Silenced'));
  body.append(top,meta);
  if (entry.text) body.append(element('p','',entry.text));
  const project=element('div','row project','');
  project.append(element('span','name',''),element('button','mute',''));
  body.append(project);
  li.append(icon,body);
  return li;
}
function setProject(row,projectId,label,muted) {
  const action=muted?'Unmute':'Mute';
  row.querySelector('.name').textContent=label;
  const button=row.querySelector('button');
  button.textContent=action+(row.classList.contains('project')?' project':'');
  button.setAttribute('aria-label',action+' project '+label);
  button.dataset.action=action.toLowerCase();
  button.dataset.projectId=projectId;
}
// Keep existing rows and keyboard focus when another session sends an alert.
function updateRows(list,items,create,update) {
  const kept=new Map([...list.children].map(node=>[node.dataset.id,node]));
  let next=list.firstElementChild;
  for (const item of items) {
    const id=String(item.id);
    const row=kept.get(id) || create(item);
    row.dataset.id=id;
    kept.delete(id);
    update(row,item);
    if (next!==row) list.insertBefore(row,next);
    next=row.nextElementSibling;
  }
  for (const row of kept.values()) row.remove();
}
function showNotifications(value) {
  notificationState=value;
  const {dnd,until,muted,history}=value;
  $('pausedSetup').hidden=!dnd && !until && !muted.length;
  $('pausedSetup').textContent=(dnd?'Do Not Disturb is on.':until?'Snoozed until '+clock.format(until)+'.':
    muted.length===1?'One project is muted.':muted.length+' projects are muted.')+' Open Notifications →';
  if ($('notifications').hidden) return;
  $('dnd').checked=dnd;
  $('quietFocused').closest('label').hidden=!state.mac || value.private || value.quietFocused===undefined;
  $('quietFocused').checked=!!value.quietFocused;
  $('paused').hidden=!dnd && !until;
  pill($('quietStatus'),dnd?'Paused':until?'Snoozed until '+clock.format(until):'On',dnd || until?'warn':'ok');
  $('total').textContent=history.length || '';
  $('clearHistory').hidden=$('history').hidden=!history.length;
  $('empty').hidden=!!history.length;
  $('historyHint').textContent='Last 50 alerts, kept until you quit Bindy.'+
    (value.private?' Private mode hides projects and previews.':'');
  const mutedIds=new Set(muted.map(project=>project.id));
  const names=new Map();
  function register(name,id) {
    if (id) names.set(name,names.has(name) && names.get(name)!==id ? null : id);
  }
  for (const {name,id} of muted) register(name,id);
  for (const {project,projectId} of history) register(project,projectId);
  const distinct=(name,id)=>names.get(name)===null ? name+' · '+id.slice(0,6) : name;
  $('muted').hidden=!muted.length;
  $('mutedTotal').textContent=muted.length;
  updateRows($('mutedList'),muted,()=>{
    const row=element('div','row','');
    row.append(element('b','name',''),element('button','mute',''));
    return row;
  },(row,{name,id})=>setProject(row,id,distinct(name,id),true));
  updateRows($('history'),history,historyRow,(row,{project,projectId})=>{
    const line=row.querySelector('.project');
    line.hidden=!projectId || !project || value.private;
    if (!line.hidden) setProject(line,projectId,distinct(project,projectId),mutedIds.has(projectId));
  });
}
async function updateNotifications(request) {
  if (changing) {
    $('dnd').checked=notificationState.dnd;
    $('quietFocused').checked=!!notificationState.quietFocused;
    return;
  }
  changing=true;
  error();
  $('notifications').setAttribute('aria-busy','true');
  try {
    // The main process sends changes here and to the tray together.
    await api.notifications(request);
  } catch(e) {
    showNotifications(notificationState);
    error(e.message);
  } finally {
    changing=false;
    $('notifications').removeAttribute('aria-busy');
  }
}
$('dnd').onchange=()=>updateNotifications({type:'dnd',enabled:$('dnd').checked});
$('quietFocused').onchange=()=>updateNotifications({type:'quietFocused',enabled:$('quietFocused').checked});
$('notifications').onclick=e=>{
  const {action,projectId,minutes}=e.target.dataset;
  if (action) updateNotifications({type:action,projectId});
  else if (minutes) updateNotifications({type:'snooze',minutes:Number(minutes)});
  else if (e.target===$('resume')) updateNotifications({type:'resume'});
  else if (e.target===$('clearHistory')) updateNotifications({type:'clear'});
};
window.addEventListener('keydown',e=>{ if(e.key==='Escape')api.close(); });
api.appearanceUpdated?.(appearance=>{
  if (state) { state.appearance=appearance; showAppearance(appearance); }
});
api.connection(showConnection);
api.observed(observed);
api.state().then(({tab,notifications,...next})=>{
  render(next);
  if (notifications) showNotifications(notifications);
  $('tabs').hidden=!notificationState;
  api.notificationsChanged?.(showNotifications);
  api.tabChanged?.(selectTab);
  selectTab(tab);
}).catch(e=>error(e.message));
