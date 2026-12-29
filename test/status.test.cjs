'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { findCli, getStatus, replyStatus } = require('../src/status.cjs');

test('Codex links and the Claude listener report independent reply readiness', () => {
  const config={configured:'installed',interactive:true};
  const state={online:true,codex:config,claude:config,active:0,claudeReady:true};
  const statuses=overrides=>replyStatus({...state,...overrides}).map(p=>[p.provider,p.state]);
  assert.deepEqual(statuses({}),[['codex','alerts'],['claude','interactive']]);
  assert.deepEqual(statuses({active:2,claudeReady:false}),[['codex','interactive'],['claude','offline']]);
  assert.deepEqual(statuses({active:2,alertsOnly:true}),[['codex','alerts'],['claude','alerts']]);
  assert.deepEqual(statuses({codex:{configured:'absent'}}),[['claude','interactive']]);
  assert.deepEqual(statuses({claude:{configured:'installed',interactive:false}}),[['codex','alerts'],['claude','alerts']]);
  assert.deepEqual(statuses({active:2,online:false}),[['codex','offline'],['claude','offline']]);
  assert.deepEqual(statuses({active:1,claude:{...config,disabled:true}}),[['codex','interactive'],['claude','offline']]);
});

function fixture(t) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "Bindy's status ")));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const local = path.join(home, '.local/bin');
  const env = { HOME:home, PATH:home, CODEX_HOME:path.join(home, 'profile'), CLAUDE_CONFIG_DIR:path.join(home, 'settings') };
  const codex = path.join(env.CODEX_HOME, 'hooks.json');
  const claude = path.join(env.CLAUDE_CONFIG_DIR, 'settings.json');
  fs.mkdirSync(local, { recursive:true });
  fs.symlinkSync(process.execPath, path.join(home, 'node'));
  const setup = spawnSync(process.execPath, [path.resolve(__dirname, '../bin/setup.cjs'), 'install', 'both'], {
    env, cwd:home, encoding:'utf8'
  });
  assert.equal(setup.status, 0, setup.stderr);
  const write = (file, js) => fs.writeFileSync(file, '#!/usr/bin/env node\n' + js, { mode:0o755 });
  write(path.join(local, 'claude'), `if (process.argv[2] === '--version') console.log('2.1.354 (Claude Code)');`);
  write(path.join(home, 'codex'), `
    const fs = require('node:fs');
    if (process.argv[2] === '--version') console.log('codex-cli 0.180.0-alpha.1');
    else if (process.argv.slice(2).join(' ') === 'app-server --stdio') {
      const send = reply => console.log(JSON.stringify(reply));
      require('node:readline').createInterface({ input:process.stdin }).on('line', line => {
        const req = JSON.parse(line);
        fs.appendFileSync('methods', req.method + '\\n');
        if (req.method === 'initialize') send({ id:req.id, result:{} });
        if (req.method === 'hooks/list') {
          send({ method:'unrelated', params:{ text:'private' } });
          if (process.env.STALL) return;
          send({ id:req.id, result:{ data:[JSON.parse(fs.readFileSync('report'))] } });
        }
      });
    } else process.exit(1);
  `);
  const hooks = Object.entries(read(codex).hooks).map(([event, [group]]) => ({
    source:'user', sourcePath:codex, eventName:event[0].toLowerCase() + event.slice(1),
    matcher:group.matcher || null, command:group.hooks[0].command, handlerType:'command', timeoutSec:3,
    enabled:true, trustStatus:'trusted'
  }));
  const methods = path.join(home, 'methods');
  async function status(report = { hooks }, options = {}) {
    fs.writeFileSync(path.join(home, 'report'), JSON.stringify(report));
    return getStatus({ env, ...options });
  }
  return { home, local, env, hooks, codex, claude, status, methods, write };
}
function read(file) { return JSON.parse(fs.readFileSync(file, 'utf8')); }

test('CLI discovery prefers absolute PATH entries, then local bin and common install paths', t => {
  const { env, home, local, write } = fixture(t);
  assert.equal(findCli('claude', env), path.join(local, 'claude'));
  write(path.join(home, 'claude'), '');
  assert.equal(findCli('claude', env), path.join(home, 'claude'));
  assert.equal(findCli('claude', { ...env, PATH:'.' }), path.join(local, 'claude'));
  assert.equal(findCli('other', env), null);
  if (fs.existsSync('/opt/homebrew/bin/codex')) {
    assert.equal(findCli('codex', { ...env, PATH:'' }), '/opt/homebrew/bin/codex');
  }
});

test('explicit probe sends only discovery RPCs, resolves versions and does not expose command or hook data', async t => {
  const { status, methods, codex, claude } = fixture(t);
  const original = [read(codex), read(claude)];
  const result = await status();
  assert.equal(result.codex.configured, 'installed');
  assert.equal(result.codex.trust, 'trusted');
  assert.equal(result.codex.version, '0.180.0-alpha.1');
  assert.equal(result.claude.configured, 'installed');
  assert.equal(result.claude.trust, 'unknown');
  assert.equal(result.claude.version, '2.1.354');
  assert.equal(fs.readFileSync(methods, 'utf8'), 'initialize\ninitialized\nhooks/list\n');
  assert.doesNotMatch(JSON.stringify(result), /notify\.cjs|private hook|bindy-hook-v2/);
  assert.deepEqual([read(codex), read(claude)], original);
});

