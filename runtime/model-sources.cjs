'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {atomic}=require('./collaboration-store.cjs');
const PREFIX='forge-source/';
const REASONING_LEVELS=['none','minimal','low','medium','high','xhigh','max','ultra','persistent'];
// Windows routing lives in a utility process where safeStorage may not exist.
// Use the same per-user DPAPI format in both processes.
const sourceCredentials=()=>require('./forge-secrets.cjs').systemCredentials(()=>{if(process.platform==='win32')return null;try{return require('electron').safeStorage;}catch{return null;}});
const fail=message=>{throw Error(message);};
function endpoint(value){
  let url;try{url=new URL(value);}catch{fail('请填写有效的 API 地址');}
  if(!['https:','http:'].includes(url.protocol)||url.username||url.password||url.search||url.hash)fail('API 地址只支持 HTTP(S)，请勿包含凭据、查询参数或片段');
  if(url.protocol==='http:'&&!['localhost','127.0.0.1','[::1]'].includes(url.hostname))fail('远程 API 地址需要 HTTPS');
  let base=url.href.replace(/\/+$/,'').replace(/\/responses$/,'');
  if(new URL(base).pathname==='/')base+='/v1';
  return base;
}
function modelIds(value){
  if(!Array.isArray(value)||value.length>200)fail('每个 API 来源最多保存 200 个模型');
  return [...new Set(value.map(id=>{if(typeof id!=='string'||!id.trim()||id.length>160||/[\s\x00-\x1f]/.test(id)||id.startsWith(PREFIX))fail('模型 ID 无效');return id;}))];
}
function reasoningLevels(value,models){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('模型思考档位配置无效');
  return Object.fromEntries(Object.entries(value).map(([id,levels])=>{
    if(!models.includes(id)||!Array.isArray(levels)||!levels.length||levels.some(level=>!REASONING_LEVELS.includes(level)))fail('请为已选择的模型配置有效思考档位');
    return [id,REASONING_LEVELS.filter(level=>levels.includes(level))];
  }));
}
function detectedServiceTiers(value,models){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('模型速度档位检测无效');
  return Object.fromEntries(Object.entries(value).map(([id,tiers])=>{
    if(!models.includes(id)||!Array.isArray(tiers)||tiers.some(tier=>!['priority','ultrafast'].includes(tier)))fail('模型速度档位检测无效');
    return [id,['priority','ultrafast'].filter(tier=>tiers.includes(tier))];
  }));
}
function contextWindows(value,models){
  if(!value||typeof value!=='object'||Array.isArray(value))fail('模型上下文配置无效');
  return Object.fromEntries(Object.entries(value).map(([id,size])=>{
    if(!models.includes(id)||!Number.isSafeInteger(size)||size<=0)fail('请为已选择的模型填写有效的上下文大小（正整数 tokens）');
    return [id,size];
  }));
}
const encodeModel=(id,model)=>PREFIX+id+'/'+Buffer.from(model).toString('base64url');
function decodeModel(value){
  if(typeof value!=='string'||!value.startsWith(PREFIX))return null;
  const match=/^forge-source\/([a-f0-9]{24})\/([A-Za-z0-9_-]+)$/.exec(value);
  if(!match)fail('API 来源模型标识无效');
  const model=Buffer.from(match[2],'base64url').toString('utf8');modelIds([model]);
  if(encodeModel(match[1],model)!==value)fail('API 来源模型标识无效');
  return {id:match[1],model};
}
// Model discovery follows CC Switch's endpoint/version handling and data/models
// compatibility. See docs/multi-api-sources.md for the pinned reference.
function modelUrls(base,override){
  base=endpoint(base);if(override){const url=endpoint(override);if(new URL(url).origin!==new URL(base).origin)fail('模型列表地址须与 API 地址同源');return [url];}
  if(/\/v\d+$/.test(base))return [base+'/models',...(!base.endsWith('/v1')?[base+'/v1/models']:[])];
  return [...new Set([base+'/models',base+'/v1/models'])];
}
function parseModels(value){
  const data=Array.isArray(value?.data)?value.data:Array.isArray(value?.models)?value.models:fail('服务未返回有效的模型列表');
  const ignored=new Set(['image-generation','openai-video','embeddings','jina-rerank']);
  return [...new Set(data.filter(x=>x&&typeof x==='object'&&!ignored.has(x.supported_endpoint_types?.[0])).map(x=>x.slug||x.id).filter(x=>typeof x==='string'&&x.trim()&&!/[\s\x00-\x1f]/.test(x)&&x.length<=160&&!x.startsWith(PREFIX)))].sort();
}
class ModelSources{
  constructor({root,credentials,fetchImpl=require('./model-source-fetch.cjs').sourceFetch}={}){this.file=path.join(root,'model-sources.json');this.credentials=credentials;this.fetch=fetchImpl;}
  data(){let value={version:1,sources:[]};if(fs.existsSync(this.file)){try{value=JSON.parse(fs.readFileSync(this.file,'utf8'));}catch{fail('API 来源配置无法读取');}}if(value.version!==1||!Array.isArray(value.sources))fail('API 来源配置无法读取');return value;}
  list(){return this.data().sources.map(({secret,...value})=>({...value,hasKey:!!secret}));}
  identity(id){const value=this.data().sources.find(x=>x.id===id&&x.enabled);return value?crypto.createHash('sha256').update(JSON.stringify([value.id,value.baseUrl,value.secret])).digest('hex'):'';}
  save(args){
    if(!args||Object.keys(args).some(k=>!['id','name','baseUrl','modelsUrl','models','apiKey','enabled','reasoningLevels','detectedReasoningLevels','detectedServiceTiers','contextWindows'].includes(k)))fail('API 来源参数无效');
    const data=this.data(),previous=args.id?data.sources.find(x=>x.id===args.id):null;if(args.id&&!previous)fail('API 来源已删除');
    if(typeof args.name!=='string'||!args.name.trim()||args.name.length>60||/[\x00-\x1f]/.test(args.name))fail('请输入 1–60 字的来源名称');
    if(data.sources.length>=20&&!previous)fail('最多保存 20 个 API 来源');
    const value={id:previous?.id||crypto.randomBytes(12).toString('hex'),name:args.name.trim(),baseUrl:endpoint(args.baseUrl),modelsUrl:args.modelsUrl?modelUrls(args.baseUrl,args.modelsUrl)[0]:'',models:modelIds(args.models||[]),enabled:args.enabled!==false,secret:previous?.secret};
    value.reasoningLevels=reasoningLevels(args.reasoningLevels??Object.fromEntries(Object.entries(previous?.reasoningLevels||{}).filter(([id])=>value.models.includes(id))),value.models);
    const sameEndpoint=previous&&!args.apiKey&&previous.baseUrl===value.baseUrl&&previous.modelsUrl===value.modelsUrl;
    const keptDetection=Object.fromEntries(Object.entries(previous?.detectedReasoningLevels||{}).filter(([id])=>value.models.includes(id)));
    value.detectedReasoningLevels=reasoningLevels(sameEndpoint?(args.detectedReasoningLevels??keptDetection):{},value.models);
    const keptTiers=Object.fromEntries(Object.entries(previous?.detectedServiceTiers||{}).filter(([id])=>value.models.includes(id)));
    value.detectedServiceTiers=detectedServiceTiers(sameEndpoint?(args.detectedServiceTiers??keptTiers):{},value.models);
    value.contextWindows=contextWindows(args.contextWindows===undefined?Object.fromEntries(Object.entries(previous?.contextWindows||{}).filter(([id])=>value.models.includes(id))):args.contextWindows,value.models);
    if(args.apiKey!==undefined&&args.apiKey!==''){
      if(typeof args.apiKey!=='string'||args.apiKey.length>8192||/[\s\x00-\x1f\x7f]/.test(args.apiKey))fail('API Key 格式无效');
      if(!this.credentials?.isEncryptionAvailable())fail('系统凭据加密不可用，未保存 API Key');
      value.secret=this.credentials.encryptString(args.apiKey).toString('base64');
    }
    if(!value.secret)fail('请填写 API Key');
    if(previous&&previous.baseUrl!==value.baseUrl&&!args.apiKey)fail('修改 API 地址时请重新输入 Key');
    data.sources=previous?data.sources.map(x=>x.id===value.id?value:x):[...data.sources,value];fs.mkdirSync(path.dirname(this.file),{recursive:true});atomic(this.file,data);return this.list();
  }
  remove(id){const data=this.data();if(!data.sources.some(x=>x.id===id))fail('API 来源已删除');data.sources=data.sources.filter(x=>x.id!==id);atomic(this.file,data);return this.list();}
  resolve(id,model){const value=this.data().sources.find(x=>x.id===id&&x.enabled);if(!value)fail('该 API 来源已停用或删除');if(model&&!value.models.includes(model))fail('该模型未在 API 来源中启用');return {...value,key:this.credentials.decryptString(Buffer.from(value.secret,'base64'))};}
  async discover(id,inspect){
    const source=this.resolve(id);let status;
    for(const url of modelUrls(source.baseUrl,source.modelsUrl)){
      let response;try{response=await this.fetch(url,{headers:{Authorization:'Bearer '+source.key,Accept:'application/json','User-Agent':'Codex-Forge'},redirect:'error',signal:AbortSignal.timeout(15000)});}catch{fail('获取模型失败：请检查 API 地址、网络和证书');}
      status=response.status;if(status===404||status===405){await response.body?.cancel();continue;}
      if(!response.ok){await response.body?.cancel();fail('获取模型失败：HTTP '+status);}
      let size=0;const chunks=[];for await(const part of response.body){size+=part.length;if(size>2*1024*1024)fail('模型列表超过 2 MiB');chunks.push(part);}
      let parsed;try{parsed=JSON.parse(Buffer.concat(chunks).toString());}catch{fail('模型列表不是有效 JSON');}
      const models=parseModels(parsed);return inspect?inspect(parsed,models):models;
    }
    fail('未找到模型列表接口（HTTP '+status+'），可指定模型列表地址或手动填写模型 ID');
  }
}
module.exports={ModelSources,encodeModel,decodeModel,modelUrls,parseModels,endpoint,sourceCredentials};
