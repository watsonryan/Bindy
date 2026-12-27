'use strict';
// Hidden by default. Only the guided fixture's own key events can start a picker.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync,execFileSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');

const sample='Bindy sample · Δ 17';
function guidedMode(args) {
  if (!args.length) return false;
  if (args.length===1 && args[0]==='--guided') return true;
  throw Error('Usage: npm run test:mac:verify [-- --guided | --native]');
}
function actionFor(input) {
  if (input.type!=='keyDown' || input.isAutoRepeat || input.meta || input.control || input.alt) return;
  switch (input.key.toLowerCase()) {
    case 'p': return 'picker';
    case 's': return 'selection';
    case 'v': return 'preview';
  }
}
// Sample well inside each half, allowing for display color management.
function matchesTarget([r,g,b],[red,green,blue]) {
  return b>g+50 && g>r+20 && red>green+45 && green>blue+45;
}
module.exports={guidedMode,actionFor,matchesTarget};

function windowCaptureArgs(source,file) {
  const id=/^window:([1-9]\d*):\d+$/.exec(source)?.[1];
  assert(id && Number(id)<=4294967295,'Cannot identify the test window');
  return ['-x','-o','-l'+id,'-t','png',file];
}
module.exports.windowCaptureArgs=windowCaptureArgs;

