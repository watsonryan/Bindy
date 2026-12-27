'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { privateDir } = require('./pipe.cjs');

const DEFAULT = 'CommandOrControl+Shift+Space';
function valid(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  const parts = value.split('+'), key = parts.pop();
  return /^(Space|[A-Z0-9])$/.test(key) &&
    parts.some(m => m === 'CommandOrControl' || m === 'Control' || m === 'Alt') &&
    new Set(parts).size === parts.length &&
    parts.every(m => ['CommandOrControl', 'Control', 'Alt', 'Shift'].includes(m));
}

function shortcuts(platform, callback, dir, override) {
  const file = path.join(dir, 'shortcut.json');
  function register(key) {
    try { return platform.register(key,callback); } catch { return false; }
  }
  let shortcut = DEFAULT;
  try {
    const stat = fs.lstatSync(file);
    if (stat.isFile() && stat.size <= 512) {
      const saved = JSON.parse(fs.readFileSync(file,'utf8'));
      if (valid(saved)) shortcut = saved;
    }
  } catch { /* Unconfigured or malformed. Fall back to the default. */ }
  if (override) shortcut = override;
  let registered = register(shortcut);
  return {
    get registered() { return registered; },
    get shortcut() { return shortcut; },
    change(next) {
      if (override) throw Error('Unset BINDY_SHORTCUT and restart to record a shortcut.');
      if (!valid(next)) throw Error('Choose a modifier and a letter, digit or Space.');
      if (registered && next === shortcut) return;
      if (!register(next)) throw Error('Shortcut unavailable. Choose a different combination.');
      // Keep the previous shortcut live until both registration and persistence succeed.
      const tmp = file + '.' + randomUUID();
      try {
        privateDir(dir);
        fs.writeFileSync(tmp,JSON.stringify(next)+'\n',{mode:0o600,flag:'wx'});
        fs.renameSync(tmp,file);
      } catch {
        platform.unregister(next);
        try { fs.unlinkSync(tmp); } catch {}
        throw Error('Could not save the shortcut. Check the Bindy settings folder.');
      }
      if (registered) platform.unregister(shortcut);
      shortcut = next;
      registered = true;
    },
    dispose() {
      if (registered) platform.unregister(shortcut);
      registered = false;
    }
  };
}
module.exports = { shortcuts, DEFAULT };
