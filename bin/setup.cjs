#!/usr/bin/env node
'use strict';
// Install only in the selected CLI's user configuration. No prompt, command
// output, or other event data ever enters a generated shell command.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const codexLabels = Object.freeze({
  Stop: 'Bindy · Turn finished',
  PreToolUse: 'Bindy · Questions',
  PermissionRequest: 'Bindy · Approvals',
  UserPromptSubmit: 'Bindy · Connect session'
});

function interpreter() {
  const wrapper = path.join(__dirname,'bindy-node');
  if (fs.existsSync(path.resolve(__dirname,'../../../MacOS/Bindy'))) return wrapper;
  if (!process.versions.electron) return process.execPath;
  const dirs=(process.env.PATH||'').split(path.delimiter).filter(d=>path.isAbsolute(d));
  for (const dir of [...dirs,'/opt/homebrew/bin','/usr/local/bin','/usr/bin']) {
    const file=path.join(dir,'node');
    try { fs.accessSync(file,fs.constants.X_OK); if (fs.statSync(file).isFile()) return file; } catch {}
  }
  return null;
}
const bridge = path.join(__dirname, 'notify.cjs');
const quote = text => "'" + text.replaceAll("'", "'\"'\"'") + "'";
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const stat = file => fs.lstatSync(file, { throwIfNoEntry: false });

// Recognize our exact command template even after the app or Node moves.
// Marker-like text in an unrelated hook is never enough to remove it.
function owned(handler, provider) {
  if (handler?.type !== 'command' || typeof handler.command !== 'string') return false;
  const cmd = handler.command.replace(/ claude --bindy-claude-review$/, ' claude --bindy-hook-v2').replaceAll("'\"'\"'", '@');
  return /^'\/[^']+' '\/[^']*\/bin\/notify\.cjs' (codex|claude) --bindy-hook-v2$/.test(cmd)
    && cmd.endsWith(' ' + provider + ' --bindy-hook-v2');
}

