'use strict';
const { normalize } = require('../src/events.cjs');
const { send } = require('../src/pipe.cjs');
const kind = process.argv[2] || 'question';
const samples = {
  question: 'Should I keep the fixed-step integrator for the replay test?',
  approval: 'May I run the full regression suite? Review the request in the terminal.',
  done: 'All 42 tests passed. The replay matches the baseline.'
};
if (!Object.hasOwn(samples,kind)) throw Error('Use question, approval, or done.');
try {
  const sent = send(normalize('api', {source:'Codex demo',project:'orbit-fit',kind,text:samples[kind]}));
  if (!sent) throw Error();
  console.log('Sample event sent.');
} catch { console.error('Start Bindy first, then try again.'); process.exitCode = 1; }
