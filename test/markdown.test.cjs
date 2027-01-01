'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {renderReply}=require('../ui/markdown.js');

// This DOM deliberately has no HTML parser, URL handling or script execution.
class Element {
  constructor(tag) {
    this.tag=tag;
    this.ownerDocument={createElement:tag=>new Element(tag)};
    this.classList=new Set();
    this.children=[];
  }
  set innerHTML(value) { throw Error('HTML parsing is forbidden'); }
  set textContent(text) { this.replaceChildren(text); }
  get textContent() { return this.children.map(node=>typeof node==='string'?node:node.textContent).join(''); }
  append(...nodes) { this.children.push(...nodes); }
  replaceChildren(...nodes) { this.children=nodes; }
  all(tag) {
    return this.children.flatMap(node=>typeof node==='string'?[]:[...(node.tag===tag?[node]:[]),...node.all(tag)]);
  }
}
function render(text,options) {
  const root=new Element('div');
  root.append('old text');
  renderReply(root,text,undefined,options);
  assert(root.classList.has('reply'));
  return root;
}
test('Quick ask renders bold, italics, line breaks and inline code',()=>{
  const root=render('Use **Quick ask** for *independent* questions.\nOpen **Settings → _General_**.\n\nTry `git **status**`.');
  assert.deepEqual(root.all('strong').map(x=>x.textContent),['Quick ask','Settings → General']);
  assert.deepEqual(root.all('em').map(x=>x.textContent),['independent','General']);
  assert.equal(root.all('p').length,2);
  assert.equal(root.all('code')[0].textContent,'git **status**');
  assert.match(root.all('p')[0].textContent,/questions\.\nOpen/);
  renderReply(root,'New **answer**');
  assert.equal(root.textContent,'New answer');
});
test('clipped notification formatting stays local to the preview and loads no files or math',t=>{
  const root=new Element('div');
  const original=globalThis.katex;
  t.after(()=>{if(original===undefined) delete globalThis.katex;else globalThis.katex=original;});
  let loads=0;
  globalThis.katex={render(){loads++;}};
  const message='**Friendly** and **Hide when idle** enabled.\n\n- **Questions** — `hello`\n- **Approvals…';
  renderReply(root,message,undefined,{preview:true});
  assert.deepEqual(root.all('strong').map(n=>n.textContent),['Friendly','Hide when idle','Questions','Approvals…']);
  assert.equal(root.all('li').length,2);
  assert.equal(root.all('code')[0].textContent,'hello');
  assert(!root.textContent.includes('**'));
  assert.equal(render('**Approvals…').textContent,'**Approvals…');
  renderReply(root,'$x_i$ <b>literal</b> ![X](local.png) [Docs](https://example.com) `cut…',undefined,{preview:true});
  assert.equal(loads,0);
  assert(root.textContent.includes('<b>literal</b>'));
  assert.equal(root.all('code')[0].textContent,'cut…');
  for(const tag of ['a','button','img','b','script']) assert.equal(root.all(tag).length,0);
});
test('notification previews keep formatted web link labels without repeating the address',()=>{
  const text='Pushed [`ab12cd3`](https://example.org/commit/ab12cd3) to `main`. See [**notes**](http://example.org/notes).';
  const root=render(text,{preview:true});
  assert.equal(root.textContent,'Pushed ab12cd3 to main. See notes.');
  assert.deepEqual(root.all('code').map(node=>node.textContent),['ab12cd3','main']);
  assert.equal(root.all('strong')[0].textContent,'notes');
  assert.equal(root.all('a').length,0);
  assert(render(text).textContent.includes('https://example.org/commit/ab12cd3'));
});
test('only a clipped preview can abbreviate an unfinished link and code stays literal',()=>{
  const clipped='See [`build`](https://example.org/runs/12…';
  const root=render(clipped,{preview:true});
  assert.equal(root.textContent,'See build…');
  assert.equal(root.all('code')[0].textContent,'build');
  assert.equal(render('See [report](https://…',{preview:true}).textContent,'See report…');
  const unfinished='[Docs](https://example.org/read';
  assert.equal(render(unfinished+'…').textContent,unfinished+'…');
  assert.equal(render(unfinished,{preview:true}).textContent,unfinished);
  const literal='https://example.org and `[Docs](https://example.org/read)`';
  assert.equal(render(literal,{preview:true}).textContent,'https://example.org and [Docs](https://example.org/read)');
});
test('code fences preserve literals and indentation even without a closing fence',()=>{
  for(const fence of ['```','~~~']) {
    const code='  **bold**\n- [url](https://example.com)\n<img src=x>';
    const root=render(fence+'sh\r\n'+code+'\n'+fence+'\n'+fence+'\n'+code);
    assert.deepEqual(root.all('pre').map(x=>x.textContent),[code,code]);
    assert.equal(root.all('strong').length,0);
  }
});
test('matching backtick runs protect embedded delimiters, nested emphasis can close together',()=>{
  const root=render('``Use `x` with **this**`` and **bold *inside***');
  assert.equal(root.all('code')[0].textContent,'Use `x` with **this**');
  assert.equal(root.all('strong')[0].textContent,'bold inside');
  assert.equal(root.all('em')[0].textContent,'inside');
});
test('reply blocks show headings, lists, quotes and simple tables',()=>{
  const root=render('## Actions\n- **One**\n- Two\n3. Three\n4. Four\n\n> A note\n> continued\n\n|Item|State|\n|---|:---:|\n|Build|**OK**|');
  assert.equal(root.all('h2')[0].textContent,'Actions');
  assert.deepEqual(root.all('ul')[0].all('li').map(n=>n.textContent),['One','Two']);
  assert.equal(root.all('ol')[0].start,3);
  assert.equal(root.all('blockquote')[0].textContent,'A note\ncontinued');
  assert.deepEqual(root.all('th').map(x=>x.textContent),['Item','State']);
  assert.deepEqual(root.all('td').map(x=>x.textContent),['Build','OK']);
});
test('URLs are readable text, HTML, images and other schemes remain inert',()=>{
  const raw='<script>alert(1)</script> <img src=x onerror=alert(2)> [run](javascript:alert(1)) ![pixel](https://example.com/image.png)';
  const root=render(raw+'\n\n[Docs](https://example.org/guide?q=a&b=2)');
  assert.equal(root.all('p')[0].textContent,raw);
  assert.match(root.textContent,/Docs.*https:\/\/example\.org\/guide\?q=a&b=2/);
  for(const tag of ['script','img','iframe','a','style','button']) assert.equal(root.all(tag).length,0);
});
test('only explicit local Markdown references go to the file renderer, never code or remote URLs',()=>{
  const root=new Element('div'),refs=[];
  const source='![Covariance](</project/plot (1).png>)\n[Paper](plots/paper%20A.pdf) · [Data](./run.zip)\n'+
    '![Second](plots/image_a_b.jpg)\n'+
    '`![literal](code.png)` and ![remote](https://example.org/p.png) ![cdn](//example.org/x.png)\n'+
    '\\![escaped](escaped.png) [test](javascript:bad.png)\n~~~md\n![Code](other.jpg)\n~~~';
  renderReply(root,source,ref=>{refs.push(ref);return 'file';});
  assert.deepEqual(refs,[
    {label:'Covariance',target:'/project/plot (1).png',image:true},
    {label:'Paper',target:'plots/paper%20A.pdf',image:false},
    {label:'Data',target:'./run.zip',image:false},
    {label:'Second',target:'plots/image_a_b.jpg',image:true}
  ]);
  assert.match(root.textContent,/!\[literal\]\(code.png\)/);
  assert.equal(render('![Chart](plot.png)').textContent,'![Chart](plot.png)');
});
test('normal punctuation, arithmetic, identifiers, unmatched delimiters and escaped markers survive',()=>{
  const raw='3 * 2 ** 4 = 48 && a=2**3**4 && foo_bar_baz < 20 > 5. **no close';
  assert.equal(render(raw).textContent,raw);
  assert.equal(render('\\*literal\\* and \\_literal\\_').textContent,'*literal* and _literal_');
});
test('large replies and unusual delimiter runs stay readable without huge DOM trees',()=>{
  for (const input of ['*'.repeat(32000), '\n'.repeat(25000)+'trailing text','**a** '.repeat(60000)]) {
    const root=render(input);
    assert.equal(root.textContent,input);
    assert(root.children.length<4);
  }
});

