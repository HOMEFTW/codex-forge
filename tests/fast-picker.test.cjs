'use strict';
const test=require('node:test'), assert=require('node:assert/strict'), fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {applyFastModelSettings,modelOptions,validateModelSelection}=require('../runtime/model-catalog.cjs');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {readOfficial}=require('../plugins/forge.fast/picker.cjs');
const sol='gpt-6.2-sol', astra='gpt-6.2-astra', efforts=['low','medium','high','xhigh','max','ultra'];
const astra63='gpt-6.3-astra';
test('Fast uses direct Responses tools for third-party sources without changing native GPT or the cache',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-direct-tools-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const gemini='gemini-4-neon', other='vendor/other-model', gpt='openai/gpt-6.3-astra';
 const native={slug:sol,visibility:'list',tool_mode:'code_mode_only',use_responses_lite:true,shell_type:'unified_exec'};
 const catalog={models:[native,{...native,slug:gemini}]};
 const cache=path.join(root,'models_cache.json');fs.writeFileSync(cache,JSON.stringify(catalog));
 const key={id:'c'.repeat(24),name:'Fixture',enabled:true,models:[gemini,other,sol,gpt],
  reasoningLevels:{[gemini]:['high','xhigh']},contextWindows:{[gemini]:300000}};
 const registry={root,status:()=>({enabled:true}),settings:()=>({enableTerra:false})};
 const file=applyFastModelSettings({registry,codexHome:root,env:{},sources:[key]}).path;
 const models=JSON.parse(fs.readFileSync(file)).models;
 const alias=id=>models.find(m=>m.slug===encodeModel(key.id,id));
 const mode=m=>[m.tool_mode,m.use_responses_lite];
 for(const id of [gemini,other]){
  assert.deepEqual(mode(alias(id)),['direct',false]);
  assert.equal(alias(id).shell_type,'unified_exec');
  assert.equal(alias(id).auto_review_model_override,alias(id).slug);
 }
 for(const m of [models[0],models[1],alias(sol),alias(gpt)])assert.deepEqual(mode(m),mode(native));
 assert.deepEqual(alias(gemini).supported_reasoning_levels.map(row=>row.effort),['high','xhigh']);
 assert.equal(alias(gemini).context_window,300000);
 assert.deepEqual(JSON.parse(fs.readFileSync(cache)),catalog);
});
test('Fast adds GPT-6.3 Astra to stale catalogs and keeps extra key settings independent',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-astra63-picker-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const cache=path.join(root,'models_cache.json');
 const catalog={models:[{slug:astra,visibility:'list',context_window:500000,max_context_window:872000}]};
 fs.writeFileSync(cache,JSON.stringify(catalog));
 const key={id:'b'.repeat(24),name:'Extra',enabled:true,models:[astra63],reasoningLevels:{[astra63]:['high','max']},
  contextWindows:{[astra63]:384000},detectedServiceTiers:{[astra63]:[]}};
 let enabled=true,settings={enableTerra:false,hiddenModels:[astra63],ultrafastModels:[astra63]};
 const registry={root,status:()=>({enabled}),settings:()=>settings};
 const overlay=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources:[key]}).path)).models;
 const models=overlay(),base=models.find(m=>m.slug===astra63),extra=models.find(m=>m.slug===encodeModel(key.id,astra63));
 assert.deepEqual(modelOptions({codexHome:root,settings}).find(m=>m.id===astra63),{id:astra63,name:'GPT-6.3-Astra',fast:true,ultrafast:false});
 assert.equal(base.visibility,'hide');assert.equal(base.default_reasoning_level,'low');
 assert.deepEqual(base.supported_reasoning_levels.map(row=>row.effort),[...efforts,'persistent']);
 assert.deepEqual(base.service_tiers.map(row=>row.id),['priority']);
 assert.deepEqual([base.context_window,base.max_context_window],[272000,872000]);
 assert.equal(extra.visibility,'list');assert.deepEqual(extra.supported_reasoning_levels.map(row=>row.effort),['high','max']);
 assert.deepEqual(extra.service_tiers,[]);assert.deepEqual([extra.context_window,extra.max_context_window],[384000,384000]);
 assert.deepEqual(JSON.parse(fs.readFileSync(cache)),catalog);
 enabled=false;assert(!overlay().some(m=>m.slug===astra63||m.slug===extra.slug));
 enabled=true;settings={enableTerra:false};
 const native={...base,visibility:'list',display_name:'Host Astra',context_window:400000,supported_reasoning_levels:[{effort:'high'}],default_reasoning_level:'high',service_tiers:[]};
 fs.writeFileSync(cache,JSON.stringify({models:[...catalog.models,native]}));
 assert.deepEqual(overlay().find(m=>m.slug===astra63),{...native,auto_review_model_override:astra63});
});
test('Fast owns picker visibility and repairs none-only reasoning without changing cache or saved model selections',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-fast-picker-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const stale=slug=>({slug,visibility:'list',default_reasoning_level:'none',supported_reasoning_levels:[{effort:'none'}],supports_reasoning_effort_updates:false});
 const catalog={models:[stale(sol),stale(astra),stale('gpt-daybreak-red-latest'),stale('vendor-only'),{...stale('gpt-6-astra'),visibility:'hide'}]};
 const cache=path.join(root,'models_cache.json');fs.writeFileSync(cache,JSON.stringify(catalog));
 const store=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:s=>s.toString()},
   fetchImpl:async()=>Response.json({data:[{id:sol,supportedReasoningEfforts:[{reasoningEffort:'high'},{reasoningEffort:'ultra'}],service_tiers:[{id:'priority'},{id:'ultrafast'}]},{id:astra,reasoning_efforts:[],service_tiers:[]},{id:'vendor-only'}]})});
 const base={baseUrl:'https://example.test/v1',apiKey:'fixture',models:[sol,astra,'vendor-only','gpt-6-astra','gpt-daybreak-red-latest']};
 const [one]=store.save({...base,name:'One'});const two=store.save({...base,name:'Two',reasoningLevels:{[sol]:['max']}})[1];
 const picker=require('../plugins/forge.fast/picker.cjs');
 const found=await store.discover(one.id,picker.discovered);
 assert.deepEqual(found.models,[astra,sol,'vendor-only']);assert.deepEqual(found.detectedReasoningLevels[sol],['high','ultra']);assert.deepEqual(found.detectedServiceTiers,{[sol]:['priority','ultrafast'],[astra]:[]});
 store.save({...base,id:one.id,name:'One',apiKey:'',detectedReasoningLevels:found.detectedReasoningLevels,detectedServiceTiers:found.detectedServiceTiers});
 let enabled=true,hiddenModels=[],ultrafastModels=[];
 const registry={root,status:()=>({enabled}),settings:()=>({enableTerra:false,defaultSpeed:'native',hiddenModels,ultrafastModels})};
 const overlay=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources:store.list()}).path)).models;
 const models=overlay(),get=(id,list=models)=>list.find(m=>m.slug===id);
 for(const id of [sol,astra]){assert.deepEqual(get(id).supported_reasoning_levels.map(x=>x.effort),efforts);assert.equal(get(id).supports_reasoning_effort_updates,true);}
 assert.deepEqual(get(encodeModel(one.id,sol)).supported_reasoning_levels.map(x=>x.effort),['high','ultra']);assert.deepEqual(get(encodeModel(one.id,sol)).service_tiers.map(x=>x.id),['priority','ultrafast']);assert.deepEqual(get(encodeModel(one.id,astra)).service_tiers,[]);
 assert.deepEqual(get(encodeModel(one.id,astra)).supported_reasoning_levels.map(x=>x.effort),['none']);
 assert.equal(get(encodeModel(one.id,astra)).default_reasoning_level,'none');
 assert.equal(get(encodeModel(one.id,astra)).supports_reasoning_effort_updates,false);
 assert.deepEqual(get(encodeModel(two.id,sol)).supported_reasoning_levels.map(x=>x.effort),['max']);
 assert.deepEqual(get(encodeModel(two.id,astra)).supported_reasoning_levels.map(x=>x.effort),efforts);
 for(const id of ['vendor-only','gpt-daybreak-red-latest','gpt-6-astra']){
  assert.equal(get(id).visibility,'hide');
  for(const source of [one,two])assert.equal(get(encodeModel(source.id,id)).visibility,'list');
 }
 assert.deepEqual(store.list()[0].models,base.models);
 assert.deepEqual(modelOptions({codexHome:root,settings:{enableTerra:false}}).map(x=>x.id),[sol,astra,astra63]);
 assert.throws(()=>validateModelSelection({hiddenModels:[sol,astra,astra63],enableTerra:false},{codexHome:root}),/至少保留/);
 hiddenModels=[sol];const filtered=overlay();assert.equal(get(sol,filtered).visibility,'hide');
 for(const source of [one,two])assert.equal(get(encodeModel(source.id,sol),filtered).visibility,'list');
 enabled=false;const disabled=overlay();assert.deepEqual(get(astra,disabled),catalog.models[1]);assert.equal(get('vendor-only',disabled).visibility,'list');assert(!disabled.some(m=>m.slug.startsWith('forge-source/')));
 enabled=true;ultrafastModels=[astra];assert.deepEqual(get(encodeModel(one.id,astra),overlay()).service_tiers.map(x=>x.id),['ultrafast']);
 store.save({...base,id:one.id,name:'One',apiKey:'new-fixture'});assert.deepEqual(store.list()[0].detectedReasoningLevels,{});assert.deepEqual(store.list()[0].detectedServiceTiers,{});
 assert.deepEqual(JSON.parse(fs.readFileSync(cache)),catalog);
});

