'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {applyFastModelSettings}=require('../runtime/model-catalog.cjs');
const {encodeModel}=require('../runtime/model-sources.cjs');

test('enabled Fast binds native reviewers to the exact selected model and source; disabling restores upstream choice',t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-review-model-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
 const guardian={computer_use:'adaptive',mcp:'synchronous',network:'disabled',sandboxed_exec_commands:true};
 const catalog={models:[{slug:'gpt-6.2-sol',visibility:'list',auto_review_model_override:'codex-auto-review',guardian,supported_reasoning_levels:[{effort:'low'}]},{slug:'codex-auto-review',visibility:'hide'},{slug:'native-other',visibility:'list'}]};
 const sourceFile=path.join(root,'models_cache.json');fs.writeFileSync(sourceFile,JSON.stringify(catalog));const original=fs.readFileSync(sourceFile);
 const sources=['a','b'].map(letter=>({id:letter.repeat(24),name:letter,enabled:true,models:['vendor-model','gpt-6.2-sol']}));
 let enabled=true;const registry={root,status:()=>({enabled}),settings:()=>({defaultSpeed:'native',enableTerra:false,enable62Models:false})};
 const read=()=>JSON.parse(fs.readFileSync(applyFastModelSettings({registry,codexHome:root,env:{},sources}).path)).models;
 const models=read();
 for(const model of models)assert.equal(model.auto_review_model_override,model.slug);
 assert.deepEqual(models[0].guardian,{...guardian,computer_use:'synchronous'},'keep native coverage while requiring full review');
 for(const source of sources)for(const id of source.models)assert(models.some(m=>m.slug===encodeModel(source.id,id)&&m.auto_review_model_override===m.slug));
 assert.deepEqual(fs.readFileSync(sourceFile),original);
 enabled=false;const disabled=read();assert.deepEqual(disabled,catalog.models.map(model=>model.slug==='gpt-6.2-sol'?{...model,context_window:500000}:model));assert(!disabled.some(m=>m.slug.startsWith('forge-source/')));
 enabled=true;assert(read().every(m=>m.auto_review_model_override===m.slug));
});
