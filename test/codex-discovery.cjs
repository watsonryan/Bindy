'use strict';
// Exercise the same read-only discovery path as the desktop status panel.
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const assert = require('node:assert/strict');
const { providerStatus } = require('../src/status.cjs');

async function verify(dir) {
  const env = { HOME:dir, CODEX_HOME:path.join(dir, 'profile'), PATH:process.env.PATH, LANG:'C.UTF-8' };
  const install = spawnSync(process.execPath, [path.resolve(__dirname, '../bin/setup.cjs')], {
    env, cwd:dir, encoding:'utf8', timeout:5000
  });
  assert.equal(install.status, 0, install.stderr);
  const file = path.join(env.CODEX_HOME, 'hooks.json');
  const original = fs.readFileSync(file, 'utf8');
  const result = await providerStatus('codex', { env, timeoutMs:15000 });
  assert.ok(result.path, 'Codex CLI not found.');
  assert.ok(result.version, 'Could not read the Codex CLI version.');
  assert.equal(result.configured, 'installed');
  assert.equal(result.trust, 'untrusted', result.detail);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  console.log('Codex ' + result.version + ' discovered all four Bindy hooks as untrusted. No model prompts sent.');
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-codex-'));
verify(dir).catch(e => { console.error(e.message); process.exitCode = 1; })
  .finally(() => fs.rmSync(dir, { recursive:true, force:true }));
