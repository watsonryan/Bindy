'use strict';
function fitBounds(bounds,area) {
  const width=Math.min(bounds.width,area.width), height=Math.min(bounds.height,area.height);
  const x=Math.max(area.x,Math.min(Math.round(bounds.x),area.x+area.width-width));
  const y=Math.max(area.y,Math.min(Math.round(bounds.y),area.y+area.height-height));
  return {x,y,width,height};
}
function moveToDisplay(b,from,to) {
  return fitBounds({...b,x:to.x+to.width-(from.x+from.width-b.x),
    y:to.y+to.height-(from.y+from.height-b.y)},to);
}
// Explicit user actions can follow the pointer. Background notifications stay put.
function followPointer(win,screen) {
  const b=win.getBounds(), from=screen.getDisplayMatching(b);
  const to=screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  if (from.id!==to.id) win.setBounds(moveToDisplay(b,from.workArea,to.workArea));
}
module.exports={fitBounds,moveToDisplay,followPointer};
