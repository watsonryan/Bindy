'use strict';
// Bundle the scripted browser demo without Electron, outside scripts or a web server.
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const root = path.resolve(__dirname,'..');
const read = file => fs.readFileSync(path.join(root,'ui',file),'utf8');
const hash = data => "'sha256-"+createHash('sha256').update(data).digest('base64')+"'";
const scripts=[],styles=[];
// Keep the same order and CSP as the app. Embed just the WOFF2 variant of
// each font so the downloaded demo works without any neighboring files.
let html = read('index.html')
  .replace('<!-- bundled math -->','<script src="../node_modules/katex/dist/katex.min.js"></script>')
  .replace(/<script src="([^"]+)"><\/script>/g,(_,file)=>{
    const code=read(file).replace(/<\/script/gi,'<\\/script');
    scripts.push(hash(code));
    return '<script>'+code+'</script>';
  })
  .replace(/<link rel="stylesheet" href="([^"]+)">/g,(_,file)=>{
    let css=read(file);
    if (file.endsWith('/katex.min.css')) {
      css='/* '+read('../node_modules/katex/LICENSE')+' */\n'+css.replace(/src:url\((fonts\/[\w-]+\.woff2)\)[^;}]+/g,(_,font)=>{
        const data=fs.readFileSync(path.join(root,'ui',path.dirname(file),font),'base64');
        return 'src:url(data:font/woff2;base64,'+data+') format("woff2")';
      });
    }
    styles.push(hash(css));
    return '<style>'+css+'</style>';
  });
html=html.replace("script-src 'self'",'script-src '+scripts.join(' '))
  .replace("style-src 'self'",'style-src '+styles.join(' '))
  .replace("font-src 'self'",'font-src data:');
fs.mkdirSync(path.join(root,'dist'),{recursive:true});
fs.writeFileSync(path.join(root,'dist/Bindy-Interactive.html'),html);
console.log('Offline demo saved to dist/Bindy-Interactive.html');
