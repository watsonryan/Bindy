'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function fixture(t, overrides = true) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "Bindy's hook test "));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const bin = path.join(home, "the app's $here", 'bin');
  fs.mkdirSync(bin, { recursive: true });
  const setup = path.join(bin, 'setup.cjs');
  fs.copyFileSync(path.join(__dirname, '../bin/setup.cjs'), setup);
  fs.writeFileSync(path.join(bin, 'notify.cjs'), 'console.log(JSON.stringify(process.argv.slice(2)));');
  const env = { HOME: home, PATH: process.env.PATH };
  if (overrides) {
    env.CODEX_HOME = path.join(home, 'codex config');
    env.CLAUDE_CONFIG_DIR = path.join(home, 'claude config');
  }
  const codex = path.join(env.CODEX_HOME || path.join(home, '.codex'), 'hooks.json');
  const claude = path.join(env.CLAUDE_CONFIG_DIR || path.join(home, '.claude'), 'settings.json');
  function run(...args) {
    return spawnSync(process.execPath, [setup, ...args], { env, cwd: home, encoding: 'utf8' });
  }
  function ok(...args) {
    const r = run(...args);
    assert.equal(r.status, 0, r.stderr);
    return r.stdout;
  }
  return { home, env, codex, claude, run, ok, setup };
}

const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));
function put(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
}

test('default setup targets Codex only and status does not write', t => {
  const { ok, codex, claude } = fixture(t, false);
  ok('status', 'both');
  assert(!fs.existsSync(path.dirname(codex)) && !fs.existsSync(path.dirname(claude)));
  const instructions = ok();
  assert.match(instructions, /Stop in \/hooks and press Enter/);
  assert.match(instructions, /Bindy · Turn finished/);
  assert.match(instructions, /lowercase t on that entry only/);
  assert(!fs.existsSync(claude));
  assert.equal(read(codex).hooks.PreToolUse[0].matcher, '(^|.*[.:/_])request_user_input(_async)?$');
  assert.equal(fs.statSync(codex).mode & 0o077, 0);
  assert.match(ok('status'), /installed/i);
  ok('remove');
  assert.deepEqual(read(codex), {});
  ok('remove');
});

test('Codex shows a recognizable name for each Bindy hook', t => {
  const { ok, env, codex, setup } = fixture(t);
  const { codexLabels, inspectHooks } = require(setup);
  ok('install');
  const { hooks } = read(codex);
  const names = Object.fromEntries(Object.entries(hooks).map(([event, groups]) =>
    [event, groups[0].hooks[0].statusMessage]));
  assert.deepEqual(names, {
    Stop:'Bindy · Turn finished', PreToolUse:'Bindy · Questions',
    PermissionRequest:'Bindy · Approvals', UserPromptSubmit:'Bindy · Connect session'
  });
  assert.deepEqual(codexLabels, names);
  assert.equal(inspectHooks('codex', env).labeled, true);
  hooks.Stop[0].hooks[0].statusMessage = 'Other command';
  put(codex, JSON.stringify({ hooks }));
  assert.equal(inspectHooks('codex', env).configured, 'partial');
});

test('status and repeated installs preserve unnamed Codex hooks and their trust hashes', t => {
  const { ok, env, codex, setup } = fixture(t);
  const { inspectHooks } = require(setup);
  ok('install');
  const unnamed = read(codex);
  unnamed.hooks.Stop.push({ hooks:[{type:'command',command:'echo other',statusMessage:'Other'}] });
  for (const groups of Object.values(unnamed.hooks)) delete groups[0].hooks[0].statusMessage;
  const raw = JSON.stringify(unnamed);
  put(codex, raw);
  const backups = () => fs.readdirSync(path.dirname(codex)).filter(x => x.endsWith('.bak'));
  assert.match(ok('status'), /hooks installed/);
  assert.equal(inspectHooks('codex', env).labeled, false);
  assert.equal(fs.readFileSync(codex, 'utf8'), raw);
  assert.equal(backups().length, 0);
  ok('install');
  assert.equal(fs.readFileSync(codex, 'utf8'), raw);
  assert.equal(backups().length, 0);

  // Repair a missing event without invalidating the other three reviews.
  delete unnamed.hooks.PreToolUse;
  put(codex, JSON.stringify(unnamed));
  ok('install');
  const repaired = read(codex);
  assert.equal(repaired.hooks.PreToolUse[0].hooks[0].statusMessage, 'Bindy · Questions');
  delete repaired.hooks.PreToolUse;
  assert.deepEqual(repaired, unnamed);
  assert.equal(inspectHooks('codex', env).configured, 'installed');
  assert.equal(inspectHooks('codex', env).labeled, false);
  ok('install');
  assert.equal(backups().length, 1);
});

