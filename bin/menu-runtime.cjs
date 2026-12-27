'use strict';
// The packaged app declares LSUIElement at build time. Use a private copy
// of the same Electron runtime for source launches so macOS also knows the
// activation policy before JavaScript starts. Never edit npm's Electron.app.
const fs=require('node:fs');
const path=require('node:path');
const {execFileSync}=require('node:child_process');
function runtime() {
  const binary=require('electron');
  if (process.platform!=='darwin' || process.env.ELECTRON_OVERRIDE_DIST_PATH) return binary;
  const source=path.resolve(binary,'../../..');
  const base=path.resolve(__dirname,'../node_modules/.cache');
  const name='bindy-menu-'+require('electron/package.json').version+'-'+process.arch;
  const target=path.join(base,name);
  const relative='Electron.app/Contents/MacOS/Electron';
  const result=path.join(target,relative);
  if (fs.existsSync(result)) return result;
  fs.mkdirSync(base,{recursive:true});
  const stage=fs.mkdtempSync(path.join(base,'bindy-'));
  try {
    const bundle=path.join(stage,'Electron.app');
    // APFS copy-on-write clones share the runtime pages with the original.
    execFileSync('/bin/cp',['-cR',source,bundle]);
    const plist=path.join(bundle,'Contents/Info.plist');
    execFileSync('/usr/bin/plutil',['-replace','LSUIElement','-bool','YES',plist]);
    execFileSync('/usr/bin/plutil',['-replace','CFBundleDisplayName','-string','Bindy',plist]);
    execFileSync('/usr/bin/codesign',['--force','--sign','-','--timestamp=none',bundle],{stdio:'pipe'});
    execFileSync('/usr/bin/codesign',['--verify',bundle],{stdio:'pipe'});
    try { fs.renameSync(stage,target); }
    catch(error) { if (!fs.existsSync(result)) throw error; }
    return result;
  } finally { fs.rmSync(stage,{recursive:true,force:true}); }
}
module.exports={runtime};
if (require.main===module) {
  const {spawn}=require('node:child_process');
  const binary=runtime();
  const child=spawn(binary,[path.resolve(__dirname,'..'),...process.argv.slice(2)],{stdio:'inherit'});
  child.once('close',code=>{process.exitCode=code??1;});
  for (const signal of ['SIGTERM','SIGINT']) process.once(signal,()=>child.kill(signal));
}
