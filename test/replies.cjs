'use strict';
// A real isolated Codex process processes a scripted Responses stream on
// loopback. Only this test's clients and disposable threads ever connect.
const assert = require('node:assert/strict');
const { execFileSync } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { withServer, terminal } = require('./shared.cjs');
const { createLive } = require('../src/live.cjs');

// Optional real TUI on a private socket. No keys are sent to any terminal.
function observeTerminal(dir,threadId) {
  const env={HOME:dir,CODEX_HOME:process.env.CODEX_HOME,PATH:process.env.PATH,
    LANG:'en_US.UTF-8',TMPDIR:dir,TERM:'xterm-256color'};
  const tmux=(...args)=>execFileSync('tmux',['-S',path.join(dir,'tmux.sock'),'-f','/dev/null',...args],
    {cwd:dir,env,encoding:'utf8',timeout:3000});
  tmux('new-session','-d','-s','fixture','-x','130','-y','42','-c',dir,'codex','--remote','unix://','resume',threadId);
  return {screen:()=>tmux('capture-pane','-p','-t','fixture'),close:()=>tmux('kill-server')};
}

async function test() {
  let failure, count=0;
  const approvals=process.argv.includes('--approvals');
  const steer=process.argv.includes('--steer');
  const recover=process.argv.includes('--recover');
  const tui=process.argv.includes('--tui');
  assert(!tui || steer);
  assert(!(approvals && steer));
  let resume,received=false;
  const pause=new Promise(resolve=>{resume=resolve;});
  let ask;
  const ready=new Promise(resolve=>{ask=resolve;});
  // The separate, opt-in approval check must never accept a different command.
  const command='node -p 6+36';
  const results=[];
  const server=http.createServer(async(req,res)=>{
    try {
      if (req.method!=='POST') { res.writeHead(405).end(); return; }
      if (!req.url.endsWith('/responses')) { res.writeHead(404).end(); return; }
      const chunks=[];
      for await (const chunk of req) chunks.push(chunk);
      const body=JSON.parse(Buffer.concat(chunks).toString());
      const id=String(++count);
      const reply=body.input.find(i=>i.type==='function_call_output');
      res.writeHead(200,{'content-type':'text/event-stream'});
      const event=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n');
      event('response.created',{response:{id:'resp_'+id,status:'in_progress'}});
      const output=[];
      if (steer && count===1) {
        // A resumed TUI renders history without opening the live question editor.
        // Wait for its first live turn before the fixture asks anything.
        if (tui) await ready;
        const name='request_user_input_async';
        const group=body.tools.find(t=>t.tools?.some(x=>x.name===name));
        assert((group?.tools||body.tools).some(t=>t.name===name),'CLI did not advertise async questions');
        output.push({type:'function_call',id:'fc_async',call_id:'fixture-async',name,namespace:group?.name,
          arguments:JSON.stringify({questions:[{title:'Which orbit?',options:['GEO','LEO']},{title:'Which date?',options:null}]})});
      } else if (steer) {
        await pause;
        const input=JSON.stringify(body.input);
        if (input.includes('Which orbit?') && input.includes('GEO') && input.includes('Reply fixture.') &&
            input.includes('Which date?') && input.includes('Thursday')) received=true;
        output.push({type:'message',id:'msg_'+id,role:'assistant',phase:'final_answer',status:'completed',
          content:[{type:'output_text',text:'Recorded.'}]});
      } else if (approvals && !reply) {
        const group=body.tools.find(t=>t.tools?.some(x=>x.name==='exec_command'));
        const tool=(group?.tools||body.tools).find(t=>t.name==='exec_command');
        if (!tool) throw Error("No exec_command in this CLI");
        output.push({type:'function_call',id:'fc_'+id,call_id:'call_'+id,name:tool.name,
          namespace:group?.name,arguments:JSON.stringify({cmd:command,login:false})});
      } else if (!reply) {
        const group=body.tools.find(t=>t.name==='message_user');
        const ask=(group?.tools||body.tools).find(t=>t.name==='request_user_input');
        if (!ask) throw Error('Plan mode did not advertise request_user_input.');
        output.push({type:'function_call',id:'fc_'+id,call_id:'call_'+id,name:ask.name,namespace:group?.name,
          arguments:JSON.stringify({questions:[{id:'steps',header:'Replay',question:'Choose a step type.',
            options:[{label:'Fixed',description:'Use a constant step.'},{label:'Adaptive',description:'Adjust the step.'}]}]})});
      } else {
        results.push(reply);
        output.push({type:'message',id:'msg_'+id,role:'assistant',phase:'final_answer',status:'completed',
          content:[{type:'output_text',text:'Choice recorded.'}]});
      }
      event('response.output_item.done',{output_index:0,item:output[0]});
      event('response.completed',{response:{id:'resp_'+id,status:'completed',output,usage:{
        input_tokens:10,output_tokens:5,total_tokens:15,input_tokens_details:{cached_tokens:0},
        output_tokens_details:{reasoning_tokens:0}
      }}});
      res.end();
    } catch (err) { failure=err; if(!res.headersSent) res.writeHead(500); res.end(); }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const config=[
    'model_provider = "fixture"',
    'model = "fixture-model"',
    'check_for_update_on_startup = false',
    ...(steer ? ['model_catalog_json = '+JSON.stringify(path.join(__dirname,'fixtures','async-model.json'))] : []),
    '[model_providers.fixture]',
    'name = "Local fixture"',
    'base_url = "http://127.0.0.1:'+server.address().port+'/v1"',
    'wire_api = "responses"',
    'requires_openai_auth = false',
    'request_max_retries = 0',
    'stream_max_retries = 0'
  ].join('\n');
  try {
    await withServer(async ({dir,connect,signal})=>{
      let phase='initialize';
      const states=[], notices=[], chats=[];
      let observer;
      const bridge=createLive({openCodex:connect,onState:s=>states.push(s),emit:e=>notices.push(e)});
      async function wait(label,predicate) {
        phase=label;
        while(!predicate()) {
          if(failure) throw failure;
          if(chats.some(c=>c.frames.some(f=>f.error || f.method==='error' || f.params?.turn?.status==='failed')))
            throw Error('Codex reported a turn or RPC error');
          await delay(25,undefined,{signal});
        }
      }
      try {
        for (const key of steer ? ['aaaaaaaaaa'] : ['aaaaaaaaaa','bbbbbbbbbb']) {
          const ws=connect(), threadId=await terminal(ws,dir,signal), frames=[];
          ws.on('message',data=>frames.push(JSON.parse(data.toString())));
          chats.push({ws,threadId,frames});
          if (tui) {
            observer=observeTerminal(dir,threadId);
            await wait('TUI ready',()=>observer.screen().includes('Ask Codex'));
          }
          if (!recover) bridge.hook({app:'Codex',kind:'watch',threadId,turnId:'fixture',key});
        }
        if (!recover) await wait('attach',()=>states.at(-1)?.active===chats.length);
        async function reconnect() {
          assert.equal(notices.length,0);
          await bridge.recover();
          await wait('reconnect',()=>states.at(-1)?.active===chats.length);
          console.log('Reconnected to active Codex terminals without prompt hooks.');
        }
        if (steer) {
          const {ws,threadId,frames}=chats[0];
          ws.send(JSON.stringify({id:4,method:'turn/start',params:{threadId,
            input:[{type:'text',text:'Choose an orbit.',text_elements:[]}]}}));
          if (observer) {
            await wait('live TUI turn',()=>observer.screen().includes('Choose an orbit.'));
            ask();
          }
          if (recover) {
            await wait('pending async question before restart',()=>frames.some(m=>m.method==='item/completed' && m.params?.item?.delivery==='async'));
            await reconnect();
          }
          await wait('async card',()=>notices.some(e=>e.action?.steer) && frames.some(m=>m.method==='turn/started'));
          const turnId=frames.find(m=>m.method==='turn/started').params.turn.id;
          if (observer) await wait('two pending questions',()=>observer.screen().includes('2 questions'));
          const card=notices.find(e=>e.action?.steer);
          const reply={answers:[{id:'async-1',choice:0,text:'Reply fixture.'},{id:'async-2',choice:null,text:'Thursday'}]};
          assert((await bridge.submit(card.ticket,reply)).ok);
          assert(!(await bridge.submit(card.ticket,reply)).ok);
          if (observer) {
            // Completion also clears the count. Keep the model paused until the UI updates.
            await wait('pending questions cleared',()=>{
              const view=observer.screen();
              return view.includes('Thursday') && view.includes('Reply fixture.') && !/\d+ questions?|to answer/.test(view);
            });
            assert(!frames.some(m=>m.method==='turn/completed'));
            console.log('Codex TUI cleared both questions while the turn was active.');
          }
          resume();
          await wait('continued',()=>frames.some(m=>m.method==='turn/completed'));
          assert(received,'The local model fixture must receive the selected option and custom answer.');
          const messages=frames.filter(m=>m.method==='item/completed' && m.params.threadId===threadId &&
            m.params.turnId===turnId && m.params.item?.type==='userMessage');
          const text=messages.at(-1)?.params.item.content[0].text;
          const match=/^<send_user_message_question_reply>\s*(\[.*\])\s*<\/send_user_message_question_reply>$/s.exec(text);
          assert(match,'The originating terminal must receive a question reply');
          assert.deepEqual(JSON.parse(match[1]),[
            {questionItemId:'["request_user_input_async","fixture-async",0]',question:'Which orbit?',answer:'GEO\nReply fixture.'},
            {questionItemId:'["request_user_input_async","fixture-async",1]',question:'Which date?',answer:'Thursday'}
          ]);
          console.log('Steering passed. Both question IDs reached the original Codex client.');
          return;
        }
        for(const c of chats) {
          c.ws.send(JSON.stringify({id:4,method:'turn/start',params:{threadId:c.threadId,
            input:[{type:'text',text:approvals?'Check a small calculation.':'Ask me to choose a step type.',text_elements:[]}],
            collaborationMode:{mode:approvals?'default':'plan',settings:{model:'fixture-model',reasoning_effort:null,developer_instructions:null}}}}));
        }
        if (recover) {
          const method=approvals?'item/commandExecution/requestApproval':'item/tool/requestUserInput';
          await wait('pending requests before restart',()=>chats.every(c=>c.frames.some(m=>m.method===method)));
          await reconnect();
        }
        if (approvals) {
          const decisions=()=>chats.map(c=>notices.find(e=>e.threadId===c.threadId && e.action?.kind==='approval'));
          await wait('command reviews',()=>decisions().every(Boolean) || results.length>0);
          const [a,b]=decisions();
          if (!a || !b) throw Error('No pair of approvals under the fixture policy.');
          for (const card of [a,b]) {
            assert.equal(card.action.cwd,dir);
            assert(!card.action.permissions && !card.action.network);
            const expected=[command,...['/bin/zsh','/bin/bash','/bin/sh'].map(shell=>shell+" -c '"+command+"'")];
            assert(expected.includes(card.action.command),'Check displayed command matches the fixture');
          }
          phase='denial';
          const refusal=b.action.decline?'decline':'cancel';
          assert(b.action[refusal]);
          assert.equal((await bridge.submit(b.ticket,{decision:refusal})).ok,true);
          await wait('refused calculation',()=>chats[1].frames.some(m=>m.method==='turn/completed'));
          if (results.length) assert.match(JSON.stringify(results[0].output),/reject|declin|denied|cancel|abort/i);
          assert(!chats[1].frames.some(m=>m.params?.item?.type==='commandExecution' && m.params.item.status==='completed'));
          const prior=results.length;
          assert(!notices.some(n=>n.kind==='closed' && n.ticket===a.ticket));
          assert.equal((await bridge.submit(a.ticket,{decision:'accept'})).ok,true);
          await wait('approved calculation',()=>notices.filter(n=>n.ticket && n.action).length>2 ||
            (results.length===prior+1 && chats.every(c=>c.frames.some(m=>m.method==='turn/completed'))));
          assert.equal(notices.filter(n=>n.action).length,2,'A new approval was requested. No further decisions sent.');
          assert.match(JSON.stringify(results[prior].output),/42/);
          console.log('Two disposable Codex approvals passed. One refusal ('+refusal+'), one returned 42.');
          return;
        }
        const cards=()=>chats.map(c=>notices.find(e=>e.threadId===c.threadId && e.action?.kind==='question'));
        // The terminal and Bindy are separate clients. Either can see the
        // request first. Wait for both copies before answering in the terminal.
        await wait('two structured questions',()=>cards().every(Boolean) &&
          chats.every(c=>c.frames.some(m=>m.method==='item/tool/requestUserInput')));
        const [a,b]=cards();
        assert.notEqual(a.ticket,b.ticket);
        const requests=chats.map(c=>c.frames.find(m=>m.method==='item/tool/requestUserInput'));
        assert(requests.every(Boolean));
        const closed=ticket=>notices.some(n=>n.kind==='closed' && n.ticket===ticket);
        const answer={answers:[{id:'steps',choice:0,text:'Five seconds.'}]};
        // The terminal answers B. Bindy must retire B and keep A actionable.
        chats[1].ws.send(JSON.stringify({id:requests[1].id,result:{answers:{steps:{answers:['Adaptive']}}}}));
        await wait('terminal resolution',()=>closed(b.ticket));
        assert(!closed(a.ticket));
        assert.equal((await bridge.submit(b.ticket,answer)).ok,false);
        assert.equal((await bridge.submit(a.ticket,answer)).ok,true);
        await wait('continuations',()=>closed(a.ticket) && chats.every(c=>c.frames.some(m=>m.method==='turn/completed')));
        assert.equal(results.length,2);
        for (const [i,request] of requests.entries()) {
          const result=results.find(r=>r.call_id===request.params.itemId);
          assert(result,'Tool output should retain the originating request ID.');
          assert.match(JSON.stringify(result.output),i===0?/Five seconds\./:/Adaptive/);
        }
        assert.equal((await bridge.submit(a.ticket,answer)).ok,false);
        console.log('Shared replies passed. Two real Codex threads, local scripted model, terminal-first resolution and independent continuations.');
      } catch (err) {
        if (observer) console.error('Disposable Codex terminal',observer.screen());
        console.error('Stage',phase,'responses',count,'events received',notices.length,
          'events',chats.map(c=>[...new Set(c.frames.map(m=>m.method||m.error?.code||'response'))]));
        throw err;
      } finally { bridge.close(); observer?.close(); }
    },config);
  } finally { ask(); resume(); server.close(); server.closeAllConnections(); }
}
test().catch(err=>{console.error(err.message);process.exitCode=1});