// Observe the boundary with the bundled renderer without an HTML parser.
// The desktop test exercises KaTeX itself in Chromium.
function equations(t,source) {
  const calls=[];
  const previous=globalThis.katex;
  t.after(()=>{if (previous===undefined) delete globalThis.katex; else globalThis.katex=previous;});
  globalThis.katex={render(tex,node,options) {
    calls.push({tex,node,options});
    if (tex.includes('\\unsupported')) throw Error('Bad TeX');
    node.textContent='formula';
  }};
  const root=render(source);
  return {root,calls};
}

test('math preserves subscripts, delimiters and row breaks before Markdown changes them',t=>{
  const display=String.raw`\boxed{\begin{aligned}
x_{k+1} &= A_k x_k \\
- b &= \begin{bmatrix} x_1 & x_2 \\ y_1 & y_2 \end{bmatrix}
\end{aligned}}`;
  const {root,calls}=equations(t,'**Estimate** \\(P_{k|k-1}\\) and $x_i^2$.\n\\[\n'+display+'\n\\]\n$$a_1 + a_2$$\nNext.');
  assert.deepEqual(calls.map(x=>x.tex),['P_{k|k-1}','x_i^2',display,'a_1 + a_2']);
  assert.deepEqual(calls.map(x=>x.options.displayMode),[false,false,true,true]);
  assert.equal(calls[0].node.className,'reply-math-inline');
  assert.equal(calls[2].node.className,'reply-math-display');
  assert(root.children.includes(calls[2].node));
  assert.equal(root.all('strong')[0].textContent,'Estimate');
  assert.equal(root.all('li').length,0);
  for(const {options} of calls) {
    assert.equal(options.trust,false);
    assert.equal(options.throwOnError,true);
    assert(options.maxExpand>0 && options.maxExpand<=1000);
    assert(options.maxSize>0 && options.maxSize<=100);
  }
});

