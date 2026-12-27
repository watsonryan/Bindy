'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');
const { privateDir } = require('./pipe.cjs');

const DEFAULT = 'CommandOrControl+Shift+Space';
const defaults = { quick:DEFAULT, jump:'CommandOrControl+Shift+Enter', dashboard:'CommandOrControl+Shift+B',
  review:'CommandOrControl+Alt+B', capture:'CommandOrControl+Alt+4',selection:'CommandOrControl+Shift+S' };
function valid(value) {
  if (typeof value !== 'string' || value.length > 64) return false;
  if (value === '') return true; // An explicit Off setting survives restart.
  const parts = value.split('+'), key = parts.pop();
  return /^(Space|Enter|[A-Z0-9])$/.test(key) &&
    parts.some(m => m === 'CommandOrControl' || m === 'Control' || m === 'Alt') &&
    new Set(parts).size === parts.length &&
    parts.every(m => ['CommandOrControl', 'Control', 'Alt', 'Shift'].includes(m));
}

function signature(key) {
  const chord = process.platform === 'darwin' ? key : key.replace('CommandOrControl','Control');
  return chord.split('+').sort().join('+');
}

function shortcuts(platform, callback, dir, override) {
  const actions = new Map();
  function addAction(name, handler) {
    if (!Object.hasOwn(defaults,name) || actions.has(name) || typeof handler !== 'function')
      throw Error('Unknown or duplicate shortcut action.');
    const locked = name === 'quick' && override;
    // Preserve existing Quick ask files, including user-defined shortcuts.
    const file = path.join(dir, name === 'quick' ? 'shortcut.json' : 'shortcut-'+name+'.json');
    function register(key) {
      if (!key) return false;
      for (const existing of actions.values())
        if (existing.registered && signature(existing.shortcut) === signature(key)) return false;
      try { return platform.register(key,handler); } catch { return false; }
    }
    let shortcut = defaults[name];
    try {
      const stat = fs.lstatSync(file);
      if (stat.isFile() && stat.size <= 512) {
        const saved = JSON.parse(fs.readFileSync(file,'utf8'));
        if (valid(saved)) shortcut = saved;
      }
    } catch { /* Unconfigured or malformed. Fall back to the default. */ }
    if (locked) shortcut = override;
    let registered = register(shortcut);
    const binding = {
      standard:defaults[name],
      get registered() { return registered; },
      get shortcut() { return shortcut; },
      change(next) {
        if (locked) throw Error('Unset BINDY_SHORTCUT and restart to record a shortcut.');
        if (!valid(next)) throw Error('Choose a modifier and a letter, digit, Enter or Space.');
        if (registered && signature(next) === signature(shortcut)) return;
        if (next && !register(next)) throw Error('Shortcut unavailable. Choose a different combination.');
        // Keep the old registration live until the replacement is saved.
        const tmp = file + '.' + randomUUID();
        try {
          privateDir(dir);
          fs.writeFileSync(tmp,JSON.stringify(next)+'\n',{mode:0o600,flag:'wx'});
          fs.renameSync(tmp,file);
        } catch {
          if (next) platform.unregister(next);
          try { fs.unlinkSync(tmp); } catch {}
          throw Error('Could not save the shortcut. Check the Bindy settings folder.');
        }
        if (registered) platform.unregister(shortcut);
        shortcut = next;
        registered = !!shortcut;
      },
      dispose() {
        if (registered) platform.unregister(shortcut);
        registered = false;
      }
    };
    actions.set(name,binding);
    return binding;
  }
  const quick = addAction('quick',callback);
  const release = quick.dispose;
  quick.addAction = addAction;
  quick.dispose = () => {
    for (const action of actions.values()) if (action !== quick) action.dispose();
    release();
  };
  return quick;
}
module.exports = { shortcuts, DEFAULT };
