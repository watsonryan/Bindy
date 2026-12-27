'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { privateDir } = require('./pipe.cjs');

function preferences(value) {
  const {theme, accent, animate, hideIdle=false, personality='friendly'} = value || {};
  if (!['auto','light','dark'].includes(theme) ||
      !['professional','friendly','chaotic'].includes(personality) ||
      !['blue','plum','teal'].includes(accent) || typeof animate !== 'boolean' || typeof hideIdle !== 'boolean')
    throw Error('Choose a valid appearance setting.');
  return {theme,accent,animate,hideIdle,personality};
}

function appearanceStore(dir) {
  const file = path.join(dir,'appearance.json');
  let current = preferences({theme:'auto',accent:'blue',animate:true});
  try {
    const st = fs.lstatSync(file);
    if (st.isFile() && st.uid === process.getuid() && st.size <= 1024)
      current = preferences(JSON.parse(fs.readFileSync(file,'utf8')));
  } catch { /* Missing or unreadable settings use system appearance. */ }
  function set(value) {
    const next = preferences(value);
    privateDir(dir);
    const temp = file + '.' + randomUUID();
    try {
      fs.writeFileSync(temp,JSON.stringify(next)+'\n',{mode:0o600,flag:'wx'});
      fs.renameSync(temp,file);
      current = next;
    } catch {
      try { fs.unlinkSync(temp); } catch {}
      throw Error('Could not save appearance preferences.');
    }
  }
  return {get:()=>({...current}), set};
}
module.exports = { appearanceStore };
