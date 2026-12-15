'use strict';
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const snapshot=require('./official-picker.json');
const astra63=require('./astra-63-catalog.json').models[0];
const efforts=['none','minimal','low','medium','high','xhigh','max','ultra','persistent'];
const executable=()=>process.resourcesPath?path.join(process.resourcesPath,'codex.exe'):process.env.FORGE_NATIVE_CODEX;
function project(m){return {id:m.slug,default:m.default_reasoning_level,efforts:m.supported_reasoning_levels.map(x=>x.effort),
  contextWindow:m.context_window,maxContextWindow:m.max_context_window,
  multiAgentVersion:m.multi_agent_version,multiAgentEffort:m.multi_agent_reasoning_effort,
  serviceTiers:(m.service_tiers||[]).map(t=>typeof t==='string'?t:t?.id).filter(id=>['priority','ultrafast'].includes(id))};}

// The desktop supplies its own binary. The checked-in projection of model/list
// is for standalone Forge tooling, which has no Electron resources directory.
function readBundled(executable){
  const raw=execFileSync(executable,['debug','models','--bundled'],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024,timeout:10000});
  return JSON.parse(raw).models.filter(m=>m.visibility==='list'&&m.supported_in_api);
}
function readOfficial(executable){return executable?readBundled(executable).map(project):snapshot.models;}
let official,persistent;
function descriptors(){
  if(!official){
    const bin=executable();
    official=new Map((bin?readBundled(bin):[]).map(model=>[model.slug,model]));
    if(!official.has(astra63.slug)){
      const fallback=structuredClone(astra63);
      if(!supportsPersistent())fallback.supported_reasoning_levels=fallback.supported_reasoning_levels.filter(row=>row.effort!=='persistent');
      official.set(astra63.slug,fallback);
    }
  }
  return official;
}
function supportsPersistent(){
  const bin=executable();if(!bin)return true;
  if(persistent===undefined){
    const version=execFileSync(bin,['--version'],{encoding:'utf8',windowsHide:true,timeout:10000}).match(/codex-cli (\d+)\.(\d+)\.(\d+)/);
    persistent=!!version&&(Number(version[1])>0||Number(version[2])>177||(Number(version[2])===177&&Number(version[3])>=1));
  }
  return persistent;
}
function reference(id){
  const model=descriptors().get(id);
  if(model)return project(model);
  if(!executable())return snapshot.models.find(row=>row.id===id);
}
function addMissingModel(models){
  if(models.some(model=>model.slug===astra63.slug)||!models.some(model=>['gpt-6.2-astra','gpt-6-astra'].includes(model.slug)))return;
  models.push(structuredClone(descriptors().get(astra63.slug)));
}
const tierInfo={priority:{id:'priority',name:'Fast',description:'Priority processing'},ultrafast:{id:'ultrafast',name:'Ultrafast',description:'Ultrafast processing'}};
function allowUltrafastOverride(id,source){return id!==astra63.slug||!!source&&!Object.hasOwn(source.detectedServiceTiers||{},id);}
function refreshCachedModel(model){
  // A provider refresh can return a generic, text-only row for a known model.
  // Restore the matching bundled descriptor, keeping the provider's list policy.
  const placeholder=model.display_name===model.slug&&model.supported_in_api!==false&&
    model.supports_reasoning_effort_updates===false&&model.supported_reasoning_levels?.length===1&&
    model.supported_reasoning_levels[0].effort==='none'&&!model.service_tiers?.length&&
    model.input_modalities?.length===1&&model.input_modalities[0]==='text'&&
    model.context_window===272_000&&model.max_context_window===272_000;
  const native=placeholder&&descriptors().get(model.slug);
  if(native)return {...structuredClone(native),visibility:model.visibility??native.visibility,priority:model.priority??native.priority};

  const legacyAstra=model.slug==='gpt-6-astra'&&model.context_window===1_050_000&&model.max_context_window===1_050_000;
  const placeholderSol=model.slug==='gpt-6.2-sol'&&model.context_window===272_000&&model.max_context_window===272_000&&
    model.supports_reasoning_effort_updates===false&&model.supported_reasoning_levels?.length===1&&model.supported_reasoning_levels[0]?.effort==='none';
  if(!legacyAstra&&!placeholderSol)return model;
  const ref=reference(model.slug);
  return ref?{...model,context_window:ref.contextWindow,max_context_window:ref.maxContextWindow}:model;
}
function discovered(payload,models){
  const allowed=new Set(models),found=[],tiers=[];
  for(const entry of Array.isArray(payload.data)?payload.data:payload.models){
    const id=entry?.slug||entry?.id;
    if(!allowed.has(id))continue;
    const raw=entry.supported_reasoning_levels??entry.supportedReasoningEfforts??entry.reasoning_efforts;
    if(Array.isArray(raw)){
      const values=raw.map(x=>typeof x==='string'?x:x?.effort??x?.reasoningEffort);
      const levels=efforts.filter(x=>values.includes(x));
      if(!raw.length)found.push([id,['none']]);
      else if(levels.length)found.push([id,levels]);
    }
    const advertised=entry.service_tiers??entry.supported_service_tiers??entry.serviceTiers??entry.supportedServiceTiers;
    if(Array.isArray(advertised)){
      const values=advertised.map(x=>typeof x==='string'?x:x?.id).filter(x=>x==='priority'||x==='ultrafast');
      tiers.push([id,['priority','ultrafast'].filter(x=>values.includes(x))]);
    }
  }
  return {models,detectedReasoningLevels:Object.fromEntries(found),detectedServiceTiers:Object.fromEntries(tiers)};
}
function configure(model,id,{source,original}={}){
  const ref=reference(id);
  // Extra models inherit a GPT template. Responses gateways need standalone
  // functions in tools, not a Code Mode namespace inside additional_tools.
  if(source&&!ref&&!/(?:^|\/)gpt(?:[-.]|\d|$)/i.test(id)){
    model.tool_mode='direct';
    model.use_responses_lite=false;
  }
  if(!source&&(!ref||model.supported_in_api===false))model.visibility='hide';
  const tiers=Array.isArray(model.service_tiers)?[...model.service_tiers]:[];
  if(source&&Object.hasOwn(source.detectedServiceTiers||{},id)){
    model.service_tiers=source.detectedServiceTiers[id].map(tier=>tiers.find(value=>value.id===tier)||tierInfo[tier]);
  }else if(ref?.serviceTiers?.length&&(id!==astra63.slug||!original)){
    for(const tier of ref.serviceTiers)if(!tiers.some(value=>value.id===tier))tiers.push(tierInfo[tier]);
    model.service_tiers=tiers;
  }
  let levels=source?.reasoningLevels?.[id]??source?.detectedReasoningLevels?.[id],preferred;
  if(id===astra63.slug&&source){
    // Persistent changes the Responses wire format; do not assume a gateway
    // supports it when discovery or a user override did not select it.
    if(!levels){levels=(original?.supported_reasoning_levels?.map(row=>row.effort)??ref.efforts).filter(effort=>effort!=='persistent');preferred=ref.default;}
    else if(levels.includes('persistent')&&!supportsPersistent())levels=levels.filter(effort=>effort!=='persistent');
    if(!levels.length)levels=['low'];
    if(preferred&&!levels.includes(preferred))preferred=undefined;
  }else if(!levels&&ref&&(id==='gpt-6.2-sol'||id==='gpt-6.2-astra')&&
    (source||!original?.supported_reasoning_levels?.some(x=>x.effort!=='none'))){
    levels=ref.efforts;preferred=ref.default;
  }
  if(levels){
    model.supported_reasoning_levels=levels.map(effort=>({effort,description:effort}));
    model.default_reasoning_level=preferred??(levels.includes('medium')?'medium':levels[0]);
    model.supports_reasoning_effort_updates=levels.some(level=>level!=='none');
  }
  if(ref?.multiAgentVersion&&model.supported_reasoning_levels?.some(x=>x.effort==='ultra')){
    model.multi_agent_version??=ref.multiAgentVersion;
    model.multi_agent_reasoning_effort??=ref.multiAgentEffort;
  }
}
module.exports={readOfficial,reference,addMissingModel,allowUltrafastOverride,refreshCachedModel,configure,discovered};
