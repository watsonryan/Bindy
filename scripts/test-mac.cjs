'use strict';
// Run after npm run build:mac on the matching architecture. Exercise exactly the
// ZIP we distribute, including its symlinks, executable bits and sealed resources.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { setTimeout: sleep } = require('node:timers/promises');
const root = path.resolve(__dirname, '..');
const pkg = require('../package.json');
const { releaseInfo } = require('./release-info.cjs');
const read = file => fs.readFileSync(file, 'utf8');
const digest = file => createHash('sha256').update(fs.readFileSync(file)).digest('hex');

function inspect(dir, env) {
  const run = (command, args) => execFileSync(command, args,
    { cwd:dir, env, encoding:'utf8', timeout:60000 }).trim();
  const arch = process.env.BINDY_ARCH || process.arch;
  assert(['arm64','x64'].includes(arch));
  const {archive:name,file:zip,feed} = releaseInfo(path.join(root,'dist'),pkg.version,arch);
  // Include shell metacharacters in the installation path for generated hooks.
  const install = path.join(dir, "Tester's Apps");
  run('/usr/bin/ditto', ['-x', '-k', zip, install]);
  const bundle = path.join(install,'Bindy.app');
  run('/usr/bin/codesign', ['--verify','--strict','--deep',bundle]);
  if (feed) run('/usr/bin/xcrun',['stapler','validate',bundle]);
  const contents = path.join(bundle,'Contents');
  const resources = path.join(contents,'Resources');
  const app = path.join(resources,'app');
  const math = 'node_modules/katex/dist';
  const fonts = fs.readdirSync(path.join(root,math,'fonts')).filter(f=>/\.(?:woff2?|ttf)$/.test(f));
  assert(fonts.includes('KaTeX_Main-Regular.woff2'));
  for (const file of ['src/main.cjs','src/preload.cjs','src/dashboard.cjs','src/dashboard-preload.cjs',
    'src/quick-history.cjs','src/test-question.cjs','src/codex-client.cjs','src/live.cjs','src/notifications.cjs',
    'src/claude-sessions.cjs','src/claude-actions.cjs','src/claude.cjs','src/terminal.cjs','src/terminal-adapters.cjs','ui/questions.js',
    'src/compose.cjs','src/attachments.cjs','ui/composer.js','ui/dashboard.html','ui/dashboard.js','ui/dashboard.css',
    'src/draft-store.cjs','src/session-prefs.cjs','src/sessions.cjs','src/runner.cjs','src/workspace.cjs',
    'src/conversation.cjs','src/capture.cjs','src/return-focus.cjs','src/updates.cjs','src/display.cjs',
    'ui/markup.js','ui/markup.css','ui/conversation.js','ui/conversation.css','ui/review.js','ui/review.css',
    'ui/index.html','ui/app.js','ui/markdown.js','ui/markdown.css','ui/figures.js','src/figure-files.cjs','src/reply-files.cjs',
    'src/events.cjs','ui/appearance.js','ui/gestures.css','ui/personality.js','ui/settings.js','ui/style.css',
    math+'/katex.min.js',math+'/katex.min.css',...fonts.map(f=>math+'/fonts/'+f),
    'src/iterm.cjs','src/reveal-iterm.js','src/terminal-window.js','src/vscode-bridge/extension.cjs',
    ...['approval','done','question','failed'].map(k=>'src/tones/'+k+'.wav')]) {
    assert.equal(digest(path.join(app,file)),digest(path.join(root,file)),file);
  }
  const plist = file => JSON.parse(run('/usr/bin/plutil',['-convert','json','-o','-',file]));
  const info = plist(path.join(contents, 'Info.plist'));
  assert.equal(info.CFBundleIdentifier, 'app.bindy.desktop');
  assert.equal(info.CFBundleExecutable,'Bindy');
  assert.equal(info.CFBundleShortVersionString, pkg.version.split('-')[0]);
  assert.equal(info.CFBundleVersion, pkg.version.replace(/-beta\.(\d+)$/, 'b$1'));
  assert.equal(info.LSUIElement, true);
  assert.equal(run('/usr/bin/lipo', ['-archs', path.join(contents,'MacOS/Bindy')]), arch === 'arm64' ? arch : 'x86_64');
  for (const name of ['Bindy Helper', 'Bindy Helper (Renderer)', 'Bindy Helper (GPU)']) {
    const helper = plist(path.join(contents,'Frameworks',name + '.app/Contents/Info.plist'));
    assert.equal(helper.CFBundleIdentifier, info.CFBundleIdentifier + '.helper');
    assert.equal(helper.CFBundleExecutable, name);
  }
  assert.equal(digest(path.join(resources,info.CFBundleIconFile)), digest(path.join(root,'build/Bindy.icns')));
  for (const [file,source] of [
    ['app/LICENSE','LICENSE'], ['app/node_modules/ws/LICENSE','node_modules/ws/LICENSE'],
    ['app/node_modules/katex/LICENSE','node_modules/katex/LICENSE'],
    ['LICENSE.electron','node_modules/electron/dist/LICENSE'],
    ['LICENSES.chromium.html','node_modules/electron/dist/LICENSES.chromium.html']
  ]) assert.equal(digest(path.join(resources,file)), digest(path.join(root,source)), file);
  const packaged=JSON.parse(read(path.join(app,'package.json')));
  assert.equal(packaged.version,pkg.version);
  assert.equal(packaged.bindyNativeUpdates,!!feed,'Native updates require the matching notarized feed.');
  assert.deepEqual(fs.readdirSync(app).sort(), ['LICENSE','bin','node_modules','package.json','src','ui']);
  console.log(name + ' checksum, signature, identifiers, architecture, icon and licenses passed.');
  return app;
}

