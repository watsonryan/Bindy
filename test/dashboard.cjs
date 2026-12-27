'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');

if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-sessions-')));
  const headless=process.platform==='linux'?['--ozone-platform=headless','--disable-gpu','--screen-info={1280x900}']:[];
  const env={HOME:dir,BINDY_HOME:dir,TMPDIR:dir,PATH:dir,LANG:'C.UTF-8'};
  if (process.argv.includes('--capture')) env.CAPTURE='1';
  try {
    const child=spawnSync(require('electron'),[...headless,'--user-data-dir='+dir+'/profile',__filename],
      {env,cwd:dir,stdio:'inherit',timeout:20000});
    if (child.error) throw child.error;
    process.exitCode=child.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,BrowserWindow}=require('electron');
  const {createDashboard}=require('../src/dashboard.cjs');
  const {createSessions}=require('../src/sessions.cjs');
  app.dock?.hide();
  app.disableHardwareAcceleration();
  app.on('browser-window-created',(_,window)=>{window.show=window.focus=()=>{};});
  app.on('window-all-closed',()=>{});
  const fail=e=>{console.error(e);app.exit(1);};
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  app.whenReady().then(async()=>{
    let selected,reviewed,setup=false;
    const appearance={get:()=>({theme:'light',accent:'blue'})};
    const sessions=createSessions({onChange:()=>dashboard.refresh()});
    const dashboard=createDashboard({appearance,sessions,platform:'darwin',
      reveal:async route=>{selected=route;return 'ambiguous';},
      onReview:id=>{reviewed=id;},onSetup:()=>{setup=true;}});
    dashboard.open();
    const win=BrowserWindow.getAllWindows()[0];
    const js=expression=>win.webContents.executeJavaScript(expression);
    async function until(expression) {
      for(let i=0;i<150;i++){
        if(await js(expression)) return;
        await pause(25);
      }
      throw Error(expression);
    }
    await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('!!document.querySelector(".empty")');
    const now=Date.now();
    const base={provider:'codex',app:'Codex',term:'iTerm.app',
      target:'w0t1p1:11111111-1111-1111-1111-111111111111',threadId:'private-id',turnId:'turn'};
    sessions.observe({...base,key:'a',project:'Ringlet',label:'Cleanup map',kind:'question',
      text:'Should the map show logical size or space used on disk?',time:now-12000,ticket:'private-ticket'});
    sessions.observe({...base,key:'c',project:'Atlas',label:'Search filters',kind:'approval',
      time:now-36000,provider:'claude',app:'Claude Code',term:'WezTerm',target:'42'});
    sessions.observe({...base,key:'b',project:'Ringlet',label:'Scan benchmarks',kind:'watch',time:now-78000});
    sessions.observe({...base,key:'d',project:'Bindy',label:'Quick replies',kind:'done',
      text:'Updated the reply card and added coverage for switching terminals.',
      time:now-121000,durationMs:54000,stats:{files:4,tests:12}});
    await until('document.querySelectorAll("article").length===4');
    const payload=JSON.stringify(await js('window.sessions.list()'));
    for (const key of [base.target,base.threadId,'private-ticket']) assert(!payload.includes(key));
    assert.match(await js('document.body.innerText'),/12 tests passed/);
    if (process.env.CAPTURE) {
      await pause(250);
      const image=await win.webContents.capturePage({},{stayHidden:true,stayAwake:true});
      assert(!image.isEmpty());
      fs.writeFileSync(path.join(__dirname,'../docs/assets/sessions.png'),image.toPNG());
    }
    await js('document.querySelector("[data-filter=waiting]").click()');
    assert.equal(await js('document.querySelectorAll("article").length'),2);
    await js('document.querySelector("[data-action=review]").click()');
    await pause(60);
    assert.equal(reviewed,sessions.latestAction());
    await js('document.querySelector("[data-action=jump]").click()');
    await until('document.getElementById("info").textContent.includes("More than one")');
    assert.equal(selected.target,base.target);
    await js('const input=document.getElementById("search");input.value="Atlas";input.dispatchEvent(new Event("input"))');
    assert.equal(await js('document.querySelectorAll("article").length'),1);
    sessions.observe({...base,key:'c',provider:'claude',app:'Claude Code',kind:'done',time:now});
    await until('!!document.querySelector(".empty")');
    await js('document.getElementById("setup").click()');
    await pause(60);
    assert(setup);
    win.close();
    await pause(60);
    assert.equal(BrowserWindow.getAllWindows().length,0);
    dashboard.dispose();
    sessions.dispose();
    console.log('Sessions passed. Filtering, review, destination privacy, jump errors and window release.');
    app.quit();
  }).catch(fail);
}
