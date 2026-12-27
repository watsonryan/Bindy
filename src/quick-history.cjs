'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {randomUUID}=require('node:crypto');
const {privateDir}=require('./pipe.cjs');

// A saved chat is a text transcript, not a credential or a CLI resume ticket.
// The verified project comes from the main process for each edit. Never use
// decrypted text to select a project, grant access or invoke a command.
const maxArchive=2*1024*1024, maxChat=512*1024, maxChats=12;
const text=(s,n)=>typeof s==='string' && s.length<=n && s.isWellFormed() && !s.includes('\0');
const validId=id=>typeof id==='string' && /^[0-9a-f-]{36}$/.test(id);
const validDraft=chat=>validId(chat?.id) && ['codex','claude'].includes(chat.agent) &&
  text(chat.text,50000) && typeof chat.needsImages==='boolean' &&
  (chat.repo===null || (text(chat.repo,4096) && path.isAbsolute(chat.repo)));
const validChat=chat=>validDraft(chat) && Object.keys(chat).length===7 &&
  Number.isSafeInteger(chat.updated) && Array.isArray(chat.lines) && chat.lines.length<=160 &&
  chat.lines.length%2===0 && chat.lines.every(line=>text(line,maxChat)) &&
  Buffer.byteLength(JSON.stringify(chat))<=maxChat;
