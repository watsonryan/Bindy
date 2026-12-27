'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { tmpdir } = require('node:os');
const { run } = require('../src/runner.cjs');

const id = '0199a213-81c0-7800-8aa1-bbab2a035a53';
const prompt = '--explain "$(echo hello)"\nWhy did it fail? 🧪';

// Only the fixture and Node are on PATH, even if the developer has real CLIs.
function fixture(t, provider, script) {
  const cwd = fs.realpathSync(fs.mkdtempSync(path.join(tmpdir(), 'bindy runner ')));
  const oldPath = process.env.PATH;
  t.after(() => {
    process.env.PATH = oldPath;
    fs.rmSync(cwd, { recursive: true, force: true });
  });
  fs.symlinkSync(process.execPath, path.join(cwd, 'node'));
  process.env.PATH = cwd;
  const exe = path.join(cwd, provider);
  const log = path.join(cwd, 'invocation.json');
  fs.writeFileSync(exe, `#!/usr/bin/env node
    const fs = require('node:fs');
    const emit = obj => console.log(JSON.stringify(obj));
    const input = fs.readFileSync(0, 'utf8');
    fs.writeFileSync(${JSON.stringify(log)}, JSON.stringify({
      cwd: process.cwd(), args: process.argv.slice(2), input
    }));
    ${script}
  `, { mode: 0o755 });
  const events = [];
  return {
    events,
    start: options => run({
      provider, cwd, prompt, session: null, write: false,
      custom: provider === 'custom' ? exe : undefined,
      onEvent: event => events.push(event), ...options
    }),
    args() {
      const data = JSON.parse(fs.readFileSync(log, 'utf8'));
      assert.equal(data.cwd, cwd);
      assert.equal(data.input, prompt);
      assert.ok(!data.args.includes(prompt));
      return data.args;
    }
  };
}

const image='data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
test('Codex reads images on fresh and resumed prompts, then removes temporary copies',async t=>{
  const fx=fixture(t,'codex',
    "const args=process.argv; const file=args[args.indexOf('--image')+1];"+
    "if(!args.includes('--image') || fs.readFileSync(file,'base64')!=='"+image.split(',')[1]+"' || (fs.statSync(file).mode&0o077))process.exit(1);"+
    "emit({type:'item.completed',item:{type:'agent_message',text:'Seen'}});emit({type:'turn.completed'});");
  for (const session of [null,id]) {
    assert.equal((await fx.start({images:[image],session}).done).text,'Seen');
    const args=fx.args();
    assert.equal(args.includes(id),!!session);
    assert(!fs.existsSync(args[args.indexOf('--image')+1]));
  }
});
test('Claude receives image blocks over stdin and custom commands decline images',async t=>{
  const fx=fixture(t,'claude',
    "const content=JSON.parse(input).message.content;"+
    "if(content[0].source.data!=='"+image.split(',')[1]+"' || content[0].source.media_type!=='image/png' || content[1].text!=="+JSON.stringify(prompt)+" || !process.argv.includes('--input-format')) process.exit(1);"+
    "emit({type:'result',result:'Seen'});");
  assert.equal((await fx.start({images:[image]}).done).text,'Seen');
  assert.throws(()=>fx.start({provider:'custom',custom:'/bin/echo',images:[image]}),/image/i);
});
test('Codex streams progress and resumes the specific thread with an explicit sandbox', async t => {
  const fx = fixture(t, 'codex', `
    emit({ type: 'thread.started', thread_id: '${id}' });
    emit({ type: 'turn.started' });
    emit({ type: 'item.completed', item: { id: '0', type: 'reasoning', text: 'private' } });
    emit({ type: 'item.started', item: { id: '1', type: 'command_execution', command: 'git status' } });
    emit({ type: 'item.completed', item: { id: '1', type: 'command_execution', exit_code: 0 } });
    emit({ type: 'item.completed', item: { id: '2', type: 'agent_message', text: 'Tree clean.' } });
    emit({ type: 'turn.completed', usage: { input_tokens: 14, output_tokens: 3 } });
  `);
  const first = await fx.start().done;
  assert.equal(first.text, 'Tree clean.');
  assert.equal(first.session, id);
  const args = fx.args();
  assert.equal(args[0], 'exec');
  assert.ok(args.includes('--json') && args.includes('-'));
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only');
  assert.ok(!args.includes('resume') && !args.includes('--ephemeral'));
  assert.ok(fx.events.some(e => e.type === 'status' && /command/i.test(e.text)));
  assert.deepEqual(fx.events.at(-1), { type: 'replace', text: first.text });
  assert.doesNotMatch(JSON.stringify(fx.events), /private|git status/);

  await fx.start({ session: first.session, write: true }).done;
  const next = fx.args();
  const sandbox = next.indexOf('--sandbox');
  assert.ok(sandbox >= 0 && sandbox < next.indexOf('resume'));
  assert.equal(next[sandbox + 1], 'workspace-write');
  assert.ok(next.includes(id) && !next.includes('--last'));
});

