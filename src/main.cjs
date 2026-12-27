'use strict';
const { app, BrowserWindow, dialog, screen, powerMonitor, ipcMain, Menu, clipboard, globalShortcut } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { run } = require('./runner.cjs');

const { randomUUID } = require('node:crypto');
const { Inbox } = require('../ui/inbox.js');
const { shortcuts } = require('./shortcut.cjs');
const { controls } = require('./controls.cjs');
const { listen, stateDir, privateDir } = require('./pipe.cjs');
const { terminalLabel, isTerminalFocused, canLocate, showTerminal } = require('./terminal.cjs');
const { providerStatus } = require('./status.cjs');
const { inspectHooks } = require('../bin/setup.cjs');
const { createClaude } = require('./claude.cjs');
const { createLive } = require('./live.cjs');
const { openCodex } = require('./transport.cjs');
const { modelPicker } = require('./models.cjs');
const models = modelPicker(stateDir());
const { createNotifications } = require('./notifications.cjs');
const { createFocusGate } = require('./focus.cjs');
const { createDashboard } = require('./dashboard.cjs');
const { createSessions } = require('./sessions.cjs');
const { createTiming } = require('./timing.cjs');
const { play } = require('./sounds.cjs');
const { appearanceStore } = require('./appearance.cjs');
const appearance = appearanceStore(stateDir());
const legacy = !!process.env.BINDY_REPO;
// The small transparent panel doesn't need a dedicated hardware compositor.
if (process.platform==='darwin' && !legacy) app.disableHardwareAcceleration();
const privateMode = process.env.BINDY_PRIVATE === '1';
const alertsOnly = privateMode || process.env.BINDY_ALERTS_ONLY === '1';
const notifications = createNotifications({dir:stateDir(),privateMode,onChange(){
  control?.notificationsChanged?.();
  if (live && win && !win.isDestroyed()) win.webContents.send('muted-projects',mutedProjects());
}});
function mutedProjects() { return notifications.snapshot().muted.map(p=>p.id); }
let connection = {state:'offline',detail:'Not listening for alerts.'};
let codexReview = false, lastState;
const checkedHooks=new Set();
function onCodexStatus(status) {
  codexReview = status.configured==='partial' || (status.configured==='installed' && status.trust!=='trusted');
  if (lastState) onState(lastState);
}
function onState({active,detail}) {
  lastState={active,detail};
  connection = {
    state:!closePipe ? 'offline' : active ? 'interactive' : 'alerts',
    needsReview:codexReview,
    detail:!closePipe ? 'Not listening for alerts.' : codexReview ? 'Open Setup to see which Codex alerts need your permission.' : detail
  };
  control?.connection(connection);
  if (live && win && !win.isDestroyed()) win.webContents.send('connection-changed',connection);
}
const sessions=createSessions({privateMode,onChange:()=>dashboard.refresh()});
const dashboard=createDashboard({
  sessions, appearance,
  onReview:id=>requestView('open-alerts',id),
  onSetup:()=>control?.openSettings('welcome')
});
async function jump() {
  const id=sessions.latestAction();
  if (!id) return dashboard.open('No requests are waiting.');
  const reason=await dashboard.jump(id);
  if (reason) dashboard.open(reason);
}
const timing=createTiming({
  prefs:notifications, play, focused:isTerminalFocused,
  isPending:event=>sessions.pending(event.sessionId) &&
    (event.ticket ? sessions.target(event.sessionId)?.ticket===event.ticket :
     sessions.pending(event.sessionId,event.time)),
  remind(event) {
    if (closing) return false;
    if (live) win.webContents.send('reminder',event.reminderId);
    else {
      const item=backlog.items.find(n=>n.reminderId===event.reminderId);
      if (!item) return false;
      item.silenced=false;
      ensureWindow();
    }
  }
});
const routeAlert = createFocusGate({probe:isTerminalFocused,deliver});
const allowApproval = require('./events.cjs').createApprovalFilter();
const bridge = createLive({ openCodex, emit:receive, onState, onSession:sessions.observe });
const claude = createClaude({ emit:receive, onObserved:event=>control?.observed(event) });
let reviewingClaude = false;
async function refreshClaude() {
  if (alertsOnly || legacy || !closePipe) return false;
  let config;
  try { config = inspectHooks('claude'); } catch {}
  if (!config?.interactive || config.disabled || config.configured !== 'installed') {
    if (reviewingClaude) claude.close();
    reviewingClaude = false;
  } else if (!reviewingClaude) reviewingClaude = await claude.listen();
  return reviewingClaude;
}
function routeHook(event) {
  // A newly trusted hook can arrive before Settings is reopened. Recheck at
  // most once per kind per launch, never on a timer or in the alert path.
  if (codexReview && event.provider==='codex' && !checkedHooks.has(event.kind)) {
    checkedHooks.add(event.kind);
    void providerStatus('codex').then(onCodexStatus).catch(()=>{});
  }
  if (event.provider!=='codex') control?.observed(event);
  if (event.kind==='watch') sessions.observe(event);
  if (!alertsOnly) bridge.hook(event);
  else if (event.kind !== 'watch') receive(event);
}
let keys, control, closePipe, live = false, startupError = '';
const backlog = new Inbox();
const routes = new Map();
const mac = process.platform === 'darwin';
let requestedView = null, closing = false;
function requestView(view,id) {
  if (legacy || closing) return;
  cancelRelease();
  if (!live) {
    requestedView = {view,id};
    ensureWindow();
    return;
  }
  if (view==='open-alerts') win.show();
  win.webContents.send(view,id);
}
function quickAsk() { requestView('open-ask'); }
function focusQuickAsk() {
  if (win.isMinimized()) win.restore();
  if (compact) return;
  win.show();
  // macOS accessory apps can show a hidden panel without activating its
  // renderer. Only a deliberate Quick ask should take keyboard focus.
  if (mac) app.focus({steal:true});
  win.focus();
  win.webContents.focus();
}
function receive(event) {
  if (closing || !allowApproval(event)) return;
  if (event.provider==='codex') control?.observed(event);
  delete event.previewKey;
  sessions.observe(event);
  routeAlert(event, mac && notifications.shouldCheckFocus(event));
}
function deliver(event,focused) {
  if (closing) return;
  const silenced = notifications.record(event,focused);
  // The optional Claude hook is synchronous. Quiet mode must not hold the
  // terminal open waiting for an invisible decision or grant permission.
  if (silenced && event.ticket && claude.has(event.ticket)) {
    claude.submit(event.ticket,{decision:'terminal'});
    return;
  }
  event.silenced = silenced;
  if (privateMode) {
    delete event.projectId;
    event.text = ''; event.project = '';
    delete event.threadId; delete event.turnId; delete event.target;
  }
  timing.incoming(event,focused);
  if (!live) {
    const added = backlog.add(event);
    control?.setCount(backlog.items.length);
    if (added && !silenced && event.kind !== 'closed') ensureWindow();
    return;
  }
  cancelRelease();
  showNotice(event);
  scheduleRelease();
}
function showNotice(event) {
  if (!win || win.isDestroyed()) return;
  const terminal = mac && terminalLabel(event);
  const { target, ...notice } = event;
  if (terminal) {
    notice.terminal = terminal;
    notice.route = randomUUID();
    if (canLocate(event)) notice.findTab = true;
    routes.set(notice.route,{term:event.term,target,provider:event.provider,projectId:event.projectId});
    if (routes.size > 64) routes.delete(routes.keys().next().value);
  }
  win.webContents.send('notice', notice);
}
const index = path.join(__dirname, '../ui/index.html');
const custom = process.env.BINDY_CLI;
let repo = process.env.BINDY_REPO ? path.resolve(process.env.BINDY_REPO) : null;
let failure = null;
if (process.env.BINDY_FAILURE === '1') {
  try {
    const f = JSON.parse(fs.readFileSync(0, 'utf8'));
    if (typeof f.command === 'string' && typeof f.tail === 'string' && Number.isInteger(f.code)) {
      failure = { command: f.command.slice(0, 80), code: f.code, tail: f.tail.slice(-4096) };
    }
  } catch { /* No valid capture. Open the ordinary prompt. */ }
}
delete process.env.BINDY_FAILURE;
delete process.env.BINDY_REPO;

