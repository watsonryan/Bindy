'use strict';
const { spawn } = require('node:child_process');
const { validModel } = require('./models.cjs');
const { findCli } = require('./status.cjs');
const { isAbsolute, join } = require('node:path');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { stripVTControlCharacters } = require('node:util');

const LIMIT = 2 * 1024 * 1024;
const idOK = s => typeof s === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,127}$/.test(s);
const clean = s => stripVTControlCharacters(String(s)).trim();

function invocation({ provider, write, session, custom, quick, model = '' }) {
  if (!validModel(provider,model)) throw Error('Invalid Quick ask model.');
  const selection = model ? ['--model',model] : [];
  if (session && !idOK(session)) throw Error('Invalid session. Start a new chat.');
  switch (provider) {
    case 'codex':
      return ['codex', 'exec', '--json', '--sandbox', write ? 'workspace-write' : 'read-only',
        ...selection,
        ...(quick ? ['--skip-git-repo-check'] : []),
        ...(session ? ['resume', session] : []), '-'];
    case 'claude':
      return ['claude', '-p', '--restricted', ...selection, '--tools', 'Read,Glob,Grep',
        '--strict-mcp-config', '--disallowedTools', 'mcp__*',
        '--verbose', '--output-format', 'stream-json', '--include-partial-messages',
        ...(session ? ['--resume', session] : [])];
    case 'custom':
      if (custom && isAbsolute(custom)) return [custom];
      throw Error('Set BINDY_CLI to the absolute path of an executable.');
    default:
      throw Error('Unknown provider.');
  }
}

// Each CLI has its own event vocabulary. Send only public messages and tool
// labels to the UI, never raw protocol objects or thinking/reasoning blocks.
function decoder(provider, emit) {
  let session = null, final = '', error = '', warning = '', finished = false;
  const status = text => emit({ type: 'status', text });
  function parse(line) {
    if (!line.trim()) return;
    let e;
    try { e = JSON.parse(line); } catch { return; }
    if (!e || typeof e !== 'object') return;
    if (provider === 'codex') {
      const item = e.item || {};
      if (e.type === 'thread.started' && idOK(e.thread_id)) session = e.thread_id;
      if (e.type === 'turn.started') status('Thinking…');
      if (e.type === 'item.started') {
        const label = {
          command_execution: 'Running a command…', file_change: 'Editing files…',
          mcp_tool_call: 'Calling a tool…', web_search: 'Searching…'
        }[item.type];
        if (typeof label === 'string') status(label);
      }
      if (e.type === 'item.completed' && item.type === 'agent_message' && typeof item.text === 'string') {
        if (item.phase !== 'commentary') final = item.text;
        emit({ type: 'replace', text: item.text });
      }
      if (e.type === 'turn.completed') finished = true;
      if (e.type === 'turn.failed') error = e.error?.message || e.message || 'Codex turn failed.';
      // A retryable stream error can be followed by a completed turn.
      if (e.type === 'error') warning = e.message || 'Codex reported an error.';
    } else {
      if (e.parent_tool_use_id) return;
      if (idOK(e.session_id)) session = e.session_id;
      const event = e.event;
      if (e.type === 'stream_event') {
        if (event?.type === 'message_start') emit({ type: 'replace', text: '' });
        if (event?.content_block?.type === 'tool_use') status('Using ' + event.content_block.name + '…');
        if (event?.delta?.type === 'text_delta') emit({ type: 'delta', text: event.delta.text });
      }
      if (e.type === 'result') {
        finished = true;
        if (e.is_error || (e.subtype && e.subtype !== 'success')) {
          error = e.result || e.errors?.[0] || 'Claude Code turn failed.';
        } else if (typeof e.result === 'string') final = e.result;
      }
    }
  }
  function result(code, stderr, signal) {
    if (error) throw Error(clean(error));
    if (code !== 0 || !finished || !final.trim()) {
      throw Error(clean(warning || stderr || (code === 0
        ? 'No complete reply. Check the CLI version and sign-in.'
        : 'CLI exited with ' + (signal || code) + '.')));
    }
    return { text: final.trim(), session };
  }
  return { parse, result };
}

