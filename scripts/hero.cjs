'use strict';
// From the repository root, run node scripts/hero.cjs after npm ci.
// Requires ImageMagick 7. macOS iconutil also produces build/Bindy.icns.
// Use --icons for just the icons, --gif for just the demo, or --proof for stills.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { execFileSync } = require('node:child_process');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const output = path.join(root,'docs/assets');
const build = path.join(root,'build');
const W = 1000, H = 664;
const scratch = process.env.BINDY_HERO_DIR;

if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(),'bindy-hero-'));
  try {
    execFileSync(require('electron'), ['--user-data-dir=' + path.join(dir,'data'), __filename, ...process.argv.slice(2)], {
      cwd:dir, stdio:'inherit', env:{
        HOME:dir, TMPDIR:dir, BINDY_HERO_DIR:dir, XDG_CONFIG_HOME:dir, XDG_CACHE_HOME:dir,
        PATH:process.env.PATH, LANG:'en_US.UTF-8', DISPLAY:process.env.DISPLAY
      }
    });
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
} else {
  const { app, BrowserWindow, nativeTheme, nativeImage } = require('electron');
  app.disableHardwareAcceleration();
  app.commandLine.appendSwitch('force-device-scale-factor', '1');
  app.commandLine.appendSwitch('disable-background-networking');
  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'light';
    fs.mkdirSync(output,{recursive:true});
    fs.mkdirSync(build,{recursive:true});
    function window(width,height) {
      const win = new BrowserWindow({ width, height, show:false, frame:false, transparent:true, useContentSize:true,
        webPreferences:{ backgroundThrottling:false, offscreen:true, sandbox:true, partition:'hero' } });
      win.webContents.session.webRequest.onBeforeRequest((request,done) => done({cancel:!/^file:|^data:/.test(request.url)}));
      return win;
    }
    if (!process.argv.includes('--gif') && !process.argv.includes('--proof')) {
      const win = window(1024,1024);
      const svg = read('ui/index.html').match(/<button id="buddy"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/)[1];
      const html = read('scripts/hero-icon.html').replace('<!-- clip -->', () => svg);
      await win.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
      const icon = await win.webContents.capturePage();
      win.destroy();
      const png = path.join(output,'icon.png');
      fs.writeFileSync(png,icon.toPNG());
      if (process.platform === 'darwin') {
        const set = path.join(scratch,'Bindy.iconset');
        fs.mkdirSync(set);
        for (const size of [16,32,128,256,512]) for (const scale of [1,2]) {
          const pixel = size * scale;
          const name = 'icon_' + size + 'x' + size + (scale===2?'@2x':'') + '.png';
          const image = pixel===1024 ? icon : icon.resize({width:pixel,height:pixel,quality:'best'});
          fs.writeFileSync(path.join(set,name),image.toPNG());
        }
        execFileSync('/usr/bin/iconutil',['-c','icns','-o',path.join(build,'Bindy.icns'),set]);
      }
      console.log('Rendered Bindy icons.');
    }
    if (process.argv.includes('--icons')) return;
    const win = window(W,H);
    const web = win.webContents;
    await win.loadFile(path.join(root,'ui/index.html'));
    await web.insertCSS(read('scripts/hero.css'));
    await web.executeJavaScript(read('scripts/hero-scene.js'));
    const proof = process.argv.includes('--proof');
    const frames = [], palette = [];
    // 250 frames at 60ms each. Each patch redraws only changed pixels.
    let previous;
    const times = proof ? [0,45,91,129,166,220] : Array.from({length:250},(_,i)=>i);
    for (const i of times) {
      await web.executeJavaScript('window.heroFrame(' + i + ')');
      const image = await web.capturePage();
      if (image.getSize().width !== W || image.getSize().height !== H) throw Error('Unexpected capture resolution');
      if (proof) { fs.writeFileSync(path.join(build,'hero-' + i + '.png'),image.toPNG()); continue; }
      if ([0,60,135,167,221].includes(i)) {
        const name = 'palette-' + i + '.png';
        fs.writeFileSync(name,image.toPNG());
        palette.push(name);
      }
      const bitmap = image.toBitmap();
      const pixels = new Uint32Array(bitmap.buffer,bitmap.byteOffset,W*H);
      let x0=W, x1=0, y0=H, y1=0;
      if (!previous) { x0=0; y0=0; x1=W-1; y1=H-1; }
      else for (let y=0,j=0; y<H; y++) for (let x=0;x<W;x++,j++) {
        if (pixels[j] === previous[j]) continue;
        x0=Math.min(x0,x); x1=Math.max(x1,x); y0=Math.min(y0,y); y1=Math.max(y1,y);
      }
      if (x0 === W) { frames.at(-1).delay += 6; continue; }
      const width=x1-x0+1, height=y1-y0+1;
      const delta = new Uint32Array(width*height);
      for (let y=y0,k=0;y<=y1;y++) for (let j=y*W+x0;j<=y*W+x1;j++,k++) {
        if (!previous || previous[j] !== pixels[j]) delta[k]=pixels[j];
      }
      const name = 'frame-' + i + '.png';
      const patch = nativeImage.createFromBitmap(Buffer.from(delta.buffer),{width,height});
      fs.writeFileSync(name,patch.toPNG());
      frames.push({name,delay:6,page:W+'x'+H+'+'+x0+'+'+y0});
      previous=pixels;
    }
    win.destroy();
    if (proof) return;
    console.log('Encoding',frames.length,'frames.');
    execFileSync('magick',[...palette,'-append','+dither','-colors','255','-unique-colors',
      '(', '-size','1x1','xc:none', ')', '+append','palette.png']);
    const args = frames.flatMap(({name,delay,page}) => ['(', '-delay',String(delay), name, '-repage',page, ')']);
    execFileSync('magick',['-dispose','None',...args,'+dither','-remap','palette.png','-loop','0','demo.gif']);
    const actual = execFileSync('magick',['identify','-format','%T %g\n','demo.gif'],{encoding:'utf8'});
    if (actual !== frames.map(f => f.delay + ' ' + f.page + '\n').join('')) throw Error('Incorrect animation timing or offsets');
    fs.copyFileSync('demo.gif',path.join(output,'bindy.gif'));
  }).then(()=>app.exit(0), e=>{ console.error(e); app.exit(1); });
}
