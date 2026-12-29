'use strict';
const path = require('node:path');
const { stripVTControlCharacters } = require('node:util');
const { createHash } = require('node:crypto');
const { terminals, origin, canTarget } = require('./terminal.cjs');
const { safeText } = require('./decisions.cjs');

const frameLimit = 512;
const kinds = ['approval', 'question', 'done', 'watch'];
const threadID = s => typeof s === 'string' && /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(s);
const turnID = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,96}$/.test(s);
function digest(fields, length) {
  return createHash('sha256').update(JSON.stringify(fields)).digest('hex').slice(0, length);
}
// For duplicate previews only. Routing always uses the original live ticket.
function callDigest(key, kind, id) {
  return digest([key, kind, id], 12);
}
function clean(value, max, keepLines=false) {
  if (typeof value !== 'string') return '';
  const plain = stripVTControlCharacters(value).replace(/\r\n?/g,'\n')
    .replace(/[\x00-\x09\x0b-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g, ' ');
  const s = (keepLines ? plain.replace(/[^\S\n]+/g,' ').replace(/ ?\n ?/g,'\n').replace(/\n{3,}/g,'\n\n')
    : plain.replace(/\s+/g,' ')).trim().toWellFormed();
  return s.length > max ? s.slice(0, max - 1).replace(/[\ud800-\udbff]$/, '') + '…' : s;
}
// JSON escapes line breaks inside the single bounded FIFO frame. Keep only
// assistant completions multiline, including when revalidating that frame.
function noticeText(provider,kind,text) {
  return clean(text,208,kind==='done' && (provider==='codex' || provider==='claude'));
}
// A folder name is useful for display, but not unique. Hash a lexical path
// without touching the filesystem or sending its parent directories.
function projectInfo(cwd, name) {
  const absolute = value => typeof value === 'string' && path.isAbsolute(value);
  const label = typeof name === 'string' ? name.trim() : '';
  const dir = absolute(cwd) ? path.resolve(cwd) : absolute(label) ? path.resolve(label) : '';
  const project = clean(path.basename(dir || label || (typeof cwd === 'string' ? cwd : '')),42);
  if (dir) return {project, projectId:digest(['cwd',dir],16)};
  if (project && label) return {project, projectId:digest(['name',label],16)};
  return {project};
}
// Fit the same number of characters from each question, checking actual
// JSON/UTF-8 bytes. A long first title must not crowd out the second one.
function preview(event, questions) {
  if (!Array.isArray(questions)) return;
  const titles = [];
  for (const q of questions) {
    if (!q || q.isSecret || q.is_secret || q.secret) continue;
    const title = q.question || q.title;
    if (!safeText(title,32768)) continue;
    const text = clean(title,208);
    if (text) titles.push(text);
    if (titles.length === 5) break;
  }
  if (titles.length <= 1) {
    event.text = titles[0] || '';
    return;
  }
  const shown = titles.slice(0,4);
  const format = size => shown.map((s,i)=> (i+1) + '. ' + clean(s,size)).join(' · ') +
    (titles.length > shown.length ? ' · …' : '');
  const fits = text => text.length <= 208 &&
    Buffer.byteLength(JSON.stringify({...event,text})) + 1 <= frameLimit;
  // Prefer useful questions over a long project basename.
  if (!fits(format(14))) event.project = clean(event.project,8);
  let lo = 0, hi = 208;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    if (fits(format(mid))) lo = mid;
    else hi = mid - 1;
  }
  event.text = lo ? format(lo) : '';
}
function agentName(provider) {
  return provider==='codex' ? 'Codex' : provider==='claude' ? 'Claude Code' : null;
}
function normalize(provider, e, env = process.env, time = Date.now()) {
  if (!e || typeof e !== 'object' || env.BINDY_INTERNAL === '1') return null;
  const app = provider === 'api' ? clean(e.source, 22) || 'Agent' : agentName(provider);
  if (!app) return null;
  const tool = clean(e.tool_name, 100);
  const input = e.tool_input || {};
  const questionTool = provider === 'codex' ? /(^|[.:/_])request_user_input(_async)?$/.test(tool) :
    tool === 'AskUserQuestion';
  let kind, text, guessed = false;
  if (provider === 'api') {
    if (e.kind === 'watch') return null;
    kind = e.kind;
    text = e.text;
  } else switch (e.hook_event_name) {
    case 'UserPromptSubmit':
      kind = 'watch'; // The prompt itself must never enter the FIFO.
      break;
    case 'PreToolUse': {
      if (!questionTool) return null;
      kind = 'question';
      break;
    }
    case 'Elicitation':
      if (provider !== 'claude') return null;
      kind = 'question';
      text = e.mode === 'url' || e.url ? '' : e.message;
      break;
    case 'PermissionRequest':
      if (questionTool) return null;
      kind = 'approval';
      // Deliberately avoid transmitting raw commands, patches and tool arguments.
      text = clean(input.description, 200) || (tool ? 'Review the ' + tool + ' request in your terminal.' : '');
      break;
    case 'StopFailure':
      if (provider !== 'claude') return null;
      kind = 'done';
      text = 'Claude Code reported an error. Check the terminal for details.';
      break;
    case 'Stop': {
      const last = typeof e.last_assistant_message === 'string' ? e.last_assistant_message.trim() : '';
      guessed = /[?？][\s"'’”)*_\x60]*$/.test(last);
      kind = guessed ? 'question' : 'done';
      text = guessed ? last.split(/\n+/).at(-1) : last;
      break;
    }
    default: return null;
  }
  if (!kinds.includes(kind)) return null;
  const info = projectInfo(e.cwd,provider === 'api' ? e.project : undefined);
  const route = provider === 'api' ? { term:'' } : origin(env);
  // Keep separate tabs distinct if a provider omits session_id. The fallback
  // identifier is hashed only and cannot direct an application to a tab.
  const id = typeof e.session_id === 'string' && e.session_id;
  const specific = route.target!=='local' && !route.target?.startsWith('code:') && route.target;
  const tab = route.term && (specific || env.TERM_SESSION_ID || env.GHOSTTY_SURFACE_ID || env.WEZTERM_PANE || route.target);
  const group = info.projectId || info.project;
  const key = digest([provider, app, id || (tab ? [group, tab] : group)], 10);
  const hidden = env.BINDY_PRIVATE === '1';
  if (hidden) delete route.target;
  const event = { provider, app, kind, ...(hidden ? {project:''} : info), key, text:hidden ? '' : noticeText(provider,kind,text),
    guessed, time, ...route };
  if (provider === 'claude' && e.hook_event_name === 'StopFailure') event.failed = true;
  // PermissionRequest often omits a call ID. A turn ID can span several
  // unrelated requests and would incorrectly collapse them into one.
  const call = e.hook_event_name === 'Elicitation' ? e.elicitation_id : e.tool_use_id;
  if (provider !== 'api' && typeof call === 'string' && call)
    event.call = callDigest(key, kind, call);
  // Codex permission previews generally have no tool ID. Use an opaque
  // fingerprint for short-lived duplicate detection only, never for routing.
  if (provider==='codex' && kind==='approval' && !event.call && typeof input.command==='string' && input.command)
    event.previewKey=digest([key,e.turn_id,tool,input.command,input.description],16);
  if (!hidden && provider === 'codex' && threadID(id) && turnID(e.turn_id)) {
    event.threadId = id;
    event.turnId = e.turn_id;
  }
  if (provider !== 'api' && e.hook_event_name === 'PreToolUse') {
    if (provider === 'codex' && tool.endsWith('request_user_input_async')) event.asyncQuestion = true;
    if (!hidden) preview(event,input.questions);
  }
  return event;
}
function validate(x) {
  if (!x || !kinds.includes(x.kind) || typeof x.key !== 'string' || !/^[a-f0-9]{10}$/.test(x.key)) return null;
  const event = { app: clean(x.app,22) || 'Agent', kind:x.kind, project:clean(x.project,42), key:x.key,
    guessed:x.guessed === true, text:noticeText(x.provider,x.kind,x.text),
    term:typeof x.term === 'string' && Object.hasOwn(terminals,x.term) ? x.term : '' };
  if (['codex', 'claude', 'api'].includes(x.provider)) event.provider = x.provider;
  if (event.provider === 'claude' && event.kind === 'done' && x.failed === true) event.failed = true;
  if (event.provider==='claude' && ['question','approval'].includes(event.kind) &&
      ['passive','alerts','connection','unsupported','agent','tool','mode'].includes(x.reviewIssue)) event.reviewIssue=x.reviewIssue;
  if (typeof x.projectId === 'string' && /^[a-f0-9]{16}$/.test(x.projectId)) event.projectId = x.projectId;
  if (typeof x.call === 'string' && /^[a-f0-9]{12}$/.test(x.call)) event.call = x.call;
  if (event.provider==='codex' && event.kind==='approval' && typeof x.previewKey==='string' &&
      /^[a-f0-9]{16}$/.test(x.previewKey)) event.previewKey=x.previewKey;
  if (Number.isSafeInteger(x.time) && x.time > 0 && x.time <= 8640000000000000) event.time = x.time;
  if (canTarget(x)) event.target = x.target;
  if (event.provider === 'codex' && event.kind === 'question' && x.asyncQuestion === true)
    event.asyncQuestion = true;
  if (event.provider === 'codex' && x.app === 'Codex' && threadID(x.threadId) && turnID(x.turnId)) {
    event.threadId = x.threadId;
    event.turnId = x.turnId;
  }
  return event;
}
// Bound replay protection independently of the renderer lifetime. A new
// live request is always shown, even if the preview or reason was identical.
function createApprovalFilter() {
  const recent=new Map();
  return (event,now=Date.now())=>{
    if (event.provider!=='codex' || event.ticket || event.kind!=='approval') return true;
    const identity=event.call || event.previewKey;
    if (!identity) return true;
    const key=JSON.stringify([event.key,event.turnId,identity]);
    if (recent.get(key)>now) return false;
    recent.delete(key);
    recent.set(key,now+30000);
    if (recent.size>256) recent.delete(recent.keys().next().value);
    return true;
  };
}
module.exports = { createApprovalFilter, normalize, validate, terminals, callDigest, frameLimit, projectInfo, agentName, clean };
