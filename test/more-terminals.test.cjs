'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const {normalize,validate} = require('../src/events.cjs');
const {packet} = require('../src/pipe.cjs');
const {origin,routeEnv,canTarget,canFindTmux,terminalLabel,showTerminal,isTerminalFocused,readTmuxLabels} = require('../src/terminal.cjs');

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

function simulator({duplicate=false,answer='verified',selection=2,inTmux=false,attached=1,linked=0,provider='codex',host,
    devices='/dev/ttys010 71 0 0 100',active=1,switched=true,inventory,denied=false}={}) {
  const calls=[];
  function exec(file,args,options,done){
    calls.push([file,args]); assert(!options.shell && options.timeout);
    if(file==='/bin/ps')return done(null,[
      '31 30 ttys002 S+ /usr/local/bin/'+provider,'32 67 ttys003 S+ /opt/bin/'+provider,
      ...(host ? ['30 29 ttys002 Ss -zsh','29 1 ?? S '+host] : []),
      ...(inTmux ? ['30 4567 ttys002 Ss -zsh','4567 1 ?? Ss tmux',
        '72 1 ttys011 S+ tmux','74 73 ttys012 S+ tmux','73 1 ?? S Terminal',
        '71 70 ttys010 S+ tmux','70 69 ttys010 S -zsh','69 68 ttys010 Ss /usr/bin/login',
        '68 67 ?? Ss /Library/Application Support/iTerm2/iTermServer-3.7.6',
        '67 1 ?? S /Applications/iTerm.app/Contents/MacOS/iTerm2'] : [])
    ].join('\n'));
    if(file==='/usr/sbin/lsof')return done(null,'p31\0\nfcwd\0n/work/project\0\np32\0\nfcwd\0n/'+(duplicate?'work/project':'other')+'\0\n');
    if(file==='/usr/bin/osascript' && args[3]==='list')
      return done(null,denied?'denied':JSON.stringify([{tty:'/dev/ttys003',guid:'aaaaaaaa-2222-4333-8444-555555555555',
        w:1,t:3,p:1,name:'Direct session'}]));
    if(file==='/usr/bin/osascript')return done(null,answer);
    if(file.endsWith('/wezterm')){
      if(args.includes('list'))return done(null,JSON.stringify([{pane_id:2,tty_name:'/dev/ttys002'}]));
      if(args.includes('list-clients'))return done(null,JSON.stringify([{focused_pane_id:selection}]));
      return done(null,'');
    }
    if(file.endsWith('/tmux')){
      assert.deepEqual(args.slice(0,3),['-N','-L','default']);
      if(inventory && args.includes('list-panes') && args.at(-1).includes('window_name'))
        return inventory instanceof Error ? done(inventory) : done(null,inventory);
      if(args.includes('display-message') || args.includes('list-panes'))
        return done(null,`4567 %4 /dev/ttys002 $3 ${attached} ${active} ${active} @12 ${linked}\n`);
      if(args.includes('list-clients'))return done(null,devices);
      if(switched && (args.includes('switch-client') || args.includes('select-pane'))) active=attached=1;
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

test('tmux checks the server and never types or runs a command in the pane',async()=>{
  const {calls,options}=simulator();
  assert.equal(await showTerminal(event(tmux),options),'selected');
  assert(calls.some(c=>c[1].includes('select-pane') && c[1].includes('%4') && c[1].includes('$3:@12')));
  assert(!calls.some(c=>c[1].some(arg=>/send-key|shell|paste/.test(arg))));
  const stale=simulator();
  assert.equal(await showTerminal(event({...tmux,TMUX:tmux.TMUX.replace('4567','4568')}),stale.options),'missing');
  assert(!stale.calls.some(c=>c[1].includes('select-pane')));
});

const inherited={TERM_PROGRAM:'iTerm.app',ITERM_SESSION_ID:'w1t2p3:11111111-2222-4333-8444-555555555555'};
const recovered={...event({}),threadId:'0199a213-81c0-7800-8aa1-bbab2a035a53'};
const moved=calls=>calls.some(([,args])=>args.includes('select-pane') || args.includes('switch-client'));

test('shared Codex projects can confirm a live tmux pane behind an inherited iTerm ID',async()=>{
  for(const duplicate of [false,true]) for(const pane of ['%4','%7']) {
    const inventory=['4567',pane,'/dev/ttys002',0,1,0,'work','Build'].join('\t')+'\n';
    const {calls,options}=simulator({inTmux:true,duplicate,inventory,answer:'verified'});
    let labels,switched;
    const result=await showTerminal({...recovered,...origin(inherited)},{...options,sharesProject:()=>true,
      choosePane:async choices=>{
        labels=choices;
        switched=moved(calls);
        return choices.findIndex(text=>text.includes('Build'));
      }});
    assert.equal(switched,false);
    assert(labels.includes('tmux · work / 1:Build / pane 0'));
    assert.equal(labels.some(s=>s.includes('Direct session')),duplicate);
    assert.equal(result,pane==='%4'?true:'missing');
    assert.equal(moved(calls),pane==='%4');
  }
});

test('a mixed folder still offers verified panes with a tmux hint or one inaccessible host',async()=>{
  const available=['4567','%4','/dev/ttys002',0,1,0,'work','Build'].join('\t')+'\n';
  for (const [env,inventory,denied] of [[tmux,available,false],[inherited,Error('offline'),false],[inherited,available,true]]) {
    const {calls,options}=simulator({inTmux:true,duplicate:true,inventory,denied});
    let labels;
    const result=await showTerminal(event(env),{...options,choosePane:async choices=>{labels=choices;}});
    assert.equal(result,'cancelled');
    assert.equal(labels.some(s=>s.includes('Direct session')),!denied);
    assert.equal(labels.some(s=>s.includes('Build')),inventory===available);
    assert(!moved(calls));
  }
});

const discovered={provider:'claude',term:'',projectId:recovered.projectId,claudePid:31};
test('tmux names use a single read-only inventory, verified client and no pane titles',async()=>{
  const targets=new Map([['codex',recovered],['claude',discovered],['missing',{...discovered,claudePid:88}]]);
  const calls=[];
  let windowName='Create report',linked=0;
  function exec(file,args,options,done) {
    calls.push([file,args]);
    if(file==='/bin/ps')return done(null,[
      '4567 1 ?? Ss tmux','31 4567 ttys002 S+ claude','32 4567 ttys003 S+ codex','33 4567 ttys004 S+ claude'
    ].join('\n'));
    if(file==='/usr/sbin/lsof')return done(null,[31,32,33].map(pid=>'p'+pid+'\0\nfcwd\0n/work/project\0\n').join(''));
    if(file.endsWith('/tmux'))return done(null,[
      ['4567','%4','/dev/ttys002',linked,1,0,'work',windowName],
      ['4567','%5','/dev/ttys003',0,1,1,'work','Analysis'],
      ['4567','%6','/dev/ttys004',0,2,0,'other','Different agent'],
    ].map(parts=>parts.join('\t')).join('\n'));
    throw Error(file);
  }
  const options={platform:'darwin',exec};
  const labels=await readTmuxLabels(targets,options);
  assert.deepEqual(labels,new Map([['codex','tmux · work / 1:Analysis / pane 1'],['claude','tmux · work / 1:Create report / pane 0']]));
  assert.equal(calls.length,3);
  const tmuxArgs=calls.find(([file])=>file.endsWith('/tmux'))[1];
  assert.deepEqual(tmuxArgs.slice(0,-1),['-N','-L','default','list-panes','-a','-F']);
  assert(!tmuxArgs.at(-1).includes('pane_title'));
  for(const invalid of ['unsafe\u202ename','two\nlines','   ','api_key:local','bad\tfields']){
    windowName=invalid;
    assert(!(await readTmuxLabels(targets,options)).has('claude'));
  }
  windowName='safe';
  linked=1;
  assert(!(await readTmuxLabels(targets,options)).has('claude'));
  calls.length=0;
  assert.equal((await readTmuxLabels(targets,{...options,platform:'linux'})).size,0);
  assert.equal((await readTmuxLabels(new Map([['private',{term:'tmux'}]]),options)).size,0);
  assert.equal(calls.length,0);
});

test('a fresh registry match recovers the first Claude click despite same-folder terminals and a stale pane',async()=>{
  const entry={id:'0199a213-81c0-7800-8aa1-bbab2a035a54',pid:31,cwd:'/work/project'};
  const alert=normalize('claude',{hook_event_name:'Stop',session_id:entry.id,cwd:entry.cwd},tmux);
  const {calls,options}=simulator({provider:'claude',duplicate:true,inTmux:true});
  options.discoverClaude=async()=>[entry,{...entry,pid:32,id:recovered.threadId}];
  assert.equal(await showTerminal({...alert,target:'tmux:2345:%2'},options),true);
  assert(calls.some(([,args])=>args.includes('select-pane') && args.includes('%4')));
  calls.length=0;
  options.discoverClaude=async()=>[{...entry,pid:32,id:recovered.threadId}];
  assert.equal(await showTerminal({...alert,claudePid:31},options),'missing');
  assert(!moved(calls));
  for(const entries of [[{...entry,id:recovered.threadId}],[{...entry,cwd:'/other'}],undefined]){
    const single=simulator({provider:'claude',inTmux:true});
    assert.equal(await showTerminal({...alert,claudePid:entries ? undefined : entry.pid},
      {...single.options,discoverClaude:async()=>entries}),'missing');
    assert(!moved(single.calls));
  }
});

test('Codex can refresh a stale server only for an unambiguous known thread with a live tmux process',async()=>{
  for(const target of ['tmux:1234:%2','tmux:4567:%2']) for(const shared of [true,false]){
    const alert={...recovered,term:'tmux',target};
    const {calls,options}=simulator({inTmux:true});
    assert.equal(await showTerminal(alert,{...options,sharesProject:()=>shared}),shared?'ambiguous':true);
    assert.equal(moved(calls),!shared);
  }
});

test('discovered Claude jumps check the registered process even with other agents in the same folder',async()=>{
  assert.equal(terminalLabel(discovered),'Terminal');
  for(const [host,term] of [['iTerm2','iTerm.app'],['Terminal','Apple_Terminal'],['ghostty','ghostty']]){
    const {calls,options}=simulator({provider:'claude',duplicate:true,host});
    assert.equal(await showTerminal(discovered,options),true);
    const lookup=calls.find(([file])=>file==='/usr/sbin/lsof')[1];
    assert.equal(lookup[lookup.indexOf('-p')+1],'31');
    assert.deepEqual(calls.at(-1)[1].slice(3),['show',term,'/dev/ttys002','']);
  }
  const {calls,options}=simulator({provider:'claude',duplicate:true,inTmux:true,active:0});
  assert.equal(await showTerminal(discovered,options),true);
  assert(calls.some(([,args])=>args.includes('list-panes')));
  assert(calls.some(([,args])=>args.includes('select-pane') && args.includes('%4')));
  assert.deepEqual(calls.at(-1)[1].slice(3),['show','iTerm.app','/dev/ttys010','']);
  const hooked={...discovered,...origin(tmux)};
  assert.equal(await showTerminal(hooked,options),true);
  assert.equal(await showTerminal({...hooked,target:'tmux:4567:%1'},options),'missing');
});

test('Claude discovery never guesses another process or supplies a passive or hook-sourced target',async()=>{
  const {calls,options}=simulator({provider:'claude',host:'Terminal'});
  assert.equal(await isTerminalFocused(discovered,options),false);
  assert.equal(await showTerminal(discovered,{...options,platform:'linux'}),false);
  const hook=validate({...event({}),...discovered});
  assert.equal(hook.claudePid,undefined);
  for(const invalid of [hook,{...discovered,claudePid:'31'},{...discovered,claudePid:0},
    {...discovered,projectId:'bad'},{...discovered,target:'tmux:1234:%5'}]){
    assert.equal(terminalLabel(invalid),'');
    assert.equal(await showTerminal(invalid,options),false);
  }
  assert.equal(calls.length,0);
  for(const [config,pid] of [[{},31],[{provider:'claude'},31],[{provider:'claude',host:'Terminal'},32],
    [{provider:'claude',host:'Terminal'},99]]){
    const fixture=simulator(config);
    assert.equal(await showTerminal({...discovered,claudePid:pid},fixture.options),'missing');
    assert(!moved(fixture.calls));
    assert(!fixture.calls.some(([file])=>file==='/usr/bin/osascript' || file==='/usr/bin/open'));
  }
});

test('a recovered thread can request a lookup without gaining a passive focus target',async()=>{
  assert(canFindTmux(recovered));
  assert(!canTarget(recovered));
  assert.equal(terminalLabel(recovered,()=>true),'');
  const {calls,options}=simulator({inTmux:true});
  assert.equal(await isTerminalFocused(recovered,options),false);
  for(const alert of [event({}),{...recovered,provider:'api'},{...recovered,projectId:undefined},
    {...recovered,target:'tmux:invalid'},{...recovered,term:'unsupported'}]){
    assert(!canFindTmux(alert));
    assert.equal(await showTerminal(alert,options),false);
  }
  assert.equal(calls.length,0);
});

test('Codex jumps follow the live tmux pane and its outer iTerm tab despite missing or stale hook data',async()=>{
  for(const alert of [event(inherited),event(tmux),event({...tmux,TMUX_PANE:'%999'}),recovered]){
    const {calls,options}=simulator({inTmux:true,active:0});
    assert.equal(await showTerminal(alert,options),true);
    assert(moved(calls));
    assert(calls.some(([,args])=>args.includes('select-pane') && args.includes('%4')));
    assert.deepEqual(calls.at(-1)[1].slice(3),['show','iTerm.app','/dev/ttys010','']);
    assert(!JSON.stringify(calls).includes(inherited.ITERM_SESSION_ID.split(':')[1]));
  }
  const direct=simulator();
  assert.equal(await showTerminal(recovered,direct.options),'missing');
  assert(!moved(direct.calls));
  assert(!direct.calls.some(([file])=>file==='/usr/bin/osascript'));
  const stale=simulator({inTmux:true});
  assert.equal(await showTerminal({...recovered,term:'tmux',target:'tmux:1234:%4'},stale.options),'missing');
  assert(!moved(stale.calls));
});

test('jump switches a single client to a detached session and verifies the result',async()=>{
  for(const switched of [true,false]){
    const {calls,options}=simulator({inTmux:true,attached:0,active:0,switched});
    assert.equal(await showTerminal(event(tmux),options),switched?true:'offscreen');
    const command=calls.find(([,args])=>args.includes('switch-client'));
    assert.deepEqual(command[1].slice(3),['switch-client','-c','/dev/ttys010','-t','$3:@12.%4']);
    assert.equal(calls.some(([file])=>file==='/usr/bin/osascript'),switched);
  }
});

test('tmux never guesses a client, selects a linked window or switches during a focus check',async()=>{
  for(const config of [{duplicate:true},{linked:1},{attached:0,devices:''},
    {attached:0,devices:'/dev/ttys010 71 0 0 100\n/dev/ttys011 72 0 0 200'},
    {devices:'/dev/ttys010 71 1 0 100'},{devices:'/dev/ttys010 71 0 1 100'}]){
    const {calls,options}=simulator({inTmux:true,...config});
    assert.equal(await showTerminal(event(inherited),options),config.devices===''?'detached':config.devices?'clients':'ambiguous');
    assert(!moved(calls));
    assert(!calls.some(([file])=>file==='/usr/bin/osascript'));
  }
  for(const attached of [0,1]){
    const {calls,options}=simulator({inTmux:true,attached,answer:'focused'});
    assert.equal(await isTerminalFocused(event(tmux),options),!!attached);
    assert(!moved(calls));
  }
});

test('a click with several clients on the session raises the most recent supported terminal',async()=>{
  const iterm='/dev/ttys010 71 0 0 ', other='/dev/ttys011 72 0 0 ', apple='/dev/ttys012 74 0 0 ';
  for(const [devices,term,tty] of [
    [[other+300,iterm+100,other+200],'iTerm.app','/dev/ttys010'],
    [[iterm+100,apple+200],'Apple_Terminal','/dev/ttys012'],
    [[apple+100,iterm+200],'iTerm.app','/dev/ttys010'],
    [['/dev/ttys012 74 1 0 900',iterm+100],'iTerm.app','/dev/ttys010'],
    [['/dev/ttys012 74 0 1 900',iterm+100],'iTerm.app','/dev/ttys010']]) {
    const {calls,options}=simulator({inTmux:true,attached:devices.length,active:0,devices:devices.join('\n')});
    // Keep the client count when selecting a pane in an attached session.
    const exec=options.exec;
    options.exec=(file,args,opts,done)=>exec(file,args,opts,(error,out)=>
      done(error,args.includes('display-message')?out.replace('$3 1 ','$3 '+devices.length+' '):out));
    assert.equal(await showTerminal(recovered,options),true);
    assert(calls.some(([,args])=>args.includes('select-pane') && args.includes('%4')));
    assert(!calls.some(([,args])=>args.includes('switch-client')));
    assert.deepEqual(calls.at(-1)[1].slice(3),['show',term,tty,'']);
  }
  const unsupported=simulator({inTmux:true,attached:2,devices:[other+100,other+200].join('\n')});
  assert.equal(await showTerminal(recovered,unsupported.options),'selected');
  const passive=simulator({inTmux:true,attached:2,devices:[iterm+100,apple+200].join('\n'),answer:'focused'});
  assert.equal(await isTerminalFocused(event(tmux),passive.options),false);
  assert(!moved(passive.calls));
  assert(!passive.calls.some(([file])=>file==='/usr/bin/osascript'));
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