function launch(guided,native=false) {
  if (process.platform!=='darwin') throw Error('Run on a Mac in a graphical session.');
  const binary=require('../bin/menu-runtime.cjs').runtime();
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-mac-verify-')));
  try {
    const env={HOME:dir,CFFIXED_USER_HOME:dir,BINDY_HOME:dir,TMPDIR:dir,PATH:'/usr/bin:/bin:/usr/sbin',
      LANG:'en_US.UTF-8',BINDY_VERIFY_GUIDED:guided?'1':'0',BINDY_VERIFY_NATIVE:native?'1':'0'};
    const result=spawnSync(binary,['--disable-background-networking','--user-data-dir='+dir+'/profile',__filename],
      {cwd:dir,env,stdio:'inherit',timeout:guided?0:30000});
    if (result.error) throw result.error;
    process.exitCode=result.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
}

const page=`<!doctype html><meta charset="utf-8">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
  <title>Bindy · Local Mac checks</title>
  <style>
    body {margin:28px;color:#172945;font:16px/1.45 system-ui;background:#f4f7fe}
    main {max-width:510px;margin:auto}
    #target {height:100px;background:linear-gradient(to right,#1961e7 50%,#f2871d 50%)}
    input {width:95%;padding:8px;font:18px system-ui}
    output {display:block;font-weight:600}
  </style>
  <main><h2>Bindy · Local Mac checks</h2>
  <p>Press <b>P</b> for the macOS picker. Drag around just the two colors or press Esc to cancel.</p>
  <div id="target"></div>
  <p>Select the whole sample below and press <b>S</b> to try Accessibility.</p>
  <input readonly value="${sample}" aria-label="Sample selection">
  <p>Move the pointer to another display or use the green full-screen button. Press <b>V</b> to open a test preview.</p>
  <p>Close Sessions after each check. Close this window to quit. Sending is disabled.</p>
  <output></output></main>`;

function verify(guided,native) {
  const {app,BrowserWindow,screen,systemPreferences,nativeImage}=require('electron');
  const {createDashboard}=require('../src/dashboard.cjs');
  const {fitBounds,moveToDisplay}=require('../src/display.cjs');
  const {captureScreenshot,selectedText}=require('../src/capture.cjs');
  function validTile(png) {
    const image=nativeImage.createFromBuffer(png);
    if (image.isEmpty()) return false;
    const bytes=image.resize({width:4,height:4}).toBitmap();
    // macOS bitmaps use BGRA, the renderer canvas uses RGBA.
    const rgb=i=>[bytes[i+2],bytes[i+1],bytes[i]];
    return matchesTarget(rgb(32),rgb(44));
  }
  app.dock?.hide();
  app.disableHardwareAcceleration();
  app.on('browser-window-created',(_,win)=>{
    if (!guided && !native) win.show=win.focus=()=>{};
    win.webContents.setBackgroundThrottling(false);
    win.webContents.session.webRequest.onBeforeRequest((r,done)=>done({cancel:!/^(file|data):/.test(r.url)}));
  });
  function fail(error) {
    console.error('FAIL',error.message);
    app.exit(1);
  }
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  app.whenReady().then(async()=>{
    const displays=screen.getAllDisplays();
    const recording=systemPreferences.getMediaAccessStatus('screen');
    const trusted=systemPreferences.isTrustedAccessibilityClient(false);
    const helper=execFileSync('/usr/bin/osascript',['-l','JavaScript','-e',
      'ObjC.import("ApplicationServices"); $.AXIsProcessTrusted()'],{encoding:'utf8',timeout:3000}).trim();
    assert.match(helper,/^(true|false)$/);
    console.log('macOS',process.getSystemVersion(),process.arch,'Electron',process.versions.electron);
    console.log('Screen Recording',recording,'| Accessibility (Electron)',trusted,'| Accessibility (osascript)',helper);
    const fixture=new BrowserWindow({show:false,width:562,height:620,
      webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false,spellcheck:false}});
    const js=code=>fixture.webContents.executeJavaScript(code);
    const dashboard=createDashboard({appearance:{get:()=>({theme:'light',accent:'blue'})},
      sessions:{snapshot:()=>[],target:()=>null},openCodex:()=>{throw Error('Offline');}});
    const sessions=()=>BrowserWindow.getAllWindows().find(w=>w!==fixture);
    const content=native?page.replace('</style>',
      'body{margin:0} main{max-width:100%} #target{position:fixed;inset:0;height:auto;z-index:1} p,h2,output{display:none} input{position:relative;z-index:2;margin:8px;width:80%}</style>'):page;
    await fixture.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(content));
    await js('document.querySelector("input").select()');
    const rect=await js(`(()=>{
      const {x,y,width,height}=document.querySelector("#target").getBoundingClientRect();
      return {x:Math.round(x),y:Math.round(y),width,height};
    })()`);
    const tile=await fixture.webContents.capturePage(rect);
    assert(!tile.isEmpty(),'The hidden test surface did not render');
    const preview={text:sample,sources:[{png:tile.toPNG()}]};
    assert(validTile(preview.sources[0].png),'The native image did not match the test surface');
    async function checkPreview(result) {
      const pointer=screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      await dashboard.compose(result);
      const panel=sessions();
      assert(panel.isVisibleOnAllWorkspaces(),'Sessions did not join all workspaces');
      const check=()=>panel.webContents.executeJavaScript(`(()=>{
        if (!document.querySelector('#composer')?.open) return false;
        const image=document.querySelector('#attachments img');
        const warning=document.querySelector('#composer [role=alert]:not([hidden])');
        const error=${JSON.stringify(result.error||'')};
        return document.querySelector('#composeText').value===${JSON.stringify(result.text||'')} &&
          (error?warning?.textContent.includes(error):!warning) &&
          document.querySelector('#sendMessage').disabled &&
          ${result.sources?'image?.complete && image.naturalWidth>0':'!image'};
      })()`);
      let ready=false;
      for (let i=0;i<150 && !ready;i++) {
        await pause(20);
        if (!panel.webContents.isLoading()) ready=await check();
      }
      const kind=result.error?'fallback message':result.sources?'image':'text';
      assert(ready,'Sessions did not render the expected '+kind+' with Send disabled');
      assert.equal(screen.getDisplayMatching(panel.getBounds()).id,pointer.id,'Sessions missed the pointer display');
      if (result.sources) {
        const pixels=await panel.webContents.executeJavaScript(`(()=>{
          const img=document.querySelector('#attachments img');
          const ctx=document.createElement('canvas').getContext('2d');
          ctx.drawImage(img,0,0,4,2);
          return [1,3].map(x=>Array.from(ctx.getImageData(x,1,1,1).data));
        })()`);
        assert(matchesTarget(...pixels),'Sessions preview did not show the blue and orange target');
      }
      if (!guided && !native) {
        assert(!panel.isVisible() && !panel.isFocused(),'Sessions was not hidden');
        panel.destroy();
      }
    }
    if (native) {
      // The test may cross Spaces. Scope both capture paths to this process.
      // Never take a display screenshot or look up another app's selection.
      const {once}=require('node:events');
      const transition=async entered=>{
        const done=once(fixture,entered?'enter-full-screen':'leave-full-screen',{signal:AbortSignal.timeout(6500)});
        fixture.setFullScreen(entered);
        await done;
        await pause(400);
        assert.equal(fixture.isFullScreen(),entered);
      };
      fixture.setTitle('Bindy · Isolated capture test');
      fixture.show();
      app.focus({steal:true});
      fixture.focus();
      await pause(350);
      const mediaId=fixture.getMediaSourceId();
      if (recording==='granted') {
        const grab=await captureScreenshot({run:async(program,args,opts)=>{
          assert(!fixture.isDestroyed() && fixture.isVisible() && mediaId===fixture.getMediaSourceId());
          return require('node:util').promisify(require('node:child_process').execFile)(
            program,windowCaptureArgs(mediaId,args.at(-1)),opts);
        }});
        assert(!grab.cancelled,'The window capture was cancelled');
        assert(grab.sources && validTile(grab.sources[0].png),grab.error||'Window capture missed the sample colors.');
        preview.sources=grab.sources;
        console.log('PASS macOS screencapture of the test window only');
      } else console.log('BLOCKED native window capture. Screen Recording unavailable.');
      if (helper==='true') app.setAccessibilitySupportEnabled(true);
      await js('document.querySelector("input").focus(); document.querySelector("input").select()');
      await pause(250);
      const pick=await selectedText({pid:process.pid});
      if (pick.error) {
        await checkPreview(pick);
        sessions().destroy();
        console.log('BLOCKED native Accessibility lookup.',pick.error);
      } else {
        assert.equal(pick.text,sample);
        console.log('PASS native selection from the fixture');
      }
      for (const [i,display] of displays.entries()) {
        const b=fixture.getBounds();
        fixture.setBounds(moveToDisplay(b,screen.getDisplayMatching(b).workArea,display.workArea));
        await pause(180);
        assert.equal(screen.getDisplayMatching(fixture.getBounds()).id,display.id);
        console.log('PASS native window placement on display',i+1);
      }
      if (displays.length<2) console.log('SKIP physical cross-display movement (one display)');
      const {followPointer}=require('../src/display.cjs');
      followPointer(fixture,screen);
      fixture.focus();
      await transition(true);
      await checkPreview(preview);
      const panel=sessions();
      await pause(500);
      assert(fixture.isFullScreen() && fixture.isVisible() && panel.isVisible() && panel.isFocused(),
        'Expected Sessions to be visible and focused over the full-screen test window');
      console.log('PASS visible and focused Sessions over full-screen test surface, image and text checked');
      panel.destroy();
      await transition(false);
      dashboard.dispose();
      return app.exit(0);
    }
    if (!guided) {
      if (helper==='false') {
        const denied=await selectedText({pid:process.pid});
        assert.match(denied.error||'',/Accessibility/);
        await checkPreview(denied);
        console.log('PASS Accessibility refusal and paste guidance');
      }
      await checkPreview(preview);
      console.log('PASS hidden test surface → Sessions text and image preview, Send disabled, all-workspaces flag');
      for (const [index,display] of displays.entries()) {
        const bounds=fixture.getBounds();
        const from=screen.getDisplayMatching(bounds).workArea;
        const area=display.workArea;
        fixture.setBounds(moveToDisplay(bounds,from,area));
        const actual=fixture.getBounds();
        assert.equal(screen.getDisplayMatching(actual).id,display.id,'Hidden window missed display '+(index+1));
        assert.deepEqual(fitBounds(actual,area),actual);
        assert(!fixture.isVisible() && !fixture.isFocused());
        console.log('PASS display',index+1,area.width+'×'+area.height,'work area, scale',display.scaleFactor);
      }
      if (displays.length<2) console.log('SKIP cross-display movement (one display)');
      console.log('MANUAL system picker, selected text pickup and visible full-screen Spaces. Run with --guided.');
      dashboard.dispose();
      return app.exit(0);
    }

    app.setAccessibilitySupportEnabled(true);
    let busy=false;
    function report(message) {
      console.log(message);
      return js('document.querySelector("output").textContent='+JSON.stringify(message));
    }
    async function perform(action) {
      if (sessions()) return report('Close Sessions before the next check.');
      const fullScreen=fixture.isFullScreen();
      let result=preview;
      if (action==='selection') {
        result=await selectedText({pid:process.pid});
        if (!result.error && result.text!==sample) return report('Select the entire sample and retry.');
      } else if (action==='picker') {
        result=await captureScreenshot();
        if (result.cancelled) return report('Picker cancelled or unavailable. No draft created.');
        if (!result.error && !validTile(result.sources[0].png))
          return report('Target colors missing. Retry with just the rectangle.');
      }
      await checkPreview(result);
      await report(result.error?'BLOCKED '+result.error:
        'PASS '+action+' preview on pointer display.'+(fullScreen?' Confirm it appeared in this full-screen Space.':''));
    }
    fixture.webContents.on('before-input-event',(event,input)=>{
      const action=actionFor(input);
      if (!action || busy || !fixture.isFocused()) return;
      event.preventDefault();
      busy=true;
      perform(action).catch(fail).finally(()=>{busy=false;});
    });
    fixture.once('closed',()=>app.exit(0));
    fixture.show();
  }).catch(fail);
}

if (process.versions.electron) verify(process.env.BINDY_VERIFY_GUIDED==='1',process.env.BINDY_VERIFY_NATIVE==='1');
else if (require.main===module) {
  const args=process.argv.slice(2);
  if (args.length===1 && args[0]==='--native') launch(false,true);
  else launch(guidedMode(args));
}
