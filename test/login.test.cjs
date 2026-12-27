'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const { getLogin, setLogin } = require('../src/login.cjs');

function fixture(t, platform) {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'bindy login ')));
  t.after(() => fs.rmSync(home, { recursive:true, force:true }));
  const root = path.join(home, 'A & B <clip> "session"');
  const execPath = path.join(root, 'Electron.app/Contents/MacOS/Electron');
  const config = { platform, home, execPath, root };
  const file = path.join(home, platform === 'darwin'
    ? 'Library/LaunchAgents/app.bindy.desktop.plist' : '.config/autostart/bindy.desktop');
  return { config, home, file };
}

for (const platform of ['darwin','linux']) {
  test(platform + ' login starts off and toggling is idempotent', t => {
    const { config, home, file } = fixture(t, platform);
    assert.equal(getLogin(config), false);
    assert.equal(setLogin(false, config), false);
    assert.deepEqual(fs.readdirSync(home), []);
    assert.equal(setLogin(true, config), true);
    assert.equal(getLogin(config), true);
    const first = fs.statSync(file);
    assert.equal(first.mode & 0o077, 0);
    assert.equal(setLogin(true, config), true);
    assert.equal(fs.statSync(file).ino, first.ino);
    const unrelated = path.join(path.dirname(file), 'keep');
    fs.writeFileSync(unrelated, 'other app');
    assert.equal(setLogin(false, config), false);
    assert.equal(getLogin(config), false);
    assert.deepEqual(fs.readdirSync(path.dirname(file)), ['keep']);
  });

  test(platform + ' leaves changed, foreign, linked and redirected entries untouched', t => {
    const { config, file, home } = fixture(t, platform);
    const check = () => {
      assert.throws(() => getLogin(config));
      assert.throws(() => setLogin(false, config));
      assert.throws(() => setLogin(true, config));
    };
    setLogin(true, config);
    const original = fs.readFileSync(file, 'utf8');
    fs.appendFileSync(file, 'changed');
    check();
    assert.equal(fs.readFileSync(file, 'utf8'), original + 'changed');
    fs.writeFileSync(file, 'unrelated');
    check();
    assert.equal(fs.readFileSync(file, 'utf8'), 'unrelated');
    fs.unlinkSync(file);
    const target = path.join(home, 'other');
    fs.writeFileSync(target, original);
    fs.symlinkSync(target, file);
    check();
    assert(fs.lstatSync(file).isSymbolicLink());
    fs.unlinkSync(file);
    fs.linkSync(target, file);
    check();
    assert.equal(fs.readFileSync(target, 'utf8'), original);
    fs.unlinkSync(file);
    fs.rmdirSync(path.dirname(file));
    fs.symlinkSync(home, path.dirname(file));
    check();
    assert(!fs.existsSync(path.join(home, path.basename(file))));
  });
}

test('macOS launchd uses two literal arguments and RunAtLoad', t => {
  const { config, file } = fixture(t, 'darwin');
  setLogin(true, config);
  const xml = fs.readFileSync(file, 'utf8');
  assert.match(xml, /A &amp; B &lt;clip&gt; &quot;session&quot;/);
  assert.match(xml, /<key>RunAtLoad<\/key>\s*<true\/>/);
  assert.doesNotMatch(xml, /KeepAlive|\/bin\/sh/);
  if (process.platform === 'darwin') {
    const plist = JSON.parse(execFileSync('/usr/bin/plutil', ['-convert','json','-o','-',file], {encoding:'utf8'}));
    assert.equal(plist.Label, 'app.bindy.desktop');
    assert.deepEqual(plist.ProgramArguments, [config.execPath, config.root]);
    assert.equal(plist.RunAtLoad, true);
  }
});

test('XDG autostart quotes literal paths and escapes field codes and reserved characters', t => {
  const { config, home, file } = fixture(t, 'linux');
  config.configHome = path.join(home, 'settings');
  config.execPath = '/Electron Bin/electron';
  config.root = '/50% "clip" $home `back` \\end';
  setLogin(true, config);
  const desktop = fs.readFileSync(path.join(config.configHome, 'autostart/bindy.desktop'), 'utf8');
  assert.match(desktop, /^\[Desktop Entry\]/);
  assert.equal(desktop.split('\n').find(s => s.startsWith('Exec=')),
    'Exec="/Electron Bin/electron" "/50%% \\\\\"clip\\\\\" \\\\$home \\\\`back\\\\` \\\\\\\\end"');
  assert(!fs.existsSync(file));
});

test('invalid requests are rejected before creating files', t => {
  const { config, home } = fixture(t, 'linux');
  assert.throws(() => setLogin('false', config));
  for (const change of [{platform:'unknown'}, {root:'relative'}, {execPath:'/a=b'}, {root:'/line\nExec=cmd'}]) {
    assert.throws(() => setLogin(true, { ...config, ...change }));
  }
  assert.deepEqual(fs.readdirSync(home), []);
});
