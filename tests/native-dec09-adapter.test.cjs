'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

test('Dec09 registers Forge against the native tab map without loading private UI dependencies',async()=>{
  const {patchDec09Factory}=await import('../scripts/native-dec09-patch.mjs');
  const extension=fs.readFileSync(require.resolve('../runtime/native-tabs-renderer.js'),'utf8');
  const source='EpL9:(function(e,t,n){let s=new Map;function o(e){return s.get(e)}n.d(t,{},{Br:o,v:function(e,t,n){const tab={...n,Component:t};s.set(e,tab);return tab}})})';
  const exports={},load=name=>{throw Error('Eager native dependency: '+name);};
  load.d=(target,getters,values)=>{Object.assign(target,values);for(const [key,get] of Object.entries(getters))Object.defineProperty(target,key,{get});};
  vm.runInNewContext('({'+patchDec09Factory(source,'EpL9',extension)+'}).EpL9({},exports,load)',{exports,load});
  assert.equal(typeof exports.__forgeRememberScope,'function');
  const registered=exports.Br('fast-workspace');
  assert.equal(typeof registered.Component,'function');
  assert.equal(registered.allowFullWidth,true);
  assert.throws(()=>patchDec09Factory(source.replace('let s=new Map','let s=[]'),'EpL9',extension));
});
