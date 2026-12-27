'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {privateDir}=require('./pipe.cjs');

// Only explicitly saved text crosses a restart. Each encrypted record carries
// its own destination digest, so switching two entries cannot reroute a draft.
const validKey=key=>typeof key==='string' && /^[a-f0-9]{64}$/.test(key);
const validText=text=>typeof text==='string' && text.trim() && text.length<=8192 &&
  text.isWellFormed() && !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text);
function createDraftStore({dir,vault,platform=process.platform}) {
  const file=path.join(dir,'drafts.json');
  let records=new Map(),invalid=false;
  let fd;
  try {
    privateDir(dir);
    fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
    const st=fs.fstatSync(fd);
    if (!st.isFile() || st.nlink!==1 || st.uid!==process.getuid() || st.mode&0o077 || st.size>1024*1024)
      throw Error();
    const rows=JSON.parse(fs.readFileSync(fd,'utf8'));
    if (!Array.isArray(rows) || rows.length>8 || !rows.every(row=>Array.isArray(row) &&
      row.length===2 && validKey(row[0]) && typeof row[1]==='string' && row[1].length<=120000)) throw Error();
    records=new Map(rows);
  } catch (error) { invalid=error.code!=='ENOENT'; }
  finally {if (fd!==undefined) fs.closeSync(fd);}
  function ready() {
    if (!vault?.isEncryptionAvailable() || (platform==='linux' &&
        !['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(vault.getSelectedStorageBackend())))
      throw Error('Secure storage unavailable. Uncheck Keep after restart to save in memory.');
  }
  function update(next) {
    if (invalid) throw Error('Cannot verify the saved drafts file. Check your Bindy directory.');
    if (next.size>8) throw Error('Eight text drafts saved. Send or discard one before saving another.');
    const temp=file+'.'+randomUUID();
    try {
      privateDir(dir);
      fs.writeFileSync(temp,JSON.stringify([...next]),{flag:'wx',mode:0o600});
      fs.renameSync(temp,file);
      records=next;
    } catch {
      try {fs.unlinkSync(temp);} catch {}
      throw Error('Could not update saved drafts. Check your Bindy directory.');
    }
  }
  function save(key,text) {
    if (!validKey(key) || !validText(text)) throw Error('Choose a session and add text to save.');
    ready();
    const bytes=vault.encryptString(JSON.stringify({key,text}));
    update(new Map(records).set(key,bytes.toString('base64')));
  }
  function read(key) {
    if (!records.has(key)) return;
    ready();
    try {
      const record=JSON.parse(vault.decryptString(Buffer.from(records.get(key),'base64')));
      if (record.key===key && validText(record.text)) return record.text;
    } catch {}
    throw Error('Could not verify this draft. Unlock your keychain or clear saved text drafts.');
  }
  function remove(key) {
    const next=new Map(records);
    if (next.delete(key)) update(next);
  }
  return {get size(){return records.size;},has:key=>records.has(key),save,read,remove,clear:()=>update(new Map())};
}
module.exports={createDraftStore};
