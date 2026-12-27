'use strict';
const { spawn } = require('node:child_process');
const path = require('node:path');
const proc = spawn(require('./menu-runtime.cjs').runtime(), [path.resolve(__dirname,'..')], {
  detached: true, stdio: 'ignore'
});
proc.once('error', error => { console.error(error.message); process.exitCode = 1; });
proc.once('spawn', () => console.log('Launched Bindy. Look for the paperclip or use your shortcut. For diagnostics, run npm start in the foreground.'));
proc.unref();
