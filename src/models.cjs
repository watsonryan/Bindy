'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {privateDir}=require('./pipe.cjs');
const {listCodexModels}=require('./status.cjs');

const aliases=['sonnet','opus','haiku'];
function validModel(agent,value) {
  if (value==='') return true;
  if (agent==='claude') return aliases.includes(value);
  return agent==='codex' && typeof value==='string' && /^[A-Za-z0-9][A-Za-z0-9._:/+-]{0,159}$/.test(value);
}
function modelPicker(dir, discover=listCodexModels) {
  const file=path.join(dir,'models.json');
  const picks={codex:'',claude:''};
  try {
    const st=fs.lstatSync(file);
    if (st.isFile() && st.uid===process.getuid() && st.size<=1024) {
      const saved=JSON.parse(fs.readFileSync(file,'utf8'));
      for(const k of Object.keys(picks)) if(validModel(k,saved?.[k])) picks[k]=saved[k];
    }
  } catch { /* A missing or unreadable preference leaves the CLI in charge. */ }
  let pending, cached=[], until=0;
  function list(refresh=false) {
    if (pending) return pending;
    if (!refresh && Date.now()<until) return Promise.resolve(cached);
    pending=Promise.resolve().then(()=>discover()).then(rows=>{
      const choices=new Map();
      for(const entry of rows) {
        const value=entry?.model;
        if(!value || !validModel('codex',value) || choices.has(value) || entry.hidden ||
          (Array.isArray(entry.inputModalities) && !entry.inputModalities.includes('text'))) continue;
        const display=entry.displayName;
        const label=typeof display==='string' && /^[^\p{C}]{1,100}$/u.test(display) ? display : value;
        choices.set(value,{value,label});
      }
      cached=[...choices.values()];
      until=Date.now()+(cached.length ? 300000 : 5000);
      return cached;
    }).catch(()=>[]).finally(()=>{pending=null});
    return pending;
  }
  function choose(agent,value) {
    if (!Object.hasOwn(picks,agent) || !validModel(agent,value) ||
      (agent==='codex' && value && !cached.some(m=>m.value===value) && value!==picks.codex))
      throw Error('Select a model from the list.');
    if(picks[agent]===value) return;
    privateDir(dir);
    const tmp=file+'.'+randomUUID();
    try {
      const data={...picks,[agent]:value};
      fs.writeFileSync(tmp,JSON.stringify(data)+'\n',{flag:'wx',mode:0o600});
      fs.renameSync(tmp,file);
      picks[agent]=value;
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
      throw Error('Could not save your model selection.');
    }
  }
  return {list,choose,selected:()=>({...picks})};
}
module.exports={modelPicker,validModel};
