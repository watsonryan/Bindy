'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {fitBounds,moveToDisplay}=require('../src/display.cjs');
const left={x:-1920,y:-230,width:1920,height:1040};
const laptop={x:0,y:24,width:1440,height:848};
test('an expanded panel refits after display removal and shrinks on a small screen',()=>{
  const off={x:-1840,y:-224,width:950,height:780};
  assert.deepEqual(fitBounds(off,laptop),{x:0,y:24,width:950,height:780});
  assert.deepEqual(fitBounds(off,{...laptop,width:620,height:520}),{x:0,y:24,width:620,height:520});
});
test('explicit shortcuts move to the pointer display preserving the distance to the screen edges',()=>{
  const initial={x:1256,y:702,width:154,height:150};
  assert.deepEqual(moveToDisplay(initial,laptop,left),{x:-184,y:640,width:154,height:150});
  assert.deepEqual(moveToDisplay(initial,laptop,laptop),initial);
});
