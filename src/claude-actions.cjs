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
        (q.multiSelect !== undefined && typeof q.multiSelect !== 'boolean') ||
        !Array.isArray(q.options) || q.options.length < 2 || q.options.length > 4) return null;
    seen.add(q.question);
    const labels = new Set();
    for (const opt of q.options) {
      if (!only(opt,['label','description']) || !line(opt.label,512) || labels.has(opt.label) ||
          (opt.description !== undefined && !safeText(opt.description,1024))) return null;
      labels.add(opt.label);
    }
    items.push({id:'q'+items.length, header:q.header, question:q.question, options:q.options,
      multiSelect:q.multiSelect===true,allowText:true,requiresChoice:false,textAsAlternative:true});
  }
  return { kind:'question', questions:items };
}

function restriction(e) {
  if (!id(e?.session_id) || !line(e.cwd,4096) || !path.isAbsolute(e.cwd)) return 'unsupported';
  if (e.agent_id != null || e.agent_type != null) return 'agent';
  const ask=e.hook_event_name==='PreToolUse' && e.tool_name==='AskUserQuestion';
  const bash=e.hook_event_name==='PermissionRequest' && e.tool_name==='Bash';
  if (e.mcp_server != null || (!ask && !bash)) return 'tool';
  if (!['default','manual','plan','acceptEdits'].includes(e.permission_mode) &&
      !(ask && e.permission_mode==='auto')) return 'mode';
}

function reviewIssue(e) {
  return restriction(e) || (describe(e)?'connection':'unsupported');
}

function describe(e) {
  if (restriction(e)) return null;
  if (e.tool_name === 'AskUserQuestion') return id(e.tool_use_id) ? questions(e.tool_input) : null;
  const input = e.tool_input;
  if (!only(input,['command','description','timeout','run_in_background']) ||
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
    if (!only(a,['id','choice','text']) || a.id !== q.id) return null;
    if (a.choice === null) {
      if (!safeText(a.text,2048) || !a.text.trim()) return null;
      answers[q.question] = a.text.trim();
      continue;
    }
    if (a.text !== undefined && a.text !== '') return null;
    const choices = q.multiSelect ? a.choice : [a.choice];
    if (!Array.isArray(choices) || !choices.length || choices.length > q.options.length ||
        new Set(choices).size !== choices.length ||
        choices.some(i=>!Number.isInteger(i) || i < 0 || i >= q.options.length)) return null;
    // Claude expects a comma-separated string in option order.
    answers[q.question] = q.options.filter((_,i)=>choices.includes(i)).map(o=>o.label).join(', ');
  }
  return { hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'allow',
    updatedInput:{questions:e.tool_input.questions,answers}} };
}

module.exports = { describe, response, reviewIssue, id };
