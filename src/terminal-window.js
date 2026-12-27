// Fixed JavaScript for Automation. "check" has no activation or selection path.
function run(argv) {
  const [mode,host,tty,folder] = argv;
  ObjC.import('AppKit');
  ObjC.import('CoreGraphics');
  const bundle = {
    Apple_Terminal:'com.apple.Terminal', ghostty:'com.mitchellh.ghostty',
    'iTerm.app':'com.googlecode.iterm2', WezTerm:'com.github.wez.wezterm',
    vscode:'com.microsoft.VSCode'
  }[host];
  const check = mode==='check';
  if (!bundle || (!check && mode!=='show')) return 'missing';
  function front() {
    return ObjC.unwrap($.NSWorkspace.sharedWorkspace.frontmostApplication.bundleIdentifier)===bundle;
  }
  function visible(number) {
    const info=$.CGWindowListCopyWindowInfo($.kCGWindowListOptionIncludingWindow,number);
    const windows=ObjC.castRefToObject(info);
    return Number(windows.count)===1 &&
      !!ObjC.unwrap(windows.objectAtIndex(0).objectForKey('kCGWindowIsOnscreen'));
  }
  function confirm(matches) {
    for(let i=0;i<(check ? 1 : 30);i++){
      if(front() && matches() && front()) return check?'focused':'verified';
      if(!check) $.NSRunLoop.currentRunLoop.runUntilDate($.NSDate.dateWithTimeIntervalSinceNow(0.06));
    }
    return 'offscreen';
  }
  try {
    if(check && !front()) return 'other';
    if(host==='WezTerm' || host==='vscode') return confirm(()=>true);
    const app = Application(bundle);
    if(!app.running()) return 'missing';
    if(host==='ghostty') {
      // Newer Ghostty versions expose a tty. For older versions allow a
      // unique directory match on a click only, never for silencing.
      const exact=[], folders=[];
      for(const pane of app.terminals()) {
        let device;
        try { device=pane.tty(); } catch {}
        if(device===tty) exact.push(pane);
        else if(!device && !check && folder && pane.workingDirectory()===folder) folders.push(pane);
      }
      const candidates=exact.length?exact:folders;
      if(candidates.length!==1) return candidates.length?'ambiguous':'missing';
      const selected=candidates[0], id=selected.id();
      if(!check) { selected.focus(); app.activate(); }
      return confirm(()=>app.frontWindow.selectedTab.focusedTerminal.id()===id);
    }
    const apple=host==='Apple_Terminal';
    const found=[];
    for(const win of app.windows()) for(const tab of win.tabs()) {
      if(apple) {
        if(tab.tty()===tty) found.push({win,tab});
      } else {
        for(const session of tab.sessions()) if(session.tty()===tty) found.push({win,tab,session});
      }
    }
    if(found.length!==1) return found.length?'ambiguous':'missing';
    const {win,tab,session}=found[0];
    const number=win.id();
    if(!check) {
      if(apple) {
        if(win.miniaturized()) win.miniaturized=false;
        tab.selected=true;
        win.frontmost=true;
      } else {
        tab.select();
        session.select();
        win.select();
      }
      app.activate();
    }
    return confirm(()=>{
      const active=apple?app.windows[0]:app.currentWindow;
      return active.id()===number && visible(number) && (apple ?
        active.tabs().some(t=>t.tty()===tty && t.selected()) :
        active.currentSession.tty()===tty);
    });
  } catch(e) {
    return e.errorNumber===-1743 || e.errorNumber===-1744?'denied':'missing';
  }
}