test('Fast refreshes stale default windows without overriding explicit catalogs or per-Key windows',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-fast-windows-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const legacy={slug:'gpt-6-astra',context_window:1050000,max_context_window:1050000};
 const placeholder={slug:sol,context_window:272000,max_context_window:272000,supports_reasoning_effort_updates:false,supported_reasoning_levels:[{effort:'none'}]};
 const limited={slug:astra,context_window:192000,max_context_window:192000};
 const catalog={models:[legacy,placeholder,limited]},cache=path.join(root,'models_cache.json');
 fs.writeFileSync(cache,JSON.stringify(catalog));
 const key={id:'a'.repeat(24),name:'Fixture',enabled:true,models:[legacy.slug],contextWindows:{[legacy.slug]:1000000}};
 const registry={root,status:()=>({enabled:true}),settings:()=>({enableTerra:false,defaultSpeed:'native'})};
 const overlay=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources:[key]}).path)).models;
 const models=overlay(),[defaultAstra,defaultSol,limitedAstra]=models,extraAstra=models.at(-1);
 assert.deepEqual([defaultAstra.context_window,defaultAstra.max_context_window],[272000,872000]);
 assert.deepEqual([defaultSol.context_window,defaultSol.max_context_window],[500000,872000]);
 assert.equal(limitedAstra.context_window,192000);
 assert.equal(extraAstra.slug,encodeModel(key.id,legacy.slug));
 assert.deepEqual([extraAstra.context_window,extraAstra.max_context_window],[1000000,1000000]);
 assert.deepEqual(JSON.parse(fs.readFileSync(cache)),catalog);
 fs.copyFileSync(cache,path.join(root,'explicit.json'));
 fs.writeFileSync(path.join(root,'config.toml'),'model_catalog_json = "explicit.json"\n');
 assert.equal(overlay()[0].context_window,legacy.context_window);
});

