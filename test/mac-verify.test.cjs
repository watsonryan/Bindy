'use strict';
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {guidedMode,actionFor,matchesTarget,windowCaptureArgs}=require('./mac-verify.cjs');
test('automated native capture insists on a single nonzero fixture window ID',()=>{
  assert.deepEqual(windowCaptureArgs('window:437:0','out.png'),['-x','-o','-l437','-t','png','out.png']);
  for (const value of ['screen:1:0','window:0:0','window:42:0 -i',null,undefined]) {
    assert.throws(()=>windowCaptureArgs(value,'out.png'));
  }
});

test('the native picker and selection require an explicit guided run and a fresh local key',()=>{
  assert.equal(guidedMode([]),false);
  assert.equal(guidedMode(['--guided']),true);
  assert.throws(()=>guidedMode(['--guided','typo']));
  assert.throws(()=>guidedMode(['--guide']));
  const press={key:'p',type:'keyDown'};
  assert.equal(actionFor(press),'picker');
  assert.equal(actionFor({...press,key:'s'}),'selection');
  for (const change of [{key:'x'},{type:'keyUp'},{isAutoRepeat:true},{meta:true},{control:true},{alt:true}])
    assert.equal(actionFor({...press,...change}),undefined);
});
test('preview checks distinguish the two target colors from blank or swapped images',()=>{
  const left=[25,97,231],right=[242,135,29];
  assert(matchesTarget(left,right));
  assert(!matchesTarget(right,left));
  assert(!matchesTarget(left,left));
  assert(!matchesTarget([255,255,255],[255,255,255]));
});