function configPath(provider, env) {
  const home = env.HOME || os.homedir();
  if (provider === 'codex')
    return path.resolve(env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json');
  return path.resolve(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
}

function readConfig(file, limit = Infinity) {
  const dir = stat(path.dirname(file));
  const info = stat(file);
  if ((dir && !dir.isDirectory()) || (info && (!info.isFile() || info.nlink > 1)))
    throw Error('Expected an ordinary file and directory without links at ' + file);
  if (info?.size > limit) throw Error('Settings are too large for a status check.');
  return info ? fs.readFileSync(file, 'utf8') : null;
}

// Electron's process.execPath is not the Node executable used by setup.
// Verify the recorded paths without ever executing the hook or its interpreter.
function validCommand(command, provider) {
  const suffix = ' ' + quote(bridge) + ' ' + provider + ' --bindy-hook-v2';
  if (!command.endsWith(suffix)) return false;
  const node = command.slice(1, -suffix.length - 1).replaceAll("'\"'\"'", "'");
  if (!['node', 'nodejs'].includes(path.basename(node)) && node !== process.execPath && node !== path.join(__dirname,'bindy-node')) return false;
  try {
    fs.accessSync(node, fs.constants.X_OK);
    return fs.statSync(node).isFile() && stat(bridge)?.isFile() && command === quote(node) + suffix;
  } catch { return false; }
}

function plan(provider, action, env = process.env, review = false) {
  const file = configPath(provider, env);
  const source = readConfig(file, action === 'status' ? 4 * 1024 * 1024 : Infinity);
  let data;
  try { data = JSON.parse(source ?? '{}'); }
  catch { throw Error('Cannot parse ' + file + ' as strict JSON. No changes made.'); }
  if (!object(data) || ('hooks' in data && !object(data.hooks)))
    throw Error('Expected an object containing hook settings in ' + file);
  const before = JSON.stringify(data);
  const hooks = data.hooks || {};
  const codex = provider === 'codex';
  const interactive = !codex && (action==='status' ? Object.values(hooks).some(groups=>
    Array.isArray(groups) && groups.some(g=>Array.isArray(g?.hooks) &&
      g.hooks.some(h=>owned(h,provider) && h.command.endsWith('--bindy-claude-review')))) : review);
  const events = {
    PermissionRequest: null, Stop: null, UserPromptSubmit: null,
    PreToolUse: codex ? '(^|.*[.:/_])request_user_input(_async)?$' : '^AskUserQuestion$',
    ...(!codex && { Elicitation: null, StopFailure: null }), ...(interactive && { Interrupt:null, SessionEnd:null })
  };
  const runtime=interpreter();
  if (action==='install' && !runtime) throw Error('Node executable not found. Run setup from a terminal.');
  const command = [quote(runtime||process.execPath), quote(bridge), provider, '--bindy-hook-v2'].join(' ');
  const reviewCommand=cmd=>cmd.replace(/--bindy-hook-v2$/, '--bindy-claude-review');
  const all=codex?events:{...events,SessionEnd:null,Interrupt:null};
  const groupFor=(event,cmd,withLabel=codex)=>{
    const matcher=events[event];
    const cancel=event==='SessionEnd'||event==='Interrupt';
    const sync=interactive && (cancel||event==='PreToolUse'||event==='PermissionRequest');
    const handler={type:'command',command:sync?reviewCommand(cmd):cmd,
      timeout:sync?(cancel?2:65):3,...(!codex && !sync && {async:true})};
    if (withLabel) handler.statusMessage = codexLabels[event];
    return {...(matcher && {matcher}), hooks:[handler]};
  };
  let found = 0, recorded = null, labeled = codex;
  const matches = new Set();
  for (const event of Object.keys(all)) {
    const groups = event in hooks ? hooks[event] : [];
    if (!Array.isArray(groups) || groups.some(g => !object(g) || !Array.isArray(g.hooks)))
      throw Error('Unexpected hooks.' + event + ' structure in ' + file);
    const keep = [];
    const expectedGroup = Object.hasOwn(events,event) ? groupFor(event,command) : null;
    let installed = false;
    for (const group of groups) {
      const other = group.hooks.filter(h => !owned(h, provider));
      if (other.length === group.hooks.length) keep.push(group);
      else {
        found += group.hooks.length - other.length;
        const actual = group.hooks.find(h => owned(h, provider)).command;
        recorded ??= actual.replace(/--bindy-claude-review$/, '--bindy-hook-v2');
        // Codex includes statusMessage in its trust hash. Keep the exact old
        // format in place on reinstall, even while repairing a missing event.
        const unnamed = codex && isDeepStrictEqual(group,groupFor(event,recorded,false));
        if (unnamed) labeled = false;
        if (expectedGroup && (unnamed || isDeepStrictEqual(group,groupFor(event,recorded))))
          matches.add(event);
        if (action === 'install' && !installed &&
            ((unnamed && recorded === command) || isDeepStrictEqual(group, expectedGroup))) {
          keep.push(group);
          installed = true;
        }
        if (other.length) keep.push({ ...group, hooks: other });
      }
    }
    if (action === 'install' && !installed && expectedGroup) keep.push(expectedGroup);
    if (action === 'status') continue;
    if (keep.length) hooks[event] = keep;
    else if (groups.length) delete hooks[event];
  }
  if (Object.keys(hooks).length) data.hooks = hooks;
  else if (found) delete data.hooks;
  // Older Claude installations can still review requests without turn tracking.
  const legacyClaude = !codex && !matches.has('UserPromptSubmit') && !matches.has('StopFailure');
  const complete = found === Object.keys(events).length - (legacyClaude ? 2 : 0) && matches.size === found;
  const configured = !found ? 'absent' : complete && validCommand(recorded, provider) ? 'installed' : 'partial';
  const changed = before !== JSON.stringify(data);
  return { provider, file, source, configured, interactive, changed, data, events, command:recorded,
    labeled:labeled && configured === 'installed' };
}

function inspectHooks(provider, env) {
  const { file, configured, interactive, events, command, data, labeled } = plan(provider, 'status', env);
  return { file, configured, interactive, events, command, labeled, disabled: provider === 'claude' && data.disableAllHooks === true };
}

function execute({ provider, file, source, configured, interactive, changed, data }, action) {
  if (action === 'status' || !changed) {
    const status = configured === 'partial' ? 'partial or outdated' : configured;
    console.log(provider + ' hooks ' + status + (interactive ? ' (interactive)' : '') + ' in ' + file);
    return;
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const prefix = file + '.bindy-' + Date.now() + '-' + randomUUID();
  const temp = prefix + '.tmp';
  const options = { mode: 0o600, flag: 'wx' };
  fs.writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', options);
  try {
    if (readConfig(file) !== source) throw Error('Configuration changed during setup. Retry for ' + file);
    if (source !== null) {
      fs.writeFileSync(prefix + '.bak', source, options);
      console.log('Backup saved at ' + prefix + '.bak');
    }
    fs.renameSync(temp, file);
  } finally { fs.rmSync(temp, { force: true }); }
  console.log(provider + ' hooks ' + (action === 'remove' ? 'removed from ' : 'installed in ') + file);
}

function main([action = 'install', target = 'codex', ...extra]) {
  if (!['install','remove','status'].includes(action) || !['codex','claude','both','claude-interactive'].includes(target) || extra.length)
    throw Error('Usage: node bin/setup.cjs [install|remove|status] [codex|claude|both|claude-interactive]');
  if (action === 'install' && !stat(bridge)?.isFile()) throw Error('Missing hook script ' + bridge);
  // Validate both configs before changing either.
  const providers = target === 'both' ? ['codex','claude'] : [target==='claude-interactive'?'claude':target];
  providers.map(provider => plan(provider, action, process.env, target==='claude-interactive')).forEach(entry => execute(entry, action));
  if (action === 'install') {
    if (providers.includes('claude')) console.log('Restart Claude Code and review Bindy’s commands in /hooks.');
    if (providers.includes('codex')) {
      console.log('In an existing chat, choose Setup → Reload open chats in Bindy, then reopen /hooks. Or start codex in a new terminal tab.');
      console.log('For turn alerts, select Stop in /hooks and press Enter.');
      console.log('Select “' + codexLabels.Stop + '” or the older bin/notify.cjs entry ending in codex --bindy-hook-v2.');
      console.log('Skip already trusted entries. Review the command and, if you recognize it, press lowercase t on that entry only.');
      console.log('Repeat for PreToolUse (questions), PermissionRequest (approvals) and UserPromptSubmit (connect session).');
    }
  }
  if (action === 'remove') console.log('Restart the selected CLI to unload the hooks.');
}

if (require.main === module) {
  try { main(process.argv.slice(2)); }
  catch (e) { console.error(e.message); process.exitCode = 1; }
}
module.exports = { inspectHooks, main, codexLabels };
