'use strict';
const { execFile } = require('node:child_process');

const terminals = {
  Apple_Terminal: ['Terminal', 'com.apple.Terminal'],
  'iTerm.app': ['iTerm', 'com.googlecode.iterm2'],
  vscode: ['VS Code', 'com.microsoft.VSCode'],
  WezTerm: ['WezTerm', 'com.github.wez.wezterm'],
  ghostty: ['Ghostty', 'com.mitchellh.ghostty']
};

// iTerm2's documented reveal URL accepts the full ITERM_SESSION_ID. Keep the
// session UUID, since tab or pane indices alone can be reassigned.
// https://iterm2.com/documentation-url-scheme.html
const session = /^w\d{1,6}t\d{1,6}p\d{1,6}:[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;
function canTarget(event) {
  return event?.term === 'iTerm.app' && typeof event.target === 'string' && session.test(event.target);
}

function canLocate(event) {
  return canTarget(event) && event.provider === 'codex' &&
    typeof event.projectId === 'string' && /^[a-f0-9]{16}$/.test(event.projectId);
}

function origin(env) {
  const term = env.TERM_PROGRAM;
  if (typeof term !== 'string' || !Object.hasOwn(terminals, term)) return { term:'' };
  // Multiplexers and remote shells may inherit stale IDs from other clients.
  if (env.TMUX || env.TMUX_PANE || env.STY || env.ZELLIJ || env.ZELLIJ_SESSION_NAME ||
      env.SSH_CONNECTION || env.SSH_TTY) return { term };
  const route = { term, target:env.ITERM_SESSION_ID };
  return canTarget(route) ? route : { term };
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

// Only the resident process invokes this on the user's explicit Show action.
// Codex can inherit stale IDs from the shared server. Use iTerm's scripting
// interface for these clicks. Keep the URL available without Automation access.
async function showTerminal(event, { platform = process.platform, exec = execFile } = {}) {
  const term = event?.term;
  if (platform !== 'darwin' || typeof term !== 'string' || !Object.hasOwn(terminals, term)) return false;
  if (canLocate(event))
    return require('./iterm.cjs').reveal(event, exec);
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

module.exports = { terminals, origin, canTarget, canLocate, showTerminal };
