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
const keyRows={
  quick:{record:$('record'),off:$('off'),reset:$('reset'),help:$('keyhelp')},
  jump:{record:$('jumpRecord'),off:$('jumpOff'),reset:$('jumpReset'),help:$('jumpHelp')},
  dashboard:{record:$('dashboardRecord'),off:$('dashboardOff'),reset:$('dashboardReset'),help:$('dashboardHelp')}
};
const extraKeys={review:['Review decisions','Work through pending requests.'],
  capture:['Capture screenshot','Mark up an area before sharing.'],
  selection:['Send selected text','Review a selection before sending.']};
for (const [name,[title]] of Object.entries(extraKeys)) {
  const row=$('dashboardRow').cloneNode(true);
  row.id=name+'Row';
  row.querySelector('b').textContent=title;
  const controls={};
  for (const suffix of ['Record','Off','Reset','Help']) {
    const element=row.querySelector('#dashboard'+suffix);
    element.id=name+suffix;
    if (suffix!=='Help') element.setAttribute('aria-label',suffix+' shortcut for '+title);
    controls[suffix.toLowerCase()]=element;
  }
  keyRows[name]=controls;
  $('dashboardRow').parentElement.append(row);
}
function binding(name) {
  return state.shortcuts?.[name] || (name==='quick' ? state : null);
}
function showKey() {
  for (const [name,{record,off,reset,help}] of Object.entries(keyRows)) {
    const key=binding(name), active=recording===name;
    record.closest('.row').hidden=!key;
    if (!key) continue;
    const locked=name==='quick' && state.override;
    const combo=key.shortcut ? label(key.shortcut) : 'Set keys';
    record.textContent=active?'Press keys…':combo;
    record.title='Change shortcut · '+combo;
    record.setAttribute('aria-description',active?'Press a modifier and a key.':combo);
    record.classList.toggle('recording',active);
    record.setAttribute('aria-pressed',String(active));
    record.disabled=reset.disabled=locked;
    off.disabled=locked || !key.shortcut;
    help.textContent = locked ? (key.registered ? 'Set by BINDY_SHORTCUT.' : 'BINDY_SHORTCUT unavailable.')
      : active ? 'Use a modifier and a letter, digit, Enter or Space.'
      : !key.shortcut ? 'Shortcut off. Use the menu bar.'
      : !key.registered ? 'Shortcut unavailable. Choose another.'
      : name==='quick' ? 'Ask a separate question.'
      : name==='jump' ? 'Find the newest pending request.' : extraKeys[name]?.[1] || 'See active and recent sessions.';
  }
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
  const providers=connection.providers || [];
  const summary=providers.map(p=>p.app+' · '+p.label).join('  /  ');
  $('connection').textContent=summary || connection.detail;
  $('alertConnection').textContent=connection.state==='offline'?'Alert listener offline. Restart Bindy to reconnect.':
    summary || 'Listening for alerts.';
  for (const row of document.querySelectorAll('#providers article')) {
    const status=providers.find(p=>p.provider===row.id);
    const text=row.querySelector('.replyStatus');
    text.hidden=!status;
    if (status) pill(text,status.label,status.state==='interactive'?'ok':'warn');
  }
}
function showUpdates(value) {
  if (!state || !value) return;
  state.updates=value;
  const {native,automatic,version,available}=value;
  $('versionLabel').textContent='Bindy '+version;
  $('automaticUpdates').checked=automatic;
  $('automaticLabel').textContent=native?'Download updates automatically':'Check automatically';
  $('automaticInfo').textContent=native?'Check GitHub daily and install signed updates on quit.':'Check GitHub daily. No session data is sent.';
  $('updateCheck').disabled=['checking','downloading','ready'].includes(value.state);
  $('updateCheck').textContent=value.state==='available'?'View release':native?'Check & download':'Check for updates';
  $('updateStatus').textContent=({
    idle:native?'Signed updates install on quit.':'Manual installation for this build.',
    checking:'Checking GitHub…',downloading:'Downloading '+available+'…',
    available:available+' is available.',ready:'Ready to install on quit.',
    current:'Up to date.',error:'Couldn’t check or download. Try again later.'
  })[value.state];
}
async function updateAction(value) {
  try { showUpdates(await api.updates(value)); }
  catch (err) { showUpdates(state.updates);error(err.message); }
}
api.updatesChanged?.(showUpdates);
$('updateCheck').onclick=()=>updateAction(state.updates.state==='available'?'view':'check');
$('automaticUpdates').onchange=e=>updateAction(e.currentTarget.checked);
function render(next) {
  state=next;
  showUpdates(next.updates);
  showAppearance(state.appearance);
  showConnection(state.connection);
  $('welcomeLogin').checked=$('login').checked=state.login;
  $('welcomeLogin').disabled=$('login').disabled=!!state.loginError;
  $('privacy').textContent=state.private?'Previews are hidden.':'';
  showKey();
  observed(state.seen);
  error(state.loginError);
}
const personalityDescriptions={
  professional:'Subtle movement and straightforward alerts.',
  friendly:'Curious tilts, springy landings, winks and an occasional joke.',
  chaotic:'Bigger reactions, more antics and more frequent jokes.'
};
function showAppearance({theme,accent,animate,hideIdle,personality}) {
  $('welcomeIdle').checked=hideIdle;
  const root = document.documentElement;
  root.dataset.theme=theme;
  root.dataset.accent=accent;
  const selections={theme,accent,personality};
  for (const radio of $('appearance').querySelectorAll('[type=radio]'))
    radio.checked=radio.value===selections[radio.name];
  $('personality').hidden=!personality;
  $('personalityHint').textContent=personalityDescriptions[personality] || '';
  $('personalityStatus').textContent='';
  $('animate').checked=animate;
  $('hideIdle').checked=!!hideIdle;
  $('hideIdle').closest('label').hidden=hideIdle===undefined;
  motionHint();
}
const reduced=matchMedia('(prefers-reduced-motion: reduce)');
const preview=$('personalityPreview');
let savingAppearance=false, previewing=false;
function motionHint() {
  const disabled=reduced.matches?'Motion is off in your system settings.':
    !$('animate').checked?'Turn on animation to preview reactions.':'';
  $('motionHint').textContent=disabled || 'Turn off for a still companion.';
  preview.disabled=!!disabled || savingAppearance || previewing;
  preview.title=disabled || 'Preview a reaction on the paperclip';
}
reduced.addEventListener('change',motionHint);
preview.onclick=async ()=>{
  if (preview.disabled) return;
  previewing=true;
  motionHint();
  const status=$('personalityStatus');
  status.textContent='';
  try {
    const result=await api.previewPersonality();
    if (!result.ok) status.textContent=result.error;
  } catch (e) { status.textContent=e.message; }
  finally {
    previewing=false;
    motionHint();
  }
};
$('appearance').onchange=async ({target})=>{
  const key=target.name;
  const next={...state.appearance,[key]:target.type==='checkbox'?target.checked:target.value};
  const fields=$('appearance').querySelectorAll('input');
  savingAppearance=true;
  motionHint();
  for (const field of fields) field.disabled=true;
  try { state.appearance=await api.appearance(next); error(); }
  catch(e) { error(e.message); }
  finally {
    savingAppearance=false;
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

// Track real deliveries during this guide visit. A previous session, a
// permissions check, and a local preview cannot complete this step.
let providers, chosen;
const verified=new Set();
const cliButtons={codex:$('welcomeCodex'),claude:$('welcomeClaude')};
function showWelcome() {
  if ($('welcome').hidden) return;
  $('welcomeListener').textContent=state.online?'Listener ready':'Listener offline';
  if (providers && !chosen) chosen=!providers.codex.path && providers.claude.path?'claude':'codex';
  for (const [name,button] of Object.entries(cliButtons)) {
    const info=providers?.[name], selected=(chosen || 'codex')===name;
    button.setAttribute('aria-pressed',String(selected));
    button.querySelector('small').textContent=!info?'Checking…':info.path?'Detected':'Not found';
    $(name).hidden=!selected;
  }
  const info=providers?.[chosen];
  if (!info) return;
  const codex=chosen==='codex', name=codex?'Codex':'Claude Code';
  const connected=state.online && info.configured==='installed' && verified.has(chosen);
  $('welcomeStep').dataset.verified=String(connected);
  let title, hint;
  if (!state.online) {
    title='Restart Bindy to receive alerts';
    hint='Bindy couldn’t start its local listener.';
  } else if (connected) {
    title=name+' alert received';
    hint='You’re connected. Choose Done to return to work, or connect another CLI.';
  } else if (!info.path) {
    title='1 · Install '+name+' first';
    hint='If you already have it, check your PATH. Choose Check again when the CLI is available.';
  } else if (info.configured!=='installed') {
    title='1 · Connect '+name;
    hint=!state.canManageHooks?'Run setup for '+name+' in your terminal.'
      : info.configured==='unknown'?'Bindy couldn’t read the hook settings. Check the CLI configuration, then choose Check again.'
      : info.configured==='partial' && codex?'Choose Repair below to restore missing or outdated hooks.'
      : 'Choose '+(codex?'Install':'Install alerts')+' below. Review the change before Bindy updates your settings.';
  } else if (codex && info.trust!=='trusted' && !info.checks?.some(h=>h.event==='Stop' && h.enabled && h.trust==='trusted')) {
    title='2 · Review your Codex hooks';
    hint='Start with Stop for completion alerts. If /hooks is empty, reload Codex below or start a new chat. Then choose Check again.';
  } else if (!codex && info.trust==='disabled') {
    title='2 · Enable hooks in Claude Code';
    hint='Claude Code currently disables hooks. Review your settings and choose Check again.';
  } else {
    title=(codex?'3':'2')+' · Try a prompt';
    hint=(codex?'':'Restart Claude Code and review /hooks. ')+'Try a short prompt in '+name+'. We’ll confirm delivery here, even if pop-ups are silenced.';
  }
  $('welcomeTitle').textContent=title;
  $('welcomeHint').textContent=hint;
}
function setWelcome(open) {
  $('welcome').hidden=!open;
  $('guide').textContent=open?'All providers':'Setup guide';
  $('guide').setAttribute('aria-expanded',String(open));
  if (!open) {
    $('codex').hidden=$('claude').hidden=false;
    return;
  }
  chosen=undefined;
  verified.clear();
  showWelcome();
}
for (const [name,button] of Object.entries(cliButtons)) {
  button.onclick=()=>{ chosen=name; showWelcome(); };
}
$('guide').onclick=()=>selectTab($('welcome').hidden?'welcome':'setup');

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
    $('testResult').textContent='Sample sent. Try a real prompt to check alerts.';
  } catch (e) { $('testResult').textContent=e.message; }
  finally {
    previewTimer=setTimeout(()=>{
      $('testPopup').disabled=false;
      $('testResult').textContent='Local preview only. No prompt is sent.';
    },2500);
  }
};
function showTest() {
  if (!state) return;
  const pending=state.testState==='pending';
  const paused=notificationState?.dnd || notificationState?.until;
  const unavailable=!api.testQuestion || state.testState==='unavailable';
  const test=pending && notificationState?.history.find(e=>e.localTest);
  $('testQuestion').disabled=unavailable || (!pending && !!paused);
  $('testQuestion').textContent=pending?'Open inbox':'Ask test question';
  $('testQuestionResult').textContent=unavailable?'Replies are off in this mode.':
    test && ['failed','review','pinned','chat','inbox'].includes(test.outcome)?delivery(test)+' Open the inbox to reply.':
    pending?'Answer in the paperclip or open the inbox within two minutes.':
    paused?'Resume pop-ups below to try a question.':
    state.testState==='answered'?'Reply received. Your test answer stayed in Bindy.':
    state.testState==='expired'?'The test expired without a reply. Try again.':
    state.testState==='failed'?'The test could not finish. Try again.':
    'Test the paperclip locally. No agent receives your reply.';
}
api.testChanged?.(value=>{
  if (!state) return;
  state.testState=value;
  showTest();
});
$('testQuestion').onclick=async()=>{
  $('testQuestion').disabled=true;
  try { await api.testQuestion(); showTest(); }
  catch (e) { showTest(); $('testQuestionResult').textContent=e.message; }
};
$('checkSetup').onclick=()=>selectTab('setup');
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
    if (result.textContent && request!=='reloadCodex') verified.delete(event.target.closest('#codex')?'codex':'claude');
    await refresh();
  } catch(e) { $('codexResult').textContent=''; error(e.message); }
  finally { lockHooks(false); }
};
let previousTrust;
async function refresh() {
  lockHooks(true);
  $('refresh').textContent='Checking…';
  try {
    if (!$('welcome').hidden) {
      api.terminals().then(names=>{
        $('welcomeTerminals').textContent=names.length?'Found '+names.join(', '):'No terminal detected';
      }).catch(()=>{ $('welcomeTerminals').textContent='Terminal detection unavailable'; });
    }
    const statuses=await api.providers();
    providers=statuses;
    showWelcome();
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
async function change(name,value) {
  recording=false;
  showKey();
  try { render(await api.shortcut(name==='quick'?value:{name,value})); }
  catch(e) { error(e.message); }
}
for (const [name,{record,off,reset}] of Object.entries(keyRows)) {
  off.onclick=()=>change(name,'');
  reset.onclick=()=>change(name,binding(name).standard);
  record.onclick=()=>{ recording=recording===name?false:name; error(); showKey(); };
  record.onblur=()=>{ if (recording===name) { recording=false; showKey(); } };
  record.onkeydown=e=>{
    if (recording!==name || e.key==='Tab') return;
    e.preventDefault(); e.stopPropagation();
    if (e.key==='Escape') { recording=false; showKey(); return; }
    if (e.repeat || e.isComposing || ['Meta','Shift','Control','Alt'].includes(e.key)) return;
    const key=['Space','Enter'].includes(e.code)?e.code:e.code.match(/^(?:Key|Digit)([A-Z0-9])$/)?.[1];
    const mods=[];
    if (state.mac ? e.metaKey : e.ctrlKey) mods.push('CommandOrControl');
    if (state.mac && e.ctrlKey) mods.push('Control');
    if (e.altKey) mods.push('Alt');
    if (!key || !mods.length) {
      error('Hold '+(state.mac?'Command, Option or Control':'Control or Alt')+' with a letter, digit, Enter or Space.');
      return;
    }
    if (e.shiftKey) mods.push('Shift');
    change(name,[...mods,key].join('+'));
  };
}
$('welcomeKeys').onclick=()=>selectTab('general');
$('welcomeIdle').onchange=()=>{
  if ($('hideIdle').checked!==$('welcomeIdle').checked) $('hideIdle').click();
};
$('welcomeLogin').onchange=$('login').onchange=async e=>{
  const desired=e.currentTarget.checked;
  $('welcomeLogin').disabled=$('login').disabled=true;
  try { render(await api.login(desired)); } catch(e) { render(state); error(e.message); }
};
$('done').onclick=()=>api.close();
$('refresh').onclick=refresh;
const tabs=['general','setup','notifications'];
function selectTab(tab) {
  setWelcome(tab==='welcome');
  if (tab==='welcome') tab='setup';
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
function whyShown(entry) {
  if (entry.localTest) return 'Shown on request. Local test only.';
  const details=[];
  if (entry.focus==='unavailable') details.push('Bindy could not identify the originating pane.');
  if (entry.focus==='unconfirmed') details.push('Bindy could not confirm the originating pane was active.');
  if (entry.minimumSeconds) {
    if (entry.kind!=='done' || entry.failed) details.push('The duration filter applies only to successful turns.');
    else if (entry.knownDuration) details.push('The turn met the '+entry.minimumSeconds+' second minimum.');
    else details.push('Duration unknown, so Bindy skipped the time filter.');
  }
  return 'Shown. '+(details.join(' ') || 'No silence rule applied.');
}
function delivery(entry) {
  const reasons={
    dnd:'Do Not Disturb was on.', muted:'This project was muted.',
    session:'This session was muted.', completions:'Completion alerts were off.',
    focused:'You were in the originating terminal pane.',
    short:'The turn took less than '+entry.minimumSeconds+' seconds.'
  };
  const blocked=entry.cause==='snooze'?'Snoozed until '+clock.format(entry.until)+'.':reasons[entry.cause];
  const message={
    suppressed:blocked || 'Pop-ups were paused.',
    shown:whyShown(entry),
    grouped:'Shown with other sessions that finished together.',
    review:'In the inbox while you reviewed decisions.',
    chat:'In the inbox to keep Quick ask open.',
    pinned:'In the inbox to leave another request on screen.',
    inbox:'Added to the open inbox.',
    duplicate:'Skipped a duplicate or outdated alert.',
    restored:'Restored to the inbox without another pop-up.',
    reminder:'Reminded you after you left the originating pane.',
    reminderQueued:'Reminder added to the inbox while Bindy was open.',
    failed:'Bindy could not display this alert. Check the inbox or terminal.',
    unconfirmed:'Received. No pop-up confirmation from Bindy.'
  }[entry.outcome] || blocked || '';
  return message+(entry.uncertain?' Reply delivery uncertain. Check the terminal.':'');
}
function element(tag,cls,text) {
  const node=document.createElement(tag);
  node.className=cls;
  node.textContent=text;
  return node;
}
function historyRow(entry) {
  const li=document.createElement('li');
  const [symbol,label]=entry.failed ? ['×','Task failed'] : kinds[entry.kind];
  const icon=element('span','kind '+(entry.failed?'failed':entry.kind),symbol);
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
  if (entry.silenced) meta.append(element('span','quiet',entry.focused?'Focused pane':entry.short?'Short task':'Silenced'));
  body.append(top,meta);
  body.append(element('small','delivery',delivery(entry)));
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
const soundNames={done:'Completion',question:'Question',approval:'Approval',failed:'Failure'};
for (const [kind,name] of Object.entries(soundNames)) {
  const row=element('div','sound','');
  const label=element('label','',name);
  const input=document.createElement('input');
  input.type='range';
  input.min='0'; input.max='100';
  label.htmlFor=input.id='sound-'+kind;
  const output=element('output','','');
  output.setAttribute('for',input.id);
  input.oninput=()=>{
    output.textContent=Number(input.value)?input.value+'%':'Muted';
    input.setAttribute('aria-valuetext',output.textContent);
  };
  input.onchange=()=>updateNotifications({type:'sound',kind,volume:Number(input.value)});
  const preview=element('button','','Preview');
  preview.dataset.preview=kind;
  preview.setAttribute('aria-label','Preview '+name.toLowerCase()+' sound');
  preview.onclick=async()=>{
    error();
    preview.disabled=true;
    try { await api.previewSound({kind,volume:Number(input.value)||35}); }
    catch(e) { error(e.message); }
    finally { preview.disabled=false; }
  };
  row.append(label,input,output,preview);
  $('sounds').append(row);
}
function showSounds(sounds) {
  $('soundControls').hidden=!sounds || !api.previewSound;
  if ($('soundControls').hidden) return;
  let count=0;
  for (const kind of Object.keys(soundNames)) {
    const input=$('sound-'+kind);
    if (sounds[kind]) count++;
    if (input.matches(':active')) continue;
    input.value=sounds[kind] || 0;
    input.oninput();
  }
  $('soundSummary').textContent=count?count+' enabled':'All muted';
}
function pauseSummary({dnd,until,showCompletions,muted,mutedSessions=[]}) {
  if (dnd) return 'Do Not Disturb is on.';
  if (until) return 'Snoozed until '+clock.format(until)+'.';
  if (showCompletions===false) return 'Completion alerts are off.';
  if (muted.length && mutedSessions.length) return 'Projects and sessions are muted.';
  if (muted.length) return muted.length===1?'One project is muted.':muted.length+' projects are muted.';
  if (mutedSessions.length) return mutedSessions.length===1?'One session is muted.':mutedSessions.length+' sessions are muted.';
  return '';
}
function showNotifications(value) {
  notificationState=value;
  const {dnd,until,muted,mutedSessions=[],history}=value;
  const reason=pauseSummary(value);
  $('pausedSetup').hidden=!reason;
  $('pausedSetup').textContent=reason+' Open Notifications →';
  if ($('notifications').hidden) return;
  showTest();
  $('dnd').checked=dnd;
  $('quietFocused').closest('label').hidden=!state.mac || value.private || value.quietFocused===undefined;
  $('quietFocused').checked=!!value.quietFocused;
  $('remindSeconds').closest('label').hidden=$('quietFocused').closest('label').hidden ||
    !value.quietFocused || value.remindSeconds===undefined;
  $('remindSeconds').value=value.remindSeconds ?? 0;
  $('timing').hidden=value.minimumSeconds===undefined;
  $('showCompletions').checked=value.showCompletions!==false;
  $('minimumSeconds').disabled=$('groupCompletions').disabled=!$('showCompletions').checked;
  $('minimumSeconds').value=value.minimumSeconds ?? 0;
  $('groupCompletions').checked=!!value.groupCompletions;
  showSounds(value.sounds);
  $('paused').hidden=!dnd && !until;
  pill($('quietStatus'),dnd?'Paused':until?'Snoozed until '+clock.format(until):'On',dnd || until?'warn':'ok');
  $('total').textContent=history.length || '';
  $('clearHistory').hidden=$('history').hidden=!history.length;
  $('empty').hidden=!!history.length;
  $('historyHint').textContent='Last 50 alerts Bindy received, kept until you quit. Shown means the paperclip rendered the alert.'+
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
  function mutedRow() {
    const row=element('div','row','');
    row.append(element('b','name',''),element('button','mute',''));
    return row;
  }
  updateRows($('mutedList'),muted,mutedRow,(row,{name,id})=>setProject(row,id,distinct(name,id),true));
  $('mutedSessions').hidden=!mutedSessions.length;
  $('mutedSessionTotal').textContent=mutedSessions.length;
  updateRows($('mutedSessionList'),mutedSessions,mutedRow,(row,{name,app,id})=>{
    const label=[app,name,id.slice(0,6)].filter(Boolean).join(' · ');
    row.querySelector('.name').textContent=label;
    const button=row.querySelector('button');
    button.textContent='Unmute';
    button.setAttribute('aria-label','Unmute session '+label);
    button.onclick=()=>updateNotifications({type:'unmuteSession',id});
  });
  updateRows($('history'),history,historyRow,(row,entry)=>{
    const {project,projectId}=entry;
    const result=row.querySelector('.delivery');
    result.textContent=delivery(entry);
    result.dataset.issue=entry.outcome==='failed'||entry.uncertain===true;
    const line=row.querySelector('.project');
    line.hidden=!projectId || !project || value.private;
    if (!line.hidden) setProject(line,projectId,distinct(project,projectId),mutedIds.has(projectId));
  });
}
async function updateNotifications(request) {
  if (changing) {
    showNotifications(notificationState);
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
for (const type of ['minimumSeconds','remindSeconds']) {
  $(type).onchange=()=>updateNotifications({type,value:Number($(type).value)});
}
for (const type of ['showCompletions','groupCompletions']) {
  $(type).onchange=()=>updateNotifications({type,value:$(type).checked});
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
api.observed(({provider,...seen})=>{
  if (!state) return;
  state.seen=seen;
  observed(seen);
  if (!$('welcome').hidden && provider) {
    verified.add(provider);
    showWelcome();
  }
});
api.state().then(({tab,notifications,...next})=>{
  render(next);
  if (notifications) showNotifications(notifications);
  $('tabs').hidden=!notificationState;
  api.notificationsChanged?.(showNotifications);
  api.tabChanged?.(selectTab);
  selectTab(tab);
}).catch(e=>error(e.message));
