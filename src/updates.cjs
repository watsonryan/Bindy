'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {privateDir}=require('./pipe.cjs');
const repository='https://github.com/watsonryan/Bindy/releases';
const feedName=arch=>'Bindy-mac-'+arch+'.json';
const day=24*60*60*1000;
function parts(version) {
  const m=/^(\d{1,6})\.(\d{1,6})\.(\d{1,6})(?:-beta\.(\d{1,6}))?$/.exec(version);
  if (m) return [+m[1],+m[2],+m[3],m[4]?+m[4]:Infinity];
}
function newer(next,current) {
  const a=parts(next),b=parts(current);
  if (!a || !b) return false;
  for(let i=0;i<a.length;i++) if (a[i]!==b[i]) return a[i]>b[i];
  return false;
}
function newest(rows,current) {
  let chosen;
  for(const row of rows) {
    if (row?.draft || typeof row?.tag_name!=='string' || !row.tag_name.startsWith('v')) continue;
    const version=row.tag_name.slice(1);
    if (!current.includes('-beta.') && version.includes('-beta.')) continue;
    if (newer(version,current)) { chosen=row; current=version; }
  }
  return chosen;
}
// Generated alongside the verified ZIP, only for notarized distributions.
function manifest(version,arch,size,sha256) {
  if (!parts(version) || !['arm64','x64'].includes(arch)) throw Error('Invalid distribution.');
  const url=repository+'/download/v'+version+'/Bindy-'+version+'-mac-'+arch+'.zip';
  return {currentRelease:version,releases:[{version,updateTo:{
    version,url,size,sha256,pub_date:new Date().toISOString(),name:'Bindy '+version
  }}]};
}
async function github() {
  const response=await fetch('https://api.github.com/repos/watsonryan/Bindy/releases?per_page=20',{
    signal:AbortSignal.timeout(10000),redirect:'error',headers:{'User-Agent':'Bindy'}});
  if (!response.ok) throw Error('Release check failed.');
  return response.json();
}
function createUpdates({dir,version,arch=process.arch,native=false,updater,open,
                        releases=github,changed=()=>{}}) {
  // Checking for a new release and installing one require separate consent.
  const file=path.join(dir,native?'automatic-downloads.json':'updates.json');
  let automatic=false, timer, state='idle', tag, closed=false;
  const status=()=>({state,automatic,version,native,available:tag?.slice(1)});
  const set=next=>{
    if (closed) return;
    state=next;
    changed(status());
  };
  const events={
    error:()=>set('error'),
    'update-not-available':()=>set('current'),
    'update-available':()=>set('downloading'),
    'update-downloaded':()=>set('ready')
  };
  if (native) for (const [name,handler] of Object.entries(events)) updater.on(name,handler);
  async function check(background=false) {
    if (closed || ['checking','downloading','ready'].includes(state)) return status();
    set('checking');
    try {
      const row=newest(await releases(),version);
      if (closed || (background && !automatic)) {
        set('idle');
        return status();
      }
      tag=row?.tag_name;
      if (!tag) set('current');
      else if (native && row.assets?.some(a=>a.name===feedName(arch))) {
        // Never execute a release command or trust an arbitrary asset URL.
        updater.setFeedURL({serverType:'json',url:repository+'/download/'+tag+'/'+feedName(arch)});
        updater.checkForUpdates();
      } else set('available');
    } catch { set('error'); }
    return status();
  }
  function schedule(delay) {
    clearTimeout(timer);
    if (!automatic || closed) return;
    timer=setTimeout(async()=>{ await check(true);schedule(day); },delay);
    timer.unref();
  }
  try {
    const st=fs.lstatSync(file);
    automatic=st.isFile() && st.uid===process.getuid() && st.size<64 && JSON.parse(fs.readFileSync(file,'utf8'))===true;
  } catch {}
  schedule(60000);
  function configure(value) {
    if(typeof value!=='boolean') throw Error('Choose automatic updates on or off.');
    privateDir(dir);
    const temp=file+'.'+randomUUID();
    try {
      fs.writeFileSync(temp,JSON.stringify(value),{mode:0o600,flag:'wx'});
      fs.renameSync(temp,file);
    } catch {
      try {fs.unlinkSync(temp);} catch {}
      throw Error('Could not save the update preference.');
    }
    automatic=value;
    schedule(500);
    return status();
  }
  function dispose(){
    closed=true;
    clearTimeout(timer);
    if (native) for (const [name,handler] of Object.entries(events)) updater.off(name,handler);
  }
  return {check,status,configure,dispose,view:()=>{if(tag && state==='available')return open(repository+'/tag/'+tag);}};
}
module.exports={createUpdates,newest,feedName,manifest};
