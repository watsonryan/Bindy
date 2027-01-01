'use strict';
const { app, BrowserWindow, dialog, screen, powerMonitor, ipcMain, Menu, clipboard, globalShortcut, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const { randomUUID } = require('node:crypto');
const {fitBounds,followPointer}=require('./display.cjs');
const {previousApp}=require('./return-focus.cjs');
const { Inbox } = require('../ui/inbox.js');
const { shortcuts } = require('./shortcut.cjs');
const { controls } = require('./controls.cjs');
const { listen, stateDir, privateDir } = require('./pipe.cjs');
const { terminalLabel, isTerminalFocused, canLocate, showTerminal, paneChooser } = require('./terminal.cjs');
const { providerStatus, replyStatus } = require('./status.cjs');
const { inspectHooks } = require('../bin/setup.cjs');
const { createClaude } = require('./claude.cjs');
const { createLive } = require('./live.cjs');
const { openCodex } = require('./transport.cjs');
const { modelPicker } = require('./models.cjs');
const models = modelPicker(stateDir());
const { createNotifications } = require('./notifications.cjs');
const { createFocusGate } = require('./focus.cjs');
let quickImages,quickHistory,dashboard;
function imagesForAsk() {
  return quickImages??=require('./attachments.cjs').createAttachments({imagesOnly:true});
}
const { createSessions } = require('./sessions.cjs');
const { createTiming } = require('./timing.cjs');
const { play } = require('./sounds.cjs');
const { appearanceStore } = require('./appearance.cjs');
const appearance = appearanceStore(stateDir());
const legacy = !!process.env.BINDY_REPO;
// The small transparent panel doesn't need a dedicated hardware compositor.
if (process.platform==='darwin' && !legacy) {
  app.disableHardwareAcceleration();
  app.dock?.hide();
}
const privateMode = process.env.BINDY_PRIVATE === '1';
const alertsOnly = privateMode || process.env.BINDY_ALERTS_ONLY === '1';
const notifications = createNotifications({dir:stateDir(),privateMode,onChange(){
  control?.notificationsChanged?.();
  updateActivity();
  if (live && win && !win.isDestroyed()) win.webContents.send('muted-projects',mutedProjects(),mutedSessions());
}});
function mutedProjects() { return notifications.snapshot().muted.map(p=>p.id); }
function mutedSessions() {
  return sessions.snapshot().filter(row=>notifications.sessionMuted(sessions.target(row.id))).map(row=>row.id);
}
let connection = {state:'offline',detail:'Not listening for alerts.'};
let codexReview = false, lastState, recoveryEnabled=false, codexConfig, claudeConfig;
const checkedHooks=new Set();
function onCodexStatus(status,rescan=false) {
  if (closing) return;
  codexConfig=status;
  codexReview = status.configured==='partial' || (status.configured==='installed' && status.trust!=='trusted');
  if (lastState) onState(lastState);
  const allowed=!!closePipe && !alertsOnly && !legacy && status.configured==='installed' && status.trust==='trusted';
  if (allowed && (rescan || !recoveryEnabled)) void bridge.recover();
  if (!allowed && recoveryEnabled) bridge.stopRecovery();
  recoveryEnabled=allowed;
}
function onState({active,detail}) {
  lastState={active,detail};
  const providers=replyStatus({online:!!closePipe,alertsOnly,codex:codexConfig,claude:claudeConfig,
    active,claudeReady:claude.listening});
  connection = {
    providers,
    state:!closePipe ? 'offline' : providers.some(p=>p.state==='interactive') ? 'interactive' : 'alerts',
    needsReview:codexReview,
    detail:!closePipe ? 'Not listening for alerts.' : codexReview ? 'Open Setup to see which Codex alerts need your permission.' : detail
  };
  control?.connection(connection);
  if (live && win && !win.isDestroyed()) win.webContents.send('connection-changed',connection);
}
const sessions=createSessions({dir:stateDir(),privateMode,alertsOnly,onChange(){
  dashboard?.refresh();
  updateActivity();
}});
// Only deadlines reach the clip. Never wake a sleeping renderer to perform.
function activity() {
  const {dnd,until,muted}=notifications.snapshot();
  const paused=dnd || until>Date.now();
  const working=paused || privateMode ? [] : sessions.snapshot()
    .filter(row=>row.status==='working' && row.startedAt!=null && !notifications.sessionMuted(sessions.target(row.id)) &&
      !muted.some(m=>m.id===sessions.target(row.id)?.projectId))
    .map(row=>row.startedAt);
  return {paused,working};
}
function updateActivity() {
  if (closing || (!live && !previewGesture)) return;
  const state=activity();
  if (state.paused && previewGesture) {
    endPreview();
    syncVisibility();
  }
  if (live && win && !win.isDestroyed()) win.webContents.send('activity-changed',state);
}
// Keep the Git, attachment and conversation readers off the resident startup
// path. Incoming alerts can update session state without constructing a viewer.
function sessionsWindow() {
  return dashboard??=require('./dashboard.cjs').createDashboard({
    sessions,appearance,dir:stateDir(),
    openCodex:alertsOnly || legacy ? null : openCodex,
    onDiscover:alertsOnly || legacy ? null : sessions.discover,
    discoverClaude:alertsOnly || legacy ? null : require('./claude-sessions.cjs').discoverClaude,
    onReview:id=>requestView('open-alerts',{id,ticket:sessions.target(id)?.ticket}),
    onSetup:()=>control?.openSettings('welcome')
  });
}
async function jump() {
  const dashboard=sessionsWindow();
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
      delete item.restored;
      ensureWindow();
    }
  }
});
const routeAlert = createFocusGate({probe:isTerminalFocused,deliver});
const allowApproval = require('./events.cjs').createApprovalFilter();
const bridge = createLive({ openCodex, emit:receive, onState, onSession:sessions.observe,
  onActivity:sessions.observe, onDelta:data=>dashboard?.delta(data) });
