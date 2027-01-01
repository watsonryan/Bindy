'use strict';
const { execFile } = require('node:child_process');

const terminals = {
  Apple_Terminal: ['Terminal', 'com.apple.Terminal'],
  'iTerm.app': ['iTerm', 'com.googlecode.iterm2'],
  vscode: ['VS Code', 'com.microsoft.VSCode'],
  WezTerm: ['WezTerm', 'com.github.wez.wezterm'],
  ghostty: ['Ghostty', 'com.mitchellh.ghostty'],
  tmux: ['tmux', null]
};

// iTerm2's documented reveal URL accepts the full ITERM_SESSION_ID. Keep the
// session UUID, since tab or pane indices alone can be reassigned.
// https://iterm2.com/documentation-url-scheme.html
const session = /^w\d{1,6}t\d{1,6}p\d{1,6}:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
const tmuxTarget = /^tmux:[1-9]\d{0,7}:%\d{1,10}$/;
const pane = /^(0|[1-9]\d{0,9})$/;
const extension = /^code:[1-9]\d{0,7}$/;
const has = term=>typeof term==='string' && Object.hasOwn(terminals,term);
function canTarget(event) {
  if (!has(event?.term) || typeof event.target!=='string') return false;
  const {term,target} = event;
  if (tmuxTarget.test(target)) return ['tmux','iTerm.app','Apple_Terminal'].includes(term);
  switch(term) {
    case 'iTerm.app': return session.test(target);
    case 'Apple_Terminal':
    case 'ghostty': return target==='local';
    case 'WezTerm': return pane.test(target);
    case 'vscode': return extension.test(target);
    default: return false;
  }
}

function canLocate(event) {
  return canTarget(event) && event.term==='iTerm.app' && session.test(event.target) &&
    event.provider === 'codex' && typeof event.projectId === 'string' && /^[a-f0-9]{16}$/.test(event.projectId);
}

// A recovered Codex thread has no hook environment. Offer a lookup only
// on a click, and never use it as evidence for silencing a notification.
function canFindTmux(event) {
  return event?.term==='' && !event.target && event.provider==='codex' && !!event.threadId &&
    /^[a-f0-9]{16}$/.test(event.projectId);
}

// This PID comes from local discovery only. It cannot authorize passive
// focus checks or be supplied by a hook through the notification pipe.
function canFindClaude(event) {
  return event?.term==='' && !event.target && event.provider==='claude' &&
    Number.isSafeInteger(event.claudePid) && event.claudePid>0 &&
    typeof event.projectId==='string' && /^[a-f0-9]{16}$/.test(event.projectId);
}

function terminalLabel(event,sharesProject) {
  const term = event?.term;
  if (canFindClaude(event)) return 'Terminal';
  if (canFindTmux(event) && process.platform==='darwin' && !sharesProject?.(event) &&
      require('node:fs').existsSync('/tmp/tmux-'+process.getuid()+'/default')) return 'tmux pane';
  if (!has(term)) return '';
  if (!canTarget(event)) return term==='tmux' ? '' : terminals[term][0];
  if (tmuxTarget.test(event.target)) return 'tmux pane';
  return terminals[term][0] + (term==='vscode' ? ' terminal' :
    term==='Apple_Terminal' || term==='iTerm.app' ? ' tab' : ' pane');
}

async function readTmuxLabels(targets,{platform=process.platform,exec=execFile}={}) {
  if(platform!=='darwin' || !targets.size || (exec===execFile &&
      !require('node:fs').existsSync('/tmp/tmux-'+process.getuid()+'/default'))) return new Map();
  return require('./terminal-adapters.cjs').tmuxLabels(targets,exec);
}

// Bind the click to the same Claude session even if another client is
// running in the same folder or the original process has been resumed.
async function refreshClaude(event,discover) {
  const {normalize}=require('./events.cjs');
  const rows=await discover();
  let sibling=false;
  for(const {id,cwd,pid} of rows || []) {
    const hint=normalize('claude',{hook_event_name:'UserPromptSubmit',session_id:id,cwd},{});
    if(hint.key!==event.key) {
      if(hint.projectId===event.projectId) sibling=true;
      continue;
    }
    if(hint.projectId!==event.projectId || !Number.isSafeInteger(pid) || pid<=0) return null;
    if(event.term==='vscode' || event.term==='WezTerm') return {...event,claudePid:pid};
    return {...event,term:'',target:undefined,claudePid:pid};
  }
  return event.claudePid || sibling ? null : event;
}

// Preserve only validated route data for internally reconstructed events.
const forwarded = Symbol('local route');
function routeEnv(event) {
  return {TERM_PROGRAM:event?.term,[forwarded]:canTarget(event) ? event.target : undefined};
}

