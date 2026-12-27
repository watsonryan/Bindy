'use strict';

// Everything is drawn at source resolution. Zoom changes only the canvas's
// display size, so a redaction baked into the outgoing PNG is fully opaque.
function drawMark(ctx,mark) {
  const {tool,x,y,endX,endY,text}=mark;
  const width=Math.max(2,Math.min(ctx.canvas.width,ctx.canvas.height)/120);
  const color='#ed3047';
  ctx.save();
  if (tool==='redact') {
    const left=Math.floor(Math.min(x,endX)),top=Math.floor(Math.min(y,endY));
    ctx.fillStyle='#000';
    ctx.fillRect(left,top,Math.ceil(Math.max(x,endX))-left,Math.ceil(Math.max(y,endY))-top);
  } else if (tool==='label') {
    const size=Math.max(16,width*4),pad=size/4;
    ctx.font='bold '+size+'px system-ui,sans-serif';
    ctx.textBaseline='middle';
    const w=Math.min(ctx.measureText(text).width+pad*2,ctx.canvas.width);
    const h=size+pad*2;
    const left=Math.max(0,Math.min(x,ctx.canvas.width-w)),top=Math.max(0,Math.min(y,ctx.canvas.height-h));
    ctx.fillStyle='#b10c29';
    ctx.fillRect(left,top,w,h);
    ctx.fillStyle='#fff';
    ctx.fillText(text,left+pad,top+h/2,w-pad*2);
  } else {
    ctx.lineCap=ctx.lineJoin='round';
    ctx.beginPath();
    if (tool==='box') ctx.rect(x,y,endX-x,endY-y);
    else {
      const a=Math.atan2(endY-y,endX-x);
      const length=Math.min(width*5,Math.hypot(endY-y,endX-x)*0.5);
      ctx.moveTo(x,y);
      ctx.lineTo(endX,endY);
      for (const offset of [-0.52,0.52]) {
        ctx.moveTo(endX,endY);
        ctx.lineTo(endX-length*Math.cos(a+offset),endY-length*Math.sin(a+offset));
      }
    }
    ctx.strokeStyle='white';
    ctx.lineWidth=width*1.55;
    ctx.stroke();
    ctx.strokeStyle=color;
    ctx.lineWidth=width;
    ctx.stroke();
  }
  ctx.restore();
}