const claude = createClaude({ emit:receive, onObserved:event=>control?.observed(event),
  onUnavailable:()=>{if (!closing && lastState) onState(lastState);} });
let openingClaude;
async function refreshClaude() {
  if (legacy || closing) return false;
  if (openingClaude) await openingClaude;
  try { claudeConfig = inspectHooks('claude'); } catch { claudeConfig={configured:'unknown'}; }
  if (alertsOnly || !closePipe || !claudeConfig.interactive || claudeConfig.disabled || claudeConfig.configured!=='installed') {
    if (claude.listening) claude.close();
  } else if (!claude.listening) {
    openingClaude=claude.listen();
    await openingClaude;
    openingClaude=null;
  }
  if (!closing && lastState) onState(lastState);
  return claude.listening;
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
let backlog = new Inbox();
// Keep routing in the main process. A renderer may only identify an existing
// passive card, never supply a thread, approval or terminal to be restored.
const passiveCards=new Map();
const routes = new Map();
const mac = process.platform === 'darwin';
let requestedView = null, closing = false;
let restoreFocus,openingReview=false,capturing=false;
async function reviewQueue() {
  if (closing || openingReview) return;
  openingReview=true;
  try {
    const previous=await previousApp();
    if (closing) return;
    restoreFocus=previous;
    requestView('open-review');
  } finally { openingReview=false; }
}
async function share(kind) {
  if (closing || capturing || !mac || alertsOnly || legacy) return;
  capturing=true;
  try {
    const result=await require('./capture.cjs')[kind]();
    if (!closing && !result.cancelled) {
      if (kind==='selectedText' && result.error) result.textOnly=true;
      await sessionsWindow().compose(result);
    }
  } catch {
    if (!closing) sessionsWindow().open('Couldn’t capture that selection. Paste it into Send to session.');
  } finally { capturing=false; }
}
function requestView(view,request) {
  if (legacy || closing) return;
  if (view!=='open-review') restoreFocus=null;
  cancelRelease();
  if (!live) {
    requestedView = {view,request};
    ensureWindow();
    return;
  }
  if (!readerAnchor) followPointer(win,screen);
  if (view==='open-alerts') win.show();
  win.webContents.send(view,request);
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
    if (!added && !silenced && event.kind!=='closed') notifications.outcome(event.noticeId,'duplicate');
    control?.setCount(backlog.items.length);
    if (added && !silenced && event.kind !== 'closed') ensureWindow();
    return;
  }
  cancelRelease();
  showNotice(event);
  scheduleRelease();
}
function showNotice(event) {
  if (!win || win.isDestroyed()) return notifications.outcome(event.noticeId,'failed');
  const { target, ...notice } = event;
  const route={term:event.term,target,provider:event.provider,projectId:event.projectId,threadId:event.threadId};
  if (event.sessionId && !privateMode) {
    notice.sessionMuted=notifications.sessionMuted(event);
    const row=sessions.snapshot().find(r=>r.id===event.sessionId);
    if (row?.label) notice.label=row.label;
  }
  if (mac && event.provider==='claude' && event.projectId) {
    if (!alertsOnly) route.key=event.key;
    const session=sessions.target(event.sessionId);
    if (session && session.key===event.key && session.projectId===event.projectId) route.claudePid=session.claudePid;
  }
  const terminal = mac && terminalLabel(route,sessions.sharesProject);
  if (!event.ticket && !event.action && !event.receipt && event.kind!=='closed') {
    notice.passiveId=randomUUID();
    passiveCards.set(notice.passiveId,event);
    if (passiveCards.size>64) passiveCards.delete(passiveCards.keys().next().value);
  }
  if (terminal) {
    notice.terminal = terminal;
    notice.route = randomUUID();
    if (canLocate(event)) notice.findTab = true;
    routes.set(notice.route,route);
    if (routes.size > 64) routes.delete(routes.keys().next().value);
  }
  try { win.webContents.send('notice', notice); }
  catch { notifications.outcome(event.noticeId,'failed'); }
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
let previewTimer,previewGesture,previewIndex=0;
function endPreview() {
  clearTimeout(previewTimer);
  previewTimer=null;
  previewGesture=null;
}
function previewPersonality() {
  if (closing || !appearance.get().animate) return {ok:false,error:'Turn on animation to preview reactions.'};
  if (activity().paused) return {ok:false,error:'Resume notifications to preview a reaction.'};
  const {gestures}=require('../ui/personality.js');
  endPreview();
  cancelRelease();
  previewGesture=gestures[previewIndex++%gestures.length];
  // Only this explicit click may briefly show the hidden clip. Never
  // generate a fake notification, change a preference or take focus.
  ensureWindow();
  syncVisibility();
  return {ok:true};
}
function canHide() {
  return !legacy && appearance.get().hideIdle && (control?.hasTray || keys?.registered);
}
function cancelRelease() {
  clearTimeout(releaseTimer);
  releaseTimer = null;
  revision++;
}
function canRelease() {
  return !closing && live && compact && !job && !pending && !startupError && !quickImages?.snapshot().length &&
    canHide() && win && !win.isDestroyed() && !win.isVisible();
}
function scheduleRelease() {
  if (releaseTimer || !canRelease()) return;
  releaseTimer = setTimeout(()=>{
    releaseTimer = null;
    if (canRelease()) win.webContents.send('idle-check',revision);
  },4000);
  releaseTimer.unref();
}
// The renderer owns unsent text, chat output and reply drafts. Release it
// only after a fresh all-clear. New alerts and explicit opens invalidate it.
message('idle-ready', (token,chat,ids=[])=>{
  if (token!==revision || !canRelease()) return;
  if (!Array.isArray(ids) || ids.length>12 || ids.some(id=>!passiveCards.has(id))) return;
  const saved=new Inbox();
  for (const id of ids.slice().reverse()) {
    if (!saved.add({...passiveCards.get(id),restored:true})) return;
  }
  backlog=saved;
  passiveCards.clear();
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
  if (compact && canHide() && !previewGesture) {
    if (win.isVisible()) win.hide();
    scheduleRelease();
  } else {
    cancelRelease();
    if (!win.isVisible()) {
      if (legacy && !quiet) win.show();
      else win.showInactive();
    }
    // A sleeping clip may take longer to load than the gesture lasts.
    if (previewGesture && !previewTimer) {
      const {gestureDuration}=require('../ui/personality.js');
      win.webContents.send('preview-personality',previewGesture);
      previewTimer=setTimeout(()=>{endPreview();syncVisibility();},gestureDuration(previewGesture)+600);
      previewTimer.unref();
    }
  }
}
const quiet = !!failure || !legacy;
let quickFiles;
function reset() { session = null; provider = null; quickFiles=null; }
function indexReply(cwd,text) {
  if (!text.includes('](')) return;
  if (!quickFiles) {
    const files=require('./reply-files.cjs').createReplyFiles(cwd,()=>quickFiles===files);
    quickFiles=files;
  }
  quickFiles.index(text);
}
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
  win.setBounds(fitBounds({x,y,width,height},r));
}
function getQuickHistory() {
  if (privateMode || legacy) return;
  return quickHistory??=require('./quick-history.cjs').createQuickHistory({dir:stateDir(),vault:require('electron').safeStorage});
}
message('info', () => {
  const detail = { repo, failure, sleepingChat, legacy, canCompose:!alertsOnly && !legacy, connection, activity:activity(), muted:mutedProjects(), appearance:appearance.get(), modelPreferences:models.selected(), registered:!!keys?.registered, shortcut:keys?.shortcut || '', startupError, mac, custom: custom && path.isAbsolute(custom) ? path.basename(custom) : null };
  failure = null;
  detail.mutedSessions=mutedSessions();
  if (sleepingChat) detail.refs=quickFiles?.refs();
  detail.quickHistory=getQuickHistory()?.handle('status') ?? {disabled:true};
  return detail;
});
message('ready', () => {
  sleepingChat = null;
  live = true;
  syncVisibility();
  win.webContents.send('connection-changed',connection);
  updateActivity();
  for (const event of backlog.items.splice(0).reverse()) showNotice(event);
  if (requestedView) {
    const view = requestedView;
    requestedView = null;
    requestView(view.view,view.request);
  }
});
message('respond', (ticket,input) => {
  if (alertsOnly || legacy || typeof ticket !== 'string' || ticket.length !== 36)
    return {ok:false,error:'This request is unavailable. Check the terminal.'};
  if (control?.hasTest?.(ticket)) return control.submitTest(ticket,input);
  return claude.has(ticket) ? claude.submit(ticket,input) : bridge.submit(ticket,input);
});
message('notice-outcome',(id,outcome)=>notifications.outcome(id,outcome));
message('models', refresh => models.list(refresh===true));
message('model', (agent,value) => {
  try { busy(); models.choose(agent,value); return {ok:true}; }
  catch (e) { return {ok:false,error:e.message}; }
});
message('dashboard',()=>{ if (!legacy) sessionsWindow().open(); });
message('compose-session',id=>sessionsWindow().compose({id}));
message('compose-drop',sources=>sessionsWindow().compose({sources}));
message('view-changes',(id,turnId)=>{
  if (alertsOnly || legacy || typeof id!=='string' || !id || typeof turnId!=='string' || !turnId) return;
  if (sessions.target(id)?.provider==='codex') sessionsWindow().openConversation(id,'changes',turnId);
});
message('review-exit',async()=>{
  const restore=restoreFocus;
  restoreFocus=null;
  if (restore) await restore();
  if (!openingReview && win?.isFocused()) win.blur();
});
message('dismiss-notice',(id,time,reminder)=>{
  timing.cancel(reminder);
  sessions.dismiss(id,time);
});
message('settings', section => control?.openSettings(section));
message('mute-session', (id,enabled) => {
  const row=sessions.snapshot().find(r=>r.id===id);
  const route=row && sessions.target(id);
  if (!route || privateMode) return {error:'Session unavailable.'};
  try {
    notifications.setSessionMuted({...route,project:row.project},enabled);
    return {muted:mutedSessions()};
  } catch (err) { return {error:err.message}; }
});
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
  if (!term && saved.provider==='codex' && sessions.sharesProject(saved)) return 'ambiguous';
  if (linkOnly === true && canLocate(saved)) return showTerminal({term,target:saved.target});
  return showTerminal(saved,{sharesProject:sessions.sharesProject,choosePane:alertsOnly ? null : paneChooser(win)});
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
message('quick-history',(action,value)=>{
  if (privateMode || legacy) return {disabled:true};
  if (action==='init' || action==='open') busy();
  const result=getQuickHistory().handle(action,value,{repo});
  if (result.chat && (action==='init' || action==='open')) {
    reset();
    if (result.chat.sameProject) {
      const cwd=repo||path.join(stateDir(),'quick');
      result.chat.lines.forEach((line,i)=>{if (i%2) indexReply(cwd,line);});
      result.refs=quickFiles?.refs();
    }
  }
  return result;
});
message('reply-file',request=>quickFiles?.request(request,file=>shell.showItemInFolder(file)));
message('quick-images',async (action,value)=>{
  busy();
  const quickImages=imagesForAsk();
  pending=true;
  try {
    if (action==='remove') return {files:quickImages.remove(value)};
    if (action==='clear') {quickImages.clear();return {files:[]};}
    let sources;
    if (action==='pick') {
      const result=await dialog.showOpenDialog(win,{title:'Add images to Quick ask',
        filters:[{name:'Images',extensions:['png','jpg','jpeg']}],
        properties:['openFile','multiSelections','noResolveAliases']});
      if (result.canceled) return {canceled:true};
      sources=result.filePaths.map(path=>({path}));
    } else if (action==='add') sources=value;
    return {files:await quickImages.add(sources)};
  } catch (error) { return {error:error.message}; }
  finally { pending=false; scheduleRelease(); }
});
message('copy', text => { if (typeof text === 'string') clipboard.writeText(text); });
message('stop', () => job?.stop());
message('quit', () => app.quit());
message('focus-ask', focusQuickAsk);
message('release', () => win.blur());
let readerAnchor;
message('size', (folded, requested, reading) => {
  if (!Number.isFinite(requested)) return;
  compact = folded === true;
  // home() briefly lays out an expanded panel before the first ready message.
  if (live && !compact && previewGesture) endPreview();
  // Keep the original paperclip position even if the larger panel needs
  // to shift on screen to fit the available space.
  const b = readerAnchor || win.getBounds();
  const right = b.x + b.width, bottom = b.y + b.height;
  readerAnchor = reading === true && !compact ? b : null;
  const area = readerAnchor && screen.getDisplayNearestPoint({x:right-60,y:bottom-60}).workArea;
  const width = area ? Math.min(950,area.width) : compact ? 154 : 432;
  const height = area ? Math.min(780,area.height) : compact ? 150 : Math.max(250, Math.min(680, Math.ceil(requested)));
  fit(right - width, bottom - height, width, height);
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

message('ask', async ({ agent, prompt, write, model = '', imageIds=[] }) => {
  busy();
  let images;
  try {images=imagesForAsk().inputs(imageIds).map(file=>file.url);}
  catch {return {error:'Images changed. Review them before sending.'};}
  if (images.length && agent==='custom') return {error:'Remove images to use a custom command.'};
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
    job = require('./runner.cjs').run({
      provider, model, cwd, quick: !repo, prompt, session, write, custom, images,
      onEvent: event => { if (!win.isDestroyed()) win.webContents.send('progress', event); }
    });
    const result = await job.done;
    quickImages.clear();
    session = result.session;
    indexReply(cwd,result.text);
    return { text: result.text, resumable: !!session, refs:quickFiles?.refs() };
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
      onCompose:alertsOnly ? null : request=>sessionsWindow().compose(request),
      onTestQuestion:alertsOnly ? null : receive,
      onCapture:alertsOnly ? null : ()=>share('captureScreenshot'),
      onSelection:alertsOnly ? null : ()=>share('selectedText'),onReview:reviewQueue,
      keys, quickAsk, previewPersonality, onDashboard:()=>sessionsWindow().open(), onJump:jump, refreshClaude, onCodexStatus, notifications, online:!!closePipe, initialConnection:connection, appearance,
      onAppearance:value=>{
        endPreview();
        dashboard?.refresh();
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
    async function recoverCodex() {
      try {
        const config=inspectHooks('codex');
        if (config.configured==='absent') return onCodexStatus(config);
        onCodexStatus(await providerStatus('codex'),true);
      } catch { onCodexStatus({configured:'unknown'}); }
    }
    void recoverCodex();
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
    powerMonitor.on('resume',()=>{
      control?.notificationsChanged?.();
      void refreshClaude();
      void recoverCodex();
    });
    // Do not leave the clip on a disconnected monitor.
    const refit = () => {
      for (const panel of BrowserWindow.getAllWindows()) {
        if (panel.isDestroyed()) continue;
        const b=panel.getBounds();
        panel.setBounds(fitBounds(b,screen.getDisplayMatching(b).workArea));
      }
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
  endPreview();
  cancelRelease();
  timing.dispose();
  dashboard?.dispose();
  quickImages?.dispose();
  quickHistory?.flush();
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
