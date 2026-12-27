'use strict';

(() => {
  const root = document.documentElement;
  const el = id => document.getElementById(id);
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let animate = true, timer;

  // A short, infrequent blink lets the compositor sleep between gestures.
  // No looping transforms on the idle widget, even when folded.
  function blink() {
    clearTimeout(timer);
    const eyes = el('eyes');
    eyes.classList.remove('blink');
    const still = !animate || reduced.matches || document.hidden;
    root.dataset.still = String(still);
    if (still) return;
    timer = setTimeout(() => {
      if (el('widget').dataset.mood !== 'alert') eyes.classList.add('blink');
      timer = setTimeout(blink, 200);
    }, 8000 + Math.random() * 6000);
  }
  reduced.addEventListener('change', blink);
  document.addEventListener('visibilitychange', blink);

  window.configureAppearance = ({theme='auto', accent='blue', animate:enabled=true} = {}) => {
    root.dataset.theme = theme;
    root.dataset.accent = accent;
    animate = enabled;
    blink();
  };

  if (!window.bindy) {
    const theme = el('demoTheme'), accent = el('demoAccent'), motion = el('demoMotion');
    const refresh = () => {
      motion.setAttribute('aria-pressed', String(animate));
      motion.disabled = reduced.matches;
      motion.title = reduced.matches ? 'Motion is off in system settings' :
        animate ? 'Pause paperclip animation' : 'Animate paperclip';
      window.configureAppearance({theme:theme.value,accent:accent.value,animate});
    };
    motion.onclick = () => { animate = !animate; refresh(); };
    theme.onchange = accent.onchange = refresh;
    reduced.addEventListener('change',refresh);
    refresh();
  }
})();