test('Fast exposes saved models for an enabled extra key even when they are absent from the official picker',async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-extra-picker-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const custom='vendor-model', unsaved='vendor-unsaved';
 const models=[sol,custom].map(slug=>({slug,visibility:'list',context_window:272000,supported_reasoning_levels:[{effort:'low'}]}));
 fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models}));
 const sources=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:s=>s.toString()},
   fetchImpl:async()=>Response.json({data:[{id:custom},{id:unsaved}]})});
 const config={name:'Extra key',apiKey:'fixture',baseUrl:'https://example.test/v1',models:[custom]};
 const [source]=sources.save(config);
 assert.deepEqual(await sources.discover(source.id),[custom,unsaved]);
 const registry={root,status:()=>({enabled:true}),settings:()=>({})};
 const list=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources:sources.list()}).path)).models;
 const alias=encodeModel(source.id,custom), first=list();
 assert.equal(first.find(model=>model.slug===custom).visibility,'hide');
 assert.equal(first.find(model=>model.slug===alias).visibility,'list');
 assert(!first.some(model=>model.slug===encodeModel(source.id,unsaved)));
 sources.save({...config,id:source.id,apiKey:'',enabled:false});
 assert(!list().some(model=>model.slug===alias));
});

test('official Codex catalog detects Ultra for Sol and Astra',{skip:!process.env.FORGE_NATIVE_CODEX},()=>{
 const models=readOfficial(process.env.FORGE_NATIVE_CODEX),byId=new Map(models.map(model=>[model.id,model]));
 for(const id of [sol,astra]){
  const model=byId.get(id);assert(model,`official catalog omitted ${id}`);
  assert(model.efforts.includes('ultra'),`${id} did not advertise ultra`);
  assert.equal(model.multiAgentVersion,'v2');assert.equal(model.multiAgentEffort,'xhigh');
 }
});

