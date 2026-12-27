// Build only from the runtime allowlist. No local settings or source tests.
import { packager } from '@electron/packager';
import { execFileSync as run } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
const require=createRequire(import.meta.url);
const pkg=require('../package.json');
const root=path.resolve(import.meta.dirname,'..');
const dist=path.join(root,'dist');
const arch=process.env.BINDY_ARCH || process.arch;
if (process.platform!=='darwin' || !['arm64','x64'].includes(arch)) throw Error('Build on macOS for arm64 or x64.');
const identity=process.env.BINDY_SIGN_IDENTITY;
const notarized=!!(identity && process.env.BINDY_NOTARY_PROFILE);
if (process.env.BINDY_NOTARY_PROFILE && !identity) throw Error('Set BINDY_SIGN_IDENTITY to notarize a signed build.');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'bindy-package-'));
const staging=path.join(tmp,'app');
fs.mkdirSync(dist,{recursive:true});
const archive='Bindy-'+pkg.version+'-mac-'+arch+'.zip';
try {
  for (const item of ['src','ui','package.json','LICENSE','node_modules/ws',
    'node_modules/katex/LICENSE','node_modules/katex/dist/katex.min.js',
    'node_modules/katex/dist/katex.min.css','node_modules/katex/dist/fonts',
    'bin/bindy-node','bin/bindyctl','bin/setup.cjs','bin/notify.cjs','bin/doctor.cjs','bin/demo-alert.cjs']) {
    fs.cpSync(path.join(root,item),path.join(staging,item),{recursive:true,filter:f=>path.basename(f)!=='.DS_Store'});
  }
  const [out]=await packager({
    name:'Bindy',appBundleId:'app.bindy.desktop',appVersion:pkg.version.split('-')[0],
    buildVersion:pkg.version.replace(/-beta\.(\d+)$/, 'b$1'),
    appCopyright:'Bindy contributors',icon:path.join(root,'build/Bindy.icns'),
    dir:staging,out:path.join(tmp,'out'),tmpdir:tmp,platform:'darwin',arch,
    electronVersion:pkg.devDependencies.electron,asar:false,prune:false,
    // ditto archives just the app. Bring the target runtime's sibling notices
    // inside its signature before packaging, including on cross-arch builds.
    afterExtract:[async ({buildPath})=>{
      const resources=path.join(buildPath,'Electron.app/Contents/Resources');
      fs.copyFileSync(path.join(buildPath,'LICENSE'),path.join(resources,'LICENSE.electron'));
      fs.copyFileSync(path.join(buildPath,'LICENSES.chromium.html'),path.join(resources,'LICENSES.chromium.html'));
    }],
    afterInitialize:[async ({buildPath})=>{
      // The packager also applies the numeric plist version to the JS manifest.
      // Preserve the beta label for diagnostics and advertise the bundled CLI.
      const file=path.join(buildPath,'package.json');
      const manifest=JSON.parse(fs.readFileSync(file,'utf8'));
      manifest.version=pkg.version;
      manifest.bindyNativeUpdates=notarized;
      manifest.bin={bindyctl:'./bin/bindyctl'};
      fs.writeFileSync(file,JSON.stringify(manifest,null,2)+'\n');
    }],
    extendInfo:{
      LSUIElement:true,
      NSAppleEventsUsageDescription:'Bindy uses iTerm, Terminal or Ghostty to show the originating pane and, if enabled, silence alerts from the focused pane.'
    },
    // osx-sign reads runtime options per file. Ad-hoc binaries lack a Team ID,
    // so library validation would prevent them loading their own framework.
    osxSign:identity ? {identity,continueOnError:false} : {
      identity:'-',identityValidation:false,continueOnError:false,
      optionsForFile:()=>({hardenedRuntime:false,timestamp:'none'})
    },
    ...(identity && process.env.BINDY_NOTARY_PROFILE ? {osxNotarize:{keychainProfile:process.env.BINDY_NOTARY_PROFILE}} : {})
  });
  const bundle=path.join(out,'Bindy.app');
  run('/usr/bin/codesign',['--verify','--deep','--strict','--verbose=2',bundle],{stdio:'pipe'});
  if (identity && process.env.BINDY_NOTARY_PROFILE)
    run('/usr/bin/xcrun',['stapler','validate',bundle],{stdio:'inherit'});
  run('/usr/bin/ditto',['-c','-k','--norsrc','--keepParent',bundle,path.join(tmp,archive)]);
  const file=path.join(dist,archive);
  fs.copyFileSync(path.join(tmp,archive),file);
  const sha=createHash('sha256').update(fs.readFileSync(file)).digest('hex');
  fs.writeFileSync(file+'.sha256',sha+'  '+archive+'\n');
  if (notarized) {
    const updates=require('../src/updates.cjs');
    const feed=require('./release-info.cjs').feedPath(dist,sha,arch);
    const metadata=updates.manifest(pkg.version,arch,fs.statSync(file).size,sha);
    fs.mkdirSync(path.dirname(feed),{recursive:true});
    fs.writeFileSync(feed,JSON.stringify(metadata,null,2)+'\n');
    console.log('Attach '+path.relative(root,feed)+' to the same GitHub release as the ZIP.');
  }
  console.log(sha+'  '+archive);
  console.log(identity ? 'Signed using the configured identity.' : 'Ad-hoc signature only. This build has no Apple notarization.');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
