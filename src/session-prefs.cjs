'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const { privateDir } = require('./pipe.cjs');
const { safeText } = require('./decisions.cjs');

// A preference can match a later hook, but cannot address a terminal or chat.
const sessionKey = ({provider,key}) => createHash('sha256').update(JSON.stringify([provider,key])).digest('hex');
const validAlias = value => safeText(value,80) && !/[\r\n\t]/.test(value);

function load(dir,file,limit) {
  let fd;
  try {
    privateDir(dir);
    const {O_RDONLY,O_NOFOLLOW,O_NONBLOCK}=fs.constants;
    fd=fs.openSync(file,O_RDONLY|O_NOFOLLOW|O_NONBLOCK);
    const stat=fs.fstatSync(fd);
    if (!stat.isFile() || stat.uid!==process.getuid() || stat.nlink!==1 ||
        (stat.mode & 0o077) || stat.size>65536) return [];
    const saved=JSON.parse(fs.readFileSync(fd,'utf8'));
    if (!Array.isArray(saved) || saved.length>limit) return [];
    const entries=[];
    for (const item of saved) {
      if (!item || !['codex','claude'].includes(item.provider) || typeof item.digest!=='string' ||
          !/^[a-f0-9]{64}$/.test(item.digest) || typeof item.pinned!=='boolean' || !validAlias(item.alias)) continue;
      const {provider,digest,pinned}=item, alias=item.alias.trim();
      if (pinned || alias) entries.push([digest,{provider,digest,pinned,alias}]);
    }
    return entries;
  } catch { return []; }
  finally { if (fd!==undefined) fs.closeSync(fd); }
}

function createSessionPrefs(dir,limit) {
  const file=path.join(dir,'sessions.json');
  let saved=new Map(load(dir,file,limit));
  function save({digest,provider},alias,pinned) {
    const next=new Map(saved);
    if (alias || pinned) next.set(digest,{digest,provider,alias,pinned});
    else next.delete(digest);
    if (next.size>limit) return 'Unpin or clear the name of another saved session first.';
    const tmp=file+'.'+randomUUID();
    try {
      privateDir(dir);
      fs.writeFileSync(tmp,JSON.stringify([...next.values()])+'\n',{mode:0o600,flag:'wx'});
      fs.renameSync(tmp,file);
      saved=next;
    } catch {
      try { fs.unlinkSync(tmp); } catch {}
      return 'Couldn’t save session preferences. Check your Bindy folder permissions.';
    }
  }
  return {entries:()=>saved.values(),get:digest=>saved.get(digest),save};
}

module.exports={createSessionPrefs,sessionKey,validAlias};