const empty=()=>({version:1,current:null,chats:[]});
class HistoryError extends Error {}
const unavailable='Quick ask history needs secure storage. Check your keychain or keyring.';
const invalid='Couldn’t read saved chats. Unlock secure storage or clear saved chats.';
const changed='The chat or project changed. Reopen History to check your draft.';
function createQuickHistory({dir,vault,platform=process.platform}) {
  const file=path.join(dir,'quick-history.json');
  let pending,timer;
  function ready() {
    if (!vault?.isEncryptionAvailable() || (platform==='linux' &&
        !['gnome_libsecret','kwallet','kwallet5','kwallet6'].includes(vault.getSelectedStorageBackend())))
      throw new HistoryError(unavailable);
  }
  function exists() {
    try {
      const st=fs.lstatSync(file);
      if (!st.isFile() || st.uid!==process.getuid() || st.nlink!==1 || st.mode&0o077)
        throw new HistoryError(invalid);
      return true;
    } catch(error) { if (error.code==='ENOENT') return false; throw error; }
  }
  function read() {
    ready();
    privateDir(dir);
    let fd;
    try {
      fd=fs.openSync(file,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW|fs.constants.O_NONBLOCK);
      const st=fs.fstatSync(fd);
      if (!st.isFile() || st.uid!==process.getuid() || st.nlink!==1 || st.mode&0o077 || st.size>4*1024*1024)
        throw Error();
      const {encrypted}=JSON.parse(fs.readFileSync(fd,'utf8'));
      const raw=vault.decryptString(Buffer.from(encrypted,'base64'));
      if (Buffer.byteLength(raw)>maxArchive) throw Error();
      const data=JSON.parse(raw);
      if (data.version!==1 || Object.keys(data).length!==3 ||
          !Array.isArray(data.chats) || data.chats.length>maxChats ||
          !data.chats.every(validChat) || new Set(data.chats.map(c=>c.id)).size!==data.chats.length ||
          (data.current!==null && !data.chats.some(chat=>chat.id===data.current))) throw Error();
      return data;
    } catch { throw new HistoryError(invalid); }
    finally { if (fd!==undefined) fs.closeSync(fd); }
  }
  function write(data) {
    ready();
    privateDir(dir);
    while (data.chats.length>maxChats || Buffer.byteLength(JSON.stringify(data))>maxArchive) data.chats.pop();
    let encrypted;
    try { encrypted=vault.encryptString(JSON.stringify(data)).toString('base64'); }
    catch { throw new HistoryError(unavailable); }
    const tmp=file+'.'+randomUUID();
    try {
      fs.writeFileSync(tmp,JSON.stringify({encrypted}),{mode:0o600,flag:'wx'});
      fs.renameSync(tmp,file);
    } catch {
      try {fs.unlinkSync(tmp);} catch {}
      throw new HistoryError('Could not save Quick ask history. Check the Bindy folder permissions.');
    }
  }
  function save(value,repo,onlyDraft) {
    const data=read(),old=data.chats.find(c=>c.id===value?.id);
    if (old && (old.repo!==repo || old.agent!==value.agent)) throw new HistoryError(changed);
    const chat={id:value?.id,repo,agent:value?.agent,text:value?.text,needsImages:value?.needsImages===true,
      lines:onlyDraft ? old?.lines || [] : value?.lines,updated:Date.now()};
    if (!validChat(chat)) throw new HistoryError('Chat too large or invalid. Start a new chat to keep saving.');
    data.chats=data.chats.filter(c=>c!==old);
    data.current=null;
    if (chat.lines.length || chat.text || chat.needsImages) {data.chats.unshift(chat);data.current=chat.id;}
    write(data);
  }
  function cancel() { clearTimeout(timer); pending=null; }
  // Coalesce typing without delaying the last keystroke until a renderer
  // timer. Normal application shutdown explicitly flushes this final edit.
  function commit() {
    if (!pending) return;
    const {value,repo}=pending;
    if (exists()) save(value,repo,true);
    cancel();
  }
  function error(err) {
    return {enabled:fs.existsSync(file),error:err instanceof HistoryError?err.message:invalid};
  }
  function flush() {
    try {commit();} catch(err) {return error(err);}
  }
  function handle(action,value,{repo=null}={}) {
    try {
      const enabled=exists();
      if (action==='status') return {enabled};
      if (action==='disable') {
        if (enabled) { privateDir(dir);fs.unlinkSync(file); }
        cancel();
        return {enabled:false,items:[]};
      }
      if (action==='enable' && !enabled) write(empty());
      else if (!enabled) return {enabled:false,items:[]};
      if (action==='clear') {write(empty());cancel();return {enabled:true,items:[]};}
      if (action==='draft') {
        const draft={id:value?.id,agent:value?.agent,text:value?.text,needsImages:value?.needsImages===true};
        if (!validDraft({...draft,repo})) throw new HistoryError('Draft too large or invalid. Check the draft before closing.');
        if (pending && (pending.value.id!==draft.id || pending.repo!==repo || pending.value.agent!==draft.agent)) commit();
        clearTimeout(timer);
        pending={value:draft,repo};
        timer=setTimeout(flush,350);
        timer.unref();
        return {enabled:true};
      }
      if (action==='save') {
        if (pending && pending.value.id!==value?.id) commit();
        save(value,repo,false);
        cancel();
        return {enabled:true};
      }
      commit();
      const data=read();
      if (action==='new') {
        if (data.current) {data.current=null;write(data);}
        return {enabled:true};
      }
      const result={enabled:true};
      if (action==='list' || action==='enable') {
        result.items=data.chats.map(c=>({id:c.id,agent:c.agent,updated:c.updated,repo:c.repo,sameProject:c.repo===repo,
          title:(c.lines[0]||c.text||(c.needsImages?'Reattach images':'')).trim().replace(/\s+/g,' ').slice(0,90),
          draft:!!c.text || c.needsImages}));
      } else if (action==='open' || action==='init') {
        const id=action==='open'?value:data.current;
        const row=data.chats.find(c=>c.id===id);
        if (row && row.repo===repo) {
          if (action==='open' && data.current!==id) {
            data.chats=[row,...data.chats.filter(chat=>chat!==row)];
            data.current=id;
            write(data);
          }
          result.chat={id:row.id,agent:row.agent,lines:row.lines,text:row.text,needsImages:row.needsImages,sameProject:true};
        } else if (action==='open') throw new HistoryError(changed);
        else if (row) result.project=row.repo;
      }
      return result;
    } catch(err) { return error(err); }
  }
  return {handle,flush};
}
module.exports={createQuickHistory};
