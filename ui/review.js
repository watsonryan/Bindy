'use strict';

// Review points to inbox objects, never indexes. Moving through the queue
// is deliberately separate from opening a request or confirming an action.
window.createReviewQueue=function createReviewQueue({items,show,leave,fold,terminal,exit}) {
  const byId=id=>document.getElementById(id);
  const content=document.querySelector('#bubble .contents');
  const node=(tag,text,id)=>{
    const el=document.createElement(tag);
    if (id) el.id=id;
    el.textContent=text;
    return el;
  };
  const button=(id,label,fn)=>{
    const el=node('button',label,id);
    el.type='button';
    el.onclick=fn;
    return el;
  };
  const host=node('section','','reviewQueue');
  host.hidden=true;
  const bar=node('div','','reviewBar');
  const position=node('strong','','reviewPosition');
  position.tabIndex=-1;
  position.setAttribute('role','status');
  const prev=button('reviewPrev','‹',()=>move(-1));
  const next=button('reviewNext','›',()=>move(1));
  prev.setAttribute('aria-label','Previous request (K)');
  next.setAttribute('aria-label','Next request (J)');
  const skip=button('reviewSkip','Skip',skipCurrent);
  bar.append(position,prev,next,skip,button('reviewExit','Esc · Exit',finish));
  const card=node('div','','reviewSummary');
  const help=node('p','','reviewHelp');
  help.setAttribute('role','status');
  host.append(bar,card,help);
  content.prepend(host);

  let active=false, current, expanded=false, queue=[], confirmation, allowing;
  const skipped=new Set();
  const pending=n=>n.kind==='approval'||n.kind==='question'||n.expired;
  function cancelApproval() {
    confirmation?.remove();
    confirmation=null;
    allowing=null;
  }
  function clear() {
    cancelApproval();
    leave();
    expanded=false;
    content.scrollTop=0;
  }
  function stop() {
    if (!active) return;
    active=false;
    clear();
    delete content.dataset.review;
    host.hidden=true;
    card.replaceChildren();
    current=null;
    queue=[];
    skipped.clear();
  }
  function finish() {
    stop();
    fold();
    exit();
  }
  function render(hint='') {
    content.dataset.review=expanded?'detail':'summary';
    card.hidden=expanded;
    skip.hidden=!current;
    prev.disabled=next.disabled=queue.length<2;
    const deferred=skipped.size?' · '+skipped.size+' skipped':'';
    position.textContent=(current?'Review '+(queue.indexOf(current)+1)+' of '+queue.length:'Review')+deferred;
    if (!expanded) {
      card.replaceChildren();
      if (!current) {
        card.append(node('h1',skipped.size?'All remaining requests skipped':'No requests waiting'));
        if (skipped.size) card.append(button('reviewRevisit','Review skipped',()=>{
          skipped.clear(); update();
        }));
      } else {
        const n=current;
        const target=[n.project,n.label,n.threadId?.slice(-8)||n.key?.slice(0,8)].filter(Boolean).join(' · ');
        const draft=n.drafts?.some(d=>d.choice!==null || d.text);
        const status=n.sending?'Sending…':draft?'Draft':!n.ticket?'Terminal only':'';
        card.append(node('small',[n.app,n.expired?'Expired':n.kind==='approval'?'Approval':'Question',status].filter(Boolean).join(' · ')),
          node('h1',target||n.app),node('p',n.action?.questions?.[0]?.question||n.action?.reason||n.action?.title||n.text||''),
          button('reviewOpen','Open request ↵',()=>{ if (current===n) openCard(); }));
      }
    }
    help.textContent=hint || (current ?
      ['J / K move','S skip',current.kind==='question'&&current.ticket?'R reply':'',current.terminal?'T terminal':''].filter(Boolean).join('   ·   ') :
      'Esc returns to your previous app.');
  }
  function update() {
    if (!active) return;
    const index=queue.indexOf(current);
    const pendingItems=items.filter(pending);
    const live=new Set(pendingItems);
    for (const n of skipped) if (!live.has(n)) skipped.delete(n);
    // New requests join the end. Never move a new approval into an open card.
    queue=queue.filter(n=>live.has(n)&&!skipped.has(n));
    for (const n of pendingItems) if (!skipped.has(n)&&!queue.includes(n)) queue.push(n);
    const removed=current&&!live.has(current)?current:null;
    if (current && queue.includes(current)) {
      render();
      return;
    }
    clear();
    current=queue[Math.max(0,index)]||queue[0];
    const uncertain=removed && items.some(n=>n.uncertain && n.key===removed.key && n.app===removed.app &&
      n.time>=removed.time);
    render(uncertain?'Check delivery in the original terminal.':removed && current?.expired?
      'The reply window expired. Continue in the original terminal.':removed?'Request closed.':'');
    position.focus({preventScroll:true});
  }
  function open() {
    if (active) return update();
    active=true;
    host.hidden=false;
    update();
  }
  function move(step) {
    if (!current || queue.length<2) return;
    const index=queue.indexOf(current);
    clear();
    current=queue[(index+step+queue.length)%queue.length];
    render();
    position.focus({preventScroll:true});
  }
  function skipCurrent() {
    if (!current) return;
    skipped.add(current);
    update();
  }
  function openCard() {
    if (!current || expanded || !items.includes(current)) return;
    expanded=true;
    render();
    show(current);
    position.focus({preventScroll:true});
  }
  function confirm(n) {
    if (!active || current!==n || !expanded || !items.includes(n) || n.sending) return false;
    if (allowing===n) return true;
    const grant=byId('approveOnce');
    if (!grant || grant.disabled) return false;
    cancelApproval();
    const panel=confirmation=node('div','','reviewConfirmation');
    const cancel=button('reviewBack','Go back',()=>{
      if (panel!==confirmation) return;
      cancelApproval();
      grant.focus();
    });
    const accept=button('reviewConfirm',n.action.turnScope?'Confirm for turn':'Confirm once',()=>{
      if (!active || panel!==confirmation || current!==n || !items.includes(n) ||
          !grant.isConnected || grant.disabled || n.sending) return;
      cancelApproval();
      allowing=n;
      try { grant.click(); } finally { allowing=null; }
    });
    panel.append(node('strong','Confirm approval for '+(n.label||n.project||n.app)+'?'),cancel,accept);
    grant.closest('.decisionButtons').after(panel);
    cancel.focus();
    panel.scrollIntoView({block:'nearest'});
    return false;
  }
  document.addEventListener('keydown',e=>{
    if (!active || e.isComposing || e.altKey || e.ctrlKey || e.metaKey) return;
    const key=e.key.toLowerCase();
    if (key!=='escape' && (e.target.matches?.('textarea,input,select,[contenteditable]') ||
        (key==='enter' && e.target.closest?.('button,summary')))) return;
    if (!['escape','enter','j','k','s','r','t'].includes(key)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.repeat) return;
    if (key==='escape') return finish();
    if (!current) return;
    if (key==='j'||key==='k') return move(key==='j'?1:-1);
    if (key==='s') return skipCurrent();
    openCard();
    if (key==='t') {
      if (current.terminal) terminal();
      else render('No direct terminal link. Check the original session.');
    }
    if (key==='r') {
      if (current.kind!=='question' || !current.ticket)
        return render(current.ticket?'Review the details and choose a decision.':'Answer in the original terminal.');
      const field=byId('decisionArea').querySelector('.answerText:not(:disabled):not([hidden]),.choiceOption:not(:disabled)');
      field?.focus();
    }
  },true);
  return {get active(){return active;},open,update,stop,confirm};
};
