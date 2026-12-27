'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {normalize,validate} = require('../src/events.cjs');
const {packet} = require('../src/pipe.cjs');
const {origin,routeEnv,canTarget,terminalLabel,showTerminal,isTerminalFocused} = require('../src/terminal.cjs');

const event = env=>validate(JSON.parse(packet(normalize('codex',
  {hook_event_name:'Stop',cwd:'/work/project',session_id:'a',last_assistant_message:'Done.'},env))));
const apple = {TERM_PROGRAM:'Apple_Terminal'};
const ghost = {TERM_PROGRAM:'ghostty'};
const wez = {TERM_PROGRAM:'WezTerm',WEZTERM_PANE:'0'};
const tmux = {TERM_PROGRAM:'tmux',TMUX:'/private/tmp/tmux-'+process.getuid()+'/default,4567,3',TMUX_PANE:'%4'};
const code = {TERM_PROGRAM:'vscode',BINDY_VSCODE_PID:'1234'};

test('local routes survive the FIFO and verified live bridge reconstruction',()=>{
  for(const [env,label] of [[apple,'Terminal tab'],[ghost,'Ghostty pane'],[wez,'WezTerm pane'],
    [tmux,'tmux pane'],[code,'VS Code terminal']]) {
    const alert=event(env);
    assert.equal(terminalLabel(alert),label);
    assert(canTarget(alert));
    assert.deepEqual(origin(routeEnv(alert)),origin(env));
    assert.equal(origin(routeEnv({term:alert.term})).target,undefined);
    assert.equal(origin({...env,SSH_CONNECTION:'remote'}).target,undefined);
    assert.equal(origin({...env,ZELLIJ_SESSION_NAME:'multiplexer'}).target,undefined);
    assert.equal(event({...env,BINDY_PRIVATE:'1'}).target,undefined);
  }
  assert.equal(terminalLabel(event({TERM_PROGRAM:'vscode'})),'VS Code');
});

test('ignore unvalidated pane IDs, non-default tmux sockets, private routes and unsupported host apps',()=>{
  for(const env of [{...wez,WEZTERM_PANE:'-1'},{...wez,WEZTERM_PANE:'12; Show'},
    {...tmux,TMUX:'/tmp/other,4567,3'},{...tmux,TMUX_PANE:'%3,4'},
    {...code,BINDY_VSCODE_PID:'../2'},{...code,SSH_TTY:'/dev/pts/0'}])
    assert.equal(origin(env).target,undefined);
  assert.equal(canTarget({term:'other',target:'local'}),false);
});

function simulator({duplicate=false,answer='verified',selection=2}={}) {
  const calls=[];
  function exec(file,args,options,done){
    calls.push([file,args]); assert(!options.shell && options.timeout);
    if(file==='/bin/ps')return done(null,'31 ttys002 S+ /usr/local/bin/codex\n32 ttys003 S+ /opt/bin/codex');
    if(file==='/usr/sbin/lsof')return done(null,'p31\0\nfcwd\0n/work/project\0\np32\0\nfcwd\0n/'+(duplicate?'work/project':'other')+'\0\n');
    if(file==='/usr/bin/osascript')return done(null,answer);
    if(file.endsWith('/wezterm')){
      if(args.includes('list'))return done(null,JSON.stringify([{pane_id:2,tty_name:'/dev/ttys002'}]));
      if(args.includes('list-clients'))return done(null,JSON.stringify([{focused_pane_id:selection}]));
      return done(null,'');
    }
    if(file.endsWith('/tmux')){
      if(args.includes('display-message'))return done(null,'4567 %4 /dev/ttys002 $3 1 1 1 @12 0\n');
      if(args.includes('list-clients'))return done(null,'/dev/ttys010\n');
      return done(null,'');
    }
    if(file==='/usr/bin/open')return done(null,'');
    throw Error(file);
  }
  return {calls,options:{platform:'darwin',exec}};
}

test('project-based terminal targeting rejects ambiguous clients and only sends matching metadata',async()=>{
  for(const env of [apple,ghost]) {
    const alert=event(env);
    const {calls,options}=simulator();
    assert.equal(await showTerminal(alert,options),true);
    assert(calls.at(-1)[1].includes(env===apple?'/dev/ttys002':'/work/project'));
    const ambiguous=simulator({duplicate:true});
    assert.equal(await showTerminal(alert,ambiguous.options),'ambiguous');
    assert.equal(await isTerminalFocused(alert,ambiguous.options),false);
    assert(!ambiguous.calls.some(c=>c[0]==='/usr/bin/osascript'));
    const quiet=simulator({answer:'focused'});
    assert.equal(await isTerminalFocused(alert,quiet.options),true);
    assert(quiet.calls.at(-1)[1].includes('check'));
  }
});

