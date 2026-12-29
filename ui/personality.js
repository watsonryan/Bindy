'use strict';

// A local clock, a few counters and canned lines. Never put terminal output
// into a quip, treat it as markup or send it to another provider.
const minute=60000;
const gestures=['curious','proud','inspect','wink','adjust','sleep','suspicious','unwind','clean','peek','dance','slip',
  'watch','tap','scramble','sweat','lean','night'];
function gestureDuration(name) {
  return ({curious:1950,proud:1850,inspect:2200,wink:1150,slip:2300,sleep:5800,unwind:5800})[name] || 4000;
}
function late(time) {
  const hour=new Date(time).getHours();
  return hour>=22 || hour<5;
}
function chooseIdle(mode,last,time,roll) {
  if (mode==='professional') return '';
  const rare=mode==='chaotic'?8:3;
  const choices=[['night',late(time)?18:0],['wink',24],['adjust',22],['suspicious',20],['clean',18],
    ['peek',12],['sleep',rare+2],['unwind',rare]].filter(([n,w])=>n!==last && w);
  let value=roll*choices.reduce((sum,[,weight])=>sum+weight,0);
  for (const [name,weight] of choices) if ((value-=weight)<0) return name;
  return choices.at(-1)[0];
}
function chooseReaction(event,time) {
  if (event.silenced || event.receipt || event.uncertain || event.kind==='closed') return '';
  if (event.kind==='question' || event.kind==='approval') {
    if (event.count>1) return 'scramble';
    return event.kind==='approval'?'inspect':'curious';
  }
  if (event.kind!=='done') return '';
  if (event.failed) return 'slip';
  const text=event.text?.trim().replace(/^\*\*([^*]+)\*\*/, '$1')
    .replace(/\b(?:0|no|zero) (?:failed|failures?|errors?)\b/gi,'') || '';
  // A positive test count can be followed by failures in the same report.
  if (/^(?:if|when|unless|once|after|only)\b/i.test(text)) return 'adjust';
  if (/^(?:the )?(?:build|compilation|tests?) failed\b/i.test(text) ||
      /\b(?:not all (?:\d+ )?tests? pass(?:ed)?|[1-9]\d* (?:tests? )?(?:failed|failures?|errors?))\b/i.test(text)) return 'slip';
  if (/\b(?:failed|failures?|errors?|except|not all|failing)\b/i.test(text)) return 'adjust';
  if (/^all (?:\d+ )?tests? (?:passed|pass)\b/i.test(text) || event.stats?.tests>0) return 'dance';
  if (event.durationMs>=10*minute) return 'sweat';
  return late(time)?'night':'proud';
}
function asideFor(name,event,time,roll) {
  const pick=lines=>lines[Math.floor(roll*lines.length)];
  const count=event.count;
  switch(name) {
    case 'scramble':
      if (event.kind==='approval') return '';
      return (count===3?'Three':count===2?'Two':count)+' agents need you. Apparently you’re management now.';
    case 'night': {
      const date=new Date(time);
      const clock=(date.getHours()%12||12)+':'+String(date.getMinutes()).padStart(2,'0')+(date.getHours()<12?' AM':' PM');
      return 'It’s '+clock+'. I’m technically a paperclip and even I’m tired.';
    }
    case 'sweat':
      return event.durationMs>=minute ?
        'That was a surprisingly productive '+Math.floor(event.durationMs/minute)+' minutes.' :
        'I think I pulled a wire.';
    case 'dance':
      return pick(['I’ve been practicing this dance.','My little wire heart is racing.','I’d clap if I could.']);
    case 'proud':
      return event.kind==='done'?pick(['Good news. The computer has finished thinking.',
        'I supervised the entire thing.','That’s one for the scrapbook.']):'';
    default: return '';
  }
}

