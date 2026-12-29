#!/usr/bin/env node
'use strict';
// Passive unless this exact Claude hook opted into interactive review.
const time = Date.now();
const { normalize } = require('../src/events.cjs');
const { send } = require('../src/pipe.cjs');
const provider = process.argv[2];
const timeout = setTimeout(() => process.exit(0), 1800);
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => {
  if (input === null) return;
  input += chunk;
  // Drain oversized input without keeping it or closing a pipe mid-write.
  if (input.length > 2 * 1024 * 1024) input = null;
});
process.stdin.on('error', () => process.exit(0));
process.stdin.on('end', async () => {
  clearTimeout(timeout);
  try {
    const raw = input && JSON.parse(input);
    const interactive = provider === 'claude' && process.argv.length === 4 &&
        process.argv[3] === '--bindy-claude-review';
    if (raw && interactive && await require('../src/claude.cjs').review(raw,time)) return;
    const event = raw && normalize(provider, raw, process.env, time);
    if (event && provider==='claude' && process.env.BINDY_PRIVATE!=='1' &&
        ['PreToolUse','PermissionRequest'].includes(raw.hook_event_name)) {
      // Send only a fixed reason code, never tool inputs or exception text.
      event.reviewIssue=!interactive?'passive':process.env.BINDY_ALERTS_ONLY==='1'?'alerts':
        require('../src/claude-actions.cjs').reviewIssue(raw);
    }
    if (event) send(event);
  } catch { /* App closed, pipe busy, invalid event. Always leave the CLI alone. */ }
  if (provider === 'codex') process.stdout.write('{}\n');
});
