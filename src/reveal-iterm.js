// Executed only for an explicit Show iTerm tab click, via osascript -l JavaScript.
// argv contains a session UUID followed by eligible local terminal devices.
function run(argv) {
  ObjC.import('AppKit');
  ObjC.import('CoreGraphics');
  const bundle = 'com.googlecode.iterm2';
  const app = Application(bundle);
  const devices = argv.slice(1);
  if (!app.running()) return 'missing';
  try {
    const matches = [], direct = [];
    for (const win of app.windows()) {
      for (const tab of win.tabs()) {
        for (const pane of tab.sessions()) {
          const guid = pane.id().toLowerCase();
          const item = { win, tab, pane, guid };
          if (guid === argv[0].toLowerCase()) direct.push(item);
          if (devices.length && devices.includes(pane.tty())) matches.push(item);
        }
      }
    }
    // A detached Codex server can retain the ID of a different (even closed)
    // pane. Prefer a matching live client. Never guess between candidates.
    const exact = matches.length ? matches.filter(item => direct.includes(item)) : direct;
    const candidates = exact.length ? exact : matches;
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
          app.currentWindow.currentSession.id().toLowerCase() !== guid) continue;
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
