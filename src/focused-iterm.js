// Read-only focus check. Never launch, activate or select a terminal for an alert.
function run(argv) {
  ObjC.import('AppKit');
  ObjC.import('CoreGraphics');
  const bundle = 'com.googlecode.iterm2';
  const front = () => ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier) === bundle;
  try {
    if (!front()) return 'other';
    const app = Application(bundle);
    if (!app.running()) return 'other';
    const target = argv[0].toLowerCase(), device = argv[1];
    const win = app.currentWindow, number = win.id();
    const pane = win.currentSession, id = pane.id().toLowerCase();
    if (device && pane.tty() !== device) return 'other';
    if (id !== target) {
      // Only use the unique Codex device if the inherited ID is actually
      // stale. A different live pane with that ID makes the match uncertain.
      if (!device) return 'other';
      let checked = 0;
      for (const window of app.windows()) {
        for (const tab of window.tabs()) {
          for (const session of tab.sessions()) {
            if (++checked > 32 || session.id().toLowerCase() === target) return 'other';
          }
        }
      }
    }
    const info = $.CGWindowListCopyWindowInfo($.kCGWindowListOptionIncludingWindow, number);
    const windows = ObjC.castRefToObject(info);
    if (Number(windows.count) !== 1 ||
        !ObjC.unwrap(windows.objectAtIndex(0).objectForKey('kCGWindowIsOnscreen'))) return 'other';
    return app.currentWindow.id() === number && app.currentWindow.currentSession.id().toLowerCase() === id &&
      front() ? 'focused' : 'other';
  } catch { return 'other'; }
}
