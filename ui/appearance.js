'use strict';

(() => {
  const root = document.documentElement;
  const el = id => document.getElementById(id);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let animate = true, paused=false, timer, frame, previewName;
  const buddy=el('buddy'), widget=el('widget'), iris=el('iris');
  function center() {
    if (frame) cancelAnimationFrame(frame);
    frame=null;
    iris?.removeAttribute('transform');
  }
  function draw(name,line,duration) {
    center();
    if (name) {
      el('eyes').classList.remove('blink');
      // A second explicit preview of the same gesture should replay.
      void buddy.offsetWidth;
      buddy.style.setProperty('--gesture-time',duration+'ms');
      buddy.dataset.gesture=name;
    } else delete buddy.dataset.gesture;
    el('quip').textContent=line;
    el('quip').hidden=!line;
  }
  const personality=window.bindyPersonality=window.createPersonality?.({draw});

  // Pointer events never leave the widget. No polling or global mouse access.
  widget.addEventListener?.('pointermove',event=>{
    if (event.pointerType==='touch' || event.buttons || !personality?.canLook()) return;
    if (frame) cancelAnimationFrame(frame);
    frame=requestAnimationFrame(()=>{
      frame=null;
      if (!personality.canLook()) return;
      const rect=buddy.getBoundingClientRect();
      const x=event.clientX-(rect.left+rect.width/2), y=event.clientY-(rect.top+rect.height*.39);
      const scale=4/Math.max(40,Math.hypot(x,y));
      iris.setAttribute('transform','translate('+(x*scale).toFixed(1)+' '+(y*scale*.8).toFixed(1)+')');
    });
  });
  widget.addEventListener?.('pointerleave',center);
  for (const event of ['keydown','pointerdown','input']) {
    widget.addEventListener?.(event,()=>{center();personality.interact();},true);
  }

  // A short, infrequent blink lets the compositor sleep between gestures.
  // No looping transforms on the idle widget, even when folded.
  function blink() {
    clearTimeout(timer);
    const eyes = el('eyes');
    eyes.classList.remove('blink');
    const still = !animate || paused || reduced.matches || document.hidden;
    root.dataset.still = String(still);
    if (still) return;
    timer = setTimeout(() => {
      if (!personality?.active()) eyes.classList.add('blink');
      timer = setTimeout(blink, 200);
    }, 8000 + Math.random() * 6000);
  }
  function sync() {
    center();
    blink();
    personality?.configure({mode:root.dataset.personality,enabled:animate && !reduced.matches,
      visible:!document.hidden,paused});
    if (!document.hidden && previewName) {
      const {name,at}=previewName;
      previewName=null;
      if (Date.now()-at<2000) preview(name);
    }
  }
  function preview(name) {
    if (!animate || paused || reduced.matches) return;
    if (document.hidden) { previewName={name,at:Date.now()}; return; }
    if (root.dataset.personality==='professional') {
      clearTimeout(timer);
      el('eyes').classList.add('blink');
      timer=setTimeout(blink,200);
    } else personality.preview(name);
  }
  reduced.addEventListener('change',sync);
  document.addEventListener('visibilitychange',sync);
  window.bindy?.previewPersonality?.(preview);
  window.configureActivity=activity=>{
    if (!activity) return;
    if (paused!==activity.paused) {
      paused=activity.paused;
      previewName=null;
      sync();
    }
    personality?.working(activity.working);
  };

  window.configureAppearance = ({theme='auto', accent='blue', animate:enabled=true, personality:mode='friendly'} = {}) => {
    root.dataset.theme = theme;
    root.dataset.accent = accent;
    root.dataset.personality=mode;
    animate = enabled;
    previewName=null;
    sync();
  };

  if (!window.bindy) {
    const theme = el('demoTheme'), accent = el('demoAccent'), motion = el('demoMotion');
    const mode=el('demoPersonality'), play=el('demoPlay'), gesture=el('demoGesture');
    const refresh = () => {
      motion.setAttribute('aria-pressed', String(animate));
      motion.disabled = reduced.matches;
      motion.title = reduced.matches ? 'Motion is off in system settings' :
        animate ? 'Pause paperclip animation' : 'Animate paperclip';
      play.disabled=!animate || reduced.matches;
      gesture.disabled=play.disabled || mode.value==='professional';
      window.configureAppearance({theme:theme.value,accent:accent.value,animate,personality:mode.value});
    };
    motion.onclick = () => { animate = !animate; refresh(); };
    play.onclick=()=>preview(gesture.value);
    theme.onchange = accent.onchange = mode.onchange = refresh;
    reduced.addEventListener('change',refresh);
    refresh();
  }
})();
