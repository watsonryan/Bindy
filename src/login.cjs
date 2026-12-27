'use strict';
// Source builds need the Electron binary and the app directory as separate
// arguments. Changes take effect next sign-in, without loading a service now.
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');

const label = 'app.bindy.desktop';
const xml = value => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');

function plist(executable, root) {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>${label}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${xml(executable)}</string>
    <string>${xml(root)}</string>
  </array>
  <key>RunAtLoad</key><true/>
</dict>
</plist>
`;
}

// Desktop entries decode string escapes before processing Exec quoting.
function quoteExec(value) {
  return '"' + value.replace(/["`$\\]/g, '\\$&').replaceAll('\\', '\\\\').replaceAll('%', '%%') + '"';
}

function desktop(executable, root) {
  if (executable.includes('=')) throw Error('Linux autostart cannot use an executable path containing =.');
  return `[Desktop Entry]
Type=Application
Name=Bindy
X-Bindy-Owner=${label}
Terminal=false
Exec=${quoteExec(executable)} ${quoteExec(root)}
`;
}

function entry(options) {
  const { platform = process.platform, home = os.homedir(), root = path.resolve(__dirname, '..'),
    execPath = process.execPath, configHome = options.home ? null : process.env.XDG_CONFIG_HOME } = options;
  if (platform !== 'darwin' && platform !== 'linux') throw Error('Launch at login requires macOS or Linux.');
  for (const value of [home, root, execPath]) {
    if (!path.isAbsolute(value) || !value.isWellFormed() || /[\x00-\x1f\ufffe\uffff]/u.test(value))
      throw Error('Launch at login needs absolute paths without control characters.');
  }
  if (platform === 'darwin') return {
    file:path.join(home, 'Library/LaunchAgents', label + '.plist'), body:plist(execPath, root)
  };
  const base = configHome && path.isAbsolute(configHome) ? configHome : path.join(home, '.config');
  return { file:path.join(base, 'autostart/bindy.desktop'), body:desktop(execPath, root) };
}

function manage(enabled, options) {
  const { file, body } = entry(options);
  const dir = path.dirname(file);
  const stat = name => fs.lstatSync(name, { throwIfNoEntry:false });
  const conflict = () => Error('Bindy cannot verify this login entry. Review ' + file + ' manually.');
  try {
    for (const folder of [path.dirname(dir), dir]) {
      const info = stat(folder);
      if (info && !info.isDirectory()) throw conflict();
    }
    const info = stat(file);
    if (!info) {
      if (enabled !== true) return false;
      fs.mkdirSync(dir, { recursive:true, mode:0o700 });
      fs.writeFileSync(file, body, { flag:'wx', mode:0o600 });
      return true;
    }
    // A matching filename or marker alone is insufficient. Leave edits,
    // previous installations at other paths and linked files untouched.
    const known=[body];
    // A source checkout may already be set to start with npm's original
    // runtime. Accept only this checkout's exact generated entry.
    if (process.platform==='darwin' && !options.execPath && !options.root && !options.home) {
      const root=path.resolve(__dirname,'..');
      const source=path.join(root,'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron');
      if (process.execPath.startsWith(path.join(root,'node_modules/.cache/bindy-menu-')))
        known.push(plist(source,root));
    }
    if (!info.isFile() || info.uid !== process.getuid() || info.nlink !== 1 ||
        !known.some(text=>info.size===Buffer.byteLength(text)) || !known.includes(fs.readFileSync(file,'utf8'))) throw conflict();
    if (enabled !== false) return true;
    const current = stat(file);
    if (current?.ino !== info.ino || current.dev !== info.dev || current.ctimeMs !== info.ctimeMs) throw conflict();
    fs.unlinkSync(file);
    return false;
  } catch (err) {
    if (!err.code) throw err;
    throw Error('Could not access the Bindy login entry at ' + file + ' (' + err.code + ').');
  }
}

function getLogin(options = {}) { return manage(undefined, options); }
function setLogin(enabled, options = {}) {
  if (typeof enabled !== 'boolean') throw Error('Choose on or off for launch at login.');
  return manage(enabled, options);
}

module.exports = { getLogin, setLogin };
