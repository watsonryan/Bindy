'use strict';
// Spawn Electron from Node with an actual failure packet on stdin.
// npm run test:desktop uses a temporary project and a fake CLI. No model calls.
const { spawnSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { setTimeout: sleep } = require('node:timers/promises');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-desktop-'));
  try {
    fs.writeFileSync(path.join(dir, 'codex'), `#!/usr/bin/env node
      const fs = require('node:fs');
      if (process.argv[2]==='app-server') {
        const stream = require('node:readline').createInterface({input:process.stdin});
        stream.on('line',line=>{
          const m=JSON.parse(line);
          if (m.id==null) return;
          const result=m.method==='model/list'?{data:[{model:'fixture-1',displayName:'Fixture One'},{model:'hidden',hidden:true}]}:{};
          console.log(JSON.stringify({id:m.id,result}));
        });
        return;
      }
      const prompt = fs.readFileSync(0, 'utf8');
      fs.appendFileSync('sent', JSON.stringify({prompt,args:process.argv.slice(2)}) + '\\n');
      const out = e => console.log(JSON.stringify(e));
      out({type:'thread.started',thread_id:'6287f06e-214c-4c5c-9367-1ffece414edd'});
      out({type:'turn.started'});
      const text=prompt.startsWith('Show plot')?'![Residual plot](plots/residuals.png)':'Hello from fixture!';
      out({type:'item.completed',item:{type:'agent_message',text}});
      out({type:'turn.completed'});
    `, { mode: 0o755 });
    const headless = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const args = headless ? ['--ozone-platform=headless','--disable-gpu','--screen-info={1280x800}'] : [];
    const proc = spawnSync(require('electron'), [...args, '--user-data-dir=' + path.join(dir, 'data'), __filename], {
      env: { ...process.env, PATH: dir + ':' + process.env.PATH, BINDY_FAILURE: '1', BINDY_REPO: dir, HOME:dir, CODEX_HOME:path.join(dir,'codex-home'), BINDY_HOME:dir },
      stdio: ['pipe', 'inherit', 'inherit'], timeout: 30000,
      input: JSON.stringify({command:'pytest',code:1,tail:'sample_log_123'}) + '\n'
    });
    if (proc.error) throw proc.error;
    process.exitCode = proc.status ?? 1;
  } finally { fs.rmSync(dir, {recursive:true,force:true,maxRetries:4}); }
} else {
  const {app,dialog} = require('electron');
  const dir = process.env.BINDY_REPO;
  const log = path.join(dir, 'sent');
  const calls = () => fs.readFileSync(log, 'utf8').trim().split('\n').map(JSON.parse);
  app.once('browser-window-created', (_, win) => {
    // Keep scripted input separate from real desktop keyboard and mouse events.
    // test:native exercises OS window focus with its own short-lived profile.
    win.show = win.showInactive = win.focus = () => {};
    win.webContents.setBackgroundThrottling(false);
    const exec = s => win.webContents.executeJavaScript(s);
    async function waitFor(expression) {
      for (let i = 0; i < 85; i++) {
        if (await exec(expression)) return;
        await sleep(65);
      }
      throw Error('Timed out waiting for ' + expression);
    }
    win.webContents.once('did-finish-load', async () => {
      try {
        await waitFor("$('tail').value==='sample_log_123'");
        assert.equal(await exec("$('project').textContent"), path.basename(dir));
        await waitFor("Array.from($('model').options).some(opt=>opt.value==='fixture-1')");
        assert.equal(await exec("$('model').value"),'');
        assert.equal(await exec("Array.from($('model').options).some(opt=>opt.value==='hidden')"),false);
        assert(!fs.existsSync(log));
        await exec("$('model').value='fixture-1'; $('model').dispatchEvent(new Event('change'))");
        await exec("$('tail').value='redacted'; $('send').click()");
        await waitFor("$('status').textContent==='Done'");
        assert(calls()[0].prompt.includes('redacted'));
        assert(!calls()[0].prompt.includes('sample_log_123'));
        assert.equal(await exec("$('history').lastChild.textContent"), 'Hello from fixture!');
        await exec("$('min').click()");
        await waitFor("$('bubble').hidden && innerWidth===154");
        await exec("$('buddy').click(); fill('Check'); $('send').click()");
        await waitFor("$('status').textContent==='Done'");
        assert.equal(calls().length, 2);
        for (const call of calls()) assert.equal(call.args[call.args.indexOf('--model')+1],'fixture-1');
        assert.equal(JSON.parse(fs.readFileSync(path.join(dir,'models.json'),'utf8')).codex,'fixture-1');
        await exec("$('model').value=''; $('model').dispatchEvent(new Event('change'))");
        assert(calls()[1].args.includes('resume') && calls()[1].args.includes('read-only'));
        dialog.showMessageBox = async () => ({response:0});
        await exec("$('mode').value='write'; fill('Make changes'); $('send').click()");
        await waitFor("$('status').textContent==='Canceled'");
        assert.equal(calls().length, 2);
        assert.equal(await exec("$('mode').value"), 'read');
        dialog.showMessageBox = async () => ({response:1});
        await exec("$('mode').value='write'; $('send').click()");
        await waitFor("$('status').textContent==='Done'");
        assert(calls()[2].args.includes('workspace-write'));
        assert.equal(await exec("$('mode').value"), 'read');
        await exec("fill('Check again'); $('send').click()");
        await waitFor("$('status').textContent==='Done'");
        assert(!calls()[3].args.includes('--model'));
        assert(calls()[3].args.includes('read-only'));
        const paste=code=>exec("(()=>{const t=new DataTransfer();t.items.add(new File([Uint8Array.from(atob('"+code+"'),c=>c.charCodeAt(0))],'shot.png',{type:'image/png'}));$('prompt').dispatchEvent(new ClipboardEvent('paste',{bubbles:true,clipboardData:t}));})()");
        assert(await exec("!!$('quickAttach') && !$('quickAttach').hidden"));
        await exec("fill('Inspect this')");
        await paste('YQ==');
        await waitFor("!$('quickImageError').hidden && $('send').disabled");
        await exec("$('prompt').dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}))");
        assert.equal(calls().length,4);
        const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
        await paste(png);
        await waitFor("document.querySelector('#quickImages img')?.naturalWidth>0 && !$('send').disabled");
        await exec("$('send').click()");
        await waitFor("$('status').textContent==='Done' && !$('quickImages').childElementCount");
        assert.equal(calls()[4].prompt,'Inspect this');
        assert(calls()[4].args.includes('--image'));
        assert(await exec("$('history').textContent.includes('1 image')"));
        // The reply resolves against the attached project. Prompt text stays literal.
        fs.mkdirSync(path.join(dir,'plots'));
        fs.writeFileSync(path.join(dir,'plots','residuals.png'),png,'base64');
        await exec("fill('Show plot ![Prompt](plots/residuals.png)'); $('send').click()");
        await waitFor("$('status').textContent==='Done' && document.querySelector('#history .reply img.reply-figure')?.naturalWidth>0");
        assert.deepEqual(await exec("Array.from(document.querySelectorAll('#history img'),img=>img.alt)"),['Residual plot']);
        assert(await exec("$('history').textContent.includes('![Prompt](plots/residuals.png)')"));
        await exec("$('expandReply').click()");
        await waitFor("$('reader').open && document.querySelector('#readerBody img.reply-figure')?.naturalWidth>0");
        assert.equal(await exec("document.querySelector('#readerBody img.reply-figure').alt"),'Residual plot');
        await exec("document.querySelector('#readerBody .figure-open').click()");
        await waitFor("document.querySelector('.figure-view[open] img')?.naturalWidth>0");
        await exec("document.querySelector('.figure-bar button:last-child').click()");
        await waitFor("!document.querySelector('.figure-view') && $('reader').open");
        await exec("$('closeReader').click()");
        await exec("document.querySelector('#history .figure-open').click()");
        await waitFor("!!document.querySelector('.figure-view[open]') && innerWidth>432");
        await exec("document.querySelector('.figure-bar button:last-child').click()");
        await waitFor("!document.querySelector('.figure-view') && innerWidth===432");
        console.log('Desktop integration passed.');
        app.exit(0);
      } catch (e) { console.error(e); app.exit(1); }
    });
  });
  require('../src/main.cjs');
}