let win, job, provider = null, session = null, dragging = null;
let pending = false;
let compact = true, painted = false;
let releaseTimer, revision = 0, corner, sleepingChat = null;
function canHide() {
  return !legacy && appearance.get().hideIdle && (control?.hasTray || keys?.registered);
}
function cancelRelease() {
  clearTimeout(releaseTimer);
  releaseTimer = null;
  revision++;
}
function canRelease() {
  return !closing && live && compact && !job && !pending && !startupError &&
    canHide() && win && !win.isDestroyed() && !win.isVisible();
}
function scheduleRelease() {
  if (releaseTimer || !canRelease()) return;
  releaseTimer = setTimeout(()=>{
    releaseTimer = null;
    if (canRelease()) win.webContents.send('idle-check',revision);
  },8000);
  releaseTimer.unref();
}
// The renderer owns unsent text, chat output and reply drafts. Release it
// only after a fresh all-clear. New alerts and explicit opens invalidate it.
message('idle-ready', (token,chat)=>{
  if (token!==revision || !canRelease()) return;
  // Conversation state is inert text in this process, never serialized to disk.
  // Requests with open decisions and active jobs keep their original renderer.
  sleepingChat = chat;
  const panel = win;
  const b = panel.getBounds();
  corner = {right:b.x+b.width,bottom:b.y+b.height};
  live = painted = false;
  win = null;
  routes.clear();
  dragging = null;
  panel.destroy();
});
function syncVisibility() {
  // Wait for the renderer to send the initial layout. Showing on the first
  // paint alone can flash the full Quick ask window during a hidden launch.
  if (!painted || !live || !win || win.isDestroyed()) return;
  if (compact && canHide()) {
    if (win.isVisible()) win.hide();
    scheduleRelease();
  } else {
    cancelRelease();
    if (win.isVisible()) return;
    if (legacy && !quiet) win.show();
    else win.showInactive();
  }
}
const quiet = !!failure || !legacy;
function reset() { session = null; provider = null; }
function busy() { if (job || pending) throw Error('A turn is already in progress.'); }
function message(name, fn) {
  ipcMain.handle(name, (event, ...args) => {
    if (!win || win.isDestroyed()) return;
    if (event.sender !== win.webContents || event.senderFrame !== win.webContents.mainFrame ||
        event.senderFrame.url !== pathToFileURL(index).href) throw Error('Unknown window.');
    return fn(...args);
  });
}
function fit(x, y, width, height) {
  const r = screen.getDisplayNearestPoint({ x: x + width - 60, y: y + height - 60 }).workArea;
  const clamp = (v, min, max) => Math.max(min, Math.min(max, Math.round(v)));
  win.setBounds({ x: clamp(x, r.x, r.x + r.width - width), y: clamp(y, r.y, r.y + r.height - height),
    width, height });
}
message('info', () => {
  const detail = { repo, failure, sleepingChat, legacy, connection, muted:mutedProjects(), appearance:appearance.get(), modelPreferences:models.selected(), registered:!!keys?.registered, shortcut:keys?.shortcut || '', startupError, mac, custom: custom && path.isAbsolute(custom) ? path.basename(custom) : null };
  failure = null;
  return detail;
});
message('ready', () => {
  sleepingChat = null;
  live = true;
  syncVisibility();
  win.webContents.send('connection-changed',connection);
  for (const event of backlog.items.splice(0).reverse()) showNotice(event);
  if (requestedView) {
    const view = requestedView;
    requestedView = null;
    requestView(view.view,view.id);
  }
});
message('respond', (ticket,input) => {
  if (alertsOnly || legacy || typeof ticket !== 'string' || ticket.length !== 36)
    return {ok:false,error:'This request is unavailable. Check the terminal.'};
  return claude.has(ticket) ? claude.submit(ticket,input) : bridge.submit(ticket,input);
});
message('models', refresh => models.list(refresh===true));
message('model', (agent,value) => {
  try { busy(); models.choose(agent,value); return {ok:true}; }
  catch (e) { return {ok:false,error:e.message}; }
});
message('dashboard',()=>{ if (!legacy) dashboard.open(); });
message('dismiss-notice',(id,time,reminder)=>{
  timing.cancel(reminder);
  sessions.dismiss(id,time);
});
message('settings', section => control?.openSettings(section));
message('mute-project', (projectId,enable) => {
  if (typeof enable !== 'boolean' || privateMode) return {error:'Project muting unavailable.'};
  try {
    notifications.change({type:enable?'mute':'unmute',projectId});
    return {muted:mutedProjects()};
  } catch (err) { return {error:err.message}; }
});
message('count', n => control?.setCount(n));
message('detach', () => { busy(); repo = null; reset(); });
message('terminal', (term, route, linkOnly) => {
  if (!mac || typeof term!=='string') return false;
  const saved = routes.get(route);
  if (!saved || saved.term !== term) return 'expired';
  if (linkOnly === true && canLocate(saved)) return showTerminal({term,target:saved.target});
  return showTerminal(saved);
});
message('folder', async () => {
  busy();
  pending = true;
  try {
    const result = await dialog.showOpenDialog(win, {
      title: 'Choose a trusted project', properties: ['openDirectory'], defaultPath: repo || app.getPath('home')
    });
    if (result.canceled) return null;
    repo = result.filePaths[0];
    reset();
    return repo;
  } finally { pending = false; }
});
message('new', () => { busy(); reset(); });
message('copy', text => { if (typeof text === 'string') clipboard.writeText(text); });
message('stop', () => job?.stop());
message('quit', () => app.quit());
message('focus-ask', focusQuickAsk);
message('release', () => win.blur());
message('size', (folded, requested) => {
  if (!Number.isFinite(requested)) return;
  compact = folded === true;
  const width = compact ? 154 : 432;
  const height = compact ? 150 : Math.max(250, Math.min(680, Math.ceil(requested)));
  const b = win.getBounds();
  fit(b.x + b.width - width, b.y + b.height - height, width, height);
  syncVisibility();
});
message('move', action => {
  const pt = screen.getCursorScreenPoint();
  if (action === 'begin') dragging = { pt, b: win.getBounds() };
  if (action === 'end') dragging = null;
  if (action === 'move' && dragging) {
    const { pt: start, b } = dragging;
    fit(b.x + pt.x - start.x, b.y + pt.y - start.y, b.width, b.height);
  }
});

