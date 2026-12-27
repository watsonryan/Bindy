'use strict';
// Exercise the real isolated renderer and main IPC without an OS screenshot,
// clipboard, Accessibility, terminal client, profile, or visible window.
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {setTimeout:pause}=require('node:timers/promises');

if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-markup-')));
  const headless=process.platform==='linux'?['--ozone-platform=headless','--disable-gpu','--screen-info={1280x900}']:[];
  const env={HOME:dir,CFFIXED_USER_HOME:dir,BINDY_HOME:dir,TMPDIR:dir,PATH:dir,LANG:'en_US.UTF-8'};
  try {
    const child=spawnSync(require('electron'),[...headless,'--disable-background-networking',
      '--user-data-dir='+dir+'/profile',__filename],{env,cwd:dir,stdio:'inherit',timeout:20000});
    if (child.error) throw child.error;
    process.exitCode=child.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,BrowserWindow}=require('electron');
  const {createDashboard}=require('../src/dashboard.cjs');
  app.dock?.hide();
  app.disableHardwareAcceleration();
  app.on('browser-window-created',(_,window)=>{
    window.show=window.focus=()=>{};
    window.webContents.setBackgroundThrottling(false);
    window.webContents.session.webRequest.onBeforeRequest((r,done)=>done({cancel:!/^(file|data):/.test(r.url)}));
  });
  app.on('window-all-closed',()=>{});
  const fail=e=>{console.error(e);app.exit(1);};
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  app.whenReady().then(async()=>{
    const a='0199a213-81c0-7800-8aa1-bbab2a035a53',b='0199a213-81c0-7800-8aa1-bbab2a035a54';
    const sent=[];
    function openCodex() {
      const ws=new EventEmitter();
      ws.readyState=1;
      ws.close=()=>ws.emit('close');
      ws.send=raw=>{
        const {method,params,id}=JSON.parse(raw);
        let result={};
        if (method==='thread/loaded/list') result={data:[a,b]};
        if (method==='thread/read') result={thread:{id:params.threadId,source:'cli',cwd:'/private/Bindy',
          name:params.threadId===a?'First':'Second',canAcceptDirectInput:true,status:{type:'idle'}}};
        if (method==='thread/turns/list') result={data:[]};
        if (method==='turn/start') {
          sent.push(params);
          result={turn:{id:'next'}};
        }
        if (id) queueMicrotask(()=>ws.emit('message',JSON.stringify({id,result})));
      };
      return ws;
    }
    const appearance={get:()=>({theme:'light',accent:'blue'})};
    const sessions={
      snapshot:()=>[{id:'row',status:'done',project:'Bindy',label:'Second',updatedAt:Date.now()}],
      target:id=>id==='row'?{provider:'codex',threadId:b}:null
    };
    const vaultData=new Map();
    const vault={isEncryptionAvailable:()=>true,getSelectedStorageBackend:()=>'gnome_libsecret',
      encryptString:value=>{vaultData.set('test',value);return Buffer.from('test');},
      decryptString:bytes=>vaultData.get(bytes.toString())};
    const dashboard=createDashboard({appearance,sessions,openCodex,dir:process.env.HOME,vault});
    await dashboard.compose({text:'From selection'});
    let win=BrowserWindow.getAllWindows()[0];
    const js=expression=>win.webContents.executeJavaScript(expression);
    async function until(expression) {
      for (let i=0;i<130;i++) {
        if (await js(expression)) return;
        await pause(20);
      }
      throw Error(expression);
    }
    if (win.webContents.isLoading()) await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('$("destinations").children.length===2');
    assert.equal(await js('$("composeText").value'),'From selection');
    assert(await js("!!$('keepText') && !$('keepText').checked"));
    await js('$("destinations").lastChild.click()');
    await until('!$("sendMessage").disabled');
    await dashboard.compose({text:'Do not overwrite'});
    await until('$("composeError").textContent.includes("unchanged")');
    assert.equal(await js('$("composeText").value'),'From selection');
    const raw=await js(`(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=800;canvas.height=400;
      const ctx=canvas.getContext('2d');
      ctx.fillStyle='#ff00ff';
      ctx.fillRect(0,0,800,400);
      return canvas.toDataURL().split(',')[1];
    })()`);
    await dashboard.compose({sources:[{png:Buffer.from(raw,'base64')}]});
    await until('!!document.querySelector("[data-markup]")');
    assert(await js('$("keepTextRow").hidden'));
    await js('document.querySelector("[data-markup]").click()');
    await until('!$("markupZoom").disabled && $("markupCanvas").width===800');
    assert(await js('Math.abs($("markupCanvas").clientWidth/$("markupCanvas").clientHeight-2)<0.02'));
    win.setSize(470,380);
    await until('innerWidth===470');
    await js('document.querySelector("[data-tool=label]").click()');
    assert(await js('$("markup").scrollWidth===$("markup").clientWidth && $("markupCanvas").clientHeight>=80'));
    await js('$("markupZoom").click()');
    assert.equal(await js('$("markupCanvas").clientWidth'),800);
    await js('$("markupZoom").click()');
    // Synthetic pointers have no OS capture lease. Exercise the real pointer
    // handlers and scaling math with only the native lease stubbed out.
    await js(`
      const c=$("markupCanvas");
      c.setPointerCapture=()=>{};
      function stroke(tool,x,y,x2,y2) {
        document.querySelector('[data-tool='+tool+']').click();
        const r=c.getBoundingClientRect();
        const point=(type,px,py)=>c.dispatchEvent(new PointerEvent(type,{
          pointerId:1,clientX:r.left+px*r.width,clientY:r.top+py*r.height}));
        point('pointerdown',x,y);point('pointermove',x2,y2);point('pointerup',x2,y2);
      }
      stroke('arrow',.1,.1,.2,.2);
      stroke('box',.1,.1,.3,.3);
      $('markupLabel').value='Test';
      stroke('label',.3,.3,.3,.3);
      stroke('redact',.6,.6,.4,.4);
      $('markupUndo').click();
    `);
    const pixel='Array.from(c.getContext("2d").getImageData(400,200,1,1).data)';
    assert.deepEqual(await js(pixel),[255,0,255,255]);
    await js('stroke("redact",.4,.4,.6,.6)');
    assert.deepEqual(await js(pixel),[0,0,0,255]);
    await js('$("markupApply").click()');
    await until('!$("markup") && $("attachments").textContent.includes("Marked")');
    await js('$("saveDraft").click()');
    await until('!$("composer").open');
    assert((await js('window.sessions.list()')).rows[0].hasDraft);
    await dashboard.compose();
    await until('$("destinations").children.length===2');
    assert.match(await js('$("destinations").firstChild.textContent'),/Second.*Last used.*Draft/);
    await js('$("destinations").lastChild.click()');
    await until('!$("selectedDestination").hidden && !$("composeText").readOnly');
    assert.equal(await js('$("composeText").value'),'');
    assert.equal(await js('$("attachments").children.length'),0);
    await js('$("cancelCompose").click()');
    await until('!$("composer").open');
    // A new selection sent to a previously drafted session must not merge
    // with, replace or silently restore its saved attachments.
    await dashboard.compose({text:'Independent selection'});
    await until('$("destinations").children.length===2');
    await js('$("destinations").lastChild.click()');
    await until('!$("sendMessage").disabled');
    assert.match(await js('$("destination").textContent'),/Second/);
    assert.equal(await js('$("composeText").value'),'Independent selection');
    assert.equal(await js('$("attachments").children.length'),0);
    assert(await js('$("saveDraft").hidden'));
    await js('$("cancelCompose").click();$("discardDraft").click()');
    await until('!$("composer").open');
    await dashboard.compose({id:'row'});
    await until('!$("sendMessage").disabled');
    assert.equal(await js('$("composeText").value'),'From selection');
    assert.equal(sent.length,0);
    await js('$("sendMessage").click()');
    await until('!$("composer").open');
    assert.equal(sent.length,1);
    assert.equal(sent[0].threadId,b);
    assert.equal(sent[0].input.length,2);
    assert.equal(sent[0].input[0].text,'From selection');
    const {url}=sent[0].input[1];
    assert(!JSON.stringify(sent).includes(raw));
    // Check the decoded outgoing image, not just what the user saw.
    assert.deepEqual(await js(`(async()=>{
      const img=new Image();
      img.src=${JSON.stringify(url)};
      await img.decode();
      const ctx=document.createElement('canvas').getContext('2d');
      ctx.canvas.width=800;ctx.canvas.height=400;
      ctx.drawImage(img,0,0);
      return [ctx.getImageData(400,200,1,1),ctx.getImageData(750,300,1,1)].map(p=>Array.from(p.data));
    })()`),[[0,0,0,255],[255,0,255,255]]);
    win.destroy();
    await dashboard.compose();
    win=BrowserWindow.getAllWindows()[0];
    if (win.webContents.isLoading()) await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('$("destinations").children.length===2');
    assert.match(await js('$("destinations").firstChild.textContent'),/Second.*Last used/);
    await js('$("destinations").firstChild.click()');
    await until('!$("selectedDestination").hidden && !$("composeText").readOnly');
    await js('$("composeText").value="Check colors";$("composeText").dispatchEvent(new Event("input"));$("keepText").click();$("saveDraft").click()');
    await until('!$("composer").open');
    assert.equal(vaultData.size,1);
    win.destroy();
    await dashboard.compose({id:'row'});
    win=BrowserWindow.getAllWindows()[0];
    if (win.webContents.isLoading()) await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('$("composeText").value==="Check colors" && $("keepText").checked');
    await js('$("cancelCompose").click();$("discardDraft").click()');
    await until('!$("composer").open');
    assert.equal((await js('window.sessions.list()')).rows[0].hasDraft,false);
    assert(!win.isVisible());
    dashboard.dispose();
    console.log('Selection, image markup, flattened redactions, draft isolation and last recipient passed.');
    app.exit(0);
  });
}