function createPersonality({draw,now=Date.now,random=Math.random,schedule=setTimeout,cancel=clearTimeout}) {
  const state={mode:'friendly',visible:false,enabled:true,paused:false};
  let folded=false, active='', lastIdle='', lastLine=-Infinity, pending;
  let endTimer, idleTimer, leanTimer, watchTimer;
  let work=[], quickStart, watched=new Set();
  const allowed=()=>state.enabled && !state.paused && state.mode!=='professional';
  const ready=()=>allowed() && state.visible;
  const chaotic=()=>state.mode==='chaotic';

  function clearGesture() {
    cancel(endTimer);
    if (active) draw('','');
    active='';
  }
  function interact() {
    cancel(leanTimer);
    pending=null;
  }
  function stop() {
    interact();
    cancel(watchTimer);
    cancelIdle();
    clearGesture();
  }
  function cancelIdle() {
    cancel(idleTimer);
    idleTimer=null;
  }
  function idle() {
    if (!folded || !ready() || active || work.length || quickStart!=null) return cancelIdle();
    // Session refreshes can report the same activity for minutes at a time.
    if (idleTimer!=null) return;
    idleTimer=schedule(()=>{
      idleTimer=null;
      lastIdle=chooseIdle(state.mode,lastIdle,now(),random());
      play(lastIdle);
    },chaotic()?16000+random()*26000:55000+random()*85000);
  }
  // One deadline for the earliest working session, never a repeating poll.
  function watch() {
    cancel(watchTimer);
    const starts=[...work];
    if (quickStart!=null) starts.push(quickStart);
    watched=new Set([...watched].filter(start=>starts.includes(start)));
    if (!ready()) return;
    const targets=starts.filter(start=>!watched.has(start) && (folded || start===quickStart));
    if (!targets.length) return;
    watchTimer=schedule(()=>{
      for (const start of targets) if (start+10*minute<=now()) watched.add(start);
      if (!active) play('watch');
      watch();
    },Math.max(0,Math.min(...targets)+10*minute-now()));
  }
  function play(name,line='') {
    if (!ready() || !gestures.includes(name)) return false;
    clearGesture();
    cancelIdle();
    active=name;
    const duration=gestureDuration(name);
    draw(name,line,duration);
    endTimer=schedule(()=>{clearGesture();idle();},duration+200);
    return true;
  }
  function configure(next) {
    const previous=state.mode;
    Object.assign(state,next);
    if (!ready() || previous!==state.mode) stop();
    if (!ready()) return;
    if (pending) {
      const {event,at}=pending;
      pending=null;
      if (now()-at<3000) react(event);
    }
    idle(); watch();
  }
  function fold(value) {
    folded=value;
    stop(); idle(); watch();
  }
  function working(starts) {
    work=starts.filter(Number.isFinite);
    watch(); idle();
  }
  function quick(start) {
    quickStart=start;
    watch(); idle();
  }
  function react(event) {
    if (!allowed()) return;
    const time=now();
    const name=chooseReaction(event,time);
    if (!name) return;
    if (!state.visible) {
      // A cold alert reaches the renderer just before the window is shown.
      pending={event,at:time};
      return;
    }
    interact();
    let line='';
    if (time-lastLine>=(chaotic()?20000:3*minute) && random()<(chaotic() ? .8 : .23)) {
      line=asideFor(name,event,time,random());
      if (line) lastLine=time;
    }
    play(name,line);
    if (event.kind==='question'||event.kind==='approval') {
      leanTimer=schedule(()=>{if (!folded) play('lean');},chaotic()?22000:45000);
    }
  }
  function preview(name) {
    if (!ready() || !gestures.includes(name)) return false;
    interact();
    const sample=asideFor(name,{kind:'done',count:3,durationMs:47*minute},now(),0);
    return play(name,sample?'Preview · '+sample:'');
  }
  function completionMood(event) {
    const reaction=chooseReaction(event,now());
    return reaction==='slip'?'alert':reaction==='adjust'?'idle':'done';
  }
  return {configure,working,quick,react,preview,fold,interact,stop,completionMood,
    canLook:()=>ready() && !active,active:()=>active};
}
if (typeof module!=='undefined') module.exports={createPersonality,chooseIdle,chooseReaction,asideFor,gestures,gestureDuration};
