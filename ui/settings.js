'use strict';
const api=window.preferences, $=id=>document.getElementById(id);
let state, recording=false;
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
  pill($('online'),connection.needsReview?'Review /hooks':label,!connection.needsReview && connection.state==='interactive'?'ok':'warn');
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
    $('hookResult').textContent=await api.hooks(request);
    await refresh();
  } catch(e) { error(e.message); }
  finally { lockHooks(false); }
};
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
      row.querySelector('p').textContent=info.detail;
      const actions=row.querySelector('.actions');
      actions.hidden=!state.canManageHooks || !api.hooks;
      actions.querySelector('button').textContent=name==='codex' ? (installed?'Reinstall':'Install') :
        installed && info.interactive ? 'Use alerts only' : installed ? 'Reinstall alerts' : 'Install alerts';
      actions.lastElementChild.hidden=info.configured==='absent';
      if (name==='claude') actions.children[1].hidden=installed && info.interactive;
    }
  } catch(e) { error(e.message); }
  finally { lockHooks(false); $('refresh').textContent='Refresh'; }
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
window.addEventListener('keydown',e=>{ if(e.key==='Escape')api.close(); });
api.appearanceUpdated?.(appearance=>{
  if (state) { state.appearance=appearance; showAppearance(appearance); }
});
api.connection(showConnection);
api.observed(observed);
api.state().then(next=>{ render(next); return refresh(); }).catch(e=>error(e.message));