message('ask', async ({ agent, prompt, write, model = '' }) => {
  busy();
  if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 64000)
    return { error: 'Enter a prompt under 64,000 characters.' };
  if (!repo && write) return { error: 'Choose a project before enabling edits.' };
  if (model !== (models.selected()[agent] ?? ''))
    return {error:'Check the selected model and try again.'};
  if (provider !== agent) reset();
  provider = agent;
  write = write === true && provider === 'codex';
  pending = true;
  try {
    const cwd = repo || privateDir(path.join(privateDir(stateDir()), 'quick'));
    if (write || provider === 'custom') {
      const { response } = await dialog.showMessageBox(win, {
        type: 'warning', message: write ? 'Allow Codex to edit this project for one turn?' : 'Run your custom CLI?',
        detail: (write ? 'Codex can edit files and run commands in ' + repo + '. Stopping does not undo changes.'
          : custom + ' will run in ' + cwd + ' with your own permissions. Bindy imposes no sandbox on this executable.'),
        buttons: ['Cancel', write ? 'Allow this turn' : 'Run'], defaultId: 0, cancelId: 0
      });
      if (response !== 1) return { canceled: true };
    }
    job = run({
      provider, model, cwd, quick: !repo, prompt, session, write, custom,
      onEvent: event => { if (!win.isDestroyed()) win.webContents.send('progress', event); }
    });
    const result = await job.done;
    session = result.session;
    return { text: result.text, resumable: !!session };
  } catch (err) {
    return { error: err.message || 'The CLI stopped.' };
  } finally { job = null; pending = false; scheduleRelease(); }
});

