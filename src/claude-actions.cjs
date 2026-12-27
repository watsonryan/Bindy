'use strict';
// Only the original hook can construct a Claude decision. The resident also
// checks these constraints before displaying a request or sending a selection.
const path = require('node:path');
const { safeText } = require('./decisions.cjs');

const only = (obj, keys) => obj !== null && typeof obj === 'object' &&
  !Array.isArray(obj) && Object.keys(obj).every(k => keys.includes(k));
const line = (s, max) => safeText(s,max) && s && s.trim() === s && !/[\n\t]/.test(s);
const id = s => typeof s === 'string' && /^[a-zA-Z0-9_-]{1,160}$/.test(s);

function questions(input) {
  if (!only(input,['questions']) || !Array.isArray(input.questions) ||
      input.questions.length < 1 || input.questions.length > 4) return null;
  const seen = new Set(), items = [];
  for (const q of input.questions) {
    if (!only(q,['question','header','options','multiSelect']) ||
        !line(q.question,2048) || !line(q.header,160) || seen.has(q.question) ||
        ['__proto__','constructor','prototype'].includes(q.question) ||
        (q.multiSelect !== undefined && q.multiSelect !== false) ||
        !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) return null;
    seen.add(q.question);
    const labels = new Set();
    for (const opt of q.options) {
      if (!only(opt,['label','description']) || !line(opt.label,512) || labels.has(opt.label) ||
          (opt.description !== undefined && !safeText(opt.description,1024))) return null;
      labels.add(opt.label);
    }
    items.push({id:'q'+items.length, header:q.header, question:q.question, options:q.options,
      allowText:false, requiresChoice:true});
  }
  return { kind:'question', questions:items };
}

function describe(e) {
  if (!id(e?.session_id) || !line(e.cwd,4096) || !path.isAbsolute(e.cwd) ||
      e.agent_id != null || e.agent_type != null || e.mcp_server != null ||
      !['default','manual','plan','acceptEdits'].includes(e.permission_mode)) return null;
  if (e.hook_event_name === 'PreToolUse' && e.tool_name === 'AskUserQuestion' && id(e.tool_use_id))
    return questions(e.tool_input);
  const input = e.tool_input;
  if (e.hook_event_name !== 'PermissionRequest' || e.tool_name !== 'Bash' ||
      !only(input,['command','description','timeout','run_in_background']) ||
      !line(input.command,8192) || (input.description !== undefined && !safeText(input.description,1024)) ||
      (input.run_in_background !== undefined && input.run_in_background !== false) ||
      (input.timeout !== undefined && (!Number.isSafeInteger(input.timeout) || input.timeout <= 0))) return null;
  const warnings = input.timeout ? ['Requested timeout of ' + input.timeout + ' ms.'] : [];
  return { kind:'approval', title:'Run this Bash command once?', accept:true, decline:true, cancel:false,
    command:input.command, cwd:e.cwd, reason:input.description || '', scope:'This command only', warnings,
    details:input.command + '\n\nWorking directory ' + JSON.stringify(e.cwd) };
}

function response(e, input) {
  const action = describe(e);
  if (!action) return null;
  if (action.kind === 'approval') {
    if (!only(input,['decision']) || !['accept','decline'].includes(input.decision)) return null;
    const behavior = input.decision === 'accept' ? 'allow' : 'deny';
    return { hookSpecificOutput:{hookEventName:'PermissionRequest',decision:{behavior}} };
  }
  if (!only(input,['answers']) || !Array.isArray(input.answers) ||
      action.questions.length !== input.answers.length) return null;
  const answers = {};
  for (const [i,q] of action.questions.entries()) {
    const a = input.answers[i];
    if (!only(a,['id','choice','text']) || a.id !== q.id || !Number.isInteger(a.choice) ||
        a.choice < 0 || a.choice >= q.options.length || (a.text !== undefined && a.text !== '')) return null;
    answers[q.question] = q.options[a.choice].label;
  }
  return { hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow',
    updatedInput:{questions:e.tool_input.questions,answers}} };
}

module.exports = { describe, response, id };
