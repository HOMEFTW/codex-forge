'use strict';
const path=require('node:path');
const {execFileSync}=require('node:child_process');
const snapshot=require('./official-picker.json');
const efforts=['none','minimal','low','medium','high','xhigh','max','ultra'];

// The desktop supplies its own binary. The checked-in projection of model/list
// is for standalone Forge tooling, which has no Electron resources directory.
function readOfficial(executable){
  if(!executable)return snapshot.models;
  const raw=execFileSync(executable,['debug','models','--bundled'],{encoding:'utf8',windowsHide:true,maxBuffer:16*1024*1024,timeout:10000});
  return JSON.parse(raw).models.filter(m=>m.visibility==='list'&&m.supported_in_api).map(m=>({
    id:m.slug,default:m.default_reasoning_level,efforts:m.supported_reasoning_levels.map(x=>x.effort),
    contextWindow:m.context_window,maxContextWindow:m.max_context_window,
    multiAgentVersion:m.multi_agent_version,multiAgentEffort:m.multi_agent_reasoning_effort,
    serviceTiers:(m.service_tiers||[]).map(t=>typeof t==='string'?t:t?.id).filter(id=>['priority','ultrafast'].includes(id))
  }));
}
let official;
function reference(id){
  official??=new Map(readOfficial(process.resourcesPath&&path.join(process.resourcesPath,'codex.exe')).map(m=>[m.id,m]));
  return official.get(id);
}
function refreshCachedWindow(model){
  // Replace only the legacy Astra entry and the old name-only Sol placeholder.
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
  if(!source&&!ref)model.visibility='hide';
  const tierInfo={priority:{id:'priority',name:'Fast'},ultrafast:{id:'ultrafast',name:'Ultrafast'}};
  const tiers=Array.isArray(model.service_tiers)?model.service_tiers:[];
  if(source&&Object.hasOwn(source.detectedServiceTiers||{},id)){
    model.service_tiers=source.detectedServiceTiers[id].map(tier=>tiers.find(value=>value.id===tier)||tierInfo[tier]);
  }else if(ref?.serviceTiers?.length){
    for(const tier of ref.serviceTiers)if(!tiers.some(value=>value.id===tier))tiers.push(tierInfo[tier]);
    model.service_tiers=tiers;
  }
  let levels=source?.reasoningLevels?.[id]??source?.detectedReasoningLevels?.[id],preferred;
  if(!levels&&ref&&(id==='gpt-6.2-sol'||id==='gpt-6.2-astra')&&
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
module.exports={readOfficial,reference,refreshCachedWindow,configure,discovered};
