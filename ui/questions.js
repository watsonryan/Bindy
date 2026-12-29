'use strict';

// Bind the picker to this card's draft. Only the answer fields cross IPC.
window.drawQuestions=function drawQuestions({n,host,button,submit,el}) {
  const d=n.action;
  n.drafts??=d.questions.map(q=>({id:q.id,choice:null,text:''}));
  function answers() {
    return n.drafts.map(({id,choice,text,custom},i)=>({
      id,choice:custom?null:choice,text:d.questions[i].textAsAlternative && !custom?'':text
    }));
  }
  const submitBtn=button('replySubmit',n.localTest?'Test reply':d.steer?'Send to active turn':
    d.follow?'Start new turn':'Send reply',()=>submit({answers:answers()}));
  function updateReady() {
    submitBtn.disabled=!!n.sending || !answers().every((a,i)=>a.choice!==null ||
      (!d.questions[i].requiresChoice && a.text.trim()));
  }
  d.questions.forEach((q,i)=>{
    const entry=n.drafts[i];
    const group=el('div','questionGroup');
    group.setAttribute('role','group');
    group.setAttribute('aria-label',q.question);
    host.append(group);
    const hints=[];
    if (d.questions.length>1) hints.push((i+1)+' / '+d.questions.length+'  '+(q.header||''));
    if (q.multiSelect) hints.push('Select one or more');
    if (hints.length) group.append(el('div','qHeader',hints.join(' · ')));
    group.append(el('p','questionText',q.question));
    let custom,area;
    const options=q.options.map((o,j)=>{
      const option=el('button','choiceOption');
      option.type='button';
      const copy=el('span');
      copy.append(el('b',null,o.label));
      if (o.description) copy.append(el('small',null,o.description));
      option.append(el('span',q.multiSelect?'dot multi':'dot'),copy);
      if (j<9) {
        const key=String(j+1);
        option.setAttribute('aria-keyshortcuts',key);
        option.append(el('kbd',null,key));
      }
      option.onclick=()=>{
        if (q.multiSelect) {
          const chosen=new Set(entry.custom?[]:entry.choice);
          if (chosen.has(j)) chosen.delete(j);
          else chosen.add(j);
          entry.choice=chosen.size?[...chosen]:null;
        } else entry.choice=!entry.custom && entry.choice===j?null:j;
        entry.custom=false;
        refresh();
      };
      group.append(option);
      return option;
    });
    function refresh() {
      options.forEach((node,k)=>{
        const picked=q.multiSelect?entry.choice?.includes(k):entry.choice===k;
        node.setAttribute('aria-pressed',String(!entry.custom && !!picked));
      });
      if (custom) {
        area.hidden=!entry.custom;
        custom.setAttribute('aria-expanded',String(!!entry.custom));
        custom.textContent=entry.custom?'Back to choices':'Write my own answer';
      }
      updateReady();
    }
    if (q.allowText!==false) {
      area=el('textarea','answerText');
      area.dataset.question=String(i);
      area.value=entry.text;
      area.maxLength=q.textAsAlternative?2048:8192;
      area.rows=2;
      area.setAttribute('aria-label','Answer '+(i+1));
      area.placeholder=q.requiresChoice?'Add a note to your choice (optional)…':
        q.options.length?'Or write your own answer…':'Write your reply…';
      area.oninput=()=>{ entry.text=area.value; updateReady(); };
      area.onkeydown=e=>{
        if (!d.follow && e.key==='Enter' && !e.shiftKey && !e.isComposing) {
          e.preventDefault();
          if (!submitBtn.disabled && !e.repeat) submitBtn.click();
        }
      };
      if (q.textAsAlternative) {
        custom=el('button','customAnswer');
        custom.type='button';
        custom.onclick=()=>{
          entry.custom=!entry.custom;
          refresh();
          if (entry.custom) area.focus();
        };
        group.append(custom);
      }
      group.append(area);
      if (entry.range) area.setSelectionRange(...entry.range);
    }
    refresh();
  });
};

// Only the focused question receives digits. Never capture typing in a field,
// move the cursor out of a different control, or trigger an approval.
window.questionShortcut=function questionShortcut(e,host) {
  if (e.defaultPrevented || e.isComposing || e.altKey || e.shiftKey || e.ctrlKey || e.metaKey ||
      !/^(?:[1-9]|ArrowUp|ArrowDown)$/.test(e.key)) return;
  const target=e.target;
  if (target!==document && target!==document.body && target.id!=='reviewPosition' &&
      !target.matches?.('.choiceOption')) return;
  const group=target.closest?.('.questionGroup') || host.querySelector('.questionGroup');
  const options=Array.from(group?.querySelectorAll('.choiceOption:enabled')||[]);
  if (!options.length) return;
  const digit=Number(e.key);
  const current=options.indexOf(target);
  const index=digit?digit-1:e.key==='ArrowDown'?(current+1)%options.length:
    current<=0?options.length-1:current-1;
  const option=options[index];
  if (!option) return;
  e.preventDefault();
  option.focus();
  if (digit && !e.repeat) option.click();
};
