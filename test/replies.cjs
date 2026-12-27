'use strict';
// A real isolated Codex process processes a scripted Responses stream on
// loopback. Only this test's clients and disposable threads ever connect.
const assert = require('node:assert/strict');
const http = require('node:http');
const { once } = require('node:events');
const { setTimeout: delay } = require('node:timers/promises');
const { withServer, terminal } = require('./shared.cjs');
const { createLive } = require('../src/live.cjs');

async function test() {
  let failure, count=0;
  const approvals=process.argv.includes('--approvals');
  const steer=process.argv.includes('--steer');
  assert(!(approvals && steer));
  let resume,received=false;
  const pause=new Promise(resolve=>{resume=resolve;});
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
      if (steer) {
        if (count===1) await pause;
        const input=JSON.stringify(body.input);
        if (input.includes('Which orbit?') && input.includes('GEO') && input.includes('Reply fixture.')) received=true;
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
      let resumed;
      const bridge=createLive({openCodex:()=>{resumed=connect();return resumed;},onState:s=>states.push(s),emit:e=>notices.push(e)});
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
          bridge.hook({app:'Codex',kind:'watch',threadId,turnId:'fixture',key});
        }
        await wait('attach',()=>states.at(-1)?.active===chats.length);
        if (steer) {
          const {ws,threadId,frames}=chats[0];
          ws.send(JSON.stringify({id:4,method:'turn/start',params:{threadId,
            input:[{type:'text',text:'Choose an orbit.',text_elements:[]}]}}));
          await wait('turn start',()=>count===1 && frames.some(m=>m.method==='turn/started'));
          const turnId=frames.find(m=>m.method==='turn/started').params.turn.id;
          // The isolated CLI doesn't advertise async questions. Simulate only the
          // incoming item. Bindy's actual resumed connection must deliver the answer.
          assert(resumed && resumed!==ws);
          resumed.emit('message',Buffer.from(JSON.stringify({method:'item/completed',params:{
            threadId,turnId,item:{id:'fixture-async',type:'agentMessage',delivery:'async',
              questions:[{title:'Which orbit?',options:['GEO','LEO']}]}
          }})));
          await wait('async card',()=>notices.some(e=>e.action?.steer));
          const card=notices.find(e=>e.action?.steer);
          const reply={answers:[{id:'async-1',choice:0,text:'Reply fixture.'}]};
          assert((await bridge.submit(card.ticket,reply)).ok);
          assert(!(await bridge.submit(card.ticket,reply)).ok);
          resume();
          await wait('continued',()=>frames.some(m=>m.method==='turn/completed'));
          assert(received,'The local model fixture must receive the selected option and custom answer.');
          console.log('Steering passed. Simulated question, real Codex active turn and local continuation.');
          return;
        }
        for(const c of chats) {
          c.ws.send(JSON.stringify({id:4,method:'turn/start',params:{threadId:c.threadId,
            input:[{type:'text',text:approvals?'Check a small calculation.':'Ask me to choose a step type.',text_elements:[]}],
            collaborationMode:{mode:approvals?'default':'plan',settings:{model:'fixture-model',reasoning_effort:null,developer_instructions:null}}}}));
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
        console.error('Stage',phase,'responses',count,'events received',notices.length,
          'events',chats.map(c=>[...new Set(c.frames.map(m=>m.method||m.error?.code||'response'))]));
        throw err;
      } finally { bridge.close(); }
    },config);
  } finally { resume(); server.close(); server.closeAllConnections(); }
}
test().catch(err=>{console.error(err.message);process.exitCode=1});
