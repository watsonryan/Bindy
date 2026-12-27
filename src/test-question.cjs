'use strict';
const { randomUUID } = require('node:crypto');

// Real provider tickets are UUIDs. Keep this non-hex prefix reserved even after
// expiry so a stale renderer reply can never fall through to an agent.
const hasTest = ticket => typeof ticket==='string' && ticket.startsWith('test');

function createTestQuestion(emit,changed) {
  let current, timer, state=emit?'ready':'unavailable';
  function update(value) {
    state=value;
    changed(value);
  }
  function close(sent) {
    clearTimeout(timer);
    const ticket=current?.ticket;
    current=null;
    if (!ticket) return;
    try {
      emit({kind:'closed',provider:'api',localTest:true,ticket,time:Date.now(),sent,
        reason:sent?'Your test answer stayed in Bindy.':'Test question expired.'});
      update(sent?'answered':'expired');
    } catch { update('failed'); }
  }
  function start() {
    if (!emit) throw Error('Test questions are unavailable in this mode.');
    if (current) throw Error('A test question is already in the inbox.');
    const time=Date.now(), expires=time+120000;
    const ticket='test'+randomUUID().slice(4);
    const question='Which color should Bindy’s glasses be?';
    current={ticket,expires};
    timer=setTimeout(()=>close(false),expires-time);
    timer.unref?.();
    update('pending');
    try {
      emit({kind:'question',provider:'api',app:'Bindy test',localTest:true,time,expires,ticket,
        text:question,action:{kind:'question',questions:[{id:'glasses',question,
          options:[{label:'Blue'},{label:'Purple'}],allowText:true,requiresChoice:false}]}});
    } catch {
      clearTimeout(timer);
      current=null;
      update('failed');
      throw Error('Could not open the test question. Try again.');
    }
  }
  function submitTest(ticket,input) {
    if (current && Date.now()>=current.expires) close(false);
    if (!current || current.ticket!==ticket)
      return {ok:false,error:'Test closed. Start another in Notifications.'};
    const a=Array.isArray(input?.answers) && input.answers.length===1 && input.answers[0];
    if (!a || input.decision!==undefined || a.id!=='glasses' || ![0,1,null].includes(a.choice) ||
        typeof a.text!=='string' || a.text.length>8192 || (a.choice===null && !a.text.trim()))
      return {ok:false,error:'Choose a color or type an answer.'};
    // Never copy an answer into history, the receipt or the settings window.
    close(true);
    return {ok:true};
  }
  return {start,hasTest,submitTest,state:()=>state,dispose(){ clearTimeout(timer); current=null; }};
}

module.exports={createTestQuestion};
