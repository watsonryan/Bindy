'use strict';
// Two disposable terminal clients share a directory and a local scripted model.
// Hold the model open so the second message has to steer the first turn.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const http=require('node:http');
const path=require('node:path');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const {withServer,terminal}=require('./shared.cjs');
const {createComposer}=require('../src/compose.cjs');
const {createAttachments}=require('../src/attachments.cjs');

const prompt='Review this layout.', follow='Also check the top margin.';
const log='Layout offset Δ = 17px';
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');

async function test() {
  const requests=[];
  let release,failure;
  const pause=new Promise(resolve=>{release=resolve;});
  const server=http.createServer(async(req,res)=>{
    try {
      if (req.method!=='POST' || !req.url.endsWith('/responses')) return res.writeHead(404).end();
      const chunks=[];
      for await (const data of req) chunks.push(data);
      const {input}=JSON.parse(Buffer.concat(chunks).toString());
      const content=input.filter(m=>m.role==='user').flatMap(m=>m.content);
      const text=content.filter(c=>c.type==='input_text').map(c=>c.text).join('\n');
      const id=String(requests.push({text,content}));
      res.writeHead(200,{'content-type':'text/event-stream'});
      const event=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n');
      event('response.created',{response:{id:'resp_'+id,status:'in_progress'}});
      if (text.includes(prompt)) await pause;
      const item={type:'message',id:'msg_'+id,role:'assistant',phase:'final_answer',status:'completed',
        content:[{type:'output_text',text:'Recorded.'}]};
      event('response.output_item.done',{output_index:0,item});
      event('response.completed',{response:{id:'resp_'+id,status:'completed',output:[item],usage:{
        input_tokens:10,output_tokens:5,total_tokens:15,input_tokens_details:{cached_tokens:0},
        output_tokens_details:{reasoning_tokens:0}
      }}});
      res.end();
    } catch (err) { failure=err; if (!res.headersSent) res.writeHead(500); res.end(); }
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  const config=[
    'model_provider = "fixture"', 'model = "fixture-model"', 'check_for_update_on_startup = false',
    '[model_providers.fixture]', 'name = "Local fixture"',
    'base_url = "http://127.0.0.1:'+server.address().port+'/v1"', 'wire_api = "responses"',
    'requires_openai_auth = false', 'request_max_retries = 0', 'stream_max_retries = 0'
  ].join('\n');
  try {
    await withServer(async({dir,connect,signal})=>{
      const frames=[];
      const events=(threadId,method)=>frames.filter(m=>m.method===method && m.params?.threadId===threadId);
      async function wait(label,predicate) {
        while (!predicate()) {
          if (failure) throw failure;
          assert(!frames.some(m=>m.error || m.method==='error' || m.params?.turn?.status==='failed'),
            'Codex reported an error during '+label);
          await delay(25,undefined,{signal}).catch(()=>assert.fail('Timed out during '+label));
        }
      }
      async function seed(text) {
        const ws=connect(),threadId=await terminal(ws,dir,signal);
        ws.on('message',bytes=>frames.push(JSON.parse(bytes)));
        ws.send(JSON.stringify({id:4,method:'turn/start',params:{threadId,
          input:[{type:'text',text,text_elements:[]}]}}));
        await wait('initial terminal turn',()=>events(threadId,'turn/completed').length);
        return threadId;
      }
      const a=await seed('Layout fixture A.'), b=await seed('Layout fixture B.');
      assert.notEqual(a,b);
      frames.length=0;
      requests.length=0;
      const attachments=createAttachments();
      const client=createComposer({openCodex:connect,attachments,
        sessionTarget:id=>id==='rowA'?{provider:'codex',threadId:a}:null});
      try {
        const sessions=require('../src/sessions.cjs').createSessions();
        sessions.discover(await client.discover());
        assert.deepEqual(sessions.snapshot().map(r=>r.status),['idle','idle']);
        sessions.dispose();
        const list=await client.destinations();
        assert.equal(list.destinations?.length,2,list.error);
        assert(list.destinations.every(d=>d.mode==='idle'));
        const idle=await client.prepare('rowA');
        assert.equal(idle.destination?.mode,'idle',idle.error);
        const file=path.join(dir,'layout.log');
        fs.writeFileSync(file,log);
        const files=await attachments.add([{png},{path:file}]);
        const start=await client.send({ticket:idle.ticket,text:prompt,ids:files.map(f=>f.id)});
        assert(start.ok,start.error);
        assert.deepEqual(start.receipt,{images:1,texts:1,paths:0,ref:a.slice(-8),mode:'idle'});
        await wait('idle continuation',()=>requests.length && events(a,'turn/started').length);
        assert.match(requests[0].text,/Layout fixture A\./);
        assert(requests[0].text.includes(prompt) && requests[0].text.includes(log));
        assert(requests[0].content.some(c=>c.type==='input_image' && c.image_url?.startsWith('data:image/')),
          'The provider must receive an inline image');
        const choices=await client.destinations();
        const working=choices.destinations?.filter(d=>d.mode==='working');
        assert.equal(working?.length,1,choices.error);
        const active=await client.prepare(working[0].id);
        assert.equal(active.destination?.mode,'working',active.error);
        const steer=await client.send({ticket:active.ticket,text:follow,ids:[]});
        assert(steer.ok,steer.error);
        assert.deepEqual(steer.receipt,{images:0,texts:0,paths:0,ref:a.slice(-8),mode:'working'});
        release();
        await wait('steered completion',()=>events(a,'turn/completed').length);
        assert(requests.some(r=>r.text.includes(follow)),'The provider must receive the extra instruction');
        const starts=events(a,'turn/started');
        assert.equal(starts.length,1);
        const completed=events(a,'turn/completed')[0].params.turn;
        assert.equal(completed.id,starts[0].params.turn.id);
        assert.equal(completed.status,'completed');
        const chat=await client.conversation({id:'rowA',turnId:completed.id});
        assert(chat.destination && chat.selected>=0,chat.error);
        const messages=chat.turns[chat.selected].messages;
        assert(messages.some(m=>m.role==='user' && m.text.includes(prompt)));
        assert(messages.some(m=>m.role==='agent' && m.text.includes('Recorded.')));
        assert(!JSON.stringify(chat.turns).includes('Layout fixture B.'));
        assert.equal(events(b,'turn/started').length,0);
        assert(!requests.some(r=>r.text.includes('Layout fixture B.')));
        // Exercise the installed CLI's argument parsing for both Quick ask
        // paths, independently of the app-server attachment API.
        const ask=(text,session)=>require('../src/runner.cjs').run({provider:'codex',
          cwd:dir,prompt:text,session,quick:true,images:['data:image/png;base64,'+png.toString('base64')]}).done;
        const first=await ask('Look at my first image.');
        assert(first.session);
        assert(requests.at(-1).content.some(c=>c.type==='input_image'));
        const second=await ask('Look at my second image.',first.session);
        assert.equal(second.session,first.session);
        assert(requests.at(-1).content.filter(c=>c.type==='input_image').length>=2);
        console.log('Quick ask images reached the local fixture on initial and resumed turns.');
      } finally { client.dispose(); }
    },config);
  } finally { release(); server.close(); server.closeAllConnections(); }
  console.log('Send passed. Continued one idle Codex chat with a screenshot and log, then steered the same turn.');
}
test().catch(err=>{console.error(err);process.exitCode=1;});
