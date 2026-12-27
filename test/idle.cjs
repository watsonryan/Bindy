'use strict';
// node test/idle.cjs [--rounds=3] [--seconds=12] [default small low software still]
// Cold, isolated profiles. Sum of Electron working sets includes shared pages,
// so use this to compare variants, not as a measure of exclusive RAM.
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {setTimeout:sleep} = require('node:timers/promises');
const assert = require('node:assert/strict');
const variants = ['default','small','low','software','still'];

if (!process.versions.electron) {
  const args = process.argv.slice(2);
  const option = (name,defaultValue) => {
    const raw = args.find(a=>a.startsWith('--'+name+'='));
    const value = raw ? Number(raw.split('=')[1]) : defaultValue;
    if (!Number.isInteger(value) || value < 1 || value > 300) throw Error('Invalid '+name);
    return value;
  };
  const rounds = option('rounds',1), seconds = option('seconds',5);
  const modes = args.filter(a=>!a.startsWith('--'));
  if (!modes.length) modes.push(...variants);
  for (const mode of modes) assert(variants.includes(mode),'Unknown mode '+mode);
  const results = new Map(modes.map(mode=>[mode,[]]));
  function run(mode) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-idle-')));
    try {
      const env = {HOME:dir, BINDY_HOME:dir, PATH:dir, TMPDIR:dir, LANG:'C.UTF-8',
        CODEX_HOME:path.join(dir,'codex'), CLAUDE_CONFIG_DIR:path.join(dir,'claude')};
      if (mode === 'still') fs.writeFileSync(path.join(dir,'appearance.json'),
        JSON.stringify({theme:'auto',accent:'blue',animate:false}),{mode:0o600});
      const headless = process.platform==='linux' ? ['--ozone-platform=headless','--screen-info={1280x900}'] : [];
      const flags = mode==='small' ? ['--js-flags=--optimize_for_size'] :
        mode==='low' ? ['--enable-low-end-device-mode'] : [];
      const child = spawnSync(require('electron'), [...headless,...flags,
        '--user-data-dir='+path.join(dir,'profile'),__filename,mode,String(seconds)],
        {env,encoding:'utf8',timeout:(seconds+20)*1000});
      if (child.error) { console.error(child.stderr); throw child.error; }
      if (child.status!==0) throw Error(child.stderr || 'Benchmark failed');
      const data = JSON.parse(fs.readFileSync(path.join(dir,'result.json'),'utf8'));
      results.get(mode).push(data);
      console.log(mode.padEnd(10), ...Object.values(data).map(n=>String(n).padStart(9)));
    } finally { fs.rmSync(dir,{recursive:true,force:true}); }
  }
  console.log('MiB working sets at 3 s and after '+seconds+' s idle. CPU is % of one core.');
  console.log('variant         3s MiB   end MiB   Browser       Tab       GPU     Other      CPU%    wake/s  alert ms');
  for (let r=0;r<rounds;r++) for (const mode of r%2 ? [...modes].reverse() : modes) run(mode);
  if (rounds > 1) {
    console.log('Medians');
    for (const [mode,rows] of results) {
      const median = key=>{
        const values = rows.map(r=>r[key]).sort((a,b)=>a-b);
        return (values[Math.floor((rounds-1)/2)]+values[Math.floor(rounds/2)])/2;
      };
      console.log(mode.padEnd(10),...Object.keys(rows[0]).map(k=>String(+median(k).toFixed(3)).padStart(9)));
    }
  }
} else {
  const electron = require('electron');
  const {app,globalShortcut} = electron;
  process.on('uncaughtException',e=>{console.error(e);app.exit(1);});
  process.on('unhandledRejection',e=>{console.error(e);app.exit(1);});
  electron.dialog.showErrorBox=(title,detail)=>{console.error(title,detail);app.exit(1);};
  const [mode,duration] = process.argv.slice(-2);
  const dir = process.env.BINDY_HOME;
  assert(variants.includes(mode) && dir===process.env.HOME && path.basename(dir).startsWith('bindy-idle-'));
  app.dock?.hide();
  if (mode==='software') app.disableHardwareAcceleration();
  // Exercise resident startup and real IPC without installing a desktop
  // shortcut, showing a menu icon or raising a window over the user's work.
  globalShortcut.register = () => true;
  globalShortcut.unregister = () => {};
  require('../src/controls.cjs').controls=()=>({connection(){},setCount(){},dispose(){}});
  app.on('browser-window-created', (_,win) => {
    win.show = win.showInactive = win.focus = () => {};
    win.webContents.setBackgroundThrottling(false);
    win.webContents.once('did-finish-load',async()=>{
      try {
        const js = s=>win.webContents.executeJavaScript(s);
        await sleep(3000);
        assert(!win.isVisible());
        const start = app.getAppMetrics(), from = performance.now();
        await sleep(Number(duration)*1000);
        const end = app.getAppMetrics(), elapsed = performance.now()-from;
        assert(await js("$('bubble').hidden && innerWidth===154 && innerHeight===150"));
        assert(await js("!document.getAnimations().some(a=>a.effect.getTiming().iterations===Infinity)"));
        const sum = (rows,get)=>rows.reduce((n,row)=>n+get(row),0);
        const mib = rows=>+(sum(rows,row=>row.memory.workingSetSize)/1024).toFixed(1);
        const cpu = sum(end,row=>{
          const a = start.find(x=>x.pid===row.pid && x.creationTime===row.creationTime);
          assert(a && Number.isFinite(a.cpu.cumulativeCPUUsage) && Number.isFinite(row.cpu.cumulativeCPUUsage));
          return row.cpu.cumulativeCPUUsage-a.cpu.cumulativeCPUUsage;
        });
        const types = ['Browser','Tab','GPU'];
        const result = {initial:mib(start), final:mib(end)};
        for (const t of types) result[t]=mib(end.filter(x=>x.type===t));
        result.other=mib(end.filter(x=>!types.includes(x.type)));
        result.cpu=+(cpu*100000/elapsed).toFixed(3);
        result.wake=+sum(end,x=>x.cpu.idleWakeupsPerSecond).toFixed(1);
        // Check actual painting after sampling so readback cannot inflate
        // idle metrics. Include IPC, window resize and readback in latency.
        async function checkFrame() {
          const bitmap = (await win.webContents.capturePage()).toBitmap();
          assert.equal(bitmap[3],0,'The corner must remain transparent');
          assert(bitmap.some((v,i)=>i%4===3 && v===255),'Expected visible pixels');
        }
        await checkFrame();
        const startAlert = performance.now();
        win.webContents.send('notice',{kind:'question',app:'Fixture',key:'fixture',text:'Continue?'});
        await js(`new Promise(resolve=>{
          function check() {
            if (innerWidth===432 && !$('notice').hidden) return resolve(true);
            requestAnimationFrame(check);
          }
          check();
        })`);
        await checkFrame();
        result.alert=+(performance.now()-startAlert).toFixed(1);
        assert(!win.isVisible());
        fs.writeFileSync(path.join(dir,'result.json'),JSON.stringify(result));
        app.quit();
      } catch(e) { console.error(e); app.exit(1); }
    });
  });
  require('../src/main.cjs');
}
