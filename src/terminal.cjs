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

function origin(env) {
  const term = env.TERM_PROGRAM;
  if (typeof term !== 'string' || !Object.hasOwn(terminals, term)) return { term:'' };
  // Multiplexers and remote shells may inherit stale IDs from other clients.
  if (env.TMUX || env.TMUX_PANE || env.STY || env.ZELLIJ || env.ZELLIJ_SESSION_NAME ||
      env.SSH_CONNECTION || env.SSH_TTY) return { term };
  const route = { term, target:env.ITERM_SESSION_ID };
  return canTarget(route) ? route : { term };
}

// Only the resident process invokes this on the user's explicit Show action.
// A successful launch means macOS accepted the request. A tab may have closed.
async function showTerminal(event, { platform = process.platform, exec = execFile } = {}) {
  const term = event?.term;
  if (platform !== 'darwin' || typeof term !== 'string' || !Object.hasOwn(terminals, term)) return false;
  const args = ['-b', terminals[term][1]];
  const open = argv => new Promise(resolve => {
    exec('/usr/bin/open', argv, { timeout:4000 }, error => resolve(!error));
  });
  if (canTarget(event) && await open([...args, 'iterm2:reveal?sessionid=' + event.target])) return true;
  return open(args);
}

module.exports = { terminals, origin, canTarget, showTerminal };
