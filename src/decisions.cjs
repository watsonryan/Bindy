'use strict';
// Codex v2 server-initiated requests. The caller owns routing and lifetimes.
// An unsupported request stays in the originating terminal.
const path = require('node:path');
const QUESTIONS = 'item/tool/requestUserInput';
const COMMAND = 'item/commandExecution/requestApproval';
const FILES = 'item/fileChange/requestApproval';
const PERMISSIONS = 'item/permissions/requestApproval';

const record = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const only = (o, keys) => record(o) && Object.keys(o).every(k => keys.includes(k));
const common = ['threadId', 'turnId', 'itemId', 'startedAtMs'];
const forbidden = /[\x00-\x08\x0b-\x1f\x7f-\x9f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/;
// Conservative fallback for obvious credential prompts. This is not redaction.
const sensitive = /\b(?:password|passphrase|private[_ -]key|api[_ -]?key|access[_ -]?token|auth[_ -]?token|client[_ -]?secret|bearer|one.time code)\b|-----BEGIN .{0,32}PRIVATE KEY-----|\bsk-[A-Za-z0-9_-]{16,}/i;
function visible(s, max = 4096) {
  return typeof s === 'string' && s.length <= max && s.isWellFormed() &&
    !forbidden.test(s) && !sensitive.test(s);
}
const nonempty = (s, max) => visible(s, max) && !!s.trim();
const oneLine = (s, max) => nonempty(s, max) && !/[\n\t]/.test(s) && s === s.trim();
const safeId = s => oneLine(s, 256) && !['__proto__', 'constructor', 'prototype'].includes(s);

function questions(p) {
  if (!only(p, [...common, 'questions', 'isBlocking', 'autoResolutionMs']) ||
      !Array.isArray(p.questions) || !p.questions.length || p.questions.length > 3) return null;
  const result = [], ids = new Set();
  for (const q of p.questions) {
    if (!only(q, ['id','question','header','options','isOther','isSecret']) || !safeId(q.id) ||
        ids.has(q.id) || !nonempty(q.question) || !visible(q.header ?? '', 240) ||
        (q.isSecret !== undefined && q.isSecret !== false) ||
        (q.isOther !== undefined && typeof q.isOther !== 'boolean')) return null;
    ids.add(q.id);
    const options = q.options ?? [];
    if (!Array.isArray(options) || options.length > 12) return null;
    const labels = new Set();
    for (const o of options) {
      if (!only(o, ['label','description']) || !oneLine(o.label, 512) ||
          !visible(o.description ?? '', 1024) || labels.has(o.label)) return null;
      labels.add(o.label);
    }
    result.push({ id: q.id, header: q.header ?? '', question: q.question, allowText: true,
      requiresChoice: options.length > 0 && q.isOther !== true,
      options: options.map(o => ({ label:o.label, description:o.description ?? '' })) });
  }
  return { kind:'question', questions:result };
}

// Only explicitly understood permission shapes can be approved. Render the
// complete granted data as JSON so no scope or path disappears in translation.
function grants(profile) {
  if (!only(profile, ['network','fileSystem'])) return null;
  const {network, fileSystem:fs} = profile;
  const grant = {};
  if (network != null) {
    if (!only(network, ['enabled']) || network.enabled !== true) return null;
    grant.network = network;
  }
  if (fs != null) {
    if (!only(fs, ['read','write','entries','globScanMaxDepth']) || fs.globScanMaxDepth != null) return null;
    let count = 0;
    const validPath = s => oneLine(s) && path.isAbsolute(s) && path.normalize(s) !== '/' &&
      !s.split('/').includes('..') && !/[*?]/.test(s);
    for (const list of [fs.read, fs.write]) {
      if (list == null) continue;
      if (!Array.isArray(list) || list.length > 64 || !list.every(validPath)) return null;
      count += list.length;
    }
    if (fs.entries != null) {
      if (!Array.isArray(fs.entries) || fs.entries.length > 64) return null;
      for (const entry of fs.entries) {
        if (!only(entry,['access','path']) || !['read','write'].includes(entry.access) ||
            !only(entry.path,['type','path']) || entry.path.type !== 'path' ||
            !validPath(entry.path.path)) return null;
      }
      count += fs.entries.length;
    }
    if (count) grant.fileSystem = fs;
  }
  return Object.keys(grant).length ? grant : null;
}

function breakdown(grant) {
  const fs = grant.fileSystem;
  const paths = access => [
    ...(fs?.[access] || []),
    ...(fs?.entries || []).filter(e => e.access === access).map(e => e.path.path)
  ];
  return { network:grant.network?.enabled === true, read:paths('read'), write:paths('write') };
}

const networkWarning = 'Network access is not restricted to a single destination.';

function approval(p, title, details, fields = {}, accept = true, offered = ['accept','decline','cancel']) {
  if (!visible(details, 65536) || !Array.isArray(offered)) return null;
  const decision = { kind:'approval', title, details, reason:p.reason ?? '',
    warnings:[], ...fields,
    accept:accept && offered.includes('accept'), decline:offered.includes('decline'),
    cancel:offered.includes('cancel') };
  return decision.accept || decision.decline || decision.cancel ? decision : null;
}

function command(p, item) {
  if (!only(p, [...common,'kind','approvalId','command','cwd','environmentId','reason','commandActions',
    'networkApprovalContext','additionalPermissions','availableDecisions','proposedExecpolicyAmendment',
    'proposedNetworkPolicyAmendments']) || (p.kind !== undefined && p.kind !== 'command')) return null;
  if (item && (item.type !== 'commandExecution' || item.source === 'userShell')) return null;
  const network = p.networkApprovalContext;
  const details = [], warnings = [];
  const fields = { warnings, environmentId:p.environmentId ?? null };
  if (p.environmentId != null) details.push('Environment ' + JSON.stringify(p.environmentId));
  if (network != null) {
    if (!only(network,['host','protocol']) || !oneLine(network.host) ||
        !['http','https','socks5Tcp','socks5Udp'].includes(network.protocol)) return null;
    fields.network = { protocol:network.protocol, host:network.host };
    details.push('Managed network access for ' + network.protocol + ' at ' + JSON.stringify(network.host));
    warnings.push('This may release multiple pending requests to the same destination.');
  }
  const cwd = p.cwd ?? item?.cwd;
  if (cwd != null && !oneLine(cwd)) return null;
  if (cwd) {
    fields.cwd = cwd;
    details.push('Working directory ' + JSON.stringify(cwd));
  }
  if (p.additionalPermissions != null) {
    const grant = grants(p.additionalPermissions);
    if (!grant) return null;
    fields.permissions = breakdown(grant);
    if (grant.network) warnings.push(networkWarning);
    details.push('Additional permissions for this command\n' + JSON.stringify(grant,null,2));
  }
  // A subcommand can have a different approvalId under the same parent item.
  // Never substitute the parent command for a missing command in the request.
  if (p.command != null && !nonempty(p.command, 32768)) return null;
  if (p.command) {
    fields.command = p.command;
    details.unshift('Command\n' + p.command);
  }
  const accept = p.command ? !!cwd && path.isAbsolute(cwd) : !!network;
  if (!accept) warnings.push('The request lacks a command or absolute working directory. Use the terminal to approve.');
  return approval(p, network ? 'Allow this network request?' : 'Run this command once?',
    [...details, ...warnings].join('\n\n'), fields, accept, p.availableDecisions ?? undefined);
}

function files(p, item, cwd) {
  if (!only(p, [...common,'reason','grantRoot']) || p.grantRoot != null) return null;
  const refuseOnly = why => approval(p, 'Review file changes', why, { warnings:[why] }, false);
  if (!item || !Array.isArray(item.changes) || !item.changes.length)
    return refuseOnly('No patch is available. Use the terminal to approve.');
  if (item.type !== 'fileChange' || item.status !== 'inProgress' ||
      item.changes.length > 64) return null;
  if (cwd != null && (!oneLine(cwd) || !path.isAbsolute(cwd) || cwd.split('/').includes('..'))) return null;
  // Never resolve a relative patch against Bindy's own working directory.
  const absolute = name => {
    if (!oneLine(name) || name.split('/').includes('..') || path.normalize(name) === '/') return null;
    return path.isAbsolute(name) ? name : cwd ? path.join(cwd, name) : null;
  };
  const changes = [], details = [];
  let bytes = 0;
  for (const c of item.changes) {
    if (!only(c,['path','kind','diff']) || !oneLine(c.path) ||
        !only(c.kind,['type','move_path']) || !['add','update','delete'].includes(c.kind.type) ||
        (c.diff != null && !visible(c.diff,65536))) return null;
    if (!c.diff?.trim()) return refuseOnly('The patch is incomplete. Use the terminal to approve.');
    const file = absolute(c.path);
    if (!file) return refuseOnly('The full file path is unavailable. Use the terminal to approve.');
    let header = c.kind.type + ' ' + JSON.stringify(file), movePath = null;
    if (c.kind.move_path != null) {
      if (c.kind.type !== 'update' || !oneLine(c.kind.move_path)) return null;
      movePath = absolute(c.kind.move_path);
      if (!movePath) return refuseOnly('The full destination path is unavailable. Use the terminal to approve.');
      header += ' → ' + JSON.stringify(movePath);
    }
    bytes += Buffer.byteLength(header) + Buffer.byteLength(c.diff);
    if (bytes > 65536) return null;
    changes.push({ type:c.kind.type, path:file, movePath, diff:c.diff });
    details.push(header + '\n' + c.diff);
  }
  return approval(p,'Apply these changes once?',details.join('\n\n'),{ changes, cwd });
}

function describe(method, p, item, cwd) {
  if (!record(p) || !safeId(p.threadId) || !safeId(p.turnId) || !safeId(p.itemId) ||
      (item && item.id !== p.itemId) || !visible(p.reason ?? '') ||
      (p.environmentId != null && !oneLine(p.environmentId, 256))) return null;
  if (method === QUESTIONS) return questions(p);
  if (method === COMMAND) return command(p, item);
  if (method === FILES) return files(p, item, cwd);
  if (method === PERMISSIONS) {
    if (!only(p, [...common,'reason','permissions','environmentId','cwd']) ||
        !oneLine(p.cwd) || !path.isAbsolute(p.cwd)) return null;
    const grant = grants(p.permissions);
    if (!grant) return null;
    const details = ['For the rest of this turn only.', 'Working directory ' + JSON.stringify(p.cwd)];
    if (p.environmentId) details.push('Environment ' + JSON.stringify(p.environmentId));
    const warnings = grant.network ? [networkWarning] : [];
    details.push(...warnings);
    details.push(JSON.stringify(grant,null,2));
    return approval(p,'Grant access for this turn?',details.join('\n\n'),{
      cwd:p.cwd, environmentId:p.environmentId ?? null, permissions:breakdown(grant), turnScope:true, warnings
    },true,['accept','decline']);
  }
  return null;
}

function answer(method, params, item, input, cwd) {
  // Recheck the trusted source, never a renderer-supplied description or RPC result.
  const d = describe(method, params, item, cwd);
  if (!d) throw Error('Use the originating terminal for this request.');
  if (d.kind === 'approval') {
    if (!only(input,['decision']) || !['accept','decline','cancel'].includes(input.decision) ||
        !d[input.decision]) throw Error('This decision is not available.');
    if (method === PERMISSIONS)
      return { permissions:input.decision === 'accept' ? grants(params.permissions) : {}, scope:'turn' };
    return { decision:input.decision };
  }
  if (!only(input,['answers']) || !Array.isArray(input.answers) || input.answers.length !== d.questions.length)
    throw Error('Answer every question.');
  const answers = {};
  for (const a of input.answers) {
    if (!only(a,['id','choice','text']) || Object.hasOwn(answers,a.id)) throw Error('Invalid answer.');
    const q = d.questions.find(x => x.id === a.id);
    if (!q || !visible(a.text ?? '', 8192)) throw Error('Check the question and answer.');
    const lines = [];
    if (a.choice !== null) {
      if (!Number.isInteger(a.choice) || a.choice < 0 || a.choice >= q.options.length)
        throw Error('Choose a listed option.');
      lines.push(q.options[a.choice].label);
    } else if (q.requiresChoice) throw Error('Select an option for this question.');
    if (a.text?.trim()) lines.push('user_note: ' + a.text.trim());
    if (!lines.length) throw Error('Answer every question.');
    answers[a.id] = { answers:lines };
  }
  return { answers };
}

module.exports = { describe, answer, safeText:visible };
