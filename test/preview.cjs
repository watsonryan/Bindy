'use strict';
// Check a single-file copy with no neighboring styles, scripts, or CLI bridge.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { display, inline } = require('./fixtures/equations.cjs');

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bindy-demo-'));
  try {
    const headless = process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY;
    const args = headless ? ['--ozone-platform=headless','--disable-gpu','--screen-info={1280x800}'] : [];
    fs.copyFileSync(path.resolve(__dirname,'../dist/Bindy-Interactive.html'), path.join(dir,'index.html'));
    const result = spawnSync(require('electron'), [...args, '--user-data-dir='+path.join(dir,'data'), __filename, dir],
      { stdio:'inherit', timeout:30000 });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  } finally { fs.rmSync(dir, { recursive:true, force:true,maxRetries:4 }); }
} else {
  const { app, BrowserWindow } = require('electron');
  app.dock?.hide();
  app.whenReady().then(async () => {
    const win = new BrowserWindow({show:false,width:760,height:830,webPreferences:{
      sandbox:true, contextIsolation:true, nodeIntegration:false, backgroundThrottling:false
    }});
    const js = expr => win.webContents.executeJavaScript(expr);
    await win.loadFile(path.join(process.argv.at(-1),'index.html'));
    assert(await js("!window.bindy && !$('preview').hidden && document.styleSheets[0].cssRules.length > 0"));
    const paper = () => js("getComputedStyle($('bubble')).backgroundColor");
    const theme = value => js("$('demoTheme').value="+JSON.stringify(value)+"; $('demoTheme').onchange()");
    assert.equal(await js("document.documentElement.dataset.theme"),'auto');
    const automatic = await paper();
    await theme('light');
    const light = await paper();
    await theme('dark');
    const dark = await paper();
    assert.notEqual(light,dark);
    assert.equal(automatic, await js("matchMedia('(prefers-color-scheme: dark)').matches") ? dark : light);
    const frames = () => js("getComputedStyle(document.querySelector('#lens circle')).fill");
    const blue = await frames();
    await js("$('demoAccent').value='plum'; $('demoAccent').onchange()");
    assert.notEqual(await frames(), blue);
    await js("$('demoMotion').click(); fold(true)");
    assert.equal(await js("document.documentElement.dataset.still"),'true');
    assert.equal(await js("$('widget').getAnimations({subtree:true}).length"),0);
    await js("fold(false)");
    await js("document.querySelector('.choiceOption').click(); $('tabB').click()");
    assert.match(await js("$('route').textContent"),/9b2f8/);
    assert.match(await js("$('transcript').textContent"),/ctest/);
    await js("$('inbox').click(); document.querySelectorAll('.inboxRow')[1].click()");
    assert.match(await js("$('route').textContent"),/b4d27/);
    await js("$('next').click()");
    assert.equal(await js("document.querySelector('.choiceOption').getAttribute('aria-pressed')"),'true');
    await js("$('replySubmit').click()");
    assert.match(await js("$('transcript').textContent"),/Fixed steps/);
    await js("$('tabB').click()");
    assert(!await js("$('transcript').textContent.includes('Fixed steps')"));
    for (const [button,kind] of [['exampleQuestion','question'],['exampleApproval','approval'],['exampleDone','done']]) {
      await js("$('"+button+"').click()");
      assert.equal(await js("!$('notice').hidden && $('notice').dataset.kind"),kind);
      assert.match(await js("$('noticeWhere').textContent"), /orbit-fit/);
    }
    await js("$('blank').click(); $('tryReplay').click(); submit()");
    assert.equal(await js("$('session').textContent"),'Scripted reply');
    assert.match(await js("$('history').lastChild.textContent"),/deterministic replay/);
    assert.equal(await js("$('history').lastChild.querySelector('strong')?.textContent"),'deterministic replay');
    assert.equal(await js("getComputedStyle($('history').lastChild.querySelector('strong')).fontWeight"),'700');
    assert.match(await js("latest"),/\*\*deterministic replay\*\*/);
    assert.equal(await js("document.querySelectorAll('script[src],link[rel=stylesheet]').length"),0);
    const titles=['Einstein field equations','Orbital dynamics with perturbations','Quantum mechanical path integral',
      'Extended Kalman filter','Riemann zeta function'];
    const sample=display.map((tex,i)=>'### '+titles[i]+'\n\\[\n'+tex+'\n\\]').join('\n\n')+
      '\n\nEuler’s identity \\('+inline[0]+'\\) and the Gaussian integral $'+inline[1]+'$.';
    await js('latest='+JSON.stringify(sample)+';formatReply($("history").lastChild,latest)');
    assert.equal(await js("rawReplies.get($('history').lastChild)"),sample);
    assert.equal(await js("$('history').querySelectorAll('.katex-display').length"),display.length);
    assert.equal(await js("$('history').querySelectorAll('.reply-math-inline .katex').length"),inline.length);
    await js("$('expandReply').click()");
    assert(await js("$('reader').open"));
    assert.equal(await js("$('readerBody').querySelectorAll('.katex-mathml math').length"),display.length+inline.length);
    assert.equal(await js("document.querySelectorAll('.reply-math-source,.katex-error').length"),0);
    assert(await js("document.fonts.ready.then(fonts=>Array.from(fonts).some(f=>f.family.includes('KaTeX_Main') && f.status==='loaded'))"));
    assert(await js("$('readerBody').scrollWidth <= $('readerBody').clientWidth"));
    if (process.env.BINDY_CAPTURE_MATH==='1') {
      await theme('light');
      await js("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done(true))))");
      const shot=await win.webContents.capturePage({}, {stayHidden:true,stayAwake:true});
      fs.writeFileSync(path.resolve(__dirname,'../dist/Quick-ask-math.png'),shot.toPNG());
    }
    await js("$('closeReader').click()");
    assert(!await js("$('reader').open"));
    // Isolate the renderer-only approval and prose controls. Nothing in
    // this file has a transport or a terminal behind it.
    await js(`showNotice({app:'Codex',key:'demo',kind:'approval',ticket:'patch',
      action:{kind:'approval',title:'Review',accept:true,decline:true,cwd:'/work',
      changes:[{type:'update',path:'/work/source',movePath:'/work/new',diff:'-old\\n+new'}]}})`);
    assert.match(await js("document.querySelector('.patch summary').textContent"),/\/work\/source → \/work\/new/);
    await js("document.querySelector('.patch summary').click()");
    assert.equal(await js("document.querySelector('.patch[open] pre').innerText"),'-old\n+new');
    await js(`showNotice({app:'Codex',key:'demo',kind:'approval',ticket:'grant',
      action:{kind:'approval',title:'Review',turnScope:true,accept:true,
      permissions:{read:['/a','/b'],write:['/c'],network:true}}})`);
    assert.equal(await js("document.querySelector('.read').textContent"),'/a\n/b');
    assert.equal(await js("document.querySelector('.write').textContent"),'/c');
    assert.equal(await js("$('approveOnce').textContent"),'Allow for turn');
    await js(`showNotice({app:'Codex',key:'demo',kind:'question',ticket:'prose',
      action:{kind:'question',follow:true,questions:[{id:'follow',question:'Continue?',options:[]}]}})`);
    assert.match(await js("document.querySelector('.caution').innerText"),/new model turn/);
    await js(`{
      const a = document.querySelector('.answerText');
      a.value = 'Continue'; a.dispatchEvent(new Event('input'));
      window.clicked = false;
      $('replySubmit').onclick = () => { window.clicked = true; };
      a.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter'}));
    }`);
    assert(await js("!$('replySubmit').disabled && !window.clicked"));
    await js("$('replySubmit').click()");
    assert(await js('window.clicked'));
    await js(`showNotice({app:'Claude Code',provider:'claude',key:'demo',kind:'question',ticket:'pick',
      action:{kind:'question',questions:[{id:'pick',question:'Choose one',requiresChoice:true,allowText:false,
        options:[{label:'Fixed'},{label:'Adaptive'}]}]}})`);
    assert.match(await js("$('noticeTitle').textContent"),/Claude Code/);
    assert(await js("!!$('useTerminal') && !document.querySelector('.answerText') && $('replySubmit').disabled"));
    await js("document.querySelector('.choiceOption').click()");
    assert(await js("!$('replySubmit').disabled"));
    win.setContentSize(320,760);
    await js("$('blank').click()");
    assert(await js("innerWidth===320 && document.body.scrollWidth<=innerWidth && $('agent').clientWidth>45"));
    console.log('Offline demo passed for question, approval, completion and quick ask.');
    app.exit(0);
  }).catch(err=>{ console.error(err); app.exit(1); });
}
