'use strict';
// On-demand only. No prompts, approvals, trust changes or raw hook data in IPC.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawn } = require('node:child_process');
const { inspectHooks, codexLabels } = require('../bin/setup.cjs');
const { agentName } = require('./events.cjs');

// Hook installation alone does not prove a reply path is open.
function replyStatus({online,alertsOnly,codex,claude,active,claudeReady}) {
  const rows=[];
  for (const [provider,config] of Object.entries({codex,claude})) {
    const connected=provider==='codex' && active>0;
    if (!connected && (!config || config.configured==='absent')) continue;
    const add=(state,label)=>rows.push({provider,app:agentName(provider),state,label});
    if (!online) add('offline','Listener offline');
    else if (config?.disabled || config?.trust==='disabled') add('offline','Hooks disabled');
    else if (alertsOnly) add('alerts','Alerts only');
    else if (connected) add('interactive',active===1?'1 live chat':active+' live chats');
    else if (config.configured!=='installed') add('setup','Check setup');
    else if (provider==='codex') {
      if (config.trust && config.trust!=='trusted') add('setup','Check hook trust');
      else add('alerts','Waiting for a live chat');
    } else if (!config.interactive) add('alerts','Alerts only');
    else if (!claudeReady) add('offline','Reply listener unavailable');
    else add('interactive','Ready for supported requests');
  }
  return rows;
}

function findCli(name, env = process.env) {
  if (name !== 'codex' && name !== 'claude') return null;
  const dirs = [...(env.PATH || '').split(path.delimiter),
    path.join(env.HOME || os.homedir(), '.local/bin'), '/opt/homebrew/bin', '/usr/local/bin', '/usr/bin'];
  for (const dir of new Set(dirs)) {
    if (!path.isAbsolute(dir)) continue;
    const file = path.join(dir, name);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (fs.statSync(file).isFile()) return file;
    } catch { /* Not installed here. */ }
  }
  return null;
}

// Third-party wrappers can leave descendants holding stdout open. Bound the
// whole process group, output volume and elapsed time for each probe.
function probe(file, env, timeoutMs, method) {
  return new Promise(resolve => {
    const cwd = env.HOME || os.homedir();
    const args = method ? ['app-server', '--stdio'] : ['--version'];
    const child = spawn(file, args, {
      cwd, env: { ...env, BINDY_INTERNAL:'1' }, detached:true, stdio:['pipe','pipe','ignore']
    });
    let pending = '', total = 0, requestId = 1, finished = false, report;
    const models = [], cursors = new Set();
    const timer = setTimeout(stop, timeoutMs);
    function finish(value) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      resolve(value);
    }
    function stop() {
      if (finished) return;
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); } catch { /* Already exited. */ }
      }
      child.stdin.destroy();
      child.stdout.destroy();
      finish(report ?? null);
    }
    child.once('error', stop);
    child.stdin.on('error', stop);
    child.stdout.on('error', stop);
    child.once('close', code => {
      if (method) finish(report ?? null);
      else finish(code === 0 ? pending.match(/\b\d+\.\d+\.\d+(?:-[\w.-]+)?\b/)?.[0] || null : null);
    });
    const send = message => child.stdin.write(JSON.stringify(message) + '\n');
    const request = cursor => send({ id:++requestId, method,
      params:method === 'model/list' ? { includeHidden:false, cursor, limit:100 } : { cwds:[cwd] } });
    child.stdout.setEncoding('utf8').on('data', chunk => {
      if (finished || report) return;
      total += chunk.length;
      if (total > (method ? 1024 * 1024 : 4096)) return stop();
      pending += chunk;
      if (!method) return;
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) {
        if (!line.trim()) continue;
        let message;
        try { message = JSON.parse(line); } catch { return stop(); }
        if (message?.id !== requestId || message.method) continue;
        if (message.error || !message.result) return stop();
        if (requestId === 1) {
          send({ method:'initialized', params:{} });
          request();
          continue;
        }
        const { data, nextCursor } = message.result;
        if (!Array.isArray(data)) return stop();
        if (method === 'model/list') {
          if (models.length + data.length > 1000) return stop();
          models.push(...data);
          if (nextCursor != null) {
            if (typeof nextCursor !== 'string' || !nextCursor || cursors.has(nextCursor) || cursors.size >= 20)
              return stop();
            cursors.add(nextCursor);
            request(nextCursor);
            continue;
          }
          report = models;
        } else report = data[0];
        child.stdin.end();
        return;
      }
    });
    if (method) send({ id:1, method:'initialize', params:{
      clientInfo:{ name:'bindy_discovery', version:require('../package.json').version },
      capabilities:{ experimentalApi:true }
    } });
    else child.stdin.end();
  }).catch(() => null);
}

