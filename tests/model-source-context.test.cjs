'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {prepareModelCatalog}=require('../runtime/model-catalog.cjs');
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-source-context-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,sources:new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()}})};}

test('source context windows persist per model and per Key, preserve unrelated edits, and reset explicitly',t=>{
 const {root,sources}=fixture(t),base={name:'One',baseUrl:'https://example.test/v1',apiKey:'fixture-only',models:['vendor-model','gpt-6.2-sol']};
 const one=sources.save({...base,contextWindows:{'vendor-model':200000,'gpt-6.2-sol':1000000},reasoningLevels:{'vendor-model':['low','high']}})[0];
 sources.save({...base,name:'Two',contextWindows:{'vendor-model':64000}});
 assert.deepEqual(new ModelSources({root}).list().map(s=>s.contextWindows),[{'vendor-model':200000,'gpt-6.2-sol':1000000},{'vendor-model':64000}]);
 const identity=sources.identity(one.id);
 sources.save({...base,id:one.id,apiKey:'',name:'Renamed'});
 assert.deepEqual(sources.list()[0].contextWindows,one.contextWindows);
 assert.equal(sources.identity(one.id),identity,'window edits retain the same Key identity');
 sources.save({...base,id:one.id,apiKey:'',models:['vendor-model']});
 assert.deepEqual(sources.list()[0].contextWindows,{'vendor-model':200000});
 assert.deepEqual(sources.list()[0].reasoningLevels,{'vendor-model':['low','high']});
 sources.save({...base,id:one.id,apiKey:'',contextWindows:{}});
 assert.deepEqual(sources.list()[0].contextWindows,{});
 assert.deepEqual(sources.list()[1].contextWindows,{'vendor-model':64000});
 assert(!JSON.stringify(sources.list()).includes('fixture-only'));
});

test('invalid context windows fail before changing stored source settings',t=>{
 const {sources}=fixture(t),base={name:'One',baseUrl:'https://example.test/v1',apiKey:'fixture-only',models:['vendor-model']};
 const source=sources.save(base)[0],before=fs.readFileSync(sources.file,'utf8');
 for(const contextWindows of [null,[],42,{'missing-model':500000},...['500000',0,-1,1.5,NaN,Infinity,Number.MAX_SAFE_INTEGER+1,true,null].map(v=>({'vendor-model':v}))]){
  assert.throws(()=>sources.save({...base,id:source.id,contextWindows}),/上下文/);
  assert.equal(fs.readFileSync(sources.file,'utf8'),before);
 }
});

test('context overrides affect only the configured alias and restore native or conservative defaults when cleared',t=>{
 const {root,sources}=fixture(t),base={name:'One',baseUrl:'https://example.test/v1',apiKey:'fixture-only',models:['vendor-model','gpt-6.2-sol']};
 const one=sources.save({...base,contextWindows:{'vendor-model':200000,'gpt-6.2-sol':1000000}})[0];
 const two=sources.save({...base,name:'Two',contextWindows:{'vendor-model':64000}})[1];
 const template={slug:'gpt-6.2-sol',context_window:272000,max_context_window:922000,effective_context_window_percent:95};
 const original=JSON.stringify({models:[template]});fs.writeFileSync(path.join(root,'models_cache.json'),original);
 const catalog=()=>JSON.parse(fs.readFileSync(prepareModelCatalog({codexHome:root,root,sources:sources.list()}).path)).models;
 let models=catalog();const get=(source,id)=>models.find(m=>m.slug===encodeModel(source.id,id));
 assert.equal(get(one,'vendor-model').context_window,200000);assert.equal(get(one,'vendor-model').max_context_window,200000);
 assert.equal(get(two,'vendor-model').context_window,64000);
 assert.equal(get(one,'gpt-6.2-sol').context_window,1000000);assert.equal(get(one,'gpt-6.2-sol').max_context_window,1000000);
 assert.equal(get(one,'gpt-6.2-sol').effective_context_window_percent,95);
 assert.equal(get(two,'gpt-6.2-sol').context_window,500000);
 assert.equal(models.find(m=>m.slug==='gpt-6.2-sol').context_window,500000);
 assert.equal(get(one,'vendor-model').default_reasoning_level,'low');assert.deepEqual(get(one,'vendor-model').service_tiers,[]);
 sources.save({...base,id:one.id,apiKey:'',contextWindows:{}});models=catalog();
 assert.equal(get(one,'vendor-model').context_window,128000);assert.equal(get(one,'gpt-6.2-sol').context_window,500000);
 assert.equal(fs.readFileSync(path.join(root,'models_cache.json'),'utf8'),original);
});
