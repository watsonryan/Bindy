'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { spawnSync } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');

// Fake Electron with Node running a temporary package. No real app or AI CLI runs.
function fixture(t) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), 'bindy test '));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repo = fs.realpathSync(fs.mkdirSync(path.join(dir, 'repo'), { recursive: true }));
  const app = path.join(dir, 'app');
  const bin = path.join(app, 'bin', 'bindy');
  const electron = path.join(app, 'node_modules', 'electron');
  const received = path.join(repo, 'received');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.mkdirSync(electron, { recursive: true });
  fs.copyFileSync(path.join(__dirname, '..', 'bin', 'bindy'), bin);
  fs.writeFileSync(path.join(electron, 'index.js'), 'module.exports = process.execPath;');
  fs.writeFileSync(path.join(app, 'index.js'), `
    const fs = require('node:fs');
    const input = fs.readFileSync(0, 'utf8');
    fs.writeFileSync('packet', JSON.stringify({
      repo: process.env.BINDY_REPO, flag: process.env.BINDY_FAILURE,
      payload: input ? JSON.parse(input) : null
    }));
    fs.renameSync('packet', 'received');
  `);
  return {
    repo,
    run: (...args) => spawnSync(process.execPath, [bin, ...args], {
      cwd: repo, encoding: 'utf8', timeout: 5000
    }),
    async packet() {
      for (let i = 0; i < 100 && !fs.existsSync(received); i++) await delay(20);
      return JSON.parse(fs.readFileSync(received, 'utf8'));
    },
    async noApp() {
      await delay(150);
      assert.equal(fs.existsSync(received), false);
    }
  };
}

test('bindy opens the current repo with no automatic prompt', async t => {
  const fx = fixture(t);
  const result = fx.run();
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(await fx.packet(), { repo: fx.repo, payload: null });
});

test('successful command preserves literal arguments and both streams, without a popup', async t => {
  const fx = fixture(t);
  const arg = 'two words; $(echo oops) *';
  const result = fx.run('--', process.execPath, '-e',
    'console.log(process.argv[1]); console.error("warning")', arg);
  assert.equal(result.status, 0);
  assert.equal(result.stdout, arg + '\n');
  assert.equal(result.stderr, 'warning\n');
  await fx.noApp();
});

test('failure keeps the exit code and sends both streams without the command arguments', async t => {
  const fx = fixture(t);
  const result = fx.run(process.execPath, '-e',
    'console.log("running"); console.error("\\x1b[31moops\\x1b[0m"); process.exitCode = 23');
  assert.equal(result.status, 23, result.stderr);
  assert.equal(result.stdout, 'running\n');
  assert.equal(result.stderr, '\x1b[31moops\x1b[0m\n');
  const { repo, flag, payload } = await fx.packet();
  assert.equal(repo, fx.repo);
  assert.equal(flag, '1');
  assert.deepEqual(Object.keys(payload).sort(), ['code', 'command', 'tail']);
  assert.equal(payload.command, path.basename(process.execPath));
  assert.equal(payload.code, 23);
  assert.deepEqual(payload.tail.trim().split('\n').sort(), ['oops', 'running']);
});

test('tail stays within 4096 bytes without splitting a UTF-8 character', async t => {
  const fx = fixture(t);
  const result = fx.run(process.execPath, '-e',
    'console.log("☃".repeat(3200) + "x"); process.exitCode = 1');
  assert.equal(result.status, 1);
  assert.equal(result.stdout, '☃'.repeat(3200) + 'x\n');
  assert.equal((await fx.packet()).payload.tail, '☃'.repeat(1364) + 'x\n');
});

test('Ctrl-C does not summon the app', async t => {
  const fx = fixture(t);
  const result = fx.run(process.execPath, '-e', 'process.kill(process.pid, "SIGINT")');
  assert.equal(result.status, 130);
  await fx.noApp();
});