function checkHooks(app, dir, env) {
  const bin = path.join(app,'bin');
  const ctl = path.join(dir,'bindyctl');
  fs.symlinkSync(path.relative(dir, path.join(bin,'bindyctl')), ctl);
  const setup = (action,target='both') => execFileSync(ctl,['setup',action,target],
    { cwd:dir, env, timeout:10000, encoding:'utf8' });
  const fixture = { hooks:{ Stop:[{hooks:[{type:'command',command:'echo unrelated'}]}] } };
  const configs = {
    codex:path.join(env.CODEX_HOME,'hooks.json'),
    claude:path.join(env.CLAUDE_CONFIG_DIR,'settings.json')
  };
  for (const file of Object.values(configs)) {
    fs.mkdirSync(path.dirname(file),{mode:0o700});
    fs.writeFileSync(file, JSON.stringify(fixture));
  }
  const fifo = path.join(env.BINDY_HOME,'events.fifo');
  fs.mkdirSync(env.BINDY_HOME,{mode:0o700});
  execFileSync('/usr/bin/mkfifo',['-m','600',fifo],{env});
  const fd = fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK);
  try {
    setup('install');
    const status = setup('status');
    for (const [provider,file] of Object.entries(configs)) {
      assert(status.includes(provider + ' hooks installed'), status);
      const stop = JSON.parse(read(file)).hooks.Stop;
      const command = stop[1].hooks[0].command;
      const quote = name => "'" + path.join(bin,name).replaceAll("'", "'\"'\"'") + "'";
      assert.equal(command, [quote('bindy-node'), quote('notify.cjs'), provider, '--bindy-hook-v2'].join(' '));
      const input = JSON.stringify({hook_event_name:'Stop',last_assistant_message:'Packaged hook test.'});
      const result = execFileSync('/bin/sh', ['-c',command], {cwd:dir, env, input, timeout:5000, encoding:'utf8'});
      assert.equal(result, provider === 'codex' ? '{}\n' : '');
      const data = Buffer.alloc(1024);
      const bytes = fs.readSync(fd,data);
      const event = JSON.parse(data.toString('utf8',0,bytes));
      assert.equal(event.provider,provider);
      assert.equal(event.text,'Packaged hook test.');
    }
    setup('install','claude-interactive');
    assert.match(setup('status','claude'),/claude hooks installed \(interactive\)/);
    setup('remove');
    for (const file of Object.values(configs)) assert.deepEqual(JSON.parse(read(file)),fixture);
    console.log('Bundled bindyctl setup, Codex and Claude notifications, interactive setup and removal passed.');
  } finally { fs.closeSync(fd); }
}

function hiddenLaunch() {
  // Run the extracted main, preload and renderer under the matching Electron
  // with a test entry point. Project mode skips the tray, shortcut and listener.
  const { app } = require('electron');
  const project = process.env.BINDY_REPO; // main consumes this once at startup
  assert(project && process.env.BINDY_TEST_APP);
  assert.equal(process.versions.electron, pkg.devDependencies.electron);
  app.disableHardwareAcceleration();
  app.dock.hide();
  app.once('browser-window-created', (_,win) => {
    win.show = win.showInactive = win.focus = () => {};
    win.webContents.setBackgroundThrottling(false);
    win.webContents.session.webRequest.onBeforeRequest((r,done) => done({cancel: !/^(file|data):/.test(r.url)}));
    win.webContents.once('did-finish-load', async () => {
      try {
        const execute = code => win.webContents.executeJavaScript(code);
        const state = await execute('window.bindy.info()');
        assert.equal(state.repo,project);
        assert(state.legacy && !state.registered);
        for (let i=0; i<60; i++) {
          if (await execute('document.getElementById("project").textContent === "Fixture"')) break;
          await sleep(50);
        }
        assert.equal(await execute('document.getElementById("project").textContent'),'Fixture');
        assert(!win.isVisible());
        fs.writeFileSync(path.join(project,'ready'),'ok');
        app.exit(0);
      } catch (e) { console.error(e); app.exit(1); }
    });
  });
  require(process.env.BINDY_TEST_APP);
}

if (process.versions.electron) hiddenLaunch();
else {
  assert.equal(process.platform,'darwin','Run the macOS smoke test on a Mac.');
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-mac-')));
  try {
    // An allowlist avoids inheriting any actual profiles, agent sockets or secrets.
    const env = {
      HOME:dir, CFFIXED_USER_HOME:dir, TMPDIR:dir, PATH:dir + ':/usr/bin:/bin', LANG:'en_US.UTF-8',
      XDG_CONFIG_HOME:path.join(dir,'config'), XDG_CACHE_HOME:path.join(dir,'cache'),
      CODEX_HOME:path.join(dir,'.codex'), CLAUDE_CONFIG_DIR:path.join(dir,'.claude'),
      BINDY_HOME:path.join(dir,'.bindy')
    };
    for (const cli of ['codex','claude']) fs.writeFileSync(path.join(dir,cli),'#!/bin/sh\nexit 1\n',{mode:0o700});
    const app = inspect(dir,env);
    checkHooks(app,dir,env);
    const project = path.join(dir,'Fixture');
    fs.mkdirSync(project);
    execFileSync(require('electron'), ['--disable-background-networking','--user-data-dir=' + path.join(dir,'data'),__filename], {
      cwd:dir, stdio:['ignore','inherit','inherit'], timeout:20000,
      env:{...env,BINDY_REPO:project,BINDY_TEST_APP:app}
    });
    assert.equal(read(path.join(project,'ready')),'ok');
    console.log('Extracted main, preload, IPC and hidden renderer passed.');
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