function ensureWindow() {
  if (closing || (win && !win.isDestroyed())) return;
  const r = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
  compact = true;
  live = painted = false;
  win = new BrowserWindow({
    width: 432, height: 520, x: r.x + r.width - 462, y: r.y + r.height - 540,
    title: 'Bindy', show: false, frame: false, transparent: true, hasShadow: false,
    // Passive alerts must respond to the first click while another app has focus.
    acceptFirstMouse: mac && !legacy,
    resizable: false, maximizable: false, fullscreenable: false, alwaysOnTop: true, autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'), sandbox: true, contextIsolation: true,
      nodeIntegration: false, spellcheck: false, partition: 'bindy'
    }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, reply) => reply(false));
  if (corner) fit(corner.right-432,corner.bottom-520,432,520);
  if (mac && !legacy)
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true, skipTransformProcessType:true });
  const panel = win;
  if (!legacy) panel.on('close',event=>{
    if (closing || panel!==win) return;
    event.preventDefault();
    panel.webContents.send('collapse');
  });
  panel.once('closed',()=>{
    if (win!==panel) return;
    win=null;
    live=painted=false;
    if (!closing) app.quit();
  });
  panel.once('ready-to-show', () => {
    if (win===panel) { painted=true; syncVisibility(); }
  });
  panel.loadFile(index);
}

