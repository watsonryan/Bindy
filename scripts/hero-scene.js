// Runs inside the offline demo. Time is frame-based for reproducible captures.
(() => {
  const byId = id => document.getElementById(id);
  const clip = byId('widget'), bubble = byId('bubble');
  const note = 'Use 5-second intervals.';

  const question = 'Which step size should I use?';
  const template = document.createElement('template');
  template.innerHTML = `
    <svg id="wall" viewBox="0 0 1000 664" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <linearGradient id="sky" x1=".1" y1=".95" x2=".85" y2=".2">
          <stop stop-color="#97def3"/><stop offset=".55" stop-color="#9badff"/><stop offset="1" stop-color="#d4c4ff"/>
        </linearGradient>
        <linearGradient id="violet" x1=".6" y1=".8" x2=".8" y2=".1">
          <stop stop-color="#5778ec"/><stop offset="1" stop-color="#977cfa"/>
        </linearGradient>
        <linearGradient id="peach" x1=".1" y1=".1" x2=".9" y2=".8">
          <stop stop-color="#ffd7b8"/><stop offset="1" stop-color="#ff9da3"/>
        </linearGradient>
        <path id="star" d="M0 -10Q1 -1 10 0Q1 1 0 10Q-1 1 -10 0Q-1 -1 0 -10" />
      </defs>
      <rect width="1000" height="664" fill="url(#sky)"/>
      <path d="M560 664 Q816 626 794 405T1000 166V664Z" fill="url(#peach)"/>
      <path d="M-100 12Q175 92 344 -3T627 -28L503 -160H-100" fill="#e3f7ff" opacity=".56"/>
      <path d="M-117 614Q82 454 303 567T806 558T1119 432L1135 750L-154 745Z" fill="url(#violet)"/>
      <path d="M228 709Q451 565 685 621T1061 485L1066 709Z" fill="#6b99ff"/>
      <path d="M-20 644Q217 505 499 593T1053 397" stroke="#e8f6ff" stroke-width="1.4" fill="none" opacity=".55"/>
      <circle cx="909" cy="136" r="78" fill="#ffe4af"/>
      <g fill="none" stroke="#fff8e2" transform="rotate(-27 904 137)">
        <ellipse cx="904" cy="137" rx="145" ry="27" stroke-width="2.6"/>
        <ellipse cx="904" cy="137" rx="156" ry="34" stroke-width="1.1"/>
      </g>
      <path d="M839 170A78 78 0 0 1 979 102Q906 148 839 170Z" fill="#ffe4af"/>
      <g fill="#fffbe6"><use href="#star" x="822" y="67"/><use href="#star" x="959" y="292"/>
        <use href="#star" x="147" y="617"/><use href="#star" x="537" y="37"/>
        <circle cx="808" cy="325" r="2.5"/><circle cx="894" cy="255" r="2.5"/>
        <circle cx="92" cy="40" r="3"/><circle cx="792" cy="124" r="2.3"/>
        <circle cx="829" cy="50" r="2"/><circle cx="934" cy="318" r="2"/>
      </g>
    </svg>
    <div id="shell">
      <div id="titlebar"><div id="lights"><i></i><i></i><i></i></div>orbit-fit&nbsp; — &nbsp;codex</div>
      <div id="cmd">
        <svg viewBox="0 0 24 24" fill="none" stroke="#85dcf5" stroke-width="1.7"><path d="M2 6Q2 4 4 4H9L12 7H20Q22 7 22 9V18Q22 20 20 20H4Q2 20 2 18Z"/></svg>
        <strong>~/orbit-fit</strong><span>main</span>❯ codex
      </div>
      <div id="query"><b>›</b> Add a regression test for orbit replay.</div>
      <div id="runView">
        <section><span class="lead ok">✓</span><span>Read <span class="marker">src/replay.py</span></span></section>
        <section><span class="lead ok">✓</span><span>Read <span class="marker">tests/orbit.py</span></span></section>
        <section id="asking"><b class="lead">?</b><strong>Which step size should I use?</strong></section>
        <div id="answers">
          <div class="line"><span class="marker">1.</span> Fixed steps</div>
          <div class="line"><span class="marker">2.</span> Adaptive steps</div>
        </div>
        <div id="received" class="line answer"></div>
        <div id="results">
          <section id="added"><span class="lead ok">✓</span><span>Added <span class="marker">tests/test_replay.py</span></span></section>
          <div id="tests" class="line show">❯ pytest -q</div>
          <div id="passed" class="line ok">42 passed in 0.63s</div>
        </div>
        <div id="working" class="line"></div>
      </div>
      <div id="footer"><span class="statusdot"></span>Codex<span class="slash">/</span>Orbit replay<span class="slash">·</span>9b2f8</div>
    </div>
    <svg id="pointer" viewBox="0 0 27 34"><path d="M3 2V26L9.8 20.4L15 31.2L20.5 28.8L15.6 18.4H25Z" fill="#111421" stroke="white" stroke-linejoin="round" stroke-width="2.2"/></svg>
    <div id="ripple"></div><div id="caret"></div>`;
  document.body.prepend(template.content);
  demos.B.pending = null;
  const card = demos.A.pending;
  card.action.questions[0].question = question;
  card.action.questions[0].requiresChoice = true;
  card.action.questions[0].options[1].description = 'Adjust to a target error tolerance.';
  showExample('A');
  byId('settings').hidden = false;
  byId('connection').hidden = false;
  byId('connection').dataset.state = 'interactive';
  byId('connection').textContent = 'Interactive';
  const option = document.querySelector('.choiceOption');
  const area = document.querySelector('.answerText');
  const button = byId('replySubmit');
  const pos = (el,x,y) => {
    const r = el.getBoundingClientRect();
    return [Math.round(r.x + r.width*x),Math.round(r.y + r.height*y)];
  };
  const points = [
    [0,460,347], [62,460,347], [78,...pos(option,.39,.55)],
    [87,...pos(option,.39,.55)], [100,...pos(area,.18,.4)],
    [108,...pos(area,.18,.4)], [115,...pos(area,.81,.65)],
    [138,...pos(area,.81,.65)], [151,...pos(button,.6,.5)],
    [163,...pos(button,.6,.5)], [180,732,524]
  ];
  const clamp = x => Math.min(1,Math.max(0,x));
  const ease = x => x*x*(3-2*x);
  function cursor(i) {
    let [start,x,y] = points[0];
    for (const [end,a,b] of points.slice(1)) {
      if (i <= end) {
        const t = ease((i-start)/(end-start));
        return [Math.round(x+(a-x)*t), Math.round(y+(b-y)*t + (a-x)*.08*Math.sin(Math.PI*t))];
      }
      [start,x,y] = [end,a,b];
    }
    return [x,y];
  }
  const reveal = (id,visible) => { byId(id).hidden = !visible; };
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = getComputedStyle(area).font;
  const anchor = pos(area,0,0);
  let chosen=false,sent=false;
  window.heroFrame = async i => {
    const waiting = i>=25 && i<158;
    const working = i>=158 && i<205;
    const complete = i>=205 && i<237;

    const visible = i>=33 && i<188;
    const opening = clamp((i-33)/9);
    const exit = clamp((i-182)/6);
    const scale = (1 + 2.25*(opening-1)**3 + 1.25*(opening-1)**2) * (1-.64*exit*exit);
    bubble.style.transform = 'scale('+scale+')';
    bubble.style.opacity = visible ? Math.min(1,opening*2,1-exit*exit) : 0;
    clip.dataset.mood = i>=29 && waiting ? 'alert' : complete || (working && visible) ? 'done' : 'idle';
    const hop = (at,n) => Math.sin(Math.PI * clamp((i-at)/n));
    const jump = hop(27,11) + hop(157,10) + hop(205,10);
    byId('body').style.transform = 'translateY('+Math.round(-15*jump - 2*Math.sin(i*Math.PI/25))+'px) rotate('+Math.round(-6*jump)+'deg)';
    byId('eyes').style.transform = 'scaleY(' + (1-.92*(hop(12,4)+hop(94,4)+hop(192,4)+hop(228,4))) + ')';
    byId('yay').style.transform = 'scale(' + (1 + jump*.16) + ')';
    // Use the real preview's choice, textarea, submit and delivery handlers.
    option.classList.toggle('over', i>75 && i<83);
    if (i>=82 && !chosen) { chosen = true; option.click(); }
    if (i>=101 && !sent) {
      area.value = note.slice(0,Math.floor(clamp((i-103)/32)*note.length));
      area.dispatchEvent(new Event('input'));
    }
    area.classList.toggle('focused',i>=101 && i<155);
    button.classList.toggle('pressed', i>=155 && i<158);
    if (i>=158 && !sent) {
      sent=true;
      if (button.disabled) throw Error('The scripted answer did not enable Send.');
      button.click();
      if (demos.A.pending) throw Error('The local demo did not accept the reply.');
      byId('received').textContent = demos.A.lines[2][1];
      byId('noticeText').textContent = demos.A.lines[2][1];
      byId('noticeType').textContent = 'Request update';
      byId('route').textContent = 'Check the original terminal for the outcome.';
    }
    reveal('caret',i>=101 && i<155 && (i<137 || i%14<8));
    byId('caret').style.left = (anchor[0]+12+ctx.measureText(area.value).width)+'px';
    byId('caret').style.top = (anchor[1]+10)+'px';
    const [x,y] = cursor(i);
    const press = Math.min(...[82,101,155].map(at => i >= at ? i-at : 100));
    const pointer = byId('pointer');
    pointer.style.opacity = clamp((i-58)/4)*clamp((182-i)/5);
    pointer.style.transform = 'translate('+(x-3)+'px,'+(y-2)+'px) scale('+(press<2?.87:1)+')';
    byId('ripple').style.opacity = .85*clamp(1-press/7);
    byId('ripple').style.transform = 'translate('+(x-23)+'px,'+(y-23)+'px) scale('+(press+1)/7+')';
    reveal('asking',i>=25 && i<245);
    reveal('answers',waiting);
    reveal('received',i>=158 && i<243);
    reveal('added',i>=181 && i<241);
    reveal('tests',i>=193 && i<239);
    reveal('passed',complete);
    const status = waiting ? 'Waiting for your answer' : i<25 || i>=245 ? 'Reading the test suite' :
      i<181 ? 'Writing the replay test' : i<205 ? 'Running tests' : '';
    byId('working').className = 'line ' + (waiting ? 'waiting' : 'muted');
    byId('working').textContent = status ? status + '.'.repeat(1+Math.floor(i/8)%3) : '';
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  };
})();
