'use strict';
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const assert=require('node:assert/strict');
const {spawnSync}=require('node:child_process');
const {EventEmitter}=require('node:events');
const {setTimeout:pause}=require('node:timers/promises');

if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-sessions-')));
  const headless=process.platform==='linux'?['--ozone-platform=headless','--disable-gpu','--screen-info={1280x900}']:[];
  const env={HOME:dir,BINDY_HOME:dir,TMPDIR:dir,PATH:dir,LANG:'C.UTF-8'};
  if (process.argv.includes('--capture')) env.CAPTURE='1';
  try {
    const cwd=path.join(dir,'Bindy');
    fs.mkdirSync(cwd);
    const git=(...args)=>require('node:child_process').execFileSync('/usr/bin/git',args,
      {cwd,stdio:'pipe',env:{PATH:'/usr/bin:/bin',GIT_CONFIG_NOSYSTEM:'1',GIT_CONFIG_GLOBAL:'/dev/null'}});
    git('init','-q','--template=');
    fs.writeFileSync(path.join(cwd,'shell.js'),'first edit\n');
    git('add','shell.js');
    fs.writeFileSync(path.join(cwd,'shell.js'),'second edit\n');
    fs.writeFileSync(path.join(cwd,'notes.txt'),'untracked body');
    const child=spawnSync(require('electron'),[...headless,'--user-data-dir='+dir+'/profile',__filename],
      {env,cwd:dir,stdio:'inherit',timeout:20000});
    if (child.error) throw child.error;
    process.exitCode=child.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,BrowserWindow,dialog}=require('electron');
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
    const a='0199a213-81c0-7800-8aa1-bbab2a035a53',b='0199a213-81c0-7800-8aa1-bbab2a035a54';
    const sent=[];
    const cwd=path.join(process.env.BINDY_HOME,'Bindy');
    const plots=path.join(cwd,'build','qualification');
    const outside=path.join(process.env.BINDY_HOME,'outside.png');
    const figureReply=[
      '![Monte Carlo covariance and detection validation]('+plots+'/Tracking-Statistics.png)',
      '[Publication-quality PDF]('+plots+'/Tracking-Statistics.pdf) · [Complete validation archive]('+plots+'/Fitting-Validation.zip)',
      '`![Code example](build/qualification/Tracking-Statistics.png)`',
      '![Remote](https://example.invalid/chart.png) ![Outside]('+outside+')'
    ].join('\n\n');
    let active=true,loaded=[],offline=false;
    function openCodex() {
      if (offline) throw Error('Offline test');
      const ws=new EventEmitter();
      ws.readyState=1;
      ws.close=()=>ws.emit('close');
      ws.send=raw=>{
        const {method,params,id}=JSON.parse(raw);
        const first=params?.threadId===a;
        const working=first&&active;
        let result={};
        if (method==='thread/loaded/list') result={data:loaded};
        if (method==='thread/read') result={thread:{id:params.threadId,source:'cli',cwd,
          name:first?'Settings redesign':'Quick replies',canAcceptDirectInput:true,
          status:{type:working?'active':'idle',activeFlags:[]}}};
        if (method==='thread/turns/list') result={data:[
          {id:'newer',status:working?'inProgress':'completed'},
          {id:'turn',status:'completed',durationMs:73000}
        ].slice(0,params.limit)};
        if (method==='thread/items/list') {
          const turnId=params.turnId;
          const items=turnId==='turn'?[
            {type:'agentMessage',text:'**Updated** $x^2$\n\n12 tests passed.\n\n| Check | Result |\n|---|---|\n| `UI` | OK |'},
            {type:'fileChange',status:'completed',changes:[
              {path:path.join(cwd,'ui/input.js'),kind:{type:'update'},diff:'@@ -1 +1 @@\n-old\n+new\n'}]},
            {type:'userMessage',content:[{type:'text',text:'Fix input.'}]}
          ]:[{type:'agentMessage',text:'No further edits.'}];
          if (first && turnId==='turn') items[0].text+='\n\n'+figureReply;
          result={data:items.map(item=>({turnId,item}))};
        }
        if (method==='turn/start'||method==='turn/steer') {
          sent.push({method,params});
          result=working?{turnId:'turn'}:{turn:{id:'next'}};
        }
        if (id) queueMicrotask(()=>ws.emit('message',JSON.stringify({id,result})));
      };
      return ws;
    }
    const appearance={get:()=>({theme:'light',accent:'blue'})};
    const sessions=createSessions({onChange:()=>dashboard.refresh()});
    let pickPane=false;
    const dashboard=createDashboard({appearance,sessions,openCodex,onDiscover:sessions.discover,platform:'darwin',
      readTmuxLabels:async targets=>new Map([...targets].filter(([,route])=>route.key==='c')
        .map(([id])=>[id,'tmux · build / 1:editor / pane 0'])),
      reveal:async (route,{choosePane})=>{
        selected=route;
        if(!pickPane) return 'ambiguous';
        const {Menu}=require('electron');
        const popup=Menu.prototype.popup;
        try {
          Menu.prototype.popup=({callback})=>callback();
          return await choosePane(['Tab A','Tab B'])==null?'cancelled':true;
        } finally { Menu.prototype.popup=popup; }
      },
      onReview:id=>{reviewed=id;},onSetup:()=>{setup=true;}});
    dashboard.open();
    let win=BrowserWindow.getAllWindows()[0];
    const js=expression=>win.webContents.executeJavaScript(expression);
    const key=(key,options={})=>js(`document.activeElement.dispatchEvent(new KeyboardEvent("keydown",
      ${JSON.stringify({key,bubbles:true,cancelable:true,...options})}))`);
    const searchFor=value=>js(`$("search").focus();$("search").value=${JSON.stringify(value)};
      $("search").dispatchEvent(new Event("input"))`);
    async function until(expression) {
      for(let i=0;i<150;i++){
        if(await js(expression)) return;
        await pause(25);
      }
      throw Error(expression);
    }
    await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('!!document.querySelector(".empty")');
    assert(await js('document.activeElement===$("search")'),'Sessions opens ready to search');
    assert.equal(await js('$("sessionApps").textContent'),'');
    loaded=[a,b];
    const now=Date.now();
    const base={provider:'codex',app:'Codex',term:'iTerm.app',
      target:'w0t1p1:11111111-1111-1111-1111-111111111111',threadId:a,turnId:'turn'};
    sessions.observe({...base,key:'a',threadId:'0199a213-81c0-7800-8aa1-bbabdc04dd24',project:'Ringlet',label:'Cleanup map',kind:'question',
      text:'Should the map show logical size or space used on disk?',time:now-12000,ticket:'private-ticket'});
    sessions.observe({...base,key:'c',project:'Atlas',label:'Search filters',kind:'approval',
      time:now-36000,provider:'claude',app:'Claude Code',term:'WezTerm',target:'42'});
    sessions.observe({...base,key:'b',project:'Bindy',label:'Settings redesign',kind:'watch',time:now-78000});
    sessions.observe({...base,key:'d',threadId:b,project:'Bindy',label:'Quick replies',kind:'done',
      text:'Updated the reply card and added coverage for switching terminals.',
      time:now-121000,durationMs:54000,stats:{files:4,tests:12}});
    await until('document.querySelectorAll("article").length===4');
    assert.equal(await js('$("sessionApps").textContent'),'Claude Code · Codex');
    assert.match(await js('$("compose").textContent'),/Send to Codex/);
    await until('$("rows").textContent.includes("1:editor")');
    await searchFor('editor Claude');
    assert.equal(await js('document.querySelectorAll("article").length'),1);
    assert.match(await js('document.querySelector("article[aria-current=true]").textContent'),/Atlas/);
    assert(await key('r'),'Typing r in search must not open Review');
    assert(await key('Enter',{isComposing:true}),'Ignore IME confirmation');
    assert.equal(selected,undefined);
    assert.equal(reviewed,undefined);
    await key('Enter');
    await until('$("info").textContent.includes("More than one")');
    assert.equal(selected.target,'42');
    assert.equal(reviewed,undefined,'Enter only jumps to the selected terminal');
    await key('r',{ctrlKey:true});
    await pause(60);
    assert.equal(reviewed,sessions.snapshot().find(row=>row.project==='Atlas').id);
    assert.equal(sent.length,0);
    await key('Escape');
    assert.equal(await js('$("search").value'),'');
    assert.equal(await js('document.querySelectorAll("article").length'),4);
    await key('ArrowDown');
    assert.match(await js('document.querySelector("article[aria-current=true]").textContent'),/Atlas/);
    await key('ArrowUp');
    assert.match(await js('document.querySelector("article[aria-current=true]").textContent'),/Ringlet/);
    await key('r');
    await pause(60);
    assert.equal(reviewed,sessions.latestAction(),'R opens Review on the selected card');
    await js('document.querySelector("[data-filter=working]").click()');
    assert.equal(await js('$("sessionApps").textContent'),'Codex');
    await js('document.querySelector("[data-filter=all]").click()');
    const payload=JSON.stringify(await js('window.sessions.list()'));
    for (const key of [base.target,base.threadId,'private-ticket']) assert(!payload.includes(key));
    assert.match(await js('document.body.innerText'),/12 tests passed/);
    assert.deepEqual(await js('Array.from(document.querySelectorAll(".groupTitle"),h=>h.textContent)'),
      ['Needs you','Working','Finished']);
    assert.match(await js('document.querySelector("article:has(.working) .activity").textContent'),/elapsed.*ago/);
    if (process.env.CAPTURE) {
      await pause(250);
      const image=await win.webContents.capturePage({},{stayHidden:true,stayAwake:true});
      assert(!image.isEmpty());
      fs.writeFileSync(path.join(__dirname,'../docs/assets/sessions.png'),image.toPNG());
    }
    const pin=()=>js('document.querySelector("article:has(.approval) [data-action=pin]").click()');
    await pin();
    await until('document.querySelector("article [data-action=pin]").getAttribute("aria-pressed")==="true"');
    assert.match(await js('document.querySelector("article[aria-current=true]").textContent'),/Ringlet/,
      'Live reordering keeps the same session selected');
    await js('document.querySelector("article [data-action=rename]").click()');
    await until('$("renameSession").open');
    reviewed=undefined;
    await key('r',{ctrlKey:true});
    await pause(60);
    assert.equal(reviewed,undefined,'Rename owns its keystrokes');
    await js('$("renameText").value="Handle search"');
    sessions.observe({...base,key:'b',kind:'activity',activity:'editing'});
    await until('document.querySelector("article:has(.working) .activity").textContent.includes("Editing files")');
    await js('$("saveName").click()');
    await until('!$("renameSession").open && document.querySelector("article").textContent.includes("Handle search")');
    assert.equal(sessions.snapshot().find(row=>row.project==="Atlas").label,'Handle search');
    await pin();
    await until('document.querySelector("article").textContent.includes("Cleanup map")');
    await js('document.querySelector("[data-filter=waiting]").click()');
    assert.equal(await js('document.querySelectorAll("article").length'),2);
    assert.equal(await js('document.querySelectorAll("[data-action=compose]").length'),0,
      'Pending decisions go through Review');
    await js('document.querySelector("[data-action=review]").click()');
    await pause(60);
    assert.equal(reviewed,sessions.latestAction());
    await js('document.querySelector("[data-action=jump]").click()');
    await until('document.getElementById("info").textContent.includes("More than one")');
    assert.equal(selected.target,base.target);
    pickPane=true;
    assert.equal(await dashboard.jump(sessions.latestAction()),'','Cancelling a pane selection does not report a failure');
    pickPane=false;
    await js('const input=document.getElementById("search");input.value="Atlas";input.dispatchEvent(new Event("input"))');
    assert.equal(await js('document.querySelectorAll("article").length'),1);
    assert.equal(await js('$("sessionApps").textContent'),'Claude Code');
    sessions.observe({...base,key:'c',provider:'claude',app:'Claude Code',kind:'done',time:now});
    await until('!!document.querySelector(".empty")');
    await js('document.getElementById("setup").click()');
    await pause(60);
    assert(setup);
    assert(await js('!document.getElementById("compose").hidden'));
    await js('$("search").value="";$("search").dispatchEvent(new Event("input"));document.querySelector("[data-filter=all]").click();$("compose").click()');
    await until('document.querySelectorAll("[data-destination]").length===2');
    assert.equal(await js('$("composeApp").textContent'),'');
    assert(await js('$("info").hidden'),'Opening a draft clears old terminal errors');
    await js('document.querySelector("[data-destination]").click()');
    await until('!$("selectedDestination").hidden && !$("composeText").readOnly');
    assert.equal(await js('$("composeApp").textContent'),'Codex');
    await js('$("changeDestination").click()');
    await until('document.querySelectorAll("[data-destination]").length===2');
    assert.equal(await js('$("composeApp").textContent'),'');
    await js('document.querySelector("[data-destination]").click()');
    await until('!$("selectedDestination").hidden && !$("composeText").readOnly');
    assert.match(await js('$("deliveryHint").textContent'),/active turn/);
    const log=path.join(process.env.HOME,'layout.log');
    fs.writeFileSync(log,'Expected 4px, observed 12px');
    dialog.showOpenDialog=async()=>({filePaths:[log]});
    await js('$("composeText").value="Fix this alignment.";$("composeText").dispatchEvent(new Event("input"));$("attachFiles").click()');
    await until('$("attachments").children.length===1 && !$("sendMessage").disabled');
    const png=process.env.CAPTURE ? fs.readFileSync(path.join(__dirname,'../docs/assets/sessions.png')).toString('base64') :
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
    await js('const transfer=new DataTransfer();transfer.items.add(new File([Uint8Array.from(atob("'+png+'"), c=>c.charCodeAt(0))],"image.png",{type:"image/png"}));document.dispatchEvent(new ClipboardEvent("paste",{clipboardData:transfer}))');
    await until('$("attachments").children.length===2 && document.querySelector(".attachment img")?.naturalWidth>0');
    await until('$("sendLabel").textContent.includes("2")');
    const broken=path.join(process.env.HOME,'broken.png');
    fs.writeFileSync(broken,'bad');
    dialog.showOpenDialog=async()=>({filePaths:[broken]});
    await js('$("attachFiles").click()');
    await until('!$("attachmentFailure").hidden && $("sendMessage").disabled');
    await js('$("composeText").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true}))');
    assert.equal(sent.length,0);
    await js('$("ignoreFailure").click()');
    await until('!$("sendMessage").disabled');
    assert.equal(sent.length,0);
    sessions.observe({...base,key:'d',threadId:b,kind:'watch',turnId:'other'});
    await pause(60);
    assert.match(await js('$("destination").textContent'),/Settings redesign/);
    if (process.env.CAPTURE) {
      const preview=await win.webContents.capturePage({},{stayHidden:true,stayAwake:true});
      fs.writeFileSync(path.join(__dirname,'../docs/assets/send-to-session.png'),preview.toPNG());
    }
    active=false;
    await js('$("sendMessage").click()');
    await until('!$("composeError").hidden && !$("recheckDestination").hidden');
    assert.equal(sent.length,0);
    assert.equal(await js('$("composeText").value'),'Fix this alignment.');
    await js('$("recheckDestination").click()');
    await until('!$("sendMessage").disabled && $("deliveryHint").textContent.includes("new turn")');
    await js('$("composeText").dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",ctrlKey:true,bubbles:true}))');
    await until('!$("composer").open && $("info").textContent.includes("Sent to")');
    assert.match(await js('$("info").textContent'),/1 image.*1 text file/);
    assert.equal(sent.length,1);
    assert.equal(sent[0].params.threadId,a);
    assert.equal(sent[0].method,'turn/start');
    assert.match(sent[0].params.input[1].text,/observed 12px/);
    assert.equal(sent[0].params.input[2].type,'image');
    await js('document.querySelector("[data-filter=all]").click();document.querySelector("article:has(.working) [data-action=compose]").click()');
    await until('!$("selectedDestination").hidden && !$("cancelCompose").disabled');
    assert.equal(await js('$("attachments").children.length'),0);
    await js('$("cancelCompose").click()');
    await until('!$("composer").open');
    win.close();
    await pause(60);
    assert.equal(BrowserWindow.getAllWindows().length,0);
    // A drop onto the resident paperclip opens the chooser from a cold window.
    await dashboard.compose({sources:[{path:log}]});
    win=BrowserWindow.getAllWindows()[0];
    if (win.webContents.isLoading()) await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('$("composer").open && $("attachments").children.length===1 && !$("chooser").hidden');
    assert(await js('$("sendMessage").disabled'));
    await js('document.querySelector("[data-remove]").click()');
    await until('!$("attachments").children.length && !$("cancelCompose").disabled');
    await js('$("cancelCompose").click()');
    await until('!$("composer").open');
    const id=sessions.snapshot().find(row=>row.label==='Quick replies').id;
    await dashboard.compose({id});
    await until('!$("selectedDestination").hidden && $("destination").textContent.includes("Quick replies")');
    await js('$("composeText").value="Keep this draft";$("composeText").dispatchEvent(new Event("input"))');
    await dashboard.compose({id:sessions.snapshot().find(row=>row.label==='Settings redesign').id});
    await until('$("sendMessage").disabled && !$("composeError").hidden');
    assert.equal(await js('$("composeText").value'),'Keep this draft');
    await js('$("cancelCompose").click()');
    await until('!$("discardPrompt").hidden');
    await js('$("discardDraft").click()');
    await until('!$("composer").open');
    assert.equal(sent.length,1);
    // A completion can refer to an earlier turn. Never silently show the
    // newer turn, or mix its messages and edits with the requested turn.
    dashboard.openConversation(id,'changes','turn');
    await until('$("conversation").open && !!document.querySelector(".chat-file summary")');
    const stats=await js('document.querySelector(".chat-statistics").textContent');
    assert.match(stats,/1 observed file\+1−1/);
    assert.match(stats,/1m 13s12 tests reported passed/);
    await js('document.querySelector(".chat-file summary").click()');
    await until('document.querySelector(".chat-patches pre")?.textContent.includes("+new")');
    await js('window.getSelection().selectAllChildren(document.querySelector(".chat-patches .plus"));document.querySelector(".chat-patches button").click()');
    await until('$("composer").open && $("destination").textContent.includes("Quick replies")');
    assert.match(await js('$("composeText").value'),/Feedback on ui\/input.js\n> \+new/);
    dashboard.openConversation(sessions.snapshot().find(row=>row.label==='Settings redesign').id,'chat');
    await until('$("composeError").textContent.includes("save this draft")');
    assert.match(await js('$("destination").textContent'),/Quick replies/);
    assert.match(await js('document.querySelector(".chat-heading").textContent'),/Quick replies/);
    await js('$("cancelCompose").click()');
    await until('!$("discardPrompt").hidden');
    await js('$("discardDraft").click()');
    await until('!$("composer").open');
    await js('document.querySelector(".chat-tabs select").value="1";document.querySelector(".chat-tabs select").dispatchEvent(new Event("change"))');
    assert.match(await js('document.querySelector(".chat-statistics").textContent'),/0 observed files/);
    assert.equal(await js('document.querySelectorAll(".chat-file").length'),0);
    await js('document.querySelector(".git-review button").click()');
    await until('document.querySelector(".git-name")?.textContent==="notes.txt"');
    const overview=await js('document.querySelector(".chat-scroll").textContent');
    assert.match(overview,/Staged.*shell\.js.*Unstaged.*shell\.js.*Untracked/);
    assert.doesNotMatch(overview,/untracked body|first edit|second edit/);
    await js('document.querySelectorAll(".chat-file summary")[1].click()');
    await until('document.querySelector(".chat-patches pre")?.textContent.includes("+second edit")');
    assert.match(await js('document.querySelector(".chat-patches pre").textContent'),/-first edit/);
    await js('document.querySelector(".chat-statistics button").click()');
    assert.match(await js('document.querySelector(".chat-statistics").textContent'),/0 observed files/);
    // Create the plot after the Git snapshot so it doesn't change the untracked list.
    fs.mkdirSync(plots,{recursive:true});
    fs.writeFileSync(path.join(plots,'Tracking-Statistics.png'),png,'base64');
    fs.writeFileSync(outside,png,'base64');
    fs.writeFileSync(path.join(plots,'Tracking-Statistics.pdf'),'%PDF-1.4\n%%EOF\n');
    fs.writeFileSync(path.join(plots,'Fitting-Validation.zip'),Buffer.concat([Buffer.from('PK\x05\x06'),Buffer.alloc(18)]));
    active=true;
    dashboard.openConversation(sessions.snapshot().find(row=>row.label==='Settings redesign').id,'chat');
    await until('!!document.querySelector("#conversation .katex") && !!document.querySelector("#conversation table code")');
    await until('document.querySelector("#conversation .reply img.reply-figure")?.naturalWidth>0');
    await until('document.querySelectorAll("#conversation .reply .reply-file").length===2');
    assert.deepEqual(await js('Array.from(document.querySelectorAll("#conversation .reply img"),img=>img.alt)'),
      ['Monte Carlo covariance and detection validation']);
    assert(await js('document.querySelector("#conversation .reply img").src.startsWith("data:image/png;base64,")'));
    assert.match(await js('document.querySelector("#conversation .reply").textContent'),/!\[Code example\]/);
    const links=await js('Array.from(document.querySelectorAll("#conversation .reply .reply-file"),el=>el.textContent)');
    assert.match(links[0],/Publication-quality PDF/);
    assert.match(links[1],/Complete validation archive/);
    await js('document.querySelector(".figure-open").click()');
    await until('document.querySelector(".figure-view[open] img")?.naturalWidth>0');
    await js('document.querySelector(".figure-bar button").click()');
    assert(await js('!!document.querySelector(".figure-area.actual")'));
    await js('document.querySelector(".figure-bar button:last-child").click()');
    await until('!document.querySelector(".figure-view")');
    assert(await js('$("conversation").open'));
    await js(`window.previousPlot=document.querySelector('.reply img.reply-figure');
      window.previousReply=document.querySelector('#conversation .reply');
      document.querySelector('.chat-top button:last-child').click()`);
    await until('!window.previousReply.isConnected && !!document.querySelector("#conversation .reply img.reply-figure")');
    assert(await js('window.previousPlot===document.querySelector("#conversation .reply img.reply-figure")'),
      'Refresh must reuse the decoded plot after file revalidation');
    dashboard.delta({threadId:b,turnId:'newer',itemId:'r',delta:'Wrong chat'});
    dashboard.delta({threadId:a,turnId:'newer',itemId:'r',delta:'Streaming **now**'});
    await until('!!document.querySelector(".chat-stream strong")');
    assert.equal(await js('document.querySelector(".chat-stream").textContent'),'Streaming now');
    await js('$("conversation").close()');
    await until('!document.querySelector(".chat-message")');
    assert.equal(sent.length,1,'Reviewing a diff and composing feedback must never send it automatically.');
    win.close();
    dashboard.dispose();
    sessions.dispose();
    const fresh=createSessions({onChange:()=>again.refresh()});
    let terminals=[],jumped;
    const again=createDashboard({appearance,sessions:fresh,openCodex,onDiscover:fresh.discover,
      discoverClaude:async()=>terminals,platform:'darwin',reveal:async route=>{jumped=route;return true;}});
    again.open();
    win=BrowserWindow.getAllWindows()[0];
    await new Promise(resolve=>win.webContents.once('did-finish-load',resolve));
    await until('document.querySelectorAll("article").length===2');
    assert.equal(await js('document.querySelectorAll("[data-action=jump],[data-action=review]").length'),0);
    await key('Enter');
    assert.equal(jumped,undefined);
    assert(!await js('!!document.querySelector("dialog[open]")'));
    terminals=[{id:'c2e80cf2-0d44-49b3-ab76-195e79b33fb5',pid:85123,cwd:'/private/Atlas',startedAt:now,status:'idle'}];
    offline=true;
    await js('$("refreshSessions").click()');
    await until('!!document.querySelector(".badge.disconnected") && !$("refreshSessions").disabled');
    assert(await js('!document.querySelector("[data-filter=check]").hidden'));
    assert.equal(await js('$("sessionApps").textContent'),'Claude Code · Codex');
    const claudeRow='document.querySelector("article:has(.idle)")';
    assert.match(await js(claudeRow+'.textContent'),/Atlas.*Claude Code/);
    assert.equal(await js(claudeRow+'.querySelector("[data-action=jump]").textContent'),'Terminal ↗');
    assert(!await js(claudeRow+'.querySelector("[data-action=compose],[data-action=chat],[data-action=review]")'));
    const publicData=JSON.stringify(await js('window.sessions.list()'));
    for (const value of [terminals[0].id,terminals[0].cwd,'claudePid']) assert(!publicData.includes(value));
    await js(claudeRow+'.querySelector("[data-action=jump]").click()');
    await until(claudeRow+'.querySelector("[data-action=jump]:enabled")!==null');
    assert.equal(jumped.claudePid,85123);
    assert.equal(jumped.provider,'claude');
    terminals[0].status='unknown';
    offline=false;
    await js('$("refreshSessions").click()');
    await until('!document.querySelector(".badge.disconnected") && !$("refreshSessions").disabled');
    assert(await js('!!document.querySelector("article:has(.running)")'));
    await js('document.querySelector("[data-filter=idle]").click()');
    await until('document.querySelectorAll("article").length===1');
    assert.match(await js('$("rows").textContent'),/Quick replies/);
    terminals=[];
    loaded=[a];
    await js('$("refreshSessions").click()');
    await until('!!document.querySelector(".empty")');
    assert.equal(fresh.snapshot().length,1);
    await js('$("setup").focus()');
    again.open();
    await until('document.activeElement===$("search")');
    const closed=new Promise(resolve=>win.once('closed',resolve));
    await key('Escape');
    await closed;
    again.dispose();
    fresh.dispose();
    console.log('Sessions passed. Filtering, privacy, reply routing, file selection, paste, recheck, drop and window release.');
    app.quit();
  }).catch(fail);
}