// Images are immutable, validated attachment snapshots from the main process.
// Only Codex requires local files. Keep them outside the project and clean up
// after success, stop, failed spawn and normal application shutdown.
function imageInput(provider,images,args,prompt) {
  if (!images?.length) return {stdin:prompt};
  if (provider==='custom') throw Error('Custom commands do not support images.');
  const blocks=images.map(url=>{
    const match=/^data:(image\/(?:png|jpeg));base64,/.exec(url);
    if (!match) throw Error('Attach a PNG or JPEG image.');
    return {type:'image',source:{type:'base64',media_type:match[1],data:url.slice(match[0].length)}};
  });
  if (provider==='claude') {
    args.push('--input-format','stream-json');
    const message={role:'user',content:[...blocks,{type:'text',text:prompt}]};
    return {stdin:JSON.stringify({type:'user',message})+'\n'};
  }
  const dir=fs.mkdtempSync(join(tmpdir(),'bindy-ask-'));
  const cleanup=()=>{
    process.off('exit',cleanup);
    try {fs.rmSync(dir,{recursive:true,force:true,maxRetries:2});} catch {}
  };
  process.once('exit',cleanup);
  try {
    for (const [i,{source}] of blocks.entries()) {
      const file=join(dir,i+(source.media_type==='image/png'?'.png':'.jpg'));
      fs.writeFileSync(file,source.data,{encoding:'base64',mode:0o600,flag:'wx'});
      args.splice(args.length-1,0,'--image',file);
    }
    return {stdin:prompt,cleanup};
  } catch (error) { cleanup(); throw error; }
}

function run(options) {
  const { cwd, prompt, provider, onEvent = () => {} } = options;
  const [program, ...args] = invocation(options);
  const raw = provider === 'custom';
  const stream = decoder(provider, onEvent);
  const {stdin,cleanup}=imageInput(provider,options.images,args,prompt);
  let child;
  try {
    child = spawn(raw ? program : (findCli(provider) || program), args, {
      cwd, shell: false, env: { ...process.env, BINDY_INTERNAL: '1' }, detached: process.platform !== 'win32',
      stdio: ['pipe', 'pipe', 'pipe']
    });
  } catch (error) { cleanup?.(); throw error; }
  let pending = '', stderr = '', failure = '', closed = false, killTimer;
  function signal(sig) {
    if (!child.pid || closed) return;
    try {
      if (process.platform === 'win32') child.kill(sig);
      else process.kill(-child.pid, sig);
    } catch { /* Already exited. */ }
  }
  function stop(reason = 'Stopped.') {
    if (closed || failure) return;
    failure = reason;
    signal('SIGTERM');
    killTimer = setTimeout(() => signal('SIGKILL'), 1500);
    killTimer.unref();
  }
  child.stderr.setEncoding('utf8').on('data', chunk => { stderr = (stderr + chunk).slice(-3000); });
  child.stdout.setEncoding('utf8').on('data', chunk => {
    if (failure) return;
    pending += chunk;
    if (raw) onEvent({ type: 'delta', text: chunk });
    else {
      const lines = pending.split('\n');
      pending = lines.pop();
      for (const line of lines) stream.parse(line);
    }
    if (pending.length > LIMIT) stop('Reply or event too large. Try a narrower question.');
  });
  const done = new Promise((resolve, reject) => {
    child.on('error', err => {
      failure = err.code === 'ENOENT'
        ? 'Could not start ' + program + '. Check your PATH and the selected folder.'
        : err.message;
    });
    child.once('close', (code, sig) => {
      closed = true;
      cleanup?.();
      clearTimeout(killTimer);
      try {
        if (failure) throw Error(failure);
        if (raw) {
          if (code !== 0 || !clean(pending)) throw Error(clean(stderr) || 'Custom CLI returned no usable reply.');
          resolve({ text: clean(pending), session: null });
        } else {
          stream.parse(pending);
          resolve(stream.result(code, stderr, sig));
        }
      } catch (err) { reject(err); }
    });
  });
  // Early exit (missing CLI, bad flag) can close stdin before the write.
  child.stdin.on('error', err => { if (err.code !== 'EPIPE') stop(err.message); });
  child.stdin.end(stdin);
  return { done, stop };
}

module.exports = { run };
