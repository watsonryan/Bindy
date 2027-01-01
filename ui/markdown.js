'use strict';

// Passive notifications never need the typesetter. Keep it bundled in
// the standalone demo, but load it on demand in the desktop bubble.
let loadingMath;
function loadMath() {
  return loadingMath??=new Promise(resolve=>{
    const script=document.createElement('script');
    script.src='../node_modules/katex/dist/katex.min.js';
    script.onload=script.onerror=()=>resolve(globalThis.katex);
    document.head.append(script);
  });
}
// Match code spans by run length without repeatedly scanning for closes.
function codeSpans(source) {
  const ends=new Map(), ticks=new Map();
  for (const run of source.matchAll(/`+/g)) {
    const size=run[0].length;
    if (ticks.has(size)) ends.set(ticks.get(size),run.index);
    ticks.set(size,run.index);
  }
  return ends;
}

// Protect complete equations before splitting Markdown into lines, table
// cells or emphasis. NUL cannot collide with input (checked in renderReply).
function protectMath(source,formulas) {
  if (!/[\\$]/.test(source)) return source;
  const codeEnds=codeSpans(source);
  const token=/^ {0,3}(`{3,}|~{3,})[^\n]*|^[ \t]*[\[\]][ \t]*$|`+|\\[\\()[\]$`]|\$+|\n[ \t]*\n/gm;
  const pairs={'\\(':'\\)','\\[':'\\]','[':']','$':'$','$$':'$$'};
  let match,fence,open,codeUntil=0,cursor=0;
  const chunks=[];
  function save(end,tex='') {
    const key='\0'+formulas.size+'\0';
    formulas.set(key,{tex,display:open.display,raw:source.slice(open.start,end)});
    chunks.push(source.slice(cursor,open.start),key);
    cursor=end;
    open=null;
  }
  function interrupt(at) {
    // An unfinished explicit delimiter still protects the streamed source.
    // Leave a solitary price or ordinary bracket to Markdown.
    if (open && open.close!=='$' && open.close!==']')
      save(source[at-1]==='\n'?at-1:at);
    open=null;
  }
  while ((match=token.exec(source))) {
    const at=match.index, raw=match[0], mark=raw.trim();
    if (fence) {
      if (mark.startsWith(fence) && !mark.replaceAll(fence[0],'')) fence=null;
      continue;
    }
    if (match[1] || !mark) {
      fence=match[1];
      interrupt(at);
      codeUntil=0;
      continue;
    }
    if (at<codeUntil) continue;
    if (mark[0]==='`' && codeEnds.has(at)) {
      codeUntil=codeEnds.get(at)+mark.length;
      interrupt(at);
      continue;
    }
    if (open?.close===mark) {
      const tex=source.slice(open.body,at).trim();
      // Inline dollar signs must hug their expression. A dollar immediately
      // before a digit starts a price, rather than closing an earlier price.
      const price=mark==='$' && (/\s/.test(source[at-1]) || /\d/.test(source[token.lastIndex]) || tex.includes('\n'));
      if (tex && !price && (mark!==']' || /\\[a-zA-Z]{2,}/.test(tex))) {
        save(token.lastIndex,tex);
        continue;
      }
      open=null;
    }
    if (!pairs[mark] || (mark==='$' && /\s/.test(source[token.lastIndex]))) continue;
    if (open && open.close!=='$' && open.close!==']') continue;
    open={start:at,body:token.lastIndex,close:pairs[mark],display:mark!=='$' && mark!=='\\('};
  }
  interrupt(source.length);
  chunks.push(source.slice(cursor));
  return chunks.join('');
}

// The desktop process uses the same pattern to assign opaque file IDs.
// Exclude schemes and network paths. Never set an image URL from Markdown.
const localFilePattern=/(?<![!\\])(!?)\[([^\0\[\]\n]{0,240})\]\((<?)(?!\/\/)([^:<>\0\r\n\[\]]{1,4096}?\.(?:png|jpe?g|pdf|zip))(>?)\)/gi;
function localFile([bang,label,left,path,right]) {
  if (!!left!==!!right || path.startsWith('//') || (bang && !/\.(?:png|jpe?g)$/i.test(path))) return;
  return {label,target:path.replace(/\\([()])/g,'$1'),image:!!bang};
}
function* localReferences(text) {
  if (text.length>128*1024 || text.includes('\0')) return;
  for (const match of text.matchAll(localFilePattern)) {
    const ref=localFile(match.slice(1));
    if (ref) yield ref;
  }
}