test('currency, escaped delimiters and code examples stay literal beside valid formulas',t=>{
  const literal='From $3.50 to $10, or $12 for two.';
  const code='\\(a_b\\) and $x_i$';
  const {root,calls}=equations(t,literal+' Use `'+code+'` or ``$a_1$ `x` ``.\n'+
    '```tex\n$$\nA &= B \\\\\n$$\n```\n\\$20 and $x_1$ or $2^n$.');
  assert.deepEqual(calls.map(x=>x.tex),['x_1','2^n']);
  assert(root.textContent.startsWith(literal));
  assert.equal(root.all('code')[0].textContent,code);
  assert.equal(root.all('pre')[0].textContent,'$$\nA &= B \\\\\n$$');
});

test('multiline dollar displays and standalone bracketed TeX survive block parsing',t=>{
  const {root,calls}=equations(t,'$$\na_1 = 0\n- b_2\n$$\n\n[\n\\frac{a}{b}\n]\n\n[\nordinary words\n]\n\n|Name|Value|\n|---|---|\n|Norm|$|x_i|$|');
  assert.deepEqual(calls.map(x=>x.tex),['a_1 = 0\n- b_2','\\frac{a}{b}','|x_i|']);
  assert.match(root.textContent,/\[\nordinary words\n\]/);
  assert.equal(root.all('td')[1].textContent,'formula');
});

test('unsupported math is intact, and missing typesetter keeps literal equations readable',t=>{
  const source=String.raw`\[\unsupported{a_i} + b_j + \\ \]`;
  assert.equal(render(source).textContent,source);
  const {root,calls}=equations(t,source+'\n\n**OK**');
  assert.equal(calls.length,1);
  assert.equal(root.children[0].className,'reply-math-source');
  assert.equal(root.children[0].textContent,source);
  assert.equal(root.all('strong')[0].textContent,'OK');
});

test('very large expressions and repeated equations stay bounded without losing text',t=>{
  const huge='$$'+'x+'.repeat(9000)+'x$$';
  const {root,calls}=equations(t,huge+'\n\n'+'$x$ '.repeat(500));
  assert(calls.length>0 && calls.length<=128);
  assert(root.textContent.startsWith(huge));
  assert(root.textContent.endsWith('$x$ '));
});

test('unfinished display and inline TeX retain delimiters and literal Markdown punctuation',t=>{
  const partial=String.raw`\[\begin{aligned} a &= _first_ \\ b &= _next_`;
  const inline=String.raw`\(\frac{_n_}{`;
  const {root,calls}=equations(t,partial+'\n\n**Answer**\n\n'+inline);
  assert.equal(calls.length,0);
  assert.equal(root.children[0].textContent,partial);
  assert.equal(root.all('strong')[0].textContent,'Answer');
  assert.equal(root.children.at(-1).textContent,inline);
});

test('link and image commands remain visible as literal TeX rather than active controls',t=>{
  const source=String.raw`$\href{https://example.com}{go}$ and \(\includegraphics{file.png}\)`;
  const {root,calls}=equations(t,source);
  assert.equal(root.textContent,source);
  assert.equal(calls.length,0);
});