test('disabled, mixed, untrusted, missing and unrelated hook reports cannot imply trust', async t => {
  const { hooks, status } = fixture(t);
  const change = props => hooks.map(h => ({ ...h, ...props }));
  for (const [trust, entries] of [
    ['untrusted', change({trustStatus:'untrusted'})],
    ['untrusted', change({trustStatus:'modified'})],
    ['partial', [{ ...hooks[0], trustStatus:'untrusted' }, ...hooks.slice(1)]],
    ['disabled', change({enabled:false})],
    ['unknown', change({source:'project'})],
    ['unknown', change({sourcePath:'/elsewhere/hooks.json'})],
    ['unknown', change({command:"echo codex --bindy-hook-v2"})],
    ['unknown', change({matcher:'wrong'})],
    ['unknown', hooks.slice(1)],
    ['unknown', [...hooks, hooks[0]]]
  ]) assert.equal((await status({ hooks:entries })).codex.trust, trust);
  const result = await status({hooks, errors:[{message:'private hook details'}]});
  assert.equal(result.codex.trust, 'unknown');
  assert.doesNotMatch(JSON.stringify(result), /private hook/);
});

test('missing, malformed or outdated settings and disabled Claude hooks are distinct', async t => {
  const { codex, claude, status, methods } = fixture(t);
  const settings = read(codex);
  settings.hooks.PreToolUse[0].matcher = 'wrong';
  fs.writeFileSync(codex, JSON.stringify(settings));
  fs.writeFileSync(claude, JSON.stringify({ ...read(claude), disableAllHooks:true }));
  const outdated = await status();
  assert.equal(outdated.codex.configured, 'partial');
  assert.equal(outdated.codex.trust, 'unknown');
  assert.equal(outdated.claude.trust, 'disabled');
  fs.writeFileSync(codex, '{');
  fs.unlinkSync(claude);
  const broken = await status();
  assert.equal(broken.codex.configured, 'unknown');
  assert.equal(broken.claude.configured, 'absent');
  assert(!fs.existsSync(methods), 'do not start app-server without the expected hooks');
});

test('an unresponsive app server or version command does not hang status', async t => {
  const { status, env, write, local } = fixture(t);
  env.STALL = '1';
  write(path.join(local, 'claude'), 'setInterval(() => {}, 10000)');
  const start = Date.now();
  const result = await status(undefined, { timeoutMs:250 });
  assert(Date.now() - start < 2000);
  assert.equal(result.codex.trust, 'unknown');
  assert.equal(result.claude.version, null);
});

test('model listing follows the cursor without using any thread or turn methods', async t => {
  const { env, home, methods, write } = fixture(t);
  const { listCodexModels } = require('../src/status.cjs');
  write(path.join(home, 'codex'), `
    const fs = require('node:fs');
    const send = reply => console.log(JSON.stringify(reply));
    require('node:readline').createInterface({ input:process.stdin }).on('line', line => {
      const req = JSON.parse(line);
      fs.appendFileSync('methods', req.method + '\\n');
      if (req.method === 'initialize') send({id:req.id,result:{}});
      if (req.method === 'model/list' && req.params.includeHidden === false) {
        const next = req.params.cursor === 'second';
        const nextCursor = next && !process.env.LOOP ? null : 'second';
        if (next && process.env.FAIL) send({id:req.id,error:{message:'private error'}});
        else send({id:req.id,result:{data:[{id:next?'b':'a'}],nextCursor}});
      }
    });
  `);
  assert.deepEqual(await listCodexModels({env}), [{id:'a'},{id:'b'}]);
  assert.equal(fs.readFileSync(methods,'utf8'), 'initialize\ninitialized\nmodel/list\nmodel/list\n');
  assert.deepEqual(await listCodexModels({env:{...env, LOOP:'1'}}), []);
  assert.deepEqual(await listCodexModels({env:{...env, FAIL:'1'}}), []);
});

test('Settings show known names only and separate completion readiness from the remaining hooks', async t=>{
  const {hooks,status}=fixture(t);
  for (const h of hooks) {
    h.statusMessage='private hook text';
    h.trustStatus='untrusted';
  }
  const stop=hooks.find(h=>h.eventName==='stop');
  stop.statusMessage='Bindy · Turn finished';
  stop.trustStatus='trusted';
  const {codex}=await status({hooks});
  assert.equal(codex.trust,'partial');
  assert.deepEqual(codex.checks.map(h=>h.event),['Stop','PreToolUse','PermissionRequest','UserPromptSubmit']);
  assert.equal(codex.checks[0].label,'Bindy · Turn finished');
  assert.equal(codex.checks[0].trust,'trusted');
  assert.doesNotMatch(JSON.stringify(codex), /private hook|notify\.cjs/);
});