function openMarkup(file,apply) {
  if ($('markup')) return;
  const dialog=el('dialog'),title=el('h2',null,'Mark up screenshot'),bar=el('div','markupBar');
  dialog.id='markup';
  title.id='markupTitle';
  dialog.setAttribute('aria-labelledby',title.id);
  const toolbar=el('div','markupTools'),stage=el('div','markupStage');
  const image=new Image(),canvas=el('canvas'),ctx=canvas.getContext('2d');
  canvas.id='markupCanvas';
  canvas.setAttribute('aria-label','Screenshot being edited');
  const hint=el('p','markupHint'),error=el('p','markupError'),actions=el('div','markupActions');
  error.setAttribute('role','alert');
  const label=el('input');
  label.id='markupLabel';
  label.placeholder='Label text';
  label.maxLength=80;
  label.spellcheck=false;
  label.setAttribute('aria-label','Label text');
  const marks=[];
  let tool='arrow',drawing,busy=false,loaded=false,discarding=false,frame;
  function button(id,text,click) {
    const node=el('button',null,text);
    if (id) node.id=id;
    node.onclick=click;
    return node;
  }
  const zoom=button('markupZoom','100%',()=>{
    const full=stage.classList.toggle('fullSize');
    zoom.textContent=full?'Fit':'100%';
  });
  const undo=button('markupUndo','Undo',()=>{
    marks.pop();
    update();
    paint();
  });
  const cancel=button('markupCancel','Cancel',dismiss);
  const commit=button('markupApply','Apply',save);
  commit.className='primary';
  bar.append(title,zoom);
  toolbar.setAttribute('role','group');
  toolbar.setAttribute('aria-label','Drawing tools');
  for (const [value,name] of [['arrow','Arrow'],['box','Rectangle'],['label','Text'],['redact','Redact']]) {
    const control=button('',name,()=>{
      tool=value;
      update();
      if (tool==='label') label.focus();
    });
    control.dataset.tool=value;
    toolbar.append(control);
  }
  function update(message='') {
    discarding=false;
    cancel.textContent='Cancel';
    error.textContent=message;
    label.hidden=tool!=='label';
    hint.textContent=({
      arrow:'Drag from the tail to the tip of the arrow.',
      box:'Drag diagonally to outline a region.',
      label:'Enter a label, then click to place it.',
      redact:'Drag to cover private details. Apply replaces the attachment permanently.'
    })[tool];
    const locked=busy || !!drawing;
    for (const control of toolbar.children) {
      control.setAttribute('aria-pressed',String(control.dataset.tool===tool));
      control.disabled=locked;
    }
    label.disabled=cancel.disabled=locked;
    zoom.disabled=locked || !loaded;
    undo.disabled=commit.disabled=locked || !marks.length;
    commit.textContent=busy?'Applying…':'Apply';
  }
  function paint() {
    cancelAnimationFrame(frame);
    if (!loaded) return;
    ctx.clearRect(0,0,canvas.width,canvas.height);
    ctx.drawImage(image,0,0);
    for (const mark of marks) drawMark(ctx,mark);
    if (drawing) drawMark(ctx,drawing);
  }
  // Map the pointer to actual pixels, including in scrollable 100% mode.
  function point(event) {
    const r=canvas.getBoundingClientRect();
    return {
      endX:Math.max(0,Math.min(canvas.width,(event.clientX-r.left)*canvas.width/r.width)),
      endY:Math.max(0,Math.min(canvas.height,(event.clientY-r.top)*canvas.height/r.height))
    };
  }
  canvas.onpointerdown=e=>{
    if (!loaded || busy || drawing || e.button!==0) return;
    if (marks.length>=100) return update('Apply these edits before adding more.');
    if (tool==='label' && !label.value.trim()) {
      label.focus();
      return update('Enter a label first.');
    }
    const {endX:x,endY:y}=point(e);
    canvas.setPointerCapture(e.pointerId);
    drawing={pointer:e.pointerId,tool,x,y,endX:x,endY:y,text:label.value.trim()};
    update();
    paint();
  };
  canvas.onpointermove=e=>{
    if (drawing?.pointer!==e.pointerId) return;
    Object.assign(drawing,point(e));
    cancelAnimationFrame(frame);
    frame=requestAnimationFrame(paint);
  };
  canvas.onpointerup=e=>{
    if (drawing?.pointer!==e.pointerId) return;
    const mark=Object.assign(drawing,point(e));
    const dx=Math.abs(mark.x-mark.endX),dy=Math.abs(mark.y-mark.endY);
    if (tool==='label' || (tool==='arrow'?Math.hypot(dx,dy):Math.min(dx,dy))>=1) marks.push(mark);
    drawing=null;
    update();
    paint();
  };
  canvas.onlostpointercapture=()=>{
    if (drawing) {
      drawing=null;
      update();
      paint();
    }
  };
  function dismiss() {
    if (busy || drawing) return;
    if (marks.length && !discarding) {
      discarding=true;
      cancel.textContent='Discard edits';
      error.textContent='Discarding keeps the original attachment, including any private details.';
      return;
    }
    dialog.close();
  }
  async function save() {
    if (busy || drawing || !marks.length) return;
    busy=true;
    update();
    let message;
    try {
      // Use freshly encoded, flattened pixels. Never send drawing commands,
      // original image bytes, or an underlying file path as part of an edit.
      paint();
      const blob=await new Promise(resolve=>canvas.toBlob(resolve,'image/png'));
      if (blob.size>8*1024*1024) message='Edited image exceeds 8 MiB. Try a smaller screenshot.';
      else {
        const result=await apply(new Uint8Array(await blob.arrayBuffer()));
        if (!result.error) return dialog.close();
        message=result.error;
      }
    } catch { message='Couldn’t apply these edits. Try again or discard them.'; }
    busy=false;
    update(message);
  }
  dialog.oncancel=e=>{e.preventDefault();dismiss();};
  dialog.onkeydown=e=>{
    if (e.target!==label && (e.metaKey || e.ctrlKey) && e.key==='z') {
      e.preventDefault();
      undo.click();
    }
  };
  dialog.onclose=()=>{
    loaded=false;
    cancelAnimationFrame(frame);
    image.onload=image.onerror=null;
    image.removeAttribute('src');
    canvas.width=canvas.height=0;
    dialog.remove();
  };
  image.onload=()=>{
    loaded=true;
    canvas.width=image.naturalWidth;
    canvas.height=image.naturalHeight;
    paint();
    update();
  };
  image.onerror=()=>update('Couldn’t decode this image. Try a different screenshot.');
  stage.append(canvas);
  actions.append(undo,cancel,commit);
  dialog.append(bar,toolbar,label,stage,hint,error,actions);
  document.body.append(dialog);
  update();
  dialog.showModal();
  image.src=file.preview;
}
