'use strict';

// A draft stays attached to the verified selection, never a position in the
// dashboard. Session updates can reorder the rows underneath this dialog.
function createComposer(api,notify) {
  const dialog=$('composer'), text=$('composeText'), search=$('destinationSearch');
  const mac=navigator.platform.startsWith('Mac');
  $('sendKey').textContent=mac?'⌘↵':'Ctrl+Enter';
  $('sendMessage').setAttribute('aria-keyshortcuts','Meta+Enter Control+Enter');
  let enabled=false, keepText=false, busy=false, destination, ticket, files=[], choices=[], load=0;
  const hasDraft=()=>!!(files.length || text.value.trim());
  const save=el('button',null,'Save draft');
  save.id='saveDraft';
  save.title='Keep this draft in memory until you close Sessions';
  save.hidden=true;
  $('cancelCompose').after(save);

  function report(error='') {
    $('composeError').textContent=error;
    $('composeError').hidden=!error;
  }
  function failedAttachment(error='') {
    $('attachmentFailure').querySelector('span').textContent=error;
    $('attachmentFailure').hidden=!error;
    $('ignoreFailure').textContent=files.length?'Continue with listed files':'Continue without attachments';
    controls();
  }
  $('ignoreFailure').onclick=()=>failedAttachment();
  function attach(request) {
    return run(request,result=>{
      if (result.canceled) return;
      showFiles(result.files);
      failedAttachment();
    },false,true);
  }
  function controls() {
    // Keep oversized pastes intact so the user can edit before submitting.
    const excess=text.value.length-8192;
    $('textLimit').hidden=excess<=0;
    $('textLimit').textContent=excess>0?'Shorten by '+excess+' or attach a text file.':'';
    text.setAttribute('aria-invalid',String(excess>0));
    const failed=!$('attachmentFailure').hidden;
    $('sendMessage').disabled=busy || failed || !ticket || !hasDraft() || excess>0;
    if (!busy) $('sendLabel').textContent=files.length?'Send · '+files.length+' attachment'+(files.length===1?'':'s'):'Send';
    save.hidden=!destination || !hasDraft() || !!destination.hasDraft;
    save.disabled=busy || failed || excess>0;
    $('keepTextRow').hidden=!keepText || save.hidden || files.length>0 || !$('discardPrompt').hidden;
    $('keepText').disabled=busy;
    save.title=$('keepText').checked && !files.length?'Encrypt the draft on this computer':'Keep this draft in memory until you close Sessions';
    $('attachFiles').disabled=busy || files.length>=5;
    $('recheckDestination').hidden=!destination || !!ticket;
    $('composeActions').hidden=!$('discardPrompt').hidden;
    $('attachHint').hidden=excess>0;
    $('attachHint').textContent=files.length===5?'5 attachments maximum':'Drop files or paste a screenshot';
  }
  async function run(request,done,sending=false,attaching=false) {
    if (busy) return;
    busy=true;
    report();
    dialog.setAttribute('aria-busy','true');
    dialog.querySelectorAll('button').forEach(b=>b.disabled=true);
    text.readOnly=true;
    if (sending) $('sendLabel').textContent='Sending…';
    controls();
    try {
      const result=await request();
      if (result.error) {
        if (attaching) return failedAttachment(result.error);
        if (result.stale || result.uncertain) ticket=null;
        report(result.error);
      } else done(result);
    } catch {
      if (attaching) return failedAttachment('Attachment failed. Try again.');
      if (sending) ticket=null;
      report(sending?'Delivery uncertain. Check the terminal before sending again.':
        'Couldn’t complete that action. Try again.');
    } finally {
      busy=false;
      text.readOnly=false;
      $('sendLabel').textContent='Send';
      dialog.removeAttribute('aria-busy');
      dialog.querySelectorAll('button').forEach(b=>b.disabled=false);
      controls();
    }
  }
  function description(d,choice=false) {
    const block=el('div','recipient');
    const name=el('strong',null,d.project||d.app);
    const label=el('span','sessionTitle',d.label||'Untitled session');
    name.title=name.textContent;
    label.title=label.textContent;
    const line=el('div','sessionLine');
    if (choice && d.project) line.append(el('span','recipientNote',d.app));
    line.append(label,el('span','sessionRef',d.ref));
    if (choice && d.recent) line.append(el('span','recipientNote','Last used'));
    if (choice && d.hasDraft) line.append(el('span','recipientNote','Draft'));
    block.append(name,line);
    const working=d.mode==='working';
    return [block,el('span','badge '+(working?'working':'done'),working?'Working':'Idle')];
  }
  async function select(id) {
    ++load;
    ticket=null;
    await run(()=>api.prepare(id,!hasDraft()),result=>{
      if (destination?.identity!==result.destination.identity) $('keepText').checked=false;
      destination=result.destination;
      $('composeApp').textContent=destination.app;
      ticket=result.ticket;
      if (result.restored) {
        $('keepText').checked=!!result.restored.persistent;
        text.value=result.restored.text;
        showFiles(result.restored.files);
      }
      $('destination').replaceChildren(...description(destination));
      $('deliveryHint').textContent=(destination.mode==='working'?
        'Adds to the active turn.':'Starts a new turn.')+' This session keeps its current permissions.'+
        (result.restored?' Draft restored.':destination.hasDraft?' Your saved draft stays separate.':'');
      $('chooser').hidden=true;
      $('selectedDestination').hidden=false;
      text.focus();
    });
    if (dialog.open && !destination && !choices.length) choose();
  }
  function renderChoices() {
    const host=$('destinations');
    host.replaceChildren();
    const term=search.value.trim().toLowerCase();
    for (const d of choices) {
      if (![d.app,d.label,d.project,d.ref].join(' ').toLowerCase().includes(term)) continue;
      const button=el('button','destinationChoice');
      button.dataset.destination=d.id;
      button.disabled=busy;
      button.append(...description(d,true));
      button.onclick=()=>select(d.id);
      host.append(button);
    }
    if (!host.childElementCount) {
      host.append(el('p','chooseHint',choices.length?'No matching sessions.':
        'No sessions available for direct messages. Open a supported chat, then refresh.'));
    }
  }
  async function choose() {
    const token=++load;
    destination=null;
    $('composeApp').textContent='';
    ticket=null;
    choices=[];
    $('selectedDestination').hidden=true;
    $('chooser').hidden=false;
    $('destinations').replaceChildren(el('p','chooseHint','Finding open sessions…'));
    controls();
    search.focus();
    try {
      const result=await api.destinations();
      if (token!==load) return;
      if (result.error) {
        $('destinations').replaceChildren(el('p','chooseHint',result.error));
        return;
      }
      choices=result.destinations;
      renderChoices();
    } catch {
      if (token===load) $('destinations').replaceChildren(
        el('p','chooseHint','Couldn’t load sessions. Check the shared app server and refresh.'));
    }
  }
  function showFiles(next) {
    files=next;
    const host=$('attachments');
    host.replaceChildren();
    for (const file of files) {
      const row=el('li','attachment');
      if (file.kind==='image' && file.preview) {
        const preview=el('img');
        preview.alt='';
        preview.src=file.preview;
        const mark=el('button','editImage');
        mark.dataset.markup=file.id;
        mark.setAttribute('aria-label','Mark up '+file.name);
        mark.title='Add arrows, rectangles, labels and redactions';
        mark.append(preview,el('span',null,'Mark up'));
        mark.onclick=()=>openMarkup(file,async png=>{
          const result=await api.markup({id:file.id,png});
          if (!result.error) showFiles(result.files);
          return result;
        });
        row.append(mark);
      }
      const item=el('div');
      const name=el('b',null,file.name);
      name.title=file.name;
      const size=file.size<1048576?Math.ceil(file.size/1024)+' KB':(file.size/1048576).toFixed(1)+' MB';
      const kind={image:'Image',text:'Text contents',path:'Local path only'}[file.kind];
      item.append(name,el('small',file.kind,kind+' · '+size));
      const remove=el('button',null,'×');
      remove.setAttribute('aria-label','Remove '+file.name);
      remove.dataset.remove=file.id;
      remove.onclick=()=>run(()=>api.remove(file.id),result=>{showFiles(result.files);text.focus();});
      row.append(item,remove);
      host.append(row);
    }
    controls();
  }
  function confirmDiscard(show) {
    $('discardPrompt').hidden=!show;
    dialog.querySelector('.composeBody').inert=show;
    controls();
    if (show) $('keepEditing').focus();
  }
  function open(id,initial='') {
    if (dialog.open) {
      if (id || initial) requested({id,text:initial});
      return;
    }
    notify('');
    report();
    text.value=initial;
    search.value='';
    controls();
    $('selectedDestination').hidden=true;
    $('chooser').hidden=false;
    $('destinations').replaceChildren(el('p','chooseHint','Checking session…'));
    dialog.showModal();
    if (id) select(id);
    else choose();
  }
  function close() {
    ++load;
    dialog.close();
    destination=ticket=null;
    $('composeApp').textContent='';
    choices=[];
    text.value='';
    $('keepText').checked=false;
    showFiles([]);
    failedAttachment();
    confirmDiscard(false);
    $('destination').replaceChildren();
    $('destinations').replaceChildren();
  }
  function requested(result) {
    // Another completion can arrive while the user is editing. Preserve the
    // current destination and draft until they deliberately choose Change.
    const editing=dialog.open;
    if (result?.files) showFiles(result.files);
    if (!editing) open(result?.id,result?.text);
    else if (result?.text) {
      if (busy || hasDraft()) {
        report('Your draft is unchanged. Save or discard it, then try the selection again.');
        return;
      }
      text.value=result.text;
      controls();
    }
    confirmDiscard(false);
    if (result?.error && result.textOnly) report(result.error);
    else if (result?.error) failedAttachment(result.error);
    else if (result?.added) failedAttachment();
    else if (editing && !busy && result?.id && result.id!==destination?.id) {
      if (!hasDraft() || result.text) return select(result.id);
      // An earlier selection must not stay armed after a different chat's
      // completion was clicked. Keep everything and require a fresh choice.
      ticket=null;
      controls();
      report('You opened another session. Choose Change to switch, or recheck this session to keep your draft here.');
    }
  }
  function send() {
    if ($('sendMessage').disabled || !$('discardPrompt').hidden) return;
    const payload={ticket,text:text.value.trim(),ids:files.map(f=>f.id)};
    run(()=>api.send(payload),result=>{
      if (!result.ok) {
        ticket=null;
        return report('Delivery uncertain. Check the terminal before sending again.');
      }
      const {app,project,label,ref}=destination;
      const ack=result.receipt;
      if (!ack || ack.ref!==ref || ack.images+ack.texts+ack.paths!==payload.ids.length) {
        ticket=null;
        return report('Attachment count or destination could not be confirmed. Check the terminal before resending.');
      }
      const counts=[[ack.images,'image'],[ack.texts,'text file'],[ack.paths,'path reference']]
        .filter(([n])=>n).map(([n,kind])=>n+' '+kind+(n===1?'':'s'));
      close();
      notify('Sent to '+[project,label,ref].filter(Boolean).join(' · ')+
        (counts.length?' — '+app+' accepted '+counts.join(', '):' · Text only')+
        (result.warning?' · '+result.warning:''),!result.warning);
    },true);
  }
  function addFiles(list) {
    if (!enabled || !list.length || $('markup')?.open) return;
    open();
    if (busy) return failedAttachment('Another action is in progress. Try attaching again when it finishes.');
    confirmDiscard(false);
    attach(()=>api.drop(Array.from(list)));
  }
  $('compose').onclick=()=>open();
  $('changeDestination').onclick=()=>{ search.value=''; report(); choose(); };
  $('refreshDestinations').onclick=choose;
  $('recheckDestination').onclick=()=>select(destination.id);
  $('attachFiles').onclick=()=>attach(()=>api.pick());
  $('sendMessage').onclick=send;
  $('keepText').onchange=controls;
  save.onclick=()=>run(()=>api.saveDraft({
    identity:destination.identity,text:text.value,ids:files.map(file=>file.id),
    keep:!$('keepTextRow').hidden && $('keepText').checked
  }),result=>{
    close();
    notify(result.persistent?'Draft encrypted and saved for this chat.':'Draft saved for this session until you close Sessions.',true);
  });
  $('clearSaved').onclick=async()=>{
    const result=await api.clearSaved();
    if (!result.canceled) notify(result.error||'Saved text drafts cleared.',!!result.ok);
  };
  $('discardDraft').onclick=()=>run(()=>api.discard(),close);
  $('cancelCompose').onclick=()=>hasDraft()?confirmDiscard(true):$('discardDraft').click();
  $('keepEditing').onclick=()=>{ confirmDiscard(false); text.focus(); };
  text.oninput=controls;
  search.oninput=renderChoices;
  search.onkeydown=e=>{
    if (e.key==='ArrowDown' || (e.key==='Enter' && !e.isComposing)) {
      e.preventDefault();
      const first=$('destinations').querySelector('button');
      if (first) {
        if (e.key==='ArrowDown') first.focus();
        else first.click();
      }
    }
  };
  $('destinations').onkeydown=e=>{
    if (e.key==='ArrowDown' || e.key==='ArrowUp') {
      e.preventDefault();
      if (e.key==='ArrowDown') e.target.nextElementSibling?.focus();
      else (e.target.previousElementSibling || search).focus();
    }
  };
  dialog.oncancel=e=>{
    e.preventDefault();
    if (busy) return;
    if (!$('discardPrompt').hidden) $('keepEditing').click();
    else if (hasDraft()) confirmDiscard(true);
    else $('cancelCompose').click();
  };
  dialog.onkeydown=e=>{
    if (e.key==='Enter' && (e.metaKey || e.ctrlKey) && !e.isComposing) {
      e.preventDefault();
      if (!e.repeat) send();
    }
  };
  document.addEventListener('paste',e=>{
    if (!enabled || !e.clipboardData?.files.length) return;
    e.preventDefault();
    addFiles(e.clipboardData.files);
  });
  const overlay=$('dropOverlay');
  document.addEventListener('dragover',e=>{
    e.preventDefault();
    if (!enabled || $('markup')?.open || !e.dataTransfer.types.includes('Files')) return;
    e.dataTransfer.dropEffect='copy';
    if (overlay.hidden) {
      (dialog.open?dialog:document.body).append(overlay);
      overlay.hidden=false;
    }
  });
  document.addEventListener('dragleave',e=>{ if (!e.relatedTarget) overlay.hidden=true; });
  document.addEventListener('drop',e=>{
    e.preventDefault();
    overlay.hidden=true;
    addFiles(e.dataTransfer.files);
  });
  api.composeRequested?.(requested);
  return {open,report,update(data) {
    enabled=!!data.canCompose;
    keepText=enabled && !!data.keepText;
    $('clearSaved').hidden=!data.savedCount;
    $('compose').hidden=!enabled;
    if (enabled && data.composeRequest) requested(data.composeRequest);
  }};
}
