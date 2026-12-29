'use strict';
// Exercise the real SVG and CSS in the offline demo. No preload, native
// permissions, CLI, profile or global pointer monitoring are needed.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const {setTimeout:delay}=require('node:timers/promises');

if (!process.versions.electron) {
  const dir=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-personality-')));
  try {
    const headless=process.platform==='linux'?['--ozone-platform=headless','--screen-info={1280x900}']:[];
    const env={HOME:dir,TMPDIR:dir,XDG_CONFIG_HOME:dir,XDG_CACHE_HOME:dir,PATH:dir,LANG:'C.UTF-8'};
    if (process.argv.includes('--capture')) env.CAPTURE='1';
    const child=spawnSync(require('electron'),[...headless,'--user-data-dir='+path.join(dir,'profile'),__filename],
      {cwd:dir,env,stdio:'inherit',timeout:30000});
    if (child.error) throw child.error;
    process.exitCode=child.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true,maxRetries:4});}
} else {
  const {app,BrowserWindow,nativeTheme}=require('electron');
  app.dock?.hide();
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor','1');
  app.whenReady().then(async()=>{
    nativeTheme.themeSource='light';
    const win=new BrowserWindow({show:false,frame:false,width:1100,height:840,
      webPreferences:{backgroundThrottling:false,sandbox:true,contextIsolation:true,nodeIntegration:false}});
    const web=win.webContents;
    const js=expr=>web.executeJavaScript(expr);
    async function until(expr) {
      for (let i=0;i<100;i++) {
        if (await js(expr)) return;
        await delay(25);
      }
      assert.fail('Timed out waiting for '+expr);
    }
    await win.loadFile(path.join(__dirname,'../ui/index.html'));
    web.debugger.attach();
    const motion=value=>web.debugger.sendCommand('Emulation.setEmulatedMedia',{
      features:[{name:'prefers-reduced-motion',value}]
    });
    await motion('no-preference');
    await until("document.documentElement.dataset.still==='false'");
    assert(!win.isVisible());
    assert(await js("!window.bindy && !document.hidden && !!window.bindyPersonality"));
    const mode=async name=>{
      await js(`$('demoPersonality').value="${name}"; $('demoPersonality').dispatchEvent(new Event('change',{bubbles:true}))`);
      await until(`document.documentElement.dataset.personality==="${name}"`);
    };
    const preview=name=>js(`window.bindyPersonality.preview("${name}"); true`);
    const move=async fraction=>{
      await js(`{
        const clip=$('buddy'), rect=clip.getBoundingClientRect();
        clip.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerType:'mouse',
          clientX:rect.left+rect.width*${fraction},clientY:rect.top+rect.height*0.4}));
      }`);
      await delay(70);
      return js("$('iris').getAttribute('transform')");
    };
    assert.equal(await js("document.documentElement.dataset.personality"),'friendly');
    await js("$('blank').click(); fold(true)");
    await mode('professional');
    await preview('dance');
    assert.notEqual(await js("$('buddy').dataset.gesture"),'dance');
    assert.equal(await move(.1),await move(.9),'Professional keeps its gaze still');
    await mode('chaotic');
    assert.notEqual(await move(.1),await move(.9),'Pupils should follow local mouse movement');

    const gestures=['curious','inspect','proud','wink','adjust','sleep','suspicious','unwind','clean','peek','dance','slip','watch','tap',
      'scramble','sweat','lean','night'];
    const pose=async (name,ms)=>js(`(()=>{
      const buddy=$('buddy'), rect=()=>JSON.stringify(buddy.getBoundingClientRect());
      const before=rect();
      window.bindyPersonality.preview('${name}');
      const animations=buddy.getAnimations({subtree:true});
      for(const a of animations) { a.pause(); a.currentTime=${ms}; }
      const transform=id=>getComputedStyle($(id)).transform;
      return {fixed:before===rect(),body:transform('pose'),pupils:transform('iris')};
    })()`);
    await mode('friendly');
    const curious=await pose('curious',310);
    assert(curious.fixed && curious.pupils!=='none' && curious.body!=='none',
      'A question should catch the eye immediately without moving the button');
    for (const name of ['inspect','slip','proud','wink']) {
      const shot=await pose(name,330);
      assert(shot.fixed && shot.body!=='none',name+' needs a visible first beat inside the button');
      if (name==='slip') assert(await js("getComputedStyle($('smile')).display==='none' && getComputedStyle($('oops')).display!=='none'"),
        'Preview must show concern on failure even when the underlying clip is smiling');
    }
    assert(await js("getComputedStyle($('winkLid')).opacity>0.9 && getComputedStyle($('rightEye')).opacity<0.1 && getComputedStyle($('leftEye')).opacity==='1'"));
    await mode('chaotic');
    assert.notEqual((await pose('curious',310)).body,curious.body,'Chaotic exaggerates the lean');
    assert.deepEqual(await js("Array.from($('demoGesture').options,o=>o.value).sort()"),[...gestures].sort());
    const dir=path.join(__dirname,'../dist/personality');
    if (process.env.CAPTURE) fs.mkdirSync(dir,{recursive:true});
    for (const name of gestures) {
      await preview(name);
      assert.equal(await js("$('buddy').dataset.gesture"),name);
      // Don't count the idle blink, completion jump or a hidden decoration
      // with an animation whose parent never becomes visible.
      const duration=await js(`Math.max(0,...$('buddy').getAnimations({subtree:true})
        .filter(a=>!['blink','jump','ponder'].includes(a.animationName) &&
          a.effect.target.getBoundingClientRect().width>0)
        .map(a=>a.effect.getComputedTiming().endTime))`);
      assert(Number.isFinite(duration) && duration>0,name+' should start a finite animation');
      if (!process.env.CAPTURE) continue;
      for (const frame of [1,2]) {
        const bounds=await js(`(()=>{
          for (const a of $('buddy').getAnimations({subtree:true})) {
            a.pause();
            a.currentTime=${duration*frame/3};
          }
          const rect=$('buddy').getBoundingClientRect();
          return {x:Math.round(rect.x)-5,y:Math.round(rect.y)-3,width:154,height:150};
        })()`);
        await delay(60);
        const image=await web.capturePage(bounds,{stayHidden:true,stayAwake:true});
        assert(!image.isEmpty());
        fs.writeFileSync(path.join(dir,name+'-'+frame+'.png'),image.toPNG());
      }
    }
    await preview('proud');
    const stopped=`document.documentElement.dataset.still==='true' && !$('buddy').dataset.gesture &&
      !$('buddy').getAnimations({subtree:true}).length`;
    await motion('reduce');
    await until(stopped);
    await preview('dance');
    assert(await js(stopped),'Reduced motion blocks even a requested preview');
    await motion('no-preference');
    await until("document.documentElement.dataset.still==='false'");
    await js("$('exampleQuestion').click()");
    assert.equal(await js("$('buddy').dataset.gesture"),'curious');
    await until("!$('buddy').dataset.gesture");
    assert(await js("$('eyes').classList.add('blink'); getComputedStyle($('eyes')).animationName==='blink'"),
      'Long-lived question cards should allow blinking after the gesture');
    await preview('clean');
    assert.equal(await js("$('buddy').dataset.gesture"),'clean');
    await js("$('demoMotion').click()");
    await until(stopped);
    await preview('sleep');
    assert(await js(stopped),'Motion switch remains off during a preview');
    assert(!win.isVisible());
    web.debugger.detach();
    console.log('Personality passed. All gestures, local gaze, Professional mode and reduced motion.');
  }).then(()=>app.exit(0),err=>{console.error(err);app.exit(1);});
}
