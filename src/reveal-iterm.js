// Executed only for an explicit Show iTerm tab click, via osascript -l JavaScript.
// A UUID requests the usual reveal. "list" only enumerates eligible devices,
// and "selected" requires both the chosen UUID and the original device.
function run(argv) {
  ObjC.import('AppKit');
  ObjC.import('CoreGraphics');
  const bundle = 'com.googlecode.iterm2';
  const app = Application(bundle);
  const list = argv[0] === 'list', selected = argv[0] === 'selected';
  const target = argv[selected ? 1 : 0].toLowerCase();
  const devices = argv.slice(selected ? 2 : 1);
  if (!app.running()) return 'missing';
  try {
    const matches = [], direct = [];
    let w=0;
    for (const win of app.windows()) {
      w++;
      let t=0;
      for (const tab of win.tabs()) {
        t++;
        let p=0;
        for (const pane of tab.sessions()) {
          p++;
          const guid = pane.id().toLowerCase();
          const tty = devices.length && pane.tty();
          if (list) {
            if (devices.includes(tty)) {
              let name='';
              try { name=pane.name(); } catch {}
              matches.push({guid,tty,w,t,p,name});
            }
            continue;
          }
          const item = { win, tab, pane, guid };
          if (guid === target) direct.push(item);
          if (devices.includes(tty)) matches.push(item);
        }
      }
    }
    if (list) return JSON.stringify(matches);
    // A detached Codex server can retain the ID of a different (even closed)
    // pane. Prefer a matching live client. Never guess between candidates.
    const exact = matches.filter(item => direct.includes(item));
    const candidates = selected || exact.length ? exact : devices.length ? matches : direct;
    if (!candidates.length) return 'missing';
    if (candidates.length !== 1) return 'ambiguous';
    const { win, tab, pane, guid } = candidates[0];
    const number = win.id();
    tab.select();
    pane.select();
    win.select();
    app.activate();

    // During the Space animation, the active application and even the selected
    // tab can change before the destination window actually appears on screen.
    for (let i = 0; i < 30; i++) {
      $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.06));
      if (ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier) !== bundle ||
          app.currentWindow.id() !== number ||
          app.currentWindow.currentSession.id().toLowerCase() !== guid ||
          (selected && app.currentWindow.currentSession.tty()!==devices[0])) continue;
      const info = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionIncludingWindow, number);
      const windows = ObjC.castRefToObject(info);
      if (Number(windows.count) === 1 &&
          ObjC.unwrap(windows.objectAtIndex(0).objectForKey('kCGWindowIsOnscreen'))) return 'verified';
    }
    return 'offscreen';
  } catch (e) {
    if (e.errorNumber === -1743 || e.errorNumber === -1744) return 'denied';
    throw e;
  }
}