test('Fast repairs a refreshed name-only Astra cache for settings and startup without losing visibility or per-key limits',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-picker-refresh-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const cache=path.join(root,'models_cache.json');
 const placeholder={slug:astra63,display_name:astra63,visibility:'list',supported_in_api:true,priority:50,context_window:272000,max_context_window:272000,
  input_modalities:['text'],supports_reasoning_effort_updates:false,supported_reasoning_levels:[{effort:'none'}],default_reasoning_level:'none',service_tiers:[]};
 const stale={models:[{slug:sol,visibility:'list'},placeholder]};
 const settings={enableTerra:false,hiddenModels:[sol]};
 const registry={root,status:()=>({enabled:true}),settings:()=>settings};
 const source={id:'f'.repeat(24),enabled:true,name:'Extra',models:[astra63],contextWindows:{[astra63]:128000},detectedReasoningLevels:{[astra63]:['none']},detectedServiceTiers:{[astra63]:[]}};
 const load=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources:[source]}).path)).models;
 fs.writeFileSync(cache,JSON.stringify(stale));
 assert.deepEqual(modelOptions({codexHome:root,settings}).find(m=>m.id===astra63),{id:astra63,name:'GPT-6.3-Astra',fast:true,ultrafast:false});
 const list=load(),base=list.find(m=>m.slug===astra63),alias=list.find(m=>m.slug===encodeModel(source.id,astra63));
 assert.equal(list.filter(m=>m.slug===astra63).length,1);assert.equal(base.visibility,'list');assert.equal(base.priority,50);
 assert.deepEqual(base.supported_reasoning_levels.map(row=>row.effort),[...efforts,'persistent']);assert.equal(base.default_reasoning_level,'low');
 assert.equal(base.supports_reasoning_effort_updates,true);assert.deepEqual(base.service_tiers.map(row=>row.id),['priority']);
 assert.equal(base.max_context_window,872000);assert(base.input_modalities.includes('image'));assert.equal(base.multi_agent_version,'v2');
 assert.equal(list.find(m=>m.slug===sol).visibility,'hide');assert.deepEqual(alias.supported_reasoning_levels.map(row=>row.effort),['none']);
 assert.deepEqual(alias.service_tiers,[]);assert.equal(alias.context_window,128000);
 settings.hiddenModels=[astra63];assert.equal(load().find(m=>m.slug===astra63).visibility,'hide');
 settings.hiddenModels=[];assert.equal(load().find(m=>m.slug===astra63).visibility,'list');
 assert.deepEqual(JSON.parse(fs.readFileSync(cache)),stale);
 for(const patch of [{visibility:'hide'},{supported_in_api:false},{max_context_window:192000,context_window:192000},{display_name:'Restricted Astra'}]){
  fs.writeFileSync(cache,JSON.stringify({models:[{...placeholder,...patch}]}));
  const model=load()[0];
  if(patch.visibility||patch.supported_in_api===false){assert.equal(model.visibility,'hide');assert(!modelOptions({codexHome:root}).some(m=>m.id===astra63));}
  else assert.equal(model.default_reasoning_level,'none');
 }
 fs.writeFileSync(cache,JSON.stringify(stale));fs.writeFileSync(path.join(root,'config.toml'),'model_catalog_json = "models_cache.json"\n');
 assert.equal(load().find(m=>m.slug===astra63).default_reasoning_level,'none');
 assert.equal(modelOptions({codexHome:root}).find(m=>m.id===astra63).fast,false);
});
