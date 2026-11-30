'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {prepareModelCatalog}=require('../runtime/model-catalog.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-reasoning-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const sources=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()}});return {root,sources};}
test('per-model reasoning levels persist, stay isolated by source and survive unrelated edits',t=>{
 const {root,sources}=fixture(t),base={name:'One',baseUrl:'https://example.test/v1',apiKey:'fixture',models:['vendor-model','other']};
 const first=sources.save({...base,reasoningLevels:{'vendor-model':['high','low','medium']}})[0];
 assert.deepEqual(first.reasoningLevels,{'vendor-model':['low','medium','high']});
 sources.save({...base,name:'Two',reasoningLevels:{'vendor-model':['low','high']}});
 const reopened=new ModelSources({root});assert.deepEqual(reopened.list().map(s=>s.reasoningLevels['vendor-model']),[['low','medium','high'],['low','high']]);
 sources.save({...base,id:first.id,apiKey:'',enabled:false});assert.deepEqual(sources.list()[0].reasoningLevels,first.reasoningLevels);
 sources.save({...base,id:first.id,apiKey:'',models:['other']});assert.deepEqual(sources.list()[0].reasoningLevels,{});
 for(const reasoningLevels of [{'other':[]},{other:['invented']},{unselected:['low']},[]]){
  assert.throws(()=>sources.save({...base,reasoningLevels}),/思考|模型/);
 }
});
test('catalog publishes configured non-GPT efforts without changing other sources or native models',t=>{
 const {root,sources}=fixture(t),base={name:'Vendor',baseUrl:'https://example.test/v1',apiKey:'fixture',models:['vendor-model','native-model']};
 const one=sources.save({...base,reasoningLevels:{'vendor-model':['low','medium','high'],'native-model':['none','high']}})[0];
 const two=sources.save({...base,name:'Second',reasoningLevels:{'vendor-model':['low','high']}})[1];
 const native={slug:'native-model',visibility:'list',context_window:200000,supported_reasoning_levels:[{effort:'low'}],default_reasoning_level:'low'};
 fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[native]}));
 const result=prepareModelCatalog({codexHome:root,root,sources:sources.list()}),models=JSON.parse(fs.readFileSync(result.path)).models;
 const get=(source,id)=>models.find(m=>m.slug===encodeModel(source.id,id));
 assert.deepEqual(get(one,'vendor-model').supported_reasoning_levels.map(x=>x.effort),['low','medium','high']);assert.equal(get(one,'vendor-model').default_reasoning_level,'medium');
 assert.deepEqual(get(two,'vendor-model').supported_reasoning_levels.map(x=>x.effort),['low','high']);
 assert.deepEqual(get(one,'native-model').supported_reasoning_levels.map(x=>x.effort),['none','high']);
 assert.deepEqual(models.find(m=>m.slug==='native-model'),native);assert.deepEqual(get(one,'vendor-model').service_tiers,[]);
 sources.save({...base,id:one.id,apiKey:'',reasoningLevels:{}});
 const reset=JSON.parse(fs.readFileSync(prepareModelCatalog({codexHome:root,root,sources:sources.list()}).path)).models;
 assert.deepEqual(reset.find(m=>m.slug===encodeModel(one.id,'vendor-model')).supported_reasoning_levels.map(x=>x.effort),['low']);
});