async function listCodexModels({ env = process.env, timeoutMs = 5000 } = {}) {
  const file = findCli('codex', env);
  return file ? await probe(file, env, timeoutMs, 'model/list') ?? [] : [];
}

function hookChecks(report, config) {
  if (config.configured !== 'installed' || !Array.isArray(report?.hooks) || report.errors?.length) return [];
  // On macOS /var and /private/var often refer to the same config directory.
  let canonical;
  try { canonical = fs.realpathSync(config.file); } catch { return []; }
  // Completion is useful on its own. Show it first, then the other alerts.
  return Object.keys(codexLabels).map(event => {
    const matcher = config.events[event];
    const expected = event[0].toLowerCase() + event.slice(1);
    const hooks = report.hooks.filter(h => h?.eventName === expected && h.source === 'user'
      && (h.sourcePath === config.file || h.sourcePath === canonical) && h.command === config.command);
    const [hook] = hooks;
    // Pass only fixed, known titles to Settings, never the raw hook's text.
    const label = hooks.length === 1 && hook.statusMessage === codexLabels[event] ? codexLabels[event] : '';
    if (hooks.length !== 1) return { event, label, name:expected, issue:hooks.length ? 'duplicate' : 'missing' };
    if (hook.handlerType !== 'command' || hook.matcher !== matcher || hook.async === true ||
        hook.timeoutSec !== 3 || typeof hook.enabled !== 'boolean') return { event, label, name:expected, issue:'mismatched' };
    const trust = ['trusted','untrusted','modified'].includes(hook.trustStatus) ? hook.trustStatus : 'unknown';
    return { event, label, name:expected, enabled:hook.enabled, trust };
  });
}

function codexTrust(checks) {
  if (!checks.length) return 'unknown';
  const states = new Set();
  for (const hook of checks) {
    if (hook.issue || hook.trust === 'unknown') return 'unknown';
    states.add(!hook.enabled ? 'disabled' : hook.trust === 'trusted' ? 'trusted' : 'untrusted');
  }
  return states.size === 1 ? [...states][0] : 'partial';
}

async function providerStatus(provider, { env = process.env, timeoutMs = 3500 } = {}) {
  const file = findCli(provider, env);
  let config;
  try { config = inspectHooks(provider, env); }
  catch { config = { configured:'unknown' }; }
  const { configured } = config;
  const discover = file && provider === 'codex' && configured === 'installed';
  const [version, report] = await Promise.all([
    file ? probe(file, env, timeoutMs) : null,
    discover ? probe(file, env, timeoutMs, 'hooks/list') : null
  ]);
  const checks = discover ? hookChecks(report, config) : [];
  let trust = 'unknown', detail;
  if (configured === 'absent') detail = 'No Bindy hooks found.';
  else if (configured === 'partial') detail = 'Some hooks are missing or outdated. Run setup again.';
  else if (configured === 'unknown') detail = 'Could not read hook settings.';
  else if (config.disabled) {
    trust = 'disabled';
    detail = 'Claude Code settings disable hooks.';
  } else if (!file) detail = 'CLI not found. Check your PATH.';
  else if (provider === 'claude') detail = 'Trust depends on the workspace. Check /hooks in Claude Code.';
  else {
    trust = codexTrust(checks);
    detail = {
      trusted:'Codex lists all four Bindy hooks as enabled and trusted.',
      partial:'Some alerts still need your permission in Codex.',
      untrusted:'Codex needs your permission before it can send alerts.',
      disabled:'Codex lists the Bindy hooks as disabled.',
      unknown:'Could not verify trust. Check /hooks in Codex.'
    }[trust];
  }
  if (provider==='claude' && configured==='installed' && !config.disabled)
    detail=(config.interactive?'Review hooks installed. ':'Notifications only. ')+detail;
  return { path:file, version, configured, trust, detail, interactive:!!config.interactive, checks };
}

async function getStatus(options) {
  const [codex, claude] = await Promise.all(['codex','claude'].map(name => providerStatus(name, options)));
  return { codex, claude };
}

module.exports = { findCli, getStatus, providerStatus, hookChecks, listCodexModels, replyStatus };
