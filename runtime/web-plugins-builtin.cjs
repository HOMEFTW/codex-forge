'use strict';
const {ForgeError}=require('./forge-errors.cjs');
const common=['bootstrap','mode','close','forge','list'];
const pages={
  'forge.canvas':{page:'canvas',methods:['selection','list','read','create','apply','delete','restore','asset'],limitations:['添加本机文件、打开文件夹请在桌面完成。']},
  'forge.todos':{page:'todos',methods:['todo_read','todo_apply']},
  'forge.codex-memory':{page:'codex-memory',methods:['memory']},
  'forge.information-stats':{page:'information-stats',methods:['statistics']},
  'forge.collaboration':{page:'collaboration',methods:['collaboration'],limitations:['连接配置、CLI 检测和首次协作授权请在桌面完成；网页可查看、取消及运行已授权的协作任务。']},
  'forge.fast':{page:'forge-settings',methods:[],limitations:['需要重启的模型设置按桌面原有规则生效。']},
  'forge.browser':{page:'forge-settings',methods:[],limitations:['浏览器与电脑操作在桌面运行；系统权限仍由本机处理。']},
  'forge.prompt-prediction':{page:'forge-settings',methods:[]},
  'forge.devtools':{page:'web-status',methods:[],limitations:['网页提供宿主和插件诊断摘要；页面检查和执行脚本请在桌面使用。']},
  'forge.web-chat':{page:'web-status',methods:[],limitations:['网页提供连接状态；设备令牌和配对配置仅在桌面管理。']},
};
function builtinPanel(entry,id){if(!entry.builtin||!pages[entry.manifest.id])return {};const spec=pages[entry.manifest.id];return {bridge:'fastCanvas',...spec,methods:[...common,...spec.methods]};}
const need=(value,message,code='PERMISSION_DENIED')=>{if(!value)throw new ForgeError(code,message);};
async function builtinCall(host,view,method,args,context,options){
  const {api,registry,remote}=host,id=view.pluginId,entry=registry.get(id),spec=pages[id];
  need(view.panel.methods.includes(method),'此操作请在桌面完成','DESKTOP_ONLY');
  need(!args.threadId||args.threadId===view.threadId||id==='forge.todos'&&args.threadId==='personal','对话已切换','STALE_CONTEXT');
  const call=(service,name,value=args)=>api.business(id,service,name,value,context,options);
  if(method==='close')return {closed:true};
  if(method==='list'&&id!=='forge.canvas')return [];
  if(method==='mode')return {page:spec.page,mode:'expanded'};
  if(method==='bootstrap')return {canvases:id==='forge.canvas'?await call('canvas','list',{}):[],canvasId:view.canvasId,threadId:view.threadId,panel:{page:spec.page,mode:'expanded'},notes:null,web:true,webInfo:{title:entry.manifest.name,limitations:spec.limitations||[],connected:remote.connected(),versions:registry.versions,...(id==='forge.devtools'?{plugins:host.list().plugins.map(p=>({id:p.id,enabled:p.enabled,reasons:p.reasons}))}:{})}};
  if(method==='forge'){
    const nested=args.args||{};need(!nested.id||nested.id===id,'仅允许访问本插件设置');
    if(args.method==='snapshot')return {versions:registry.versions,context:{threadId:view.threadId,generation:0,apiVersion:7,hostApiVersion:7,codexVersion:registry.versions.codex,forgeVersion:registry.versions.forge},plugins:[{...entry.manifest,...registry.status(id),builtin:true}],settingsPlugin:id,config:{githubRepository:''},errors:[],output:[],prediction:null};
    if(args.method==='settings'){registry.permission(id,'settings');return registry.settings(id);}
    if(args.method==='saveSettings'){api.permission(id,'settings','settings.write');const value=registry.settings(id,nested.value);api.changed();host.changed('forge-refresh');return value;}
    if(args.method==='fastModels'){need(id==='forge.fast','仅限模型配置');need(nested.enableTerra===undefined||typeof nested.enableTerra==='boolean','Terra 开关无效','INVALID_ARGUMENT');return require('./model-catalog.cjs').modelOptions({settings:{enableTerra:nested.enableTerra!==false}});}
    throw new ForgeError('DESKTOP_ONLY','此管理操作请在桌面完成');
  }
  if(id==='forge.canvas'){
    if(method==='selection')return {threadId:view.threadId,canvasId:view.canvasId};
    const value=await call('canvas',method);
    if(method==='create'||method==='read'&&args.select){view.canvasId=value.id;api.available('canvas').bindThread(view.threadId,value.id);}
    if(method==='delete'&&args.canvasId===view.canvasId)view.canvasId=null;
    if(['create','apply','delete','restore'].includes(method))host.changed();
    return value;
  }
  if(id==='forge.todos'){
    if(args.threadId==='personal')context={...context,threadId:'personal'};
    const value=await api.business(id,'todos',method==='todo_read'?'read':'apply',args,context,options);if(method==='todo_apply')host.changed();return value;
  }
  if(id==='forge.codex-memory'||id==='forge.information-stats'){
    if(id==='forge.information-stats'&&args.method==='updateBank'){
      api.permission(id,'statistics.read','statistics.detect');options?.signal?.throwIfAborted();
      api.available('statistics').startBankUpdate();return call('statistics','snapshot',{});
    }
    const service=id==='forge.codex-memory'?'memory':'statistics',value=await call(service,args.method,args.args||{});
    if(!['catalog','list','read','snapshot'].includes(args.method))host.changed();return value;
  }
  if(id==='forge.collaboration'){
    if(args.method==='bootstrap'){
      api.permission(id,'collaboration.read');const value=await api.available('collaboration').dispatch('bootstrap',{},context);
      return {...value,config:{concurrency:value.config?.concurrency||1,agents:Object.fromEntries(['claude','grok','dsh'].map(id=>[id,{model:value.config?.agents?.[id]?.model||'',reasoningEffort:value.config?.agents?.[id]?.reasoningEffort||''}]))}};
    }
    if(args.method==='capabilities')return {agents:{}};
    return call('collaboration',args.method,args.args||{});
  }
  throw new ForgeError('METHOD_NOT_FOUND','未知网页面板方法');
}
module.exports={builtinPanel,builtinCall,pages};