test('Codex turn failure rejects even with zero exit status', async t => {
  const fx = fixture(t, 'codex', `emit({ type: 'turn.failed', error: { message: 'Quota exceeded' } });`);
  await assert.rejects(fx.start().done, /Quota exceeded/);
});

test('Codex does not accept a partial response after a truncated stream', async t => {
  const fx = fixture(t, 'codex', `
    emit({ type: 'item.completed', item: { type: 'agent_message', text: 'partial' } });
  `);
  await assert.rejects(fx.start().done, /No complete reply/);
});

test('Claude streams a text delta and returns the final result once', async t => {
  const fx = fixture(t, 'claude', `
    emit({ type: 'system', subtype: 'init', session_id: '${id}' });
    emit({ type: 'stream_event', event: { type: 'content_block_delta', index: 0,
      delta: { type: 'text_delta', text: 'Missing' } } });
    emit({ type: 'result', subtype: 'success', is_error: false, session_id: '${id}', result: 'Missing include.' });
  `);
  const result = await fx.start().done;
  assert.equal(result.text, 'Missing include.');
  assert.equal(result.session, id);
  const args = fx.args();
  assert.equal(args[args.indexOf('--output-format') + 1], 'stream-json');
  assert.ok(args.includes('--include-partial-messages'));
  assert.ok(fx.events.some(e => e.type === 'delta' && e.text === 'Missing'));
  await fx.start({ session: result.session }).done;
  const next = fx.args();
  assert.equal(next[next.indexOf('--resume') + 1], id);
});

test('Claude is_error rejects even with zero exit status', async t => {
  const fx = fixture(t, 'claude', `emit({ type: 'result', is_error: true, result: 'Request failed' });`);
  await assert.rejects(fx.start().done, /Request failed/);
});

test('custom executable accepts stdin and returns raw text without a session', async t => {
  const fx = fixture(t, 'custom', `process.stdout.write('line one\\n{"type":"error"}');`);
  const result = await fx.start().done;
  assert.equal(result.text, 'line one\n{"type":"error"}');
  assert.equal(result.session, null);
  assert.deepEqual(fx.args(), []);
});

test('a nonzero exit overrides partial output', async t => {
  const fx = fixture(t, 'custom', `console.log('partial'); console.error('failed'); process.exitCode = 9;`);
  await assert.rejects(fx.start().done, /failed/);
});

test('stopping a running CLI rejects the job', async t => {
  const fx = fixture(t, 'custom', `setTimeout(() => console.log('too late'), 3000);`);
  const job = fx.start();
  job.stop();
  await assert.rejects(job.done, /Stopped/);
});
test('explicit Quick ask model reaches Codex for new turns and follow-ups without changing sandbox', async t=>{
  const fx=fixture(t,'codex',`
    emit({type:'item.completed',item:{type:'agent_message',text:'Done'}});
    emit({type:'turn.completed'});
  `);
  for (const session of [null,id]) {
    await fx.start({model:'example-2',session}).done;
    const args=fx.args();
    assert.equal(args[args.indexOf('--model')+1],'example-2');
    assert.equal(args[args.indexOf('--sandbox')+1],'read-only');
    if (session) assert.ok(args.indexOf('--model') < args.indexOf('resume'));
  }
  await fx.start({model:''}).done;
  assert(!fx.args().includes('--model'));
  assert.throws(()=>fx.start({model:'--bad'}),/model/i);
});
test('Quick ask supports Claude model aliases and never adds model flags to custom programs',async t=>{
  const fx=fixture(t,'claude',`emit({type:'result',subtype:'success',result:'Done'})`);
  await fx.start({model:'sonnet'}).done;
  assert.equal(fx.args()[fx.args().indexOf('--model')+1],'sonnet');
  assert(fx.args().includes('--restricted'));
  assert.throws(()=>fx.start({provider:'custom',custom:'/bin/cat',model:'sonnet'}),/model/i);
});
