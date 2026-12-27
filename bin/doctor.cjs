#!/usr/bin/env node
'use strict';
// Read-only diagnostic. Never list, resume or join a thread.
const { openCodex } = require('../src/transport.cjs');
const { version } = require('../package.json');
const { inspectHooks } = require('./setup.cjs');
const { hookChecks } = require('../src/status.cjs');

function report(entry, log, env) {
  const setupCommand=process.versions.electron?'bindyctl setup':'npm run setup';
  let config;
  try { config = inspectHooks('codex', env); }
  catch {
    log('Could not read your Codex hook settings. Check the file and run '+setupCommand+' '+(process.versions.electron?'':'-- ')+'status.');
    return false;
  }
  if (config.configured !== 'installed') {
    log('Bindy hooks are ' + config.configured + '. Run '+setupCommand+', then choose Setup → Reload open chats and reopen /hooks.');
    return false;
  }
  const checks = hookChecks(entry, config);
  if (!checks.length) {
    log('Could not verify all four hooks. Check /hooks and the Codex configuration.');
    return false;
  }
  let setup = false, review = false;
  for (const {event:name, issue, enabled, trust} of checks) {
    if (issue) {
      log(name + '  ' + issue);
      setup = true;
      continue;
    }
    log(name + '  ' + (enabled === true ? 'enabled' : 'disabled') + '  ' + trust);
    if (!enabled || trust !== 'trusted') review = true;
  }
  if (setup && env.CODEX_THREAD_ID && checks.some(h=>h.issue==='missing')) {
    log('Bindy is installed but this chat is missing hooks. Choose Setup → Reload open chats in Bindy, then close and reopen /hooks.');
    return false;
  }
  if (setup) log('Run '+setupCommand+', then choose Setup → Reload open chats in Bindy.');
  const stop = checks.find(h => h.event === 'Stop');
  if (stop?.enabled && stop.trust === 'trusted') log('Turn finished alerts are ready.');
  if (setup || review) {
    const next = checks.find(h => !h.issue && (!h.enabled || h.trust !== 'trusted'));
    if (next) {
      log('In Codex, open /hooks, select '+next.event+' and press Enter.');
      log('Highlight '+(next.label || 'Unnamed hook')+' and check that it runs this installation’s bin/notify.cjs.');
      if (next.trust==='untrusted' || next.trust==='modified') log('Press t on that entry to trust it.');
      if (!next.enabled) log('Use Space on the disabled entry to enable it.');
      log('Open Bindy Settings → Setup to check each alert.');
    } else log('Check the Bindy entries in /hooks in Codex.');
  }
  return !setup && !review;
}

function doctor(connect = openCodex, log = console.log, cwd = process.cwd(), env = process.env) {
  return new Promise(resolve => {
    let ws, initialized = false, finished = false;
    const timer = setTimeout(fail, 8000);
    function finish(ok) {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      ws?.terminate();
      resolve(ok);
    }
    function fail() {
      if (finished) return;
      log(initialized
        ? 'Could not check hooks. Update Codex if needed and check /hooks in the terminal.'
        : 'Cannot connect to the private Codex socket. Open codex without --no-daemon or run codex app-server daemon start. Check CODEX_HOME and any BINDY_CODEX_SOCKET override, then retry.');
      finish(false);
    }
    function send(msg) {
      try { ws.send(JSON.stringify(msg)); } catch { fail(); }
    }
    try { ws = connect(); } catch { fail(); return; }
    ws.on('error', fail);
    ws.once('close', fail);
    ws.once('open', () => send({id:1, method:'initialize', params:{
      clientInfo:{ name:'bindy_doctor', version }, capabilities:{ experimentalApi:true }
    }}));
    ws.on('message', data => {
      if (finished) return;
      let response;
      try { response = JSON.parse(data.toString()); } catch { return fail(); }
      if (!response || response.method || response.id !== (initialized ? 2 : 1)) return;
      if (response.error || !response.result) return fail();
      if (!initialized) {
        initialized = true;
        log('Connected to the local Codex app server.');
        send({method:'initialized'});
        // Match the /hooks browser when invoked from within a Codex conversation.
        const params=env.CODEX_THREAD_ID ? {threadId:env.CODEX_THREAD_ID} : {cwds:[cwd]};
        if (!finished) send({id:2, method:'hooks/list', params});
        return;
      }
      const entry = response.result.data?.[0];
      if (!Array.isArray(entry?.hooks)) return fail();
      finish(report(entry, log, env));
    });
  });
}
if (require.main === module) doctor().then(ok => { process.exitCode = ok ? 0 : 1; });
module.exports = { doctor };
