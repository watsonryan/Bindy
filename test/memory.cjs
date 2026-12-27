'use strict';
// node test/memory.cjs [--rounds=3] [path-to-checkout]
// Each run uses an isolated resident, a real notification helper and private
// FIFO. No model calls, desktop windows, menu items or global shortcuts.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {createRequire} = require('node:module');
const {spawnSync} = require('node:child_process');
const {setTimeout:sleep} = require('node:timers/promises');

if (!process.versions.electron) {
  const args = process.argv.slice(2);
  const rounds = Number(args.find(a=>a.startsWith('--rounds='))?.slice(9) || 1);
  assert(Number.isInteger(rounds) && rounds>0 && rounds<=10);
  const root = path.resolve(args.find(a=>!a.startsWith('-')) || path.join(__dirname,'..'));
  const from = createRequire(path.join(root,'package.json'));
  console.log('Bindy',from('./package.json').version,'Electron',from('electron/package.json').version);
  console.log('Summed working sets include shared pages. macOS MEM is the separate sum of top estimates, in MiB.');
  const results = [];
  for (let i=0; i<rounds; i++) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-memory-')));
    try {
      const env = {HOME:dir, TMPDIR:dir, BINDY_HOME:dir, PATH:dir, LANG:'C.UTF-8',
        CODEX_HOME:path.join(dir,'codex'), CLAUDE_CONFIG_DIR:path.join(dir,'claude')};
      fs.writeFileSync(path.join(dir,'appearance.json'),JSON.stringify({
        theme:'auto',accent:'blue',animate:true,hideIdle:true
      }),{mode:0o600});
      const headless=process.platform==='linux'?['--ozone-platform=headless','--screen-info={1280x800}']:[];
      const binary=from('electron');
      env.BINDY_BENCH_LAUNCH=String(Date.now());
      const child=spawnSync(binary,[...headless,'--user-data-dir='+path.join(dir,'profile'),
        __filename,root,process.execPath],{env,cwd:dir,encoding:'utf8',timeout:60000});
      if (child.error) throw child.error;
      assert.equal(child.status,0,child.stderr);
      const row=JSON.parse(fs.readFileSync(path.join(dir,'result.json'),'utf8'));
      results.push(row);
      console.log('Run',i+1,JSON.stringify(row));
    } finally { fs.rmSync(dir,{recursive:true,force:true,maxRetries:4}); }
  }
  if (rounds>1) {
    const entries=Object.keys(results[0]).map(key=>{
      const values=results.map(r=>r[key]).sort((a,b)=>a-b);
      return [key,values.includes(null) ? null : (values[(rounds-1)>>1]+values[rounds>>1])/2];
    });
    console.log('Median',JSON.stringify(Object.fromEntries(entries)));
  }
} else {
  const {app,globalShortcut,dialog}=require('electron');
  const [root,node]=process.argv.slice(-2);
  const dir=process.env.BINDY_HOME;
  assert(dir && dir===process.env.HOME && dir===process.cwd() && path.basename(dir).startsWith('bindy-memory-'));
  const fail=err=>{console.error(err);app.exit(1);};
  process.on('uncaughtException',fail);
  process.on('unhandledRejection',fail);
  dialog.showErrorBox=(title,detail)=>fail(new Error(title+' '+detail));
  app.dock?.hide();
  globalShortcut.register=()=>true;
  globalShortcut.unregister=()=>{};
  require(path.join(root,'src/controls.cjs')).controls=()=>({
    hasTray:true,connection(){},setCount(){},observed(){},notificationsChanged(){},dispose(){}
  });
  let panel=null;
  app.on('browser-window-created',(_,win)=>{
    let visible=false;
    win.show=win.focus=()=>fail(new Error('Passive alert requested focus'));
    win.showInactive=()=>{visible=true;};
    win.hide=()=>{visible=false;};
    win.isVisible=()=>visible;
    win.once('closed',()=>{ if (panel===win) panel=null; });
    win.webContents.once('did-finish-load',()=>{panel=win;});
  });

  // Keep this optional. Electron exposes working sets everywhere, while top
  // reports an additional, rounded estimate on macOS. Limit it to this tree.
  function footprint(rows) {
    if (process.platform!=='darwin') return null;
    const pids=rows.flatMap(row=>['-pid',String(row.pid)]);
    const child=spawnSync('/usr/bin/top',['-l','1',...pids,'-stats','pid,mem'],
      {encoding:'utf8',timeout:5000});
    if (child.status!==0) return null;
    const sizes=new Map();
    for (const line of child.stdout.split('\n')) {
      const match=line.match(/^\s*(\d+)\s+([\d.]+)([BKMGT])[-+]?\s*$/);
      if (match) sizes.set(Number(match[1]),Number(match[2])*1024**('BKMGT'.indexOf(match[3])-2));
    }
    if (!rows.every(row=>sizes.has(row.pid))) return null;
    return +rows.reduce((n,row)=>n+sizes.get(row.pid),0).toFixed(1);
  }
  const result={};
  function sample(label,includeTop=true) {
    const rows=app.getAppMetrics();
    result[label+'Processes']=rows.length;
    result[label+'Tabs']=rows.filter(r=>r.type==='Tab').length;
    result[label+'MiB']=+(rows.reduce((n,r)=>n+r.memory.workingSetSize,0)/1024).toFixed(1);
    if (includeTop) result[label+'MacMEM']=footprint(rows);
  }
  async function until(predicate) {
    const end=performance.now()+8000;
    while (performance.now()<end) {
      if (await predicate()) return;
      await sleep(10);
    }
    throw Error('Timed out waiting for '+predicate);
  }
  async function show(label) {
    const text=label+' question?';
    const start=performance.now();
    const child=spawnSync(node,[path.join(root,'bin/notify.cjs'),'api'],{
      env:{HOME:dir,BINDY_HOME:dir},encoding:'utf8',timeout:3500,
      input:JSON.stringify({kind:'question',source:'Benchmark',project:'Example',session_id:label,text})
    });
    assert.equal(child.status,0,child.stderr);
    await until(async()=>panel?.isVisible() && panel.getBounds().width===432 &&
      await panel.webContents.executeJavaScript(
        "!$('bubble').hidden && !$('notice').hidden && $('noticeText').textContent==="+JSON.stringify(text)));
    result[label+'HookToDomMs']=Math.round(performance.now()-start);
  }
  require(path.join(root,'src/main.cjs'));
  app.whenReady().then(async()=>{
    await until(()=>fs.existsSync(path.join(dir,'listener.pid')));
    result.launchToListenerMs=Date.now()-Number(process.env.BINDY_BENCH_LAUNCH);
    await sleep(3000);
    assert.equal(fs.readFileSync(path.join(dir,'listener.pid'),'utf8'),String(process.pid));
    assert(!panel?.isVisible());
    sample('initial');
    await show('first');
    await sleep(500);
    sample('open',false);
    // Retain one terminal-only alert. A closed renderer must not drop it.
    await panel.webContents.executeJavaScript("$('min').click()");
    await until(()=>!panel?.isVisible());
    await sleep(16500);
    const cpu=()=>new Map(app.getAppMetrics().map(r=>[r.pid,r.cpu.cumulativeCPUUsage]));
    const before=cpu(),started=performance.now();
    await sleep(4000);
    const after=cpu();
    const seconds=[...after].reduce((sum,[pid,value])=>sum+value-before.get(pid),0);
    result.idleCPUPercent=Number.isFinite(seconds) ? +(seconds*100000/(performance.now()-started)).toFixed(2) : null;
    sample('idle');
    await show('second');
    assert.equal(await panel.webContents.executeJavaScript('notices.length'),2);
    fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result));
    app.quit();
  }).catch(fail);
}
