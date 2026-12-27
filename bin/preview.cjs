'use strict';
// Bundle the scripted browser demo without Electron, outside scripts or a web server.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,'ui',file),'utf8');
const hash = data => "'sha256-"+createHash('sha256').update(data).digest('base64')+"'";
const scripts = [...read('index.html').matchAll(/<script src="([a-z-]+\.js)"><\/script>/g)].map(m=>m[1]);
const style = read('theme.css') + '\n' + read('style.css');
let html = read('index.html')
  .replace("script-src 'self'",'script-src '+scripts.map(name=>hash(read(name))).join(' '))
  .replace("style-src 'self'",'style-src '+hash(style))
  .replace(/<link rel="stylesheet" href="theme.css">\s*<link rel="stylesheet" href="style.css">/,()=>'<style>'+style+'</style>');
for (const file of scripts) html = html.replace('<script src="'+file+'"></script>',()=>'<script>'+read(file)+'</script>');
fs.mkdirSync(path.join(root,'dist'),{recursive:true});
fs.writeFileSync(path.join(root,'dist/Bindy-Interactive.html'),html);
console.log('Offline demo saved to dist/Bindy-Interactive.html');