test('WezTerm targets the actual Codex tty, verifies focus and never activates for a passive check',async()=>{
  const alert=event(wez);
  const {calls,options}=simulator();
  assert.equal(await showTerminal(alert,options),true);
  assert(calls.some(c=>c[1].includes('activate-pane') && c[1].at(-1)==='2'));
  const quiet=simulator({answer:'focused'});
  assert.equal(await isTerminalFocused(alert,quiet.options),true);
  assert(!quiet.calls.some(c=>c[1].includes('activate-pane') || c[0]==='/usr/bin/open'));
  assert.equal(await isTerminalFocused(alert,simulator({answer:'focused',selection:3}).options),false);
});

test('tmux selects only a known, attached pane and never types or runs a command in it',async()=>{
  const {calls,options}=simulator();
  assert.equal(await showTerminal(event(tmux),options),'selected');
  assert(calls.some(c=>c[1].includes('select-pane') && c[1].includes('%4') && c[1].includes('$3:@12')));
  assert(!calls.some(c=>c[1].some(arg=>/send-key|shell|paste/.test(arg))));
  const stale=simulator();
  assert.equal(await showTerminal(event({...tmux,TMUX:tmux.TMUX.replace('4567','4568')}),stale.options),'missing');
  assert(!stale.calls.some(c=>c[1].includes('select-pane')));
});

test('the optional VS Code extension shows only the one terminal with the requested tty', async()=>{
  const {reveal}=require('../src/vscode-bridge/extension.cjs');
  const shown=[];
  const terminal=pid=>({processId:Promise.resolve(pid),show:preserve=>shown.push([pid,preserve])});
  const window={terminals:[terminal(125),terminal(126),terminal(undefined)]};
  const ps=(file,args,options,done)=>{
    assert.equal(file,'/bin/ps');
    assert.deepEqual(args,['-p',args[1],'-o','tty=']);
    done(null,args[1]==='125'?'ttys007':'ttys002');
  };
  assert.equal(await reveal(window,'/dev/ttys002',ps),true);
  assert.equal(await reveal(window,'/dev/ttys003',ps),false);
  assert.equal(await reveal(window,'/dev/ttys002; open',ps),false);
  window.terminals.push(terminal(127));
  assert.equal(await reveal(window,'/dev/ttys002',ps),false);
  assert.deepEqual(shown,[[126,false]]);
  const {calls,options}=simulator();
  assert.equal(await isTerminalFocused(event(code),options),false);
  assert.equal(calls.length,0);
});

test('Apple Terminal and Ghostty focus checks need a frontmost matching tab without activation',()=>{
  const script=require('node:fs').readFileSync(require.resolve('../src/terminal-window.js'),'utf8');
  const tty='/dev/ttys003';
  let front='com.apple.Terminal',selected=true,activated=0;
  const tab={tty:()=>tty,selected:()=>selected};
  const win={id:()=>1,tabs:()=>[tab]};
  const pane={id:()=>2,tty:()=>tty,workingDirectory:()=>'/work/project'};
  const windows=()=>[win];
  windows[0]=win;
  const app={running:()=>true,activate:()=>activated++,windows,terminals:()=>[pane],
    frontWindow:{selectedTab:{focusedTerminal:pane}}};
  const run=require('node:vm').runInNewContext(script+'\nrun',{
    Application:()=>app,
    ObjC:{import(){},unwrap:id=>id,castRefToObject:x=>x},
    $:{NSWorkspace:{sharedWorkspace:{frontmostApplication:{get bundleIdentifier(){return front;}}}},
      CGWindowListCopyWindowInfo:()=>({count:1,objectAtIndex:()=>({objectForKey:()=>true})})}
  });
  assert.equal(run(['check','Apple_Terminal',tty]),'focused');
  selected=false;
  assert.equal(run(['check','Apple_Terminal',tty]),'offscreen');
  assert.equal(run(['check','ghostty',tty]),'other');
  front='com.mitchellh.ghostty';
  assert.equal(run(['check','ghostty',tty]),'focused');
  delete pane.tty;
  assert.equal(run(['check','ghostty',tty,'/work/project']),'missing');
  assert.equal(activated,0);
});

test('outside macOS no adapter executes any navigation or passive command',async()=>{
  const {calls,options}=simulator();
  options.platform='linux';
  for(const env of [apple,ghost,wez,tmux,code]){
    assert.equal(await showTerminal(event(env),options),false);
    assert.equal(await isTerminalFocused(event(env),options),false);
  }
  assert.equal(calls.length,0);
});
