'use strict';
const path=require('node:path'),os=require('node:os');
const {ModelSources,decodeModel,sourceCredentials}=require('./model-sources.cjs');
const {ModelSourceRouter}=require('./model-source-router.cjs');
const instances=new WeakMap();
function wrap(connection,original,{sources,router,enabled=()=>process.env.CODEX_FORGE_FAST==='1'}={}){
  const native=async(method,params)=>(await connection.sendInternalRequest({id:'forge-sources:'+require('node:crypto').randomUUID(),method,params})).result;
  return async(message,prewarm)=>{
    let prepared=await original?.call(connection.options,message,prewarm)??message;
    if(!['thread/start','thread/resume','thread/fork'].includes(prepared.method)||connection.options.hostId!=='local')return prepared;
    if(!enabled()){
      if(decodeModel(prepared.params?.model))throw Error('请先启用 Fast 与模型配置');
      return prepared;
    }
    // Keep full native approval, using the selected model's catalog override.
    // The legacy background scorer uses a hard-coded model; disable only that
    // shortcut in this request's config, without editing persisted user config.
    prepared={...prepared,params:{...prepared.params,config:{...prepared.params?.config,'features.guardianv2.enabled':false}}};
    if(!sources)({sources,router}=instance(connection));
    const selected=decodeModel(prepared.params?.model);if(selected)sources.resolve(selected.id,selected.model);
    if(!router?.videoMode&&!sources.list().some(x=>x.enabled))return prepared;
    const check=connection.captureRequestLifetime?.();
    const p=prepared.params||{},reply=await native('config/read',{includeLayers:false,...(p.cwd?{cwd:p.cwd}:{})}),config=reply.config||{};
    // Preserve request/project defaults and all native permissions. No auth file
    // writes, global provider replacement, or API-key login/logout is performed.
    let provider=p.modelProvider||p.config?.model_provider||config.model_provider||'openai';
    if(!p.modelProvider&&p.threadId){const history=await native('thread/read',{threadId:p.threadId,includeTurns:false});provider=history.thread?.modelProvider||provider;}
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(provider))throw Error('当前 API 来源标识不支持多 Key 路由');
    const entry={...(config.model_providers?.[provider]||{}),...(p.config?.model_providers?.[provider]||{}),...(p.config?.['model_providers.'+provider]||{})};
    if(entry.wire_api&&entry.wire_api!=='responses')throw Error('多 Key 当前仅支持 Responses 来源');
    let base=p.config?.[`model_providers.${provider}.base_url`]||entry.base_url;
    if(!base&&provider==='openai'){
      const account=await native('account/read',{refreshToken:false});
      const chatgpt=p.config?.chatgpt_base_url||config.chatgpt_base_url||(account.workspaceRouting?.backendOrigin?account.workspaceRouting.backendOrigin.replace(/\/+$/,'')+'/backend-api':'https://chatgpt.com/backend-api');
      base=p.config?.openai_base_url||config.openai_base_url||process.env.OPENAI_BASE_URL||(account.account?.type==='chatgpt'?chatgpt.replace(/\/+$/,'')+'/codex':'https://api.openai.com/v1');
    }
    if(!base)throw Error('无法确定当前默认 API 地址');
    const url=await router.route(base);
    check?.();
    const routing=provider==='openai'?{openai_base_url:url,'features.responses_websockets':false,'features.responses_websockets_v2':false}:{[`model_providers.${provider}.base_url`]:url,[`model_providers.${provider}.supports_websockets`]:false};
    return {...prepared,params:{...p,...(selected&&prepared.method==='thread/start'?{allowProviderModelFallback:false}:{}),config:{...p.config,...routing}}};
  };
}
function instance(connection){
  let value=instances.get(connection);if(value)return value;
  const root=process.env.CODEX_FORGE_HOME||path.join(process.env.CODEX_HOME||path.join(os.homedir(),'.codex'),'forge');
  const sources=new ModelSources({root,credentials:sourceCredentials()}),router=new ModelSourceRouter({sources,videoMode:process.env.CODEX_FORGE_VIDEO});
  value={sources,router};instances.set(connection,value);return value;
}
// Short-lived sampling processes do not load the desktop host. Give them the
// same route only when their selected model belongs to an additional source.
function sourceCall(raw,{model,env=process.env,signal,credentials,roomTools=false}={}){
  if(!decodeModel(model))return {call:raw,close:async()=>{}};
  const root=env.CODEX_FORGE_HOME||path.join(env.CODEX_HOME||path.join(os.homedir(),'.codex'),'forge');
  const sources=new ModelSources({root,credentials:credentials||sourceCredentials()}),router=new ModelSourceRouter({sources,roomTools});
  const connection={options:{hostId:'local'},sendInternalRequest:async m=>({result:await raw(m.method,m.params)}),captureRequestLifetime:()=>()=>signal?.throwIfAborted()};
  const prepare=wrap(connection,null,{sources,router,enabled:()=>env.CODEX_FORGE_FAST==='1'});
  return {call:async(method,params)=>{signal?.throwIfAborted();const prepared=await prepare({method,params});signal?.throwIfAborted();return raw(method,prepared.params);},close:()=>router.close()};
}
module.exports={wrap,sourceCall};
