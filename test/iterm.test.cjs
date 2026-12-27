'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { projectInfo } = require('../src/events.cjs');
const { showTerminal } = require('../src/terminal.cjs');

const id = '11111111-2222-4333-8444-555555555555';
const route = { provider:'codex', term:'iTerm.app', target:'w0t0p0:'+id,
  projectId:projectInfo('/work/orbit').projectId };

function runner(result) {
  const calls = [];
  const exec = (path, args, options, done) => {
    calls.push([path, args]);
    assert(!options.shell && options.timeout > 0);
    if (path === '/bin/ps') return done(null, [
      '72 ?? Ss /opt/bin/codex', '73 ttys003 S+ /opt/bin/codex',
      '74 ttys004 S+ /opt/bin/codex', '75 ttys005 S /opt/bin/codex',
      '76 ttys006 S+ /opt/bin/notcodex'
    ].join('\n'));
    if (path === '/usr/sbin/lsof') {
      assert.equal(args[args.indexOf('-p')+1],'73,74');
      return done(null,'p73\0\nfcwd\0n/work/orbit\0\np74\0\nfcwd\0n/other/orbit\0\n');
    }
    if (result instanceof Error) return done(result);
    done(null,result+'\n');
  };
  return {calls,options:{platform:'darwin',exec}};
}

test('Codex jump only passes the UUID and foreground devices with the same absolute folder', async ()=>{
  const {calls, options}=runner('verified');
  assert.equal(await showTerminal(route,options),true);
  assert.deepEqual(calls.map(c=>c[0]),['/bin/ps','/usr/sbin/lsof','/usr/bin/osascript']);
  const args=calls.at(-1)[1];
  assert.deepEqual(args.slice(3),[id,'/dev/ttys003']);
  assert(!args.includes('-e'));
});

test('failed targeting never silently opens a different iTerm window', async ()=>{
  for (const result of ['missing','ambiguous','offscreen','denied','front',Error('timeout')]) {
    const {calls,options}=runner(result);
    assert.equal(await showTerminal(route,options),['missing','ambiguous','offscreen','denied'].includes(result) ? result : false);
    assert(!calls.some(([file])=>file==='/usr/bin/open'));
  }
});

// Exercise the actual JavaScript for Automation with fake application objects.
// A frontmost app alone is never proof the requested full-screen Space is visible.
function desktop({target=id, devices=['/dev/ttys003'], visible=true, stuck=false, denied=false}={}) {
  const actions=[];
  function window(number, tty, guid) {
    const pane={tty:()=>tty,id:()=>guid,select:()=>actions.push('pane '+number)};
    const tab={sessions:()=>[pane],select:()=>actions.push('tab '+number)};
    return {id:()=>number,tabs:()=>[tab],currentSession:pane,
      select(){ actions.push('window '+number); if(!stuck) current=this; }};
  }
  const first=window(11,'/dev/ttys004','aaaaaaaa-2222-4333-8444-555555555555');
  const second=window(22,'/dev/ttys003',id);
  let current=first;
  const app={running:()=>true,windows(){
    if(denied)throw Object.assign(new Error('Denied'),{errorNumber:-1743});
    return [first,second];
  },activate(){actions.push('activate');},get currentWindow(){return current;}};
  const context={Application:()=>app, ObjC:{import(){},unwrap:x=>x,castRefToObject:x=>x},
    $:{NSWorkspace:{sharedWorkspace:{frontmostApplication:{bundleIdentifier:'com.googlecode.iterm2'}}},
      CGWindowListCopyWindowInfo:(_,number)=>({count:'1', objectAtIndex:()=>({
        objectForKey:key=>key==='kCGWindowIsOnscreen' && (number===11 || visible)
      })}),
      NSRunLoop:{currentRunLoop:{runUntilDate(){}}},NSDate:{dateWithTimeIntervalSinceNow(){}}}};
  runInNewContext(readFileSync(require.resolve('../src/reveal-iterm.js'),'utf8'),context);
  return {result:context.run([target,...devices]),actions};
}

test('selects the matching window, tab and pane with a stale shared server ID',()=>{
  const {result,actions}=desktop({target:'bbbbbbbb-2222-4333-8444-555555555555'});
  assert.equal(result,'verified');
  for (const part of ['window 22','tab 22','pane 22','activate']) assert(actions.includes(part));
  assert.equal(desktop({devices:[]}).result,'verified');
});
test('stale and ambiguous destinations never trigger a jump',()=>{
  for(const devices of [[],['/dev/ttys003','/dev/ttys004']]){
    const {result,actions}=desktop({target:'bad',devices});
    assert.equal(result,devices.length ? 'ambiguous' : 'missing');
    assert.deepEqual(actions,[]);
  }
  assert.equal(desktop({denied:true}).result,'denied');
});
test('wrong window and a window on another Space both fail confirmation',()=>{
  assert.equal(desktop({stuck:true}).result,'offscreen');
  assert.equal(desktop({visible:false}).result,'offscreen');
});