app.whenReady().then(() => {
  if (!legacy) {
    try { closePipe = listen(routeHook); }
    catch (err) {
      if (err.message === 'Bindy is already listening.') { console.log(err.message); app.quit(); return; }
      startupError = 'Alerts offline. ' + err.message;
    }
    void refreshClaude();
    onState({active:0,detail:alertsOnly ? 'Interactive responses are off.' :
      'Waiting for a verified terminal thread. Check hook trust below.'});
    keys = shortcuts(globalShortcut, quickAsk, stateDir(), process.env.BINDY_SHORTCUT);
    if (!keys.registered && keys.shortcut) startupError += ' Shortcut unavailable. Choose another in Settings.';
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ role: 'appMenu' }] : []), { role: 'editMenu' }, { role: 'windowMenu' }
  ]));
  if (!legacy) {
    if (mac) app.setActivationPolicy('accessory');
    control = controls({
      keys, quickAsk, onDashboard:()=>dashboard.open(), onJump:jump, refreshClaude, onCodexStatus, notifications, online:!!closePipe, initialConnection:connection, appearance,
      onAppearance:value=>{
        dashboard.refresh();
        if (!value.hideIdle) ensureWindow();
        if (live) win.webContents.send('appearance-changed',value);
        syncVisibility();
      },
      onKey:data=>{
        if ((data.registered || !data.shortcut) && closePipe) startupError = '';
        if (live) win.webContents.send('shortcut-changed',{ ...data, startupError });
      },
      onAlerts:() => requestView('open-alerts')
    });
    try {
      if (inspectHooks('codex').configured!=='absent')
        void providerStatus('codex').then(onCodexStatus).catch(()=>{});
    } catch { /* Report configuration issues in Settings. */ }
    if (closePipe && (!process.env.BINDY_HOME || process.env.BINDY_WELCOME==='1')) {
      // Existing installations retain their startup behavior.
      try {
        const dir=stateDir();
        if (!['appearance.json','notifications.json','shortcut.json'].some(name=>fs.existsSync(path.join(dir,name)))) {
          fs.writeFileSync(path.join(dir,'welcomed'),'1\n',{flag:'wx',mode:0o600});
          control.openSettings('welcome');
        }
      } catch { /* Already welcomed. Setup remains available from the menu. */ }
    }
    powerMonitor.on('resume',()=>control?.notificationsChanged?.());
    // Do not leave the clip on a disconnected monitor.
    const refit = () => {
      if (!win || win.isDestroyed()) return;
      const {x,y,width,height} = win.getBounds();
      fit(x,y,width,height);
    };
    screen.on('display-removed', refit);
    screen.on('display-metrics-changed', refit);
  }
  if (!canHide() || startupError) ensureWindow();
  app.on('activate', () => {
    if (!legacy && !win?.isVisible() && !BrowserWindow.getFocusedWindow()) quickAsk();
  });
});
app.on('before-quit', () => {
  closing = true;
  cancelRelease();
  timing.dispose();
  dashboard.dispose();
  sessions.dispose();
  notifications.dispose();
  job?.stop();
  keys?.dispose();
  claude.close();
  bridge.close();
  control?.dispose();
  closePipe?.();
});
// An idle resident can have just the menu icon and no BrowserWindow.
app.on('window-all-closed', () => { if (legacy) app.quit(); });

// Used by the native integration test to invoke the same actions as the menu.
module.exports = { quickAsk };
