'use strict';
const {BrowserWindow,ipcMain,dialog,screen,shell}=require('electron');
const path=require('node:path');
const {pathToFileURL}=require('node:url');
const {terminalLabel,showTerminal,paneChooser,readTmuxLabels:defaultLabels}=require('./terminal.cjs');
const {agentName}=require('./events.cjs');
const {followPointer}=require('./display.cjs');
const {createAttachments}=require('./attachments.cjs');
const {createComposer,threadIdentity}=require('./compose.cjs');
const {provider:chatProvider}=require('./codex-client.cjs');

function createDashboard({sessions,appearance,onReview,onSetup,openCodex,onDiscover,discoverClaude,dir,vault,
  reveal=showTerminal,readTmuxLabels=defaultLabels,platform=process.platform}) {
  const file=path.join(__dirname,'../ui/dashboard.html');
  const saved=openCodex && dir && sessions.canRename!==false
    ? require('./draft-store.cjs').createDraftStore({dir,vault:vault||require('electron').safeStorage,platform}) : null;
  let panel,info='',ready=false,pending,pendingConversation,draft,lastIdentity,scan;
  const canDiscover=!!(openCodex && onDiscover || discoverClaude);
  const label=target=>platform==='darwin' && terminalLabel(target,sessions.sharesProject) || '';
  let focusOnOpen,labels=new Map(),labelKey,labelTask,nextBatch;
  // Coalesce provider updates into one local lookup. Discard superseded
  // results and keep raw routes, process IDs and paths out of the renderer.
  function queueLabels(routes) {
    if (!panel || !canDiscover || platform!=='darwin' || sessions.canRename===false) return;
    const targets=new Map([...routes].filter(([,t])=>t && !sessions.sharesProject?.(t)));
    const key=JSON.stringify([...targets].map(([id,t])=>
      [id,t.term,t.target,t.provider,t.projectId,t.claudePid,t.threadId]).sort());
    if (key===labelKey) return;
    if (labelKey) labels.clear();
    labelKey=key;
    nextBatch=targets;
    if (labelTask) return;
    const current=panel;
    labelTask=setTimeout(async()=>{
      while (current===panel && nextBatch) {
        const batch=nextBatch;
        nextBatch=null;
        let names;
        try {names=await readTmuxLabels(batch);} catch {}
        if (current===panel && !nextBatch && (names?.size || labels.size)) {
          labels=names || new Map();
          refresh();
        }
      }
      if (current===panel) labelTask=null;
    },100);
  }
  function data() {
    const rows=sessions.snapshot(), targets=new Map(rows.map(({id})=>[id,sessions.target(id)]));
    queueLabels(targets);
    return {appearance:appearance.get(),info,canCompose:!!openCodex,composeApp:agentName(chatProvider),
      canDiscover,privateMode:sessions.canRename===false,keepText:!!saved,savedCount:saved?.size||0,
      rows:rows.map(row=>{
        const target=targets.get(row.id);
        const canChat=!!openCodex && target?.provider===chatProvider && !!target.threadId;
        const composable=canChat && !['approval','question'].includes(row.status);
        const identity=canChat?threadIdentity(target.threadId):'';
        return {...row,terminal:label(target),tmuxLabel:labels.get(row.id) || '',canChat,composable,identity,
          hasDraft:!!(draft?.attachments.hasDraft(identity) || (canChat && saved?.has(draft?.client.draftKey(row.id)))),
          ref:canChat?target.threadId.slice(-8):''};
      })};
  }
  function refresh(focusSearch=false) {
    if (panel && !panel.isDestroyed()) panel.webContents.send('sessions-changed',{...data(),focusSearch:focusSearch===true});
  }
  async function jump(id) {
    const target=sessions.target(id);
    if (!label(target)) return 'There’s no terminal link for this session. Open the original terminal to continue.';
    async function lookupClaude() {
      if (!discoverClaude) return;
      const entries=await discoverClaude();
      sessions.discoverClaude(entries);
      return entries;
    }
    let result;
    try {result=await reveal(target,{sharesProject:sessions.sharesProject,discoverClaude:lookupClaude,
      choosePane:openCodex ? paneChooser(panel) : null});} catch {}
    labelKey=null;
    refresh();
    if (result===true || result==='cancelled') return '';
    return ({
      ambiguous:'More than one pane matches. Choose the original pane in your terminal.',
      denied:'Allow terminal control in System Settings → Privacy & Security → Automation.',
      missing:'That terminal pane could not be found. It may have closed.',
      clients:'That tmux session isn’t open in a terminal Bindy can use. Attach to it, then try again.',
      detached:'Attach a terminal to the tmux session, then try again.',
      offscreen:'The selected pane is on another Space. Check Mission Control.',
      selected:'Pane selected. Bring its terminal window forward.'
    })[result] || 'Couldn’t bring that terminal forward. Check the original window.';
  }
  async function discover() {
    const current=panel;
    if (!canDiscover || !current) return false;
    if (scan) return scan;
    // Publish each provider independently. A slow or unavailable server
    // must not hide local terminals or clear another provider's rows.
    async function update(read,publish) {
      let entries;
      try { entries=await read(); } catch {}
      if (panel!==current || current.isDestroyed()) return false;
      publish(entries);
      return Array.isArray(entries);
    }
    const tasks=[];
    if (draft && onDiscover) tasks.push(update(draft.client.discover,onDiscover));
    if (discoverClaude) tasks.push(update(discoverClaude,sessions.discoverClaude));
    scan=Promise.all(tasks).then(results=>results.every(Boolean)).finally(()=>{
      if (panel===current) {
        scan=labelKey=null;
        refresh();
      }
    });
    return scan;
  }
  function open(message='',scan=true) {
    info=message;
    if (panel && !panel.isDestroyed()) {
      if (panel.isMinimized()) panel.restore();
      followPointer(panel,screen);
      refresh(scan);
      panel.show();
      panel.focus();
      if (scan) void discover();
      return;
    }
    const area=screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).workArea;
    const next=panel=new BrowserWindow({
      title:'Bindy — Sessions',width:Math.min(720,area.width-24),height:Math.min(780,area.height-24),
      minWidth:470,minHeight:380,show:false,
      autoHideMenuBar:true,fullscreenable:false,
      webPreferences:{preload:path.join(__dirname,'dashboard-preload.cjs'),sandbox:true,
        contextIsolation:true,nodeIntegration:false,spellcheck:false,partition:'bindy-sessions'}
    });
    ready=false;
    focusOnOpen=scan;
    followPointer(next,screen);
    if (openCodex) {
      const attachments=createAttachments();
      draft={attachments,client:createComposer({openCodex,attachments,sessionTarget:sessions.target,
        onDelta:payload=>{
          if (next===panel && !next.isDestroyed()) next.webContents.send('conversation-delta',payload);
        }})};
    }
    // Refresh only while a person is looking at the dashboard.
    if (canDiscover) {
      const probe=setInterval(()=>{
        if (next===panel && next.isVisible() && !next.isMinimized()) void discover();
      },30000);
      probe.unref();
      next.once('closed',()=>clearInterval(probe));
    }
    next.webContents.setWindowOpenHandler(()=>({action:'deny'}));
    next.webContents.on('will-navigate',e=>e.preventDefault());
    next.webContents.session.setPermissionRequestHandler((_w,_p,reply)=>reply(false));
    if (process.platform==='darwin')
      next.setVisibleOnAllWorkspaces(true,{visibleOnFullScreen:true,skipTransformProcessType:true});
    next.once('ready-to-show',()=>{ if (panel===next) next.show(); });
    next.once('closed',()=>{
      if (panel!==next) return;
      draft?.client.dispose();
      draft?.attachments.dispose();
      clearTimeout(labelTask);
      labels.clear();
      labelTask=labelKey=nextBatch=null;
      scan=draft=pending=pendingConversation=panel=null;
    });
    next.loadFile(file);
    if (scan) void discover();
  }
  // All entry points share one draft. A slow picker or send cannot mutate
  // another window's attachments after the original window has closed.
  async function edit(action) {
    const current=draft;
    if (!current || current.busy) return {error:'Finish the current action before changing attachments.'};
    current.busy=true;
    try { return await action(current); }
    catch (err) { return {error:err.message}; }
    finally { current.busy=false; }
  }
  const add=sources=>edit(async ({attachments})=>({files:await attachments.add(sources)}));
  async function compose({id,sources,text,error,textOnly}={}) {
    if (!openCodex) return;
    open('',false);
    const current=draft;
    const result=sources ? await add(sources) : {files:current.attachments.snapshot()};
    if (current!==draft) return;
    const request={...result,id,text,textOnly,added:!!sources,error:error||result.error};
    if (ready) panel.webContents.send('compose-requested',request);
    else if (!pending) pending=request;
    else {
      if (result.files) pending.files=result.files;
      pending.error=error || result.error || 'Finish your first draft, then try again.';
    }
  }
  function openConversation(id,view='chat',turnId) {
    if (!openCodex) return;
    open('',false);
    const request={id,view,turnId};
    if (ready) panel.webContents.send('conversation-requested',request);
    else pendingConversation=request;
  }
  function decorate(destination,current) {
    destination.hasDraft=current.attachments.hasDraft(destination.identity) ||
      !!saved?.has(current.client.draftKey(destination.id));
    destination.recent=destination.identity===lastIdentity;
  }
  const actions={
    list:()=>{
      const composeRequest=pending,conversationRequest=pendingConversation;
      pending=pendingConversation=null;
      ready=true;
      return {...data(),composeRequest,conversationRequest,focusSearch:focusOnOpen};
    },
    edit:request=>sessions.edit(request),
    refresh:discover,
    ...(openCodex && {
      clearSaved:()=>edit(async current=>{
        if (!saved?.size) return {ok:true};
        const {response}=await dialog.showMessageBox(panel,{type:'warning',message:'Clear all text drafts saved for restart?',
          detail:'Open messages and attachments in memory will stay in place.',buttons:['Cancel','Clear drafts'],cancelId:0,defaultId:0});
        if (response!==1 || draft!==current) return {canceled:true};
        saved.clear();
        current.restoredKey=undefined;
        refresh();
        return {ok:true};
      }),
      destinations:async ()=>{
        const current=draft;
        const result=await current.client.destinations();
        result.destinations?.forEach(d=>decorate(d,current));
        result.destinations?.sort((a,b)=>Number(b.recent)-Number(a.recent));
        return result;
      },
      conversation:async request=>{
        const current=draft;
        const result=await current.client.conversation(request);
        if (result.destination) decorate(result.destination,current);
        return result;
      },
      closeConversation:()=>draft.client.closeConversation(),
      replyFile:request=>draft.client.replyFile(request,file=>shell.showItemInFolder(file)),
      prepare:request=>edit(async current=>{
        const {id,restore}=typeof request==='string'?{id:request}:request;
        const result=await current.client.prepare(id);
        if (!result.destination || draft!==current) return result;
        current.identity=lastIdentity=result.destination.identity;
        current.key=current.client.draftKey(id);
        if (current.restoredKey!==current.key) current.restoredKey=undefined;
        if (restore && current.attachments.hasDraft(current.identity)) {
          result.restored=current.attachments.restore(current.identity);
          refresh();
        } else if (restore && saved?.has(current.key) && !current.attachments.snapshot().length) {
          result.restored={text:saved.read(current.key),files:[],persistent:true};
          current.restoredKey=current.key;
        }
        decorate(result.destination,current);
        if (current.restoredKey && current.restoredKey===current.key) result.destination.hasDraft=false;
        return result;
      }),
      saveDraft:({identity,text,ids,keep})=>edit(current=>{
        if (!identity || current.identity!==identity) return {error:'Recheck the destination before saving.'};
        if (saved?.has(current.key) && current.restoredKey!==current.key)
          return {error:'Open the existing saved draft first.'};
        if (keep===true) {
          if (!saved || current.attachments.inputs(ids).length) return {error:'Only text drafts can be saved for restart.'};
          saved.save(current.key,text);
        } else {
          current.attachments.save(identity,text,ids);
          if (current.restoredKey) {
            try {saved.remove(current.restoredKey);}
            catch (error) {current.attachments.restore(identity);throw error;}
          }
        }
        current.restoredKey=undefined;
        current.identity=null;
        current.client.discard();
        refresh();
        return {ok:true,persistent:keep===true};
      }),
      discard:()=>edit(current=>{
        if (current.restoredKey) saved.remove(current.restoredKey);
        current.restoredKey=undefined;
        current.identity=null;
        refresh();
        return current.client.discard();
      }),
      send:request=>edit(async current=>{
        const result=await current.client.send(request);
        if (result.ok) {
          if (current.restoredKey) {
            try {saved.remove(current.restoredKey);}
            catch {result.warning='Clear the saved draft manually. Do not resend.';}
            current.restoredKey=undefined;
            refresh();
          }
          current.identity=null;
          if (draft===current) void discover();
        }
        return result;
      }),
      markup:({id,png})=>edit(({attachments})=>({files:attachments.replaceImage(id,png)})),
      pick:()=>edit(async current=>{
        const result=await dialog.showOpenDialog(panel,{title:'Attach to session',
          properties:['openFile','multiSelections','noResolveAliases']});
        if (current!==draft || result.canceled) return {canceled:true};
        return {files:await current.attachments.add(result.filePaths.map(path=>({path})))};
      }),
      drop:add,
      remove:id=>edit(({attachments})=>({files:attachments.remove(id)}))
    }),
    setup:()=>{onSetup();},
    jump,
    review:id=>{
      if (!sessions.pending(id)) return 'That request has closed.';
      onReview(id);
      return '';
    },
    close:()=>{panel.close();}
  };
  for (const [action,fn] of Object.entries(actions)) {
    ipcMain.handle('sessions-'+action,(event,id)=>{
      if (!panel || event.sender!==panel.webContents || event.senderFrame!==panel.webContents.mainFrame ||
          event.senderFrame.url!==pathToFileURL(file).href) throw Error('Unknown window.');
      return fn(id);
    });
  }
  function dispose() {
    for (const action of Object.keys(actions)) ipcMain.removeHandler('sessions-'+action);
    panel?.destroy();
  }
  return {open,compose,openConversation,delta:payload=>draft?.client.delta(payload),jump,refresh,dispose};
}
module.exports={createDashboard};
