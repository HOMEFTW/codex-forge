'use strict';
const {decodeModel,encodeModel}=require('./model-sources.cjs');
const {need,fields,efforts}=require('./forge-api8-values.cjs');
const {safe}=require('./agent-capabilities.cjs');
const tiers=['default','flex','priority','ultrafast'];
const ids=(list,key,allowed)=>[...new Set((Array.isArray(list)?list:[]).map(item=>typeof item==='string'?item:item?.[key]).filter(id=>allowed.includes(id)))];

async function models(args,{list,sources=[],signal}){
  fields(args,['cursor']);
  need(args.cursor===undefined||typeof args.cursor==='string'&&/^\d{1,5}$/.test(args.cursor),'模型目录游标无效');
  const bySource=new Map(sources.filter(item=>item.enabled).map(item=>[item.id,item])),found=new Map();
  let cursor=null;
  for(let page=0;page<50;page++){
    signal?.throwIfAborted();
    const wire=await list({limit:100,...(cursor?{cursor}:{})});
    need(Array.isArray(wire?.data),'原生模型目录不可用','CAPABILITY_UNAVAILABLE');
    for(const item of wire.data){
      const model=safe(item?.model||item?.id);if(!model||item.hidden)continue;
      let decoded;try{decoded=decodeModel(model);}catch{continue;}
      const source=decoded&&bySource.get(decoded.id);
      if(decoded&&(!source||!source.models.includes(decoded.model)))continue;
      found.set(model,{model,id:decoded?.model||safe(item.id)||model,displayName:safe(item.displayName)||model,
        reasoningEfforts:ids(item.supportedReasoningEfforts,'reasoningEffort',efforts),serviceTiers:ids(item.serviceTiers,'id',tiers),
        source:source?{kind:'api-key',id:source.id,name:safe(source.name)||'API Key'}:{kind:'native'}});
    }
    if(!wire.nextCursor)break;
    need(cursor!==wire.nextCursor&&page<49,'原生模型目录分页超限','RESOURCE_EXHAUSTED');cursor=wire.nextCursor;
  }
  for(const source of bySource.values())for(const id of source.models){
    if(!safe(id))continue;
    const model=encodeModel(source.id,id);if(found.has(model))continue;
    const native=found.get(id),name=safe(source.name)||'API Key';
    found.set(model,{model,id,displayName:name+' / '+id,
      reasoningEfforts:ids(source.reasoningLevels?.[id]||source.detectedReasoningLevels?.[id]||native?.reasoningEfforts||['low'],'reasoningEffort',efforts),
      serviceTiers:ids(source.detectedServiceTiers?.[id]||native?.serviceTiers,'id',tiers),source:{kind:'api-key',id:source.id,name}});
  }
  const all=[...found.values()],offset=Number(args.cursor||0),next=offset+100;
  return {models:all.slice(offset,next),cursor:next<all.length?String(next):null};
}
module.exports={models};