function origin(env) {
  const term = env.TERM_PROGRAM;
  if (Object.hasOwn(env,forwarded)) return env[forwarded] ? {term,target:env[forwarded]} : {term:has(term)?term:''};
  const plain = {term:has(term) && term!=='tmux' ? term : ''};
  if (env.STY || env.ZELLIJ || env.ZELLIJ_SESSION_NAME || env.SSH_CONNECTION || env.SSH_TTY) return plain;
  if (env.TMUX || env.TMUX_PANE) {
    const m = typeof env.TMUX==='string' && env.TMUX.match(/^\/(?:private\/)?tmp\/tmux-(\d+)\/default,([1-9]\d{0,7}),\d+$/);
    if (!m || m[1]!==String(process.getuid()) || typeof env.TMUX_PANE!=='string' || !/^%\d{1,10}$/.test(env.TMUX_PANE)) return plain;
    const host = term==='iTerm.app' || (term==='tmux' && session.test(env.ITERM_SESSION_ID)) ? 'iTerm.app' :
      term==='Apple_Terminal' ? term : 'tmux';
    return {term:host,target:'tmux:'+m[2]+':'+env.TMUX_PANE};
  }
  let target;
  if (term==='iTerm.app') target=env.ITERM_SESSION_ID;
  if (term==='WezTerm') target=env.WEZTERM_PANE;
  if (term==='vscode' && typeof env.BINDY_VSCODE_PID==='string') target='code:'+env.BINDY_VSCODE_PID;
  // The marker enables a live lookup, never a tab number or a path from a hook.
  if ((term==='Apple_Terminal' || term==='ghostty') &&
      !env.ITERM_SESSION_ID && (!env.TERM_SESSION_ID || /^[a-f0-9-]{36}$/i.test(env.TERM_SESSION_ID))) target='local';
  return canTarget({term,target}) ? {term,target} : plain;
}

async function isTerminalFocused(event,{platform=process.platform,exec=execFile}={}) {
  if (platform!=='darwin' || !canTarget(event)) return false;
  if (event.term==='iTerm.app' && session.test(event.target))
    return require('./iterm.cjs').isFocused(event,exec);
  return (await require('./terminal-adapters.cjs').route(event,exec,false))==='focused';
}

// Launch Services can accept the reveal URL while iTerm stays in the background.
// Check AppKit directly. No keystrokes, terminal scripting, or alert data in the script.
const focusITerm = `
ObjC.import('AppKit');
function run() {
  const id = 'com.googlecode.iterm2';
  const workspace = $.NSWorkspace.sharedWorkspace;
  function front() {
    return ObjC.unwrap(workspace.frontmostApplication.bundleIdentifier) === id;
  }
  if (front()) return 'front';
  const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier(id);
  if (!apps.count) return 'missing';
  const app = apps.objectAtIndex(0);
  app.unhide;
  app.activateWithOptions($.NSApplicationActivateIgnoringOtherApps);
  for (let i = 0; i < 15; i++) {
    $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.04));
    if (front()) return 'front';
  }
  return 'background';
}`;

// Keep process and pane identities out of renderer IPC. The global jump
// shortcut can run without a window to host a contextual menu.
function paneChooser(parent) {
  return async labels=>{
    const {Menu,dialog}=require('electron');
    const message='Choose a Codex pane in this folder';
    if (!parent) {
      const {response}=await dialog.showMessageBox({message,buttons:['Cancel',...labels],defaultId:0,cancelId:0});
      return response ? response-1 : undefined;
    }
    if (parent.isDestroyed()) return;
    return new Promise(resolve=>{
      const menu=Menu.buildFromTemplate([
        {label:message,enabled:false},{type:'separator'},
        ...labels.map((label,i)=>({label,click:()=>resolve(i)})),
        {type:'separator'},{label:'Cancel',click:()=>resolve()}
      ]);
      menu.popup({window:parent,callback:()=>setImmediate(resolve)});
    });
  };
}

// Only the resident process invokes this on the user's explicit Show action.
// Codex can inherit stale IDs from the shared server. Use iTerm's scripting
// interface for these clicks. Keep the URL available without Automation access.
async function showTerminal(event, { platform = process.platform, exec = execFile, discoverClaude, sharesProject, choosePane } = {}) {
  if (platform !== 'darwin') return false;
  if (event?.provider==='claude' && /^[a-f0-9]{10}$/.test(event.key) &&
      /^[a-f0-9]{16}$/.test(event.projectId) && (canTarget(event) || canFindClaude(event))) {
    try { event=await refreshClaude(event,discoverClaude || require('./claude-sessions.cjs').discoverClaude); }
    catch { return 'missing'; }
    if (!event) return 'missing';
  }
  const term = event?.term;
  if (canFindClaude(event) || canFindTmux(event) || canLocate(event) ||
      (canTarget(event) && !(term==='iTerm.app' && session.test(event.target))))
    return require('./terminal-adapters.cjs').route(event,exec,true,sharesProject,choosePane);
  if (!has(term) || !terminals[term][1]) return false;
  const args = ['-b', terminals[term][1]];
  const open = argv => new Promise(resolve => {
    exec('/usr/bin/open', argv, { timeout:4000 }, error => resolve(!error));
  });
  if (canTarget(event)) args.push('iterm2:reveal?sessionid=' + event.target);
  if (!await open(args)) return false;
  if (term !== 'iTerm.app') return true;
  return new Promise(resolve => {
    exec('/usr/bin/osascript', ['-l', 'JavaScript', '-e', focusITerm], { timeout:2500 },
      (error, output) => resolve(!error && output.trim() === 'front'));
  });
}

module.exports = { terminals, origin, routeEnv, canTarget, canLocate, canFindTmux, canFindClaude, terminalLabel, readTmuxLabels, isTerminalFocused, showTerminal, paneChooser };
