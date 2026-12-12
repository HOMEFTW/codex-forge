'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

test('Dec09 settings search keeps Forge in navigation but only queries native detail catalogs',async()=>{
  const {patchDec09Factory}=await import('../scripts/native-dec09-patch.mjs');
  const source=`E0CP(e,t,a){
    const group={slugs:["plugins-settings","file-type-handlers"]};
    const eD=e=>{if("codex-micro"===e)return "micro";return e};
    function icons(){(0,eL.y)(e.slug,ee);(0,eL.y)("section"===e.kind?e.panelSlug:e.sectionSlug,y)}
    function load(){(0,eT.OU)(1);(0,eT.OU)(2);(0,eT.OU)(3)}
    const eN=[...group.slugs,"billing"];
    return {titles:eN.map(eD),sections:eN.filter(t=>"billing"!==t||null==e)};
  }`;
  const patched=patchDec09Factory(source,'E0CP');
  const search=vm.runInNewContext('({'+patched+'}).E0CP');
  assert(search(null).titles.includes('Codex Forge 插件设置'));
  assert.deepEqual([...search(null).sections],['plugins-settings','file-type-handlers','billing']);
  assert.deepEqual([...search('account').sections],['plugins-settings','file-type-handlers']);
});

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
