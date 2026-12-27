'use strict';
// Optional local Claude Code transport check. Run in this process with a fresh
// environment, an isolated project and a synthetic loopback Messages service.
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const os=require('node:os');
const http=require('node:http');
const {once}=require('node:events');
const {run}=require('../src/runner.cjs');
const {findCli}=require('../src/status.cjs');

async function test() {
  const cli=findCli('claude');
  assert(cli,'Install Claude Code to run this optional test.');
  const home=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'bindy-image-check-')));
  const png='iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  let received=false;
  const server=http.createServer(async(req,res)=>{
    if (req.method!=='POST' || req.url.split('?')[0]!=='/v1/messages') return res.writeHead(404).end();
    const chunks=[];
    for await(const bytes of req) chunks.push(bytes);
    const body=JSON.parse(Buffer.concat(chunks));
    for (const m of body.messages) {
      // Claude can append a newline and its own context block.
      if (m.role==='user' && Array.isArray(m.content) &&
          m.content.some(c=>c.type==='image' && c.source?.media_type==='image/png' && c.source.data===png) &&
          m.content.some(c=>c.type==='text' && c.text.trim()==='Review the fixture.')) received=true;
    }
    const message={id:'msg_fixture',type:'message',role:'assistant',model:body.model,stop_reason:null,
      stop_sequence:null,content:[],usage:{input_tokens:4,output_tokens:0}};
    if (!body.stream) return res.writeHead(200,{'content-type':'application/json'}).end(
      JSON.stringify({...message,content:[{type:'text',text:'Recorded.'}],stop_reason:'end_turn'}));
    res.writeHead(200,{'content-type':'text/event-stream'});
    const event=(type,data)=>res.write('event: '+type+'\ndata: '+JSON.stringify({type,...data})+'\n\n');
    event('message_start',{message});
    event('content_block_start',{index:0,content_block:{type:'text',text:''}});
    event('content_block_delta',{index:0,delta:{type:'text_delta',text:'Recorded.'}});
    event('content_block_stop',{index:0});
    event('message_delta',{delta:{stop_reason:'end_turn',stop_sequence:null},usage:{output_tokens:2}});
    event('message_stop',{});
    res.end();
  });
  try {
    server.listen(0,'127.0.0.1');
    await once(server,'listening');
    process.env={HOME:home,TMPDIR:home,CLAUDE_CONFIG_DIR:path.join(home,'config'),
      PATH:path.dirname(cli)+':/usr/bin:/bin',LANG:'en_US.UTF-8',ANTHROPIC_API_KEY:'fixture',
      ANTHROPIC_BASE_URL:'http://127.0.0.1:'+server.address().port,
      CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC:'1',DISABLE_AUTOUPDATER:'1'};
    const work=run({provider:'claude',cwd:home,prompt:'Review the fixture.',images:['data:image/png;base64,'+png]});
    const timer=setTimeout(()=>work.stop('Local Claude test timed out.'),20000);
    try {assert.equal((await work.done).text,'Recorded.');} finally {clearTimeout(timer);}
    assert(received,'The local Claude fixture must receive the image bytes and prompt together.');
    console.log('Claude Code delivered the image and prompt to the local model fixture.');
  } finally {server.close();server.closeAllConnections();fs.rmSync(home,{recursive:true,force:true,maxRetries:3});}
}
test().catch(error=>{ console.error(error.message); process.exitCode=1; });