// A deliberately small Markdown subset. Never parse reply HTML, create
// active URLs, load external images or evaluate code.
function renderReply(element,text,fileNode,{preview=false}={}) {
  const create=tag=>element.ownerDocument.createElement(tag);
  element.classList.add('reply');
  // An agent may return whole logs or pathological punctuation. Keep the full
  // text but avoid generating thousands of elements for those replies.
  if (text.length>128*1024 || text.includes('\0') || (text.match(/\n/g)?.length || 0)>2048 ||
      (text.match(/[*_`~|\[$]/g)?.length || 0)>12000) {
    element.textContent=text;
    return;
  }
  const formulas=new Map();
  let remaining=16384,count=0;
  function equation({tex,display,raw},block=false) {
    const node=create(block?'div':'span');
    // Leave active-content commands as source. KaTeX trust remains disabled
    // independently, including for commands produced by macro expansion.
    const active=/\\(?:href|url|includegraphics|html(?:Class|Id|Style|Data))\b/.test(tex);
    if (!preview && tex && !active && tex.length<=8192 && tex.length<=remaining && count<128) {
      remaining-=tex.length;
      count++;
      function typeset(engine) {
        try {
          engine.render(tex,node,{displayMode:display,trust:false,strict:'error',
            throwOnError:true,maxExpand:500,maxSize:20});
          node.className=display?'reply-math-display':'reply-math-inline';
        } catch {node.className='reply-math-source';node.textContent=raw;}
      }
      if (globalThis.katex) {
        typeset(globalThis.katex);
        return node;
      }
      if (typeof document!=='undefined') loadMath().then(engine=>{
        if (engine && node.isConnected) typeset(engine);
      });
    }
    node.className='reply-math-source';
    node.textContent=raw;
    return node;
  }
  const tags={'*':'em','_':'em','**':'strong','__':'strong','***':'strong','___':'strong','~~':'del'};
  function inline(parent,source) {
    const codeEnds=codeSpans(source);
    // Only a clipped notification may omit the final closing delimiter.
    const clipped=preview && source.endsWith('…');
    const syntax=/\0\d+\0|\\([\\*_`~[\]$])|`+|\*+|_+|~+/;
    const link=/(?<!!)\[([^\0\[\]\n]{1,240})\]\((https?:\/\/[^\0\s()<>]{1,2048})/;
    const endLink=clipped ? /(?:\)|$)/ : /\)/;
    const token=new RegExp([syntax.source,link.source+endLink.source,localFilePattern.source].join('|'),'gi');
    // Keep unfinished emphasis as text. Distinct markers can nest, so the
    // maximum stack depth is bounded by the number of supported markers.
    const frames=[{parts:[]}];
    function closeEmphasis() {
      const {marker,parts}=frames.pop();
      const formatted=create(tags[marker]);
      if (marker.length===3) {
        const emphasis=create('em');
        emphasis.append(...parts);
        formatted.append(emphasis);
      } else formatted.append(...parts);
      frames.at(-1).parts.push(formatted);
    }
    let cursor=0,match;
    while ((match=token.exec(source))) {
      const [,escaped,label,url]=match;
      let marker=match[0];
      const at=match.index;
      const frame=frames.at(-1), parts=frame.parts;
      // Closing * and ** can arrive together after nested emphasis.
      if (marker.length===3 && frames.length>=3 && marker===frame.marker+frames.at(-2).marker) {
        marker=frame.marker;
        token.lastIndex=at+marker.length;
      }
      const end=token.lastIndex;
      if (cursor<at) parts.push(source.slice(cursor,at));
      cursor=end;
      if (formulas.has(marker)) { parts.push(equation(formulas.get(marker))); continue; }
      if (escaped) { parts.push(escaped); continue; }
      if (match[4]!==undefined) {
        const ref=localFile(match.slice(4));
        parts.push((ref && fileNode?.(ref)) || marker);
        continue;
      }
      if (url) {
        if (preview) {
          // Link labels exclude brackets, so formatting here cannot recurse
          // into another link or invoke the file renderer.
          const caption=create('span');
          inline(caption,label);
          parts.push(caption);
          if (marker.endsWith('…')) parts.push('…');
          continue;
        }
        const address=create('span');
        address.className='reply-url';
        address.textContent=url;
        parts.push(label,' (',address,')');
        continue;
      }
      if (marker[0]==='`') {
        const close=codeEnds.get(at);
        if (close!==undefined || clipped) {
          const code=create('code');
          code.textContent=source.slice(end,close);
          parts.push(code);
          cursor=token.lastIndex=close===undefined?source.length:close+marker.length;
        } else parts.push(marker);
        continue;
      }
      const tag=tags[marker];
      const before=source[at-1] || '', after=source[end] || '';
      if (!tag || (marker[0]==='_' && /\w/.test(before) && /\w/.test(after)) ||
          (marker[0]==='*' && /\d/.test(before) && /\d/.test(after))) {
        parts.push(marker);
      } else if (frame.marker===marker && before.trim()) {
        closeEmphasis();
      } else if (after.trim() && !frames.some(f=>f.marker===marker)) {
        frames.push({marker,parts:[]});
      } else parts.push(marker);
    }
    frames.at(-1).parts.push(source.slice(cursor));
    while (frames.length>1) {
      if (clipped) { closeEmphasis(); continue; }
      const frame=frames.pop();
      frames.at(-1).parts.push(frame.marker,...frame.parts);
    }
    parent.append(...frames[0].parts);
  }

  const lines=protectMath(text.replace(/\r\n?/g,'\n'),formulas).split('\n');
  const cells=line=>line.trim().replace(/^\||\|$/g,'').split('|').map(cell=>cell.trim());
  const blocks=[];
  let paragraph=[], list=null;
  function flush() {
    if (!paragraph.length) return;
    const p=create('p');
    inline(p,paragraph.join('\n'));
    blocks.push(p);
    paragraph=[];
  }
  for (let i=0;i<lines.length;i++) {
    const line=lines[i];
    const item=/^\s*(?:[-+*]|(\d{1,6})[.)])\s+(.+)$/.exec(line);
    if (item) {
      flush();
      const kind=item[1]?'ol':'ul';
      if (list?.kind!==kind) {
        list={kind,node:create(kind)};
        if (item[1]) list.node.start=Number(item[1]);
        blocks.push(list.node);
      }
      const li=create('li');
      inline(li,item[2]);
      list.node.append(li);
      continue;
    }
    list=null;
    if (!line.trim()) { flush(); continue; }
    const formula=formulas.get(line.trim());
    if (formula?.display) {
      flush();
      blocks.push(equation(formula,true));
      continue;
    }
    const fence=/^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence) {
      flush();
      const start=++i;
      while (i<lines.length) {
        const end=lines[i].trim();
        if (end.startsWith(fence) && end.replaceAll(fence[0],'')==='') break;
        i++;
      }
      const pre=create('pre'), code=create('code');
      code.textContent=lines.slice(start,i).join('\n');
      pre.append(code);
      blocks.push(pre);
      continue;
    }
    const heading=/^ {0,3}(#{1,6})\s+(.+)$/.exec(line);
    if (heading) {
      flush();
      const node=create('h'+heading[1].length);
      inline(node,heading[2]);
      blocks.push(node);
      continue;
    }
    const quote=/^ {0,3}> ?/;
    if (quote.test(line)) {
      flush();
      const content=[line.replace(quote,'')];
      while (quote.test(lines[i+1])) content.push(lines[++i].replace(quote,''));
      const node=create('blockquote');
      inline(node,content.join('\n'));
      blocks.push(node);
      continue;
    }
    if (line.includes('|') && lines[i+1]?.includes('|')) {
      const header=cells(line), rule=cells(lines[i+1]);
      if (rule.length>=2 && rule.length<=16 && rule.length===header.length && rule.every(cell=>/^:?-{2,}:?$/.test(cell))) {
        flush();
        const scroll=create('div'), table=create('table'), head=create('thead'), body=create('tbody');
        scroll.className='reply-table';
        function row(parent,tag,values) {
          const tr=create('tr');
          for (const value of values) {
            const cell=create(tag);
            inline(cell,value);
            tr.append(cell);
          }
          parent.append(tr);
        }
        row(head,'th',header);
        i++;
        while (lines[i+1]?.includes('|')) {
          const values=cells(lines[i+1]);
          if (values.length!==header.length) break;
          row(body,'td',values);
          i++;
        }
        table.append(head,body);
        scroll.append(table);
        blocks.push(scroll);
        continue;
      }
    }
    paragraph.push(line);
  }
  flush();
  element.replaceChildren(...blocks);
}
if (typeof module!=='undefined') module.exports={renderReply,localReferences};
