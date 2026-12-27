'use strict';

// A figure receives only a validated data URL from the desktop process.
// Never turn agent-supplied text into a navigation or a file:// URL.
function replyFiles(api,refs,layout,cache=new Map()) {
  if (!api?.replyFile || !refs?.length) return;
  const ids=new Map(refs);
  const node=(tag,cls,text='')=>{
    const el=document.createElement(tag);
    el.className=cls;
    el.textContent=text;
    return el;
  };
  const show=navigator.platform.startsWith('Mac')?'Show in Finder':'Show in folder';
  function reveal(button,id) {
    button.onclick=async()=>{
      button.disabled=true;
      const result=await api.replyFile({id,action:'reveal'}).catch(()=>null);
      button.disabled=false;
      if (!result?.ok) {
        button.textContent='File unavailable · '+button.title.split('\n').at(-1);
        button.disabled=true;
      }
    };
  }
  function view(image,id,name) {
    const dialog=node('dialog','figure-view');
    dialog.setAttribute('aria-label',image.alt);
    const bar=node('div','figure-bar'),title=node('strong','',image.alt);
    const size=node('button','','100%'),locate=node('button','',show),close=node('button','','Close');
    locate.title=name;
    reveal(locate,id);
    close.onclick=()=>dialog.close();
    bar.append(title,size,locate,close);
    const area=node('div','figure-area'),full=image.cloneNode();
    area.tabIndex=0;
    area.append(full);
    dialog.append(bar,area);
    const toggle=(x=.5,y=.5)=>{
      const actual=area.classList.toggle('actual');
      size.textContent=actual?'Fit':'100%';
      if (actual) {
        area.scrollLeft=full.width*x-area.clientWidth/2;
        area.scrollTop=full.height*y-area.clientHeight/2;
      }
    };
    size.onclick=()=>toggle();
    full.onclick=e=>toggle(e.offsetX/full.width,e.offsetY/full.height);
    dialog.onkeydown=e=>e.stopPropagation();
    dialog.onclose=()=>{dialog.remove();layout?.();};
    document.body.append(dialog);
    dialog.showModal();
    layout?.();
  }
  return ({image,label,target})=>{
    const id=ids.get(target);
    if (!id) return;
    const name=target.split('/').at(-1),caption=label || name;
    if (!image) {
      const button=node('button','reply-file',caption);
      button.dataset.type=name.split('.').at(-1).toUpperCase();
      button.title=show+'\n'+target;
      button.setAttribute('aria-label',show+' · '+caption);
      reveal(button,id);
      return button;
    }
    const slot=node('span','figure-slot',caption+' · Loading…');
    slot.title=target;
    // Only read figures near the viewport. Rerendering a streamed answer
    // or opening a long history should not decode every plot at once.
    const observer=new IntersectionObserver(async entries=>{
      if (!slot.isConnected) return observer.disconnect();
      if (!entries.some(e=>e.isIntersecting)) return;
      observer.disconnect();
      const previous=cache.get(target);
      const result=await api.replyFile({id,action:'preview',version:previous?.version}).catch(()=>null);
      if (!slot.isConnected) return;
      const reusable=result?.unchanged && previous?.img;
      const img=reusable ? (reusable.isConnected?reusable.cloneNode():reusable) : node('img','reply-figure');
      try {
        if (!reusable) {
          if (!/^data:image\/(?:png|jpeg);base64,/.test(result?.src)) throw Error();
          img.src=result.src;
          await img.decode();
        }
      } catch {
        slot.textContent=caption+' · Preview unavailable\n'+target;
        slot.classList.add('unavailable');
        layout?.();
        return;
      }
      if (!slot.isConnected) return;
      img.alt=caption;
      img.draggable=false;
      // Retain at most two plots per conversation, never an entire history.
      // Dropping the parent button releases its closure over the previous view.
      if (img.naturalWidth*img.naturalHeight<=12000000) {
        cache.delete(target);
        if (cache.size>=2) cache.delete(cache.keys().next().value);
        cache.set(target,{img,version:result.version||previous?.version});
      }
      const scroll=slot.closest('.chat-scroll');
      const end=scroll && scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight<48;
      const open=node('button','figure-open');
      open.title='Enlarge · '+img.naturalWidth+' × '+img.naturalHeight;
      open.onclick=()=>view(img,id,name);
      open.append(img,node('span','figure-caption',caption));
      slot.replaceChildren(open);
      if (end) scroll.scrollTop=scroll.scrollHeight;
      layout?.();
    },{rootMargin:'360px'});
    observer.observe(slot);
    return slot;
  };
}
