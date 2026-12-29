'use strict';

// The viewer owns no send capability. Feedback always opens the same verified
// composer, where the user can edit a draft and decide whether to send it.
(()=>{
  const api=window.sessions;
  function node(tag,cls,text) {
    const e=document.createElement(tag);
    if (cls) e.className=cls;
    if (text!=null) e.textContent=text;
    return e;
  }
  function button(label,action,cls) {
    const b=node('button',cls,label);
    b.onclick=action;
    return b;
  }
  const panel=node('dialog'),heading=node('div','chat-heading'),title=node('h2'),context=node('small');
  panel.id='conversation';
  panel.setAttribute('aria-label','Session conversation');
  const top=node('div','chat-top'),back=button('‹ Sessions',()=>panel.close());
  const refresh=button('Refresh',()=>state?.view==='workspace'?reviewGit():load(state));
  heading.append(title,context);
  top.append(back,heading,refresh);
  const tabs=node('div','chat-tabs'),chat=button('Chat',()=>show('chat')),changes=button('Changes',()=>show('changes'));
  const choice=node('select');
  choice.setAttribute('aria-label','Turn to review');
  choice.onchange=()=>{state.selected=Number(choice.value); show('changes');};
  tabs.append(chat,changes,choice);
  const body=node('div','chat-scroll'),foot=node('div','chat-foot'),status=node('span');
  body.tabIndex=0;
  status.setAttribute('role','status');
  const follow=button('Follow up',()=>reply(),'primary');
  foot.append(status,follow);
  panel.append(top,tabs,body,foot);
  document.body.append(panel);
  let state;
  const bottom=()=>body.scrollHeight-body.scrollTop-body.clientHeight<48;
  function reply(text) {
    if (state?.data && !state.data.destination.readOnly) composer.open(state.id,text);
  }
  function duration(ms) {
    const s=Math.floor(ms/1000);
    return s>=60 ? Math.floor(s/60)+'m '+s%60+'s' : s+'s';
  }
  function turnTitle(turn,i) {
    const parts=[turn.startedAt ? new Date(turn.startedAt*1000).toLocaleString(undefined,
      {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : 'Turn '+(i+1)];
    parts.push(({inProgress:'Working',failed:'Failed',interrupted:'Interrupted',completed:'Finished'})[turn.status]);
    if (turn.durationMs!=null) parts.push(duration(turn.durationMs));
    return parts.join(' · ');
  }
  function renderChat(data) {
    const files=replyFiles(api,data.refs,null,state.figures);
    for (const [i,turn] of data.turns.entries()) {
      const divider=node('div','chat-divider',turnTitle(turn,i));
      if (turn.files.length) {
        divider.append(button('View changes ('+turn.files.length+')',()=>{state.selected=i;show('changes');}));
      }
      body.append(divider);
      if (turn.partial) body.append(node('small','chat-note','Some items or patches were omitted.'));
      for (const message of turn.messages) {
        const wrapper=node('div','chat-message '+message.role),text=node('div');
        const user=message.role==='user';
        wrapper.append(node('b',null,user?'You':data.destination.app+(message.progress?' · Progress':'')),text);
        if (user) text.textContent=message.text;
        else renderReply(text,message.text,files);
        body.append(wrapper);
      }
    }
    if (!data.turns.length) body.append(node('p','chat-note','This conversation has no messages yet.'));
    if (state.partial) streamText();
  }
  function counts(added,removed) {
    const stats=node('span','file-counts');
    stats.append(node('span','plus','+'+added),node('span','minus','−'+removed));
    return stats;
  }
  function filePanel(file) {
    const card=node('details','chat-file'),summary=node('summary'),section=node('div','chat-patches');
    const label=file.path+(file.movedTo?' → '+file.movedTo:'');
    if (file.group) summary.append(node('span','git-status',file.status));
    summary.append(node('span',null,label));
    if (file.patches?.length) summary.append(counts(file.added,file.removed));
    card.append(summary,section);
    card.ontoggle=async()=>{
      if (!card.open || section.childElementCount) return;
      if (file.group) {
        const current=state;
        section.append(node('small','chat-note','Reading diff…'));
        const patch=await gitRequest(current,file.id);
        if (state!==current || !card.isConnected) return;
        if (patch.error || patch.omitted) {
          section.replaceChildren(node('small','chat-note',patch.error ||
            'No text preview. The file may have changed, be binary or sensitive, or exceed the preview limit.'));
          return;
        }
        section.replaceChildren();
        file={...file,...patch};
        summary.append(counts(file.added,file.removed));
      }
      for (const patch of file.patches) {
        const pre=node('pre');
        for (const line of patch.split('\n')) {
          const cls=({'+':'plus','-':'minus','@':'hunk'})[line[0]] || '';
          pre.append(node('span',cls,line+'\n'));
        }
        section.append(pre);
      }
      if (file.omitted) section.append(node('small','chat-note','A patch was unavailable or omitted. Check the terminal for details.'));
      if (!state.data.destination.readOnly) {
        const feedback=button('Give feedback',()=>{
          const selection=window.getSelection();
          const selected=selection?.anchorNode && section.contains(selection.anchorNode) &&
            section.contains(selection.focusNode) ? selection.toString().trim().slice(0,1200) : '';
          const scope=file.group?file.group+' Git changes in ':'';
          reply('Feedback on '+scope+label+(selected?'\n'+selected.split('\n').map(line=>'> '+line).join('\n'):'')+'\n');
        });
        // Keep a mouse click from clearing a highlighted hunk before onclick.
        feedback.onmousedown=e=>e.preventDefault();
        section.append(feedback);
      }
    };
    return card;
  }
  async function gitRequest(current,file) {
    try {
      return await api.conversation({id:current.id,stream:current.data.stream,workspace:true,...(file && {file})});
    } catch { return {error:'Couldn’t read Git changes. Check the original terminal.'}; }
  }
  async function reviewGit() {
    const current=state;
    if (!current?.data || current.loading) return;
    const request=current.gitRequest={};
    show('workspace');
    body.append(node('p','chat-note','Checking Git changes…'));
    refresh.disabled=true;
    const result=await gitRequest(current);
    if (state!==current || current.gitRequest!==request) return;
    refresh.disabled=false;
    if (current.view!=='workspace') return;
    body.replaceChildren();
    const heading=node('div','chat-statistics');
    heading.append(node('b',null,'Current Git changes'),button('Back to turn',()=>show('changes')));
    body.append(heading,node('p','chat-note','This folder can include earlier edits and work by other people or sessions. Moves appear as separate paths. Expand a tracked file for its current diff.'));
    if (result.error) return body.append(node('p','chat-note',result.error));
    if (result.partial) body.append(node('p','chat-note','Some files are hidden, conflicted or beyond the review limit.'));
    if (!result.files.length) body.append(node('p','chat-note','No Git changes to display in this folder.'));
    for (const [group,label] of Object.entries({staged:'Staged',unstaged:'Unstaged',untracked:'Untracked · names only'})) {
      const files=result.files.filter(file=>file.group===group);
      if (!files.length) continue;
      body.append(node('h3','git-heading',label+' ('+files.length+')'));
      for (const file of files) body.append(file.id?filePanel(file):node('div','git-name',file.path));
    }
  }
  function renderChanges(turn) {
    const git=node('div','git-review');
    git.append(node('span',null,'Shell edits may be missing. Check current Git changes in this chat’s folder, including unrelated edits and untracked names.'),
      button('Review Git changes',reviewGit));
    body.append(git);
    if (!turn) {
      body.append(node('p','chat-note','This turn isn’t in the recent history. Select another turn or check the terminal.'));
      return;
    }
    const summary=node('div','chat-statistics');
    const files=turn.files;
    summary.append(node('b',null,files.length+' observed file'+(files.length===1?'':'s')));
    if (files.some(f=>f.patches.length)) summary.append(counts(files.reduce((n,f)=>n+f.added,0),files.reduce((n,f)=>n+f.removed,0)));
    if (turn.durationMs!=null) summary.append(node('span',null,duration(turn.durationMs)));
    if (turn.tests!=null) summary.append(node('span',null,turn.tests+' tests reported passed'));
    body.append(summary,node('p','chat-note','Completed patches for this turn. Counts include repeated edits.'));
    if (turn.partial) body.append(node('p','chat-note','Partial history. Some messages or changes were omitted.'));
    for (const file of files) body.append(filePanel(file));
    if (!files.length) body.append(node('div','chat-note','No file edits were recorded in this part of the turn.'));
  }
  function show(view,preserve=false) {
    if (!state) return;
    const wasAtEnd=bottom(),offset=body.scrollTop;
    state.view=view;
    choice.hidden=view!=='changes' || !state.data?.turns.length;
    chat.setAttribute('aria-pressed',String(view==='chat'));
    changes.setAttribute('aria-pressed',String(view!=='chat'));
    if (!state.data) return;
    const {data}=state;
    if (view==='chat') {
      for (const {img} of state.figures.values()) img.remove();
    } else state.figures.clear();
    body.replaceChildren();
    choice.value=String(state.selected);
    if (view==='chat') renderChat(data);
    else if (view==='changes') renderChanges(data.turns[state.selected]);
    body.scrollTop=view==='chat' && (!preserve || wasAtEnd) ? body.scrollHeight : preserve ? offset : 0;
    planRefresh(state);
  }
  function planRefresh(current,ms=6500) {
    clearTimeout(current.timer);
    if (current!==state || current.view!=='chat' || !current.data || document.hidden) return;
    if (ms===6500 && current.data.destination.mode!=='working') return;
    current.timer=setTimeout(()=>load(current),ms);
  }
  async function load(current) {
    if (!current || current.loading || current!==state) return;
    // Refreshing replaces file IDs. Keep the visible figure and its Finder
    // action tied to the snapshot the user opened until they close it.
    if (document.querySelector('.figure-view[open]')) return planRefresh(current,1000);
    current.loading=true;
    refresh.disabled=true;
    clearTimeout(current.timer);
    let result;
    try { result=await api.conversation({id:current.id,turnId:current.turnId}); }
    catch { result={error:'Couldn’t load this chat. Check the original terminal.'}; }
    if (current!==state) return;
    current.loading=false;
    refresh.disabled=false;
    if (result.error) {
      current.data=null;
      body.replaceChildren(node('p','chat-note',result.error));
      context.textContent='Unavailable';
      status.textContent='';
      follow.disabled=true;
      choice.hidden=true;
      return;
    }
    const {destination:d,turns}=result;
    const preserve=!!current.data;
    current.data=result;
    current.selected=result.selected;
    current.partial=null;
    title.textContent=d.label;
    context.textContent=[d.project,d.app,d.ref,d.mode==='working'?'Working':'Idle'].filter(Boolean).join(' · ');
    follow.textContent=d.hasDraft?'Resume draft':'Follow up';
    follow.disabled=d.readOnly;
    status.textContent=d.readOnly?'Review pending requests in the terminal.':'Recent turns · '+turns.length;
    choice.replaceChildren();
    for (let i=turns.length-1;i>=0;i--) {
      const option=node('option',null,turnTitle(turns[i],i));
      option.value=String(i);
      choice.append(option);
    }
    show(current.view,preserve);
  }
  function streamText() {
    if (!state?.partial || !state.data || state.view!=='chat') return;
    const end=bottom();
    let text=body.querySelector('.chat-stream');
    if (!text) {
      const box=node('div','chat-message agent');
      text=node('div','chat-stream');
      box.append(node('b',null,state.data.destination.app+' · Writing'),text);
      body.append(box);
    }
    renderReply(text,state.partial.text);
    if (end) body.scrollTop=body.scrollHeight;
  }
  api.conversationDelta?.(event=>{
    if (!state?.data || event.stream!==state.data.stream) return;
    if (event.refresh) return planRefresh(state,250);
    if (!state.partial || state.partial.item!==event.item) state.partial={item:event.item,text:''};
    if (state.partial.text.length<32768) state.partial.text=(state.partial.text+event.delta).slice(0,32768);
    if (!state.paint) {
      const current=state;
      current.paint=setTimeout(()=>{current.paint=null;if (current===state) streamText();},100);
    }
    planRefresh(state);
  });
  function cleanup() {
    if (!state) return;
    clearTimeout(state.timer);
    clearTimeout(state.paint);
    state=null;
    body.replaceChildren();
    title.textContent=context.textContent='';
    choice.replaceChildren();
    api.closeConversation().catch(()=>{});
  }
  function open(id,view='chat',turnId) {
    if (!id || !api.conversation) return;
    if (document.getElementById('composer').open) {
      composer.report('Finish or save this draft, then open the chat from Sessions.');
      return;
    }
    cleanup();
    state={id,turnId,figures:new Map()};
    title.textContent='Conversation';
    context.textContent='Checking session…';
    body.replaceChildren(node('p','chat-note','Loading recent messages…'));
    status.textContent='';
    follow.disabled=true;
    show(view);
    if (!panel.open) panel.showModal();
    void load(state);
  }
  panel.onclose=()=>{if (!panel.open) cleanup();};
  panel.onkeydown=e=>{if (e.key==='Escape') e.stopPropagation();};
  document.addEventListener('visibilitychange',()=>{if (state) planRefresh(state,250);});
  document.getElementById('composer').addEventListener('close',()=>{if (state) planRefresh(state,250);});
  window.openConversation=open;
})();