test('both installers use absolute shell-safe paths, precise matchers and short timeouts', t => {
  const { ok, codex, claude, home, env } = fixture(t);
  ok('install', 'both');
  for (const [provider,file] of [['codex',codex],['claude',claude]]) {
    const { hooks } = read(file);
    const keys = ['PermissionRequest','PreToolUse','Stop'];
    keys.push('UserPromptSubmit');
    if (provider === 'claude') keys.push('Elicitation','StopFailure');
    assert.deepEqual(Object.keys(hooks).sort(), keys.sort());
    assert.equal(hooks.PreToolUse[0].matcher, provider === 'claude' ? '^AskUserQuestion$' : '(^|.*[.:/_])request_user_input(_async)?$');
    for (const groups of Object.values(hooks)) {
      const [handler] = groups[0].hooks;
      assert.equal(handler.type, 'command');
      assert.equal(handler.async, provider === 'claude' ? true : undefined);
      if (provider === 'claude') assert.equal(handler.statusMessage, undefined);
      assert.equal(handler.timeout, 3);
      assert.equal(handler.command, hooks.Stop[0].hooks[0].command);
    }
    const r = spawnSync('/bin/sh', ['-c', hooks.Stop[0].hooks[0].command], { cwd: home, env, encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(JSON.parse(r.stdout), [provider,'--bindy-hook-v2']);
  }
});

test('install and removal preserve unrelated settings and hooks, back up once per change', t => {
  const { ok, claude } = fixture(t);
  const foreign = { type:'command', command:'echo claude --bindy-hook-v2' };
  const original = { model:'existing', hooks:{ Stop:[{hooks:[foreign]}], SessionStart:[] } };
  const raw = JSON.stringify(original);
  put(claude, raw);
  ok('install', 'claude');
  assert.equal(read(claude).hooks.Stop.length, 2);
  const dir = path.dirname(claude);
  const backups = () => fs.readdirSync(dir).filter(x => x.endsWith('.bak'));
  assert.equal(backups().length, 1);
  const backup = path.join(dir, backups()[0]);
  assert.equal(fs.readFileSync(backup,'utf8'), raw);
  assert.equal(fs.statSync(backup).mode & 0o077, 0);
  ok('install', 'claude');
  assert.equal(backups().length, 1);
  ok('remove', 'claude');
  ok('remove', 'claude');
  assert.equal(backups().length, 2);
  assert.deepEqual(read(claude), original);
});

test('bad arguments, malformed JSON, invalid hook groups or symlinks leave configuration intact', t => {
  const { codex, claude, run, home } = fixture(t);
  assert.notEqual(run('update').status, 0);
  for (const invalid of ['{','[]','{"hooks":null}','{"hooks":{"Stop":{"hooks":[]}}}','{"hooks":{"Stop":[{}]}}']) {
    put(claude, invalid);
    assert.notEqual(run('install','both').status, 0);
    assert(!fs.existsSync(codex));
    assert.equal(fs.readFileSync(claude,'utf8'), invalid);
  }
  const target = path.join(home, 'other');
  put(target, '{}');
  fs.unlinkSync(claude);
  fs.symlinkSync(target, claude);
  assert.notEqual(run('install','claude').status, 0);
  assert.equal(fs.readFileSync(target,'utf8'), '{}');
  fs.symlinkSync(path.dirname(claude), path.dirname(codex));
  assert.notEqual(run().status, 0);
});

test('later additions from other tools do not mark hooks outdated or change their order', t => {
  const { ok, codex } = fixture(t);
  ok('install');
  const settings = read(codex);
  settings.hooks.Stop.push({ hooks:[{type:'command',command:'echo other'}] });
  const raw = JSON.stringify(settings);
  put(codex, raw);
  assert.match(ok('status'), /hooks installed/);
  ok('install');
  assert.equal(fs.readFileSync(codex, 'utf8'), raw);
  ok('remove');
  assert.deepEqual(read(codex).hooks.Stop, [settings.hooks.Stop[1]]);
});

test('upgrading v2 preserves existing hook positions and installs exactly one watch hook', t => {
  const { ok, codex } = fixture(t);
  ok('install');
  const settings = read(codex);
  delete settings.hooks.UserPromptSubmit;
  settings.hooks.Stop.push({ hooks:[{type:'command',command:'echo other'}] });
  settings.hooks.UserPromptSubmit = [{hooks:[{type:'command',command:'echo foreign'}]}];
  put(codex, JSON.stringify(settings));
  assert.match(ok('status'), /partial/);
  ok('install');
  ok('install');
  const { hooks } = read(codex);
  assert.deepEqual(hooks.Stop, settings.hooks.Stop);
  assert.equal(hooks.UserPromptSubmit.length, 2);
  assert.equal(hooks.UserPromptSubmit[1].hooks[0].command, settings.hooks.Stop[0].hooks[0].command);
  ok('remove');
  assert.deepEqual(read(codex).hooks.UserPromptSubmit, settings.hooks.UserPromptSubmit);
});

test('interactive Claude hooks require explicit opt-in and cleanly switch back to notifications', t=>{
  const {ok,codex,claude}=fixture(t);
  const user={hooks:{Interrupt:[{hooks:[{type:'command',command:'echo interrupted'}]}]}};
  put(claude,JSON.stringify(user));
  ok('install','claude-interactive');
  assert(!fs.existsSync(codex));
  let {hooks}=read(claude);
  for(const [event,timeout] of Object.entries({PreToolUse:65,PermissionRequest:65,Interrupt:2,SessionEnd:2})) {
    const h=hooks[event].at(-1).hooks[0];
    assert(h.command.endsWith(' claude --bindy-claude-review'));
    assert.equal(h.timeout,timeout);
    assert.equal(h.async,undefined);
  }
  assert.equal(hooks.Stop[0].hooks[0].async,true);
  assert.match(ok('status','claude'),/installed.*interactive/);
  const first=fs.readFileSync(claude,'utf8');
  ok('install','claude-interactive');
  assert.equal(fs.readFileSync(claude,'utf8'),first);
  ok('install','claude');
  hooks=read(claude).hooks;
  assert.deepEqual(hooks.Interrupt,user.hooks.Interrupt);
  assert(!hooks.SessionEnd);
  assert.equal(hooks.PreToolUse[0].hooks[0].async,true);
  ok('install','claude-interactive');
  ok('remove','claude');
  assert.deepEqual(read(claude),user);
});

test('existing Claude review works during upgrade until the two tracking hooks are installed',t=>{
  const {ok,claude,env,setup}=fixture(t);
  const {inspectHooks}=require(setup);
  ok('install','claude-interactive');
  const old=read(claude);
  delete old.hooks.UserPromptSubmit;
  delete old.hooks.StopFailure;
  put(claude,JSON.stringify(old));
  assert.equal(inspectHooks('claude',env).configured,'installed');
  assert.equal(inspectHooks('claude',env).interactive,true);
  ok('install','claude-interactive');
  const updated=read(claude);
  for(const event of ['UserPromptSubmit','StopFailure']) {
    assert.equal(updated.hooks[event][0].hooks[0].async,true);
    delete updated.hooks[event];
  }
  assert.deepEqual(updated,old);
});
