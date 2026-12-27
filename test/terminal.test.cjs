'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { normalize, validate } = require('../src/events.cjs');
const { packet } = require('../src/pipe.cjs');
const { showTerminal, canTarget } = require('../src/terminal.cjs');

const raw = require('./fixtures/codex-0.180-question.json');
const target = 'w12t3p0:11111111-2222-4333-8444-555555555555';
const env = { TERM_PROGRAM:'iTerm.app', ITERM_SESSION_ID:target };
const event = normalize('codex', raw, env);

function launcher(...results) {
  const calls = [];
  const exec = (path, args, options, done) => {
    calls.push([path, args, options]);
    if (path === '/usr/bin/osascript') return done(null, 'front\n');
    done(results.shift() ? null : Error('unavailable'));
  };
  return { calls, options:{ platform:'darwin', exec } };
}

test('iTerm2 reveal uses the originating ID, independently of private question text', async () => {
  const hook = { ...raw, cwd:'/path/' + '界'.repeat(42),
    tool_input:{questions:[{title:'😀'.repeat(250)}]} };
  const bytes = packet(normalize('codex', hook, env));
  assert.ok(bytes.length <= 512);
  const alert = validate(JSON.parse(bytes));
  assert.equal(alert.target, target);
  assert.ok(canTarget(alert));
  assert.ok(alert.text.length && alert.text.isWellFormed());
  assert.equal(alert.call, event.call);
  const { calls, options } = launcher(true);
  assert.ok(await showTerminal(alert, options));
  assert.equal(calls.length, 2);
  assert.equal(calls[1][0], '/usr/bin/osascript');
  assert.ok(!calls[1][1].join(' ').includes(target));
  assert.ok(!calls[1][2].shell && calls[1][2].timeout > 0);
  const [path, args, config] = calls[0];
  assert.equal(path, '/usr/bin/open');
  assert.deepEqual(args, ['-b', 'com.googlecode.iterm2', 'iterm2:reveal?sessionid=' + target]);
  assert.ok(!config.shell && config.timeout > 0);
});

test('failed targeted reveal retries app-only and reports delivery failure', async () => {
  for (const fallback of [false, true]) {
    const { calls, options } = launcher(false, fallback);
    assert.equal(await showTerminal(event, options), fallback);
    assert.equal(calls.length, fallback ? 3 : 2);
    assert.deepEqual(calls[1][1], ['-b', 'com.googlecode.iterm2']);
  }
});

test('a successful open alone does not confirm that iTerm came forward', async () => {
  for (const alert of [event, {term:'iTerm.app'}]) {
    for (const result of ['background\n', '', null]) {
      const exec = (path, args, options, done) => {
        if (path === '/usr/bin/open') return done(null);
        assert.equal(path, '/usr/bin/osascript');
        done(result === null ? Error('timeout') : null, result);
      };
      assert.equal(await showTerminal(alert, { platform:'darwin', exec }), false);
    }
  }
});

test('other macOS applications only receive their fixed bundle identifier', async () => {
  for (const [term, bundle] of [
    ['Apple_Terminal', 'com.apple.Terminal'], ['vscode', 'com.microsoft.VSCode'],
    ['WezTerm', 'com.github.wez.wezterm'], ['ghostty', 'com.mitchellh.ghostty']
  ]) {
    const alert = normalize('codex', raw, { ...env, TERM_PROGRAM:term, TERM_SESSION_ID:target });
    assert.equal(alert.target, undefined);
    assert.ok(!canTarget({ ...alert, target }));
    const { calls, options } = launcher(true);
    assert.ok(await showTerminal({ ...alert, target }, options));
    assert.deepEqual(calls.map(c => c[1]), [['-b', bundle]]);
  }
});

test('only complete local session IDs from the terminal environment may select a tab', async () => {
  for (const bad of [target + '\n', target + '&foo=bar', target + ';open', [target],
    target.slice(1), 'w1t1p1', 'iterm2:command?data=x', '', 42]) {
    const alert = normalize('codex', raw, { ...env, ITERM_SESSION_ID:bad });
    assert.equal(alert.target, undefined);
    assert.equal(validate({ ...event, target:bad }).target, undefined);
    const { calls, options } = launcher(true);
    assert.ok(await showTerminal({ ...event, target:bad }, options));
    assert.deepEqual(calls[0][1], ['-b', 'com.googlecode.iterm2']);
    assert.equal(calls[1][0], '/usr/bin/osascript');
  }
  for (const name of ['TMUX','TMUX_PANE','STY','ZELLIJ_SESSION_NAME','SSH_CONNECTION','SSH_TTY']) {
    const alert = normalize('codex', raw, { ...env, [name]:'inherited' });
    assert.equal(alert.target, undefined);
  }
  const api = normalize('api', { kind:'question', term:env.TERM_PROGRAM, target }, env);
  assert.equal(api.term, '');
  assert.equal(api.target, undefined);
  assert.equal(normalize('codex', { ...raw, target }, { TERM_PROGRAM:'iTerm.app' }).target, undefined);
});

test('missing provider IDs distinguish tabs without forwarding arbitrary environment values', () => {
  const hook = { ...raw, session_id:undefined };
  const a = normalize('codex', hook, { TERM_PROGRAM:'Apple_Terminal', TERM_SESSION_ID:'private-one' });
  const b = normalize('codex', hook, { TERM_PROGRAM:'Apple_Terminal', TERM_SESSION_ID:'private-two' });
  assert.notEqual(a.key, b.key);
  assert.doesNotMatch(packet(a).toString(), /private/);
});

test('no execution for unknown apps or non-macOS platforms', async () => {
  const { calls, options } = launcher(true);
  for (const term of ['Unknown', '__proto__', 'constructor', ['iTerm.app'], '', null]) {
    assert.equal(await showTerminal({ term, target }, options), false);
  }
  assert.equal(await showTerminal(event, { ...options, platform:'linux' }), false);
  assert.equal(calls.length, 0);
});
