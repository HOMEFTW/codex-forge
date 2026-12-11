'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {ForgeError}=require('./forge-errors.cjs');
const {pluginBundle}=require('./forge-content.cjs');
const {granted}=require('./forge-capabilities.cjs');
const {defaults}=require('./forge-api7-contract.cjs');
const {API_VERSIONS,supportsApi}=require('./forge-versions.cjs');
const {canReadContext}=require('./forge-api5-contract.cjs');
const {identifier}=require('./forge-api8-values.cjs');
const {builtinPanel,builtinCall}=require('./web-plugins-builtin.cjs');
const need=(value,message,code='INVALID_ARGUMENT')=>{if(!value)throw new ForgeError(code,message);};
const json=value=>JSON.parse(JSON.stringify(value));
const digest=value=>crypto.createHash('sha256').update(value).digest('hex');
const script=value=>'<script>'+value.replace(/<\/script/gi,'<\\/script')+'</script>';
const style=value=>'<style>'+value.replace(/<\/style/gi,'<\\/style')+'</style>';
const roomId='forge.agent-room';
const roomMethods=new Set(['rooms','catalog','configure','read','events','post','control','addGoal']);
const callFields=['handle','method','args','requestId'];
const fields={list:[],open:['pluginId','panelId','threadId'],resource:['handle','offset'],call:callFields,close:['handle'],'room.open':[],'room.call':callFields,'approval.read':['handle','roomId','approvalId'],'approval.respond':['handle','roomId','approvalId','ticket','decision','userConfirmed']};
const validRequestId=id=>Number.isSafeInteger(id)&&id>0;
class WebPlugins {
  constructor({api,remote,assetsRoot=path.join(__dirname,'ui')}){Object.assign(this,{api,remote,assetsRoot});this.views=new Map();this.revision='';}
  get registry(){return this.api.registry;}
  declaration(entry){return entry.manifest.apiVersion>=7&&entry.manifest.permissions.includes('web.register')?entry.manifest.contributes?.web:null;}
  panel(entry,id){const web=this.declaration(entry);need(web?.panels.includes(id),'面板未注册到网页','PERMISSION_DENIED');const panel=entry.manifest.contributes.panels.find(item=>item.id===id);return {...panel,...builtinPanel(entry,id)};}
  roomApprovals(entry,panelId){return !!this.api.agentSessions&&entry.builtin&&entry.manifest.id===roomId&&entry.manifest.apiVersion>=8&&panelId==='main';}
  list(){return {version:1,plugins:[...this.registry.entries.values()].filter(entry=>this.declaration(entry)).map(entry=>{const m=entry.manifest,s=this.registry.status(m.id),web=this.declaration(entry);return {id:m.id,name:m.name,version:m.version,enabled:s.enabled,reviewed:this.registry.reviewed(m.id),sidebar:!!m.contributes.sidebar?.length,reasons:s.reasons,panels:web.panels.map(id=>{const p=this.panel(entry,id);return {id,title:p.title,bridge:p.bridge||'sdk',limitations:p.limitations||[]};}),methods:web.methods||[]};})};}
  emit(view,event){this.remote.push('webPlugins/event',{clientId:view.clientId,handle:view.handle,event});}
  retire(view,reason){if(!this.views.delete(view.handle))return;view.controller.abort();this.remote.push('webPlugins/invalidated',{clientId:view.clientId,handle:view.handle,reason});}
  reset(){for(const view of [...this.views.values()])this.retire(view,'连接已重置');}
  check(view){view.check();const entry=this.registry.permission(view.pluginId,'web.register');need(this.registry.reviewed(view.pluginId),'请在桌面审阅插件权限','PERMISSION_DENIED');need(entry.fingerprint===view.fingerprint,'插件内容已变化','PLUGIN_CHANGED');this.panel(entry,view.panelId);need(this.views.get(view.handle)===view&&!view.controller.signal.aborted,'网页面板已关闭','STALE_CONTEXT');return entry;}
  sync(){for(const view of [...this.views.values()])try{this.check(view);}catch(error){this.retire(view,error.message);}const revision=digest(JSON.stringify(this.list()));if(this.revision!==revision){this.revision=revision;this.remote.push('webPlugins/changed',{version:1});}}
  changed(type='refresh'){for(const view of [...this.views.values()]){try{this.check(view);if(view.panel.bridge==='fastCanvas')this.emit(view,{type});}catch(error){this.retire(view,error.message);}}}
  publish(id,{name,value=null},context={}){const entry=this.registry.permission(id,'web.register');need(this.declaration(entry)?.events?.includes(name),'事件未注册到网页','PERMISSION_DENIED');need(Buffer.byteLength(JSON.stringify(value))<=65536,'事件超过64KiB');for(const view of [...this.views.values()])if(view.pluginId===id&&(!context.threadId||view.threadId===context.threadId)){try{this.check(view);this.emit(view,{name,value:json(value),metadata:{sourcePluginId:id,threadId:view.threadId}});}catch(error){this.retire(view,error.message);}}return {accepted:true,name};}
  async document(entry,panel){
    if(panel.bridge==='fastCanvas')return '<!doctype html><html><head><meta charset="utf-8">'+style(fs.readFileSync(path.join(this.assetsRoot,'app.css'),'utf8'))+'</head><body><div id="root"></div>'+script(fs.readFileSync(path.join(this.assetsRoot,'app.js'),'utf8'))+'</body></html>';
    const bundle=pluginBundle(this.registry,entry.manifest.id,{viewId:panel.id,assetsRoot:this.assetsRoot});
    const head='<meta charset="utf-8">'+script(bundle.sdk);
    const html=/<head[^>]*>/i.test(bundle.html)?bundle.html.replace(/<head[^>]*>/i,m=>m+head):'<head>'+head+'</head>'+bundle.html;
    return html+script(bundle.script);
  }
  async request(args,{check=()=>{},signal}={}){
    need(args&&typeof args==='object'&&!Array.isArray(args),'参数必须为对象');const {action,clientId}=args;
    need(Object.hasOwn(fields,action)&&Object.keys(args).every(key=>['action','clientId',...fields[action]].includes(key)),'网页插件参数无效');
    need(typeof clientId==='string'&&/^[\w-]{1,128}$/.test(clientId),'浏览器身份无效');check();signal?.throwIfAborted();
    if(action==='list')return this.list();
    if(action==='close'){for(const view of [...this.views.values()])if(view.clientId===clientId&&(!args.handle||view.handle===args.handle))this.retire(view,'网页面板已关闭');return {closed:true};}
    if(action==='open'||action==='room.open'){
      const nativeRoom=action==='room.open';
      const {pluginId,panelId,threadId}=nativeRoom?{pluginId:roomId,panelId:'main',threadId:null}:args;
      need(this.views.size<128,'打开的网页面板过多','RESOURCE_EXHAUSTED');
      const entry=this.registry.permission(pluginId,'web.register');need(this.registry.reviewed(pluginId),'请在桌面审阅插件权限','PERMISSION_DENIED');const panel=this.panel(entry,panelId);
      if(nativeRoom)need(this.roomApprovals(entry,panelId),'此宿主不支持原生网页聊天室','CAPABILITY_UNAVAILABLE');
      need(threadId===null||typeof threadId==='string'&&/^[\w-]{1,128}$/.test(threadId),'聊天ID无效');
      let cwd=null;
      if(threadId){const result=await this.remote.request({method:'thread/read',params:{threadId,includeTurns:false}},{check,signal});cwd=result.thread?.cwd||null;}
      const html=Buffer.from(await this.document(entry,panel));need(html.length<=8*1024*1024,'面板资源超过8MiB');check();signal?.throwIfAborted();
      const canvasId=pluginId==='forge.canvas'&&threadId?this.api.available('canvas').forThread(threadId):null;
      const view={handle:crypto.randomUUID(),clientId,pluginId,panelId,threadId,cwd,fingerprint:entry.fingerprint,panel,check,controller:new AbortController(),calls:new Map(),html,sha256:digest(html),canvasId,nativeRoom};
      need(this.views.size<128,'打开的网页面板过多','RESOURCE_EXHAUSTED');this.views.set(view.handle,view);try{this.check(view);}catch(error){this.retire(view,error.message);throw error;}
      const sdk=panel.bridge!=='fastCanvas';
      const methods=nativeRoom?this.declaration(entry).methods.filter(method=>roomMethods.has(method)):sdk?defaults.filter(method=>!granted(entry.manifest,method)):panel.methods;
      return {handle:view.handle,pluginId:view.pluginId,panelId:view.panelId,threadId:view.threadId,bridge:panel.bridge||'sdk',context:{threadId:canReadContext(entry.manifest)?view.threadId:null,generation:0,apiVersion:entry.manifest.apiVersion,hostApiVersion:this.registry.versions.apiVersion},resource:{name:'index.html',size:html.length,sha256:view.sha256,mime:'text/html'},methods,limitations:panel.limitations||[],...(sdk?{cancellable:true,events:this.declaration(entry).events||[]}:{}) ,...(this.roomApprovals(entry,view.panelId)?{roomApprovals:1}:{}),...(nativeRoom?{nativeRoom:true}:{})};
    }
    const view=this.views.get(args.handle);need(view&&view.clientId===clientId,'面板已关闭或不属于此浏览器','STALE_CONTEXT');const entry=this.check(view);
    if(action==='resource'){const offset=args.offset??0;need(Number.isSafeInteger(offset)&&offset>=0&&offset<=view.html.length,'资源偏移无效');const nextOffset=Math.min(offset+262144,view.html.length);return {name:'index.html',mime:'text/html',size:view.html.length,sha256:view.sha256,offset,nextOffset,data:view.html.subarray(offset,nextOffset).toString('base64')};}
    const signals=[view.controller.signal,...(signal?[signal]:[])];
    if(action==='approval.read'||action==='approval.respond')return this.roomApproval(view,entry,args,AbortSignal.any(signals));
    need((action==='room.call')===view.nativeRoom,'会话类型不匹配','PERMISSION_DENIED');
    need(typeof args.method==='string'&&args.args&&typeof args.args==='object'&&!Array.isArray(args.args),'调用参数无效');need(Buffer.byteLength(JSON.stringify(args.args))<=16*1024*1024,'调用参数过大');
    const readable=canReadContext(entry.manifest);
    const context={threadId:readable?view.threadId:null,cwd:readable?view.cwd:null,pluginId:view.pluginId,generation:0,source:'web',trusted:false};
    const sdk=view.panel.bridge!=='fastCanvas',requestId=args.requestId;
    if(sdk&&args.method==='rpc.cancel'){
      need(validRequestId(args.args.requestId),'请求编号无效');
      const pending=view.calls.get(args.args.requestId);
      pending?.abort(new ForgeError('CANCELLED','网页插件请求已取消'));
      return {cancelled:!!pending};
    }
    if(requestId!==undefined){
      need(sdk&&validRequestId(requestId),'请求编号无效');
      need(!view.calls.has(requestId),'网页插件请求编号重复');
      need(view.calls.size<64,'网页插件并发请求过多','RESOURCE_EXHAUSTED');
      const controller=new AbortController();view.calls.set(requestId,controller);signals.push(controller.signal);
    }
    const options={signal:AbortSignal.any(signals)};
    try {
      if(view.nativeRoom)need(roomMethods.has(args.method),'原生聊天室未开放此方法','PERMISSION_DENIED');
      const request=view.nativeRoom?{method:'backend.call',args:{method:args.method,args:args.args}}:args;
      const result=sdk?await this.callSdk(view,entry,request,context,options):await builtinCall(this,view,request.method,request.args,context,options);
      this.check(view);options.signal.throwIfAborted();return result;
    } finally {if(requestId!==undefined)view.calls.delete(requestId);}
  }
  async roomApproval(view,entry,args,signal){
    need(this.roomApprovals(entry,view.panelId),'仅内置聊天室支持此网页审批','PERMISSION_DENIED');
    const roomId=identifier(args.roomId),approvalId=identifier(args.approvalId),respond=args.action==='approval.respond';
    const review=view.review,verify=()=>this.api.verifyApi8(view.pluginId,view.fingerprint,'agentSessions.reviewApproval',true);
    if(respond){
      need(args.decision==='accept'||args.decision==='decline','仅支持允许一次或拒绝');
      need(args.userConfirmed===true,'需要用户逐次确认','PERMISSION_DENIED');
      need(review&&review.ticket===args.ticket&&review.roomId===roomId&&review.approvalId===approvalId,'请重新打开待审批项','STALE_REQUEST');
    }
    verify();signal.throwIfAborted();
    // The room must still own the visible request; the native session supplies the actual details and reply.
    const {room}=await this.callSdk(view,entry,{method:'backend.call',args:{method:'read',args:{roomId}}},{pluginId:view.pluginId,source:'web',threadId:null,cwd:null},{signal});
    const card=room?.approvals.find(item=>item.id===approvalId&&item.engine==='native');
    need(card&&(room.status==='running'||room.status==='paused'),'审批不再属于活跃的房间任务','STALE_REQUEST');
    this.check(view);verify();signal.throwIfAborted();
    const sessions=this.api.agentSessions,pending=sessions.webApproval(view.pluginId,roomId,approvalId),{approval}=pending;
    const revision=digest(JSON.stringify(approval));
    if(respond){
      need(view.review===review&&review.revision===revision,'审批内容已变化，请重新审阅','STALE_REQUEST');
      view.review=null;
      return sessions.respondWebApproval(pending,args.decision);
    }
    const ticket=crypto.randomUUID();view.review={ticket,roomId,approvalId,revision};
    return {ticket,roomName:room.name,memberName:room.members.find(item=>item.memberId===card.memberId)?.name??null,approval};
  }
  async callSdk(view,entry,args,context,options){
    need(defaults.includes(args.method),'此接口需要在桌面使用','DESKTOP_ONLY');
    if(args.method==='backend.call')need(this.declaration(entry).methods?.includes(args.args.method),'后端方法未注册到网页','PERMISSION_DENIED');
    if(args.method==='capabilities.get')return {apiVersion:entry.manifest.apiVersion,hostApiVersion:this.registry.versions.apiVersion,supportedApiVersions:API_VERSIONS.filter(version=>supportsApi(version,this.registry.versions)),permissions:entry.manifest.permissions,capabilities:entry.manifest.capabilities,web:{methods:defaults.filter(method=>!granted(entry.manifest,method)),backendMethods:this.declaration(entry).methods||[]},denied:Object.fromEntries(Object.keys(require('./forge-capabilities.cjs').METHOD_CAPABILITY).flatMap(method=>{const reason=!defaults.includes(method)?'此接口需要在桌面使用':granted(entry.manifest,method);return reason?[[method,reason]]:[];}))};
    if(args.method==='events.emit'){const reason=granted(entry.manifest,args.method);need(!reason,reason,'CAPABILITY_UNAVAILABLE');return this.publish(view.pluginId,args.args,context);}
    const result=await this.api.dispatch(view.pluginId,args.method,args.args,context,options);
    if(args.method==='settings.set')this.emit(view,{name:'settings.changed',value:this.registry.settings(view.pluginId),metadata:{sourcePluginId:view.pluginId,threadId:view.threadId}});
    return result;
  }
}
module.exports={WebPlugins};
