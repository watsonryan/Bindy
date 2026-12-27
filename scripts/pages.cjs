'use strict';
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname,'..');
const site = path.join(root,'_site');
fs.mkdirSync(site,{recursive:true});
const demo = fs.readFileSync(path.join(root,'dist/Bindy-Interactive.html'),'utf8');
const page = demo
  .replace('<title>Bindy · CLI companion</title>', `<title>Try Bindy · A desktop paperclip for Codex and Claude Code</title>
  <meta name="description" content="Try scripted terminal questions, command reviews and Quick ask right in the browser.">
  <link rel="icon" href="icon.png">`)
  .replace('<span>Offline demo</span>', '<span>Interactive demo</span>');
fs.writeFileSync(path.join(site,'index.html'),page);
fs.copyFileSync(path.join(root,'docs/assets/icon.png'),path.join(site,'icon.png'));
fs.writeFileSync(path.join(site,'.nojekyll'),'');
console.log('Static demo written to _site/.');
