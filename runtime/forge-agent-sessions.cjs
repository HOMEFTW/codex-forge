'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {isDeepStrictEqual}=require('node:util');
const {execFile}=require('node:child_process'),{promisify}=require('node:util');
const {ForgeError}=require('./forge-errors.cjs');
const {ForgeAppServer}=require('./forge-app-server.cjs');
const {sourceCall}=require('./native-model-sources.cjs');
const {decodeModel}=require('./model-sources.cjs');
const {atomic,json}=require('./collaboration-store.cjs');
const {jsonValue,validateValue}=require('./forge-backend-values.cjs');
const {need,fields,identifier,text,directory,efforts}=require('./forge-api8-values.cjs');
const {validateResponse}=require('./remote-chat.cjs');
const APPROVALS=new Set(['item/commandExecution/requestApproval','item/fileChange/requestApproval','item/permissions/requestApproval']);
const TOOL_NAMESPACE='forge_room';
const EVENTS=/^(?:turn\/(?:started|completed)|item\/(?:started|completed|agentMessage\/delta|reasoning\/summaryTextDelta|commandExecution\/outputDelta|fileChange\/(?:outputDelta|patchUpdated))|thread\/(?:tokenUsage\/updated|status\/changed)|error)$/;
const patchItemId=(method,params)=>method==='item/fileChange/patchUpdated'?params.itemId:method==='item/started'&&params.item?.type==='fileChange'?params.item.id:undefined;
const tiers=['default','flex','priority','ultrafast'];
const exec=promisify(execFile);

class ForgeAgentSessions {
  constructor({root,executable,env=process.env,serverFactory=options=>new ForgeAppServer(options),sourceFactory=sourceCall,adaptCatalog=true,confirm,callTool}={}){
    Object.assign(this,{executable,env,serverFactory,sourceFactory,confirm,callTool,adaptCatalog});
    this.file=path.join(root,'agent-sessions.json');
    this.catalogPath=path.join(root,'agent-session-models.json');
    this.records=new Map(Object.entries(json(this.file,{})));
    this.live=new Map();this.readers=new Set();this.logs=new Map();this.pending=new Map();this.epoch=crypto.randomUUID();this.closed=false;
  }
  async sessionEnvironment(signal){
    if(!this.adaptCatalog)return this.env;
    let catalog;
    try{
      const source=this.env.CODEX_FORGE_MODEL_CATALOG;
      catalog=source?json(source):await (this.bundled??=exec(this.executable,['debug','models','--bundled'],{env:this.env,windowsHide:true,timeout:8000,maxBuffer:8*1024*1024}).then(({stdout})=>JSON.parse(stdout)).catch(error=>{this.bundled=null;throw error;}));
      signal?.throwIfAborted();
      need(Array.isArray(catalog.models),'无效的原生模型目录');
    }catch(error){signal?.throwIfAborted();throw new ForgeError('CAPABILITY_UNAVAILABLE','无法读取原生线程模型目录');}
    // The sidecar uses native dynamic-tool RPC over full Responses. The
    // desktop's Code Mode/Lite descriptors otherwise omit its tool schema.
    const adapted={...catalog,models:catalog.models.map(model=>model.tool_mode==='code_mode_only'||model.use_responses_lite?{...model,tool_mode:'direct',use_responses_lite:false}:model)};
    const content=JSON.stringify(adapted);
    if(this.catalogContent!==content){atomic(this.catalogPath,adapted);this.catalogContent=content;}
    return {...this.env,CODEX_FORGE_MODEL_CATALOG:this.catalogPath};
  }
  save(record){const next=new Map(this.records).set(record.sessionId,record);atomic(this.file,Object.fromEntries(next));this.records=next;}
  describe({sessionId,threadId,roomId,cwd,model,effort,serviceTier,tools,archived,createdAt}){return {sessionId,threadId,roomId,cwd,model,effort,serviceTier,tools:tools.map(tool=>tool.name),archived,createdAt};}
  hidden(threadId){return !!threadId&&[...this.records.values()].some(record=>record.threadId===threadId);}
  filterList(result){if(!Array.isArray(result?.data)||!this.records.size)return result;const hidden=new Set([...this.records.values()].map(record=>record.threadId));return {...result,data:result.data.filter(thread=>!hidden.has(thread.id))};}
  record(pluginId,args){
    const record=this.records.get(identifier(args.sessionId));
    need(record?.pluginId===pluginId&&record.roomId===args.roomId,'没有找到此插件房间的线程','NOT_FOUND');return record;
  }
  log(record){
    if(!this.logs.has(record.sessionId))this.logs.set(record.sessionId,{sequence:0,bytes:0,floor:0,queue:[],waiters:new Set()});
    return this.logs.get(record.sessionId);
  }
  push(record,method,params={}){
    const log=this.log(record),sequence=++log.sequence;
    let data;try{data=jsonValue(params,64*1024);}catch{
      const patchId=patchItemId(method,params);
      data={truncated:true,...patchId&&{patchId,turnId:params.turnId}};
    }
    const event={sequence,method,params:data},bytes=Buffer.byteLength(JSON.stringify(event));
    log.bytes+=bytes;log.queue.push({event,bytes});
    while(log.queue.length>512||log.bytes>512*1024){const old=log.queue.shift();log.floor=old.event.sequence;log.bytes-=old.bytes;}
    for(const done of log.waiters)done();
  }
  async events(record,args,{signal,check}){
    const {after=0,waitMs=0,epoch}=args,log=this.log(record);
    need(Number.isSafeInteger(after)&&after>=0&&Number.isSafeInteger(waitMs)&&waitMs>=0&&waitMs<=20000&&(epoch===undefined||typeof epoch==='string'),'事件游标或等待时间无效');
    const reset=epoch!==undefined&&epoch!==this.epoch||after<log.floor||after>log.sequence;
    if(!reset&&after===log.sequence&&waitMs){
      need(log.waiters.size<16,'事件等待并发超过限制','RESOURCE_EXHAUSTED');
      await new Promise(resolve=>{
        const done=()=>{clearTimeout(timer);log.waiters.delete(done);signal?.removeEventListener('abort',done);resolve();};
        const timer=setTimeout(done,waitMs);log.waiters.add(done);signal?.addEventListener('abort',done,{once:true});if(signal?.aborted)done();
      });
    }
    check();signal?.throwIfAborted();
    const events=reset?[]:log.queue.filter(item=>item.event.sequence>after).slice(0,8).map(item=>item.event);
    return {events,epoch:this.epoch,cursor:events.at(-1)?.sequence??log.sequence,reset};
  }
  onEvent(live,{method,params={}}){
    const record=live.record;if(!record.threadId||params.threadId!==record.threadId)return;
    try{live.check();}catch(error){void live.server.close(error);return;}
    if(method==='turn/started')live.turnId=params.turn?.id||params.turnId;
    if(method==='turn/completed'&&live.turnId===(params.turn?.id||params.turnId)){
      live.turnId=null;live.finishedTurn=params.turn?.id||params.turnId;
      live.turnAbort?.abort();
      for(const item of this.pending.values())if(item.live===live)this.finishApproval(item,false,false);
    }
    if(method==='serverRequest/resolved'){
      for(const item of this.pending.values())if(item.live===live&&item.frame.id===params.requestId)this.finishApproval(item,false,false);
    }
    if(EVENTS.test(method))this.push(record,method,params);
  }
  async onRequest(live,frame){
    if(live.server.error)return;
    try{live.check();}catch(error){await live.server.close(error);return;}
    const p=frame.params||{},record=live.record;
    if(!record.threadId||p.threadId!==record.threadId||!p.turnId||!live.starting&&p.turnId!==live.turnId||live.turnId&&p.turnId!==live.turnId){live.server.reject(frame.id);return;}
    live.turnId??=p.turnId;
    if(frame.method==='item/tool/call'){
      const tool=p.namespace===TOOL_NAMESPACE&&record.tools.find(item=>item.name===p.tool);
      let result;
      try{
        need(tool,'线程工具未声明','PERMISSION_DENIED');const args=jsonValue(p.arguments,64*1024);validateValue(tool.inputSchema,args,'scoped tool');
        const value=jsonValue(await this.callTool(record,tool.method,args,live.turnAbort?.signal||live.controller.signal),64*1024);live.check();
        result=p.supportedResultFormat==='structuredContent'?{success:true,structuredContent:value}:{success:true,contentItems:[{type:'inputText',text:JSON.stringify(value)}]};
      }catch{result={success:false,contentItems:[{type:'inputText',text:'Scoped tool unavailable or returned an invalid result'}]};}
      if(!live.server.error&&live.turnId===p.turnId)live.server.reply(frame.id,result);
      return;
    }
    if(!APPROVALS.has(frame.method)){live.server.reject(frame.id);return;}
    const existing=[...this.pending.values()].filter(item=>item.live===live);
    if(existing.some(item=>item.frame.id===frame.id))return;
    if(existing.length>=8||Buffer.byteLength(JSON.stringify(p))>64*1024){live.server.reject(frame.id);return;}
    const id=crypto.randomUUID(),item={id,live,frame,createdAt:Date.now()};
    item.timer=setTimeout(()=>this.finishApproval(item,false),10*60*1000);item.timer.unref?.();
    this.pending.set(id,item);this.push(record,'approval/pending',{id,method:frame.method,turnId:p.turnId});
  }
  approval(item){const {id,frame,createdAt}=item;return {id,method:frame.method,params:frame.params,createdAt};}
  webApproval(pluginId,roomId,approvalId){
    const item=this.pending.get(approvalId),live=item?.live,record=live?.record;
    need(record?.pluginId===pluginId&&record.roomId===roomId&&!record.archived&&!item.reviewing&&!live.server.error&&live.turnId===item.frame.params.turnId,'审批已处理、过期或不属于此房间','STALE_REQUEST');
    live.check();
    const {method,params}=item.frame,permissions=method==='item/permissions/requestApproval',file=method==='item/fileChange/requestApproval';
    const available=params.availableDecisions??['accept','decline'];
    let changes;
    if(file){
      const last=this.log(record).queue.findLast(({event})=>event.params.turnId===params.turnId&&(event.params.patchId||patchItemId(event.method,event.params))===params.itemId)?.event.params;
      const patch=last?last.changes??last.item?.changes:params.changes;
      if(Array.isArray(patch)&&patch.length)changes=patch;
    }
    const missing=file?!changes:!permissions&&!(params.command||params.networkApprovalContext);
    const accept=available.includes('accept')&&!missing&&!(file&&params.grantRoot);
    const decline=available.includes('decline')?'decline':available.includes('cancel')?'cancel':null;
    const decisions=[...(accept?['accept']:[]),...(decline?['decline']:[])];
    return {item,decline,approval:{...this.approval(item),cwd:params.cwd||record.cwd,decisions,...changes&&{changes},reason:accept?null:missing?'完整操作详情暂不可用，无法从网页批准。':'此操作未提供网页可用的一次性许可。'}};
  }
  respondWebApproval({item,decline,approval},decision){
    need(approval.decisions.includes(decision),'该操作不支持此审批决定','PERMISSION_DENIED');
    const accepted=decision==='accept',frame=item.frame;
    const result=frame.method==='item/permissions/requestApproval'?{permissions:accepted?frame.params.permissions:{},scope:'turn',strictAutoReview:true}:{decision:accepted?'accept':decline};
    validateResponse(frame,result,{nativeManager:true});
    need(this.pending.get(item.id)===item,'审批已过期','STALE_REQUEST');
    return {accepted:this.finishApproval(item,accepted,true,result)};
  }
  finishApproval(item,accepted,reply=true,webResult){
    if(!this.pending.delete(item.id))return false;
    clearTimeout(item.timer);
    const {live,frame}=item,p=frame.params;
    if(reply&&!live.server.error){
      const result=webResult??(frame.method==='item/permissions/requestApproval'?{permissions:accepted?p.permissions:{},scope:'turn',strictAutoReview:true}:{decision:accepted?'accept':p.availableDecisions?.includes('cancel')?'cancel':'decline'});
      try{if(!webResult)validateResponse(frame,result,{nativeManager:true});live.server.reply(frame.id,result);}catch(error){
        this.push(live.record,'approval/resolved',{id:item.id,accepted:false});
        if(!live.server.error)live.server.reject(frame.id);
        if(webResult)throw error;
        return false;
      }
    }
    this.push(live.record,'approval/resolved',{id:item.id,accepted});return accepted;
  }
  async review(record,args,{check,signal}){
    need(this.confirm,'桌面审批界面不可用','CAPABILITY_UNAVAILABLE');
    const item=this.pending.get(identifier(args.approvalId));
    need(item?.live.record.sessionId===record.sessionId&&!item.reviewing,'审批已处理或不属于此线程','STALE_REQUEST');
    const p=item.frame.params;
    need(!p.availableDecisions||p.availableDecisions.includes('accept'),'原生请求没有提供单次许可','PERMISSION_DENIED');
    const detail=JSON.stringify(p,null,2);need(detail.length<=12000,'审批内容过长，无法完整显示','RESOURCE_EXHAUSTED');
    item.reviewing=true;
    try{
      const accepted=await this.confirm({kind:'session-approval',pluginId:record.pluginId,roomId:record.roomId,cwd:record.cwd,method:item.frame.method,detail},signal);
      check();item.live.check();signal?.throwIfAborted();
      need(this.pending.get(item.id)===item,'审批已过期','STALE_REQUEST');
      return {accepted:this.finishApproval(item,accepted===true)};
    }finally{item.reviewing=false;}
  }
  async open(record,principal,{signal,check},start=false){
    need(!this.closed,'线程服务已关闭','CANCELLED');
    check();signal?.throwIfAborted();
    const declared=principal.manifest.contributes?.scopedTools||[];
    need(record.tools.every(tool=>declared.some(item=>isDeepStrictEqual(item,tool))),'原线程工具声明已变更，请新建线程','PLUGIN_CHANGED');
    const prior=this.live.get(record.sessionId);
    if(prior&&!prior.server.error){await prior.ready;return prior;}
    need(this.executable,'原生线程服务不可用','CAPABILITY_UNAVAILABLE');
    const env=await this.sessionEnvironment(signal);check();signal?.throwIfAborted();
    const concurrent=this.live.get(record.sessionId);
    if(concurrent&&!concurrent.server.error){await concurrent.ready;return concurrent;}
    need(!this.closed,'线程服务已关闭','CANCELLED');
    need(this.live.size<24,'原生线程连接并发超限，请归档闲置线程','RESOURCE_EXHAUSTED');
    need(directory(record.cwd)===record.cwd,'线程工作目录已变化','STALE_CONTEXT');
    const live={record,check:principal.check,controller:new AbortController(),turnId:null,finishedTurn:null,starting:false};
    const cancelled=()=>void live.server.close(new ForgeError('CANCELLED','线程连接已取消'));
    live.server=this.serverFactory({executable:this.executable,cwd:record.cwd,env,
      onEvent:frame=>this.onEvent(live,frame),onRequest:frame=>this.onRequest(live,frame),onClose:()=>{
        live.controller.abort();live.turnAbort?.abort();for(const item of this.pending.values())if(item.live===live)this.finishApproval(item,false,false);
        if(this.live.get(record.sessionId)===live)this.live.delete(record.sessionId);
        void this.closeRoute(live).catch(()=>{});
        if(record.threadId)this.push(record,'session/disconnected');
      }});
    this.live.set(record.sessionId,live);
    const combined=signal?AbortSignal.any([signal,live.controller.signal]):live.controller.signal;
    live.ready=(async()=>{
      signal?.addEventListener('abort',cancelled,{once:true});
      try{
        await live.server.initialize(combined,{humanApproval:true});
        const raw=(method,params)=>{live.check();return live.server.call(method,params,{signal:combined});};
        live.route=this.sourceFactory(raw,{model:record.model,env,signal:live.controller.signal,
          roomTools:record.pluginId==='forge.agent-room'&&record.tools.length>0});
        const config=record.pluginId==='forge.agent-room'?{}:{'features.multi_agent':false,'features.multi_agent_v2':false};
        if(record.effort)config.model_reasoning_effort=record.effort;
        const common={cwd:record.cwd,model:record.model,serviceTier:record.serviceTier,developerInstructions:record.roleInstructions,approvalsReviewer:'user',config};
        const create=start||!record.hasTurns;
        const dynamicTools=record.tools.length?[{type:'namespace',name:TOOL_NAMESPACE,description:'Tools scoped to this Forge session',tools:record.tools.map(({method,...tool})=>({type:'function',deferLoading:false,...tool}))}]:[];
        const result=await live.route.call(create?'thread/start':'thread/resume',create?{...common,allowProviderModelFallback:false,ephemeral:false,dynamicTools}:{...common,threadId:record.threadId,excludeTurns:true});
        check();
        const id=identifier(result?.thread?.id);
        need(result.thread.ephemeral!==true&&(create||id===record.threadId)&&(!record.model||result.model===record.model),'无法确认原生线程身份或模型','STALE_CONTEXT');
        if(create){live.record={...record,threadId:id};this.save(live.record);}
        return live;
      }catch(error){await this.disconnect(live);throw error;}
      finally{signal?.removeEventListener('abort',cancelled);}
    })();
    return live.ready;
  }
  async closeRoute(live){if(live.route)await (live.routeClosed??=live.route.close());}
  async disconnect(live){await live.server.close(undefined,{graceful:true});await this.closeRoute(live);}
  async stored(method,params,{signal,check}){
    check();signal?.throwIfAborted();
    need(!this.closed&&this.executable,'原生线程服务不可用','CAPABILITY_UNAVAILABLE');
    need(this.readers.size<8,'线程记录读取并发超限','RESOURCE_EXHAUSTED');
    const server=this.serverFactory({executable:this.executable,cwd:path.dirname(this.file),env:this.env,onRequest:frame=>server.reject(frame.id)});
    this.readers.add(server);
    try{await server.initialize(signal);check();return await server.call(method,params,{signal});}
    finally{await server.close(undefined,{graceful:true});this.readers.delete(server);}
  }
  async sync(){await Promise.all([...this.live.values()].map(async live=>{try{live.check();}catch{await this.disconnect(live);}}));}
  async dispose(){this.closed=true;await Promise.all([...this.live.values()].map(live=>this.disconnect(live)).concat([...this.readers].map(server=>server.close())));for(const log of this.logs.values())for(const done of log.waiters)done();}
  async roomLeaderInput(record,value,signal){
    // Read through the same scoped handler on every turn, including after resume.
    const roster=jsonValue(await this.callTool(record,'list_members',{},signal),64*1024);
    const prefix=TOOL_NAMESPACE+(decodeModel(record.model)?'_':'.');
    const names=record.tools.map(tool=>prefix+tool.name);
    return [value,'[房间工具] 宿主已在本轮调用 '+prefix+'list_members，返回数据如下。',JSON.stringify(roster),
      '本轮函数全名为 '+names.join('、')+'。按职责使用当前成员 ID 和目标 ID 调用对应函数。需要核实时请调用 '+prefix+'list_members，以本轮实际回执为准，勿根据历史回复判断工具不可用。'].join('\n\n');
  }
  async dispatch(name,args,principal,options){
    const {id,manifest}=principal,{check,signal}=options,roomId=identifier(args.roomId);
    const common=['roomId','sessionId'];
    if(name==='list'){
      fields(args,['roomId','includeArchived']);need(args.includeArchived===undefined||typeof args.includeArchived==='boolean','归档筛选无效');
      return {sessions:[...this.records.values()].filter(record=>record.pluginId===id&&record.roomId===roomId&&(args.includeArchived||!record.archived)).map(record=>this.describe(record))};
    }
    if(name==='create'){
      fields(args,['roomId','cwd','model','effort','serviceTier','roleInstructions','tools']);
      const cwd=directory(args.cwd),{model,effort,serviceTier,roleInstructions}=args;
      if(model!==undefined)need(!/[\r\n]/.test(text(model,256)),'模型 ID 无效');
      if(effort!==undefined)need(efforts.includes(effort),'思考强度无效');
      if(serviceTier!==undefined)need(tiers.includes(serviceTier),'速度档位无效');
      if(roleInstructions!==undefined)text(roleInstructions,16000);
      const names=args.tools??[];need(Array.isArray(names)&&names.length<=32&&new Set(names).size===names.length,'线程工具列表无效');
      const tools=names.map(name=>{const tool=manifest.contributes?.scopedTools?.find(item=>item.name===name);need(tool,'工具未在 contributes.scopedTools 声明','PERMISSION_DENIED');return tool;});
      const live=await this.open({sessionId:crypto.randomUUID(),pluginId:id,roomId,cwd,model,effort,serviceTier,roleInstructions,tools,archived:false,createdAt:Date.now()},principal,options,true);
      return this.describe(live.record);
    }
    if(name==='archive'){
      fields(args,common);
      const records=args.sessionId?[this.record(id,args)]:[...this.records.values()].filter(item=>item.pluginId===id&&item.roomId===roomId);
      need(records.every(record=>!this.live.get(record.sessionId)?.turnId&&!this.live.get(record.sessionId)?.starting),'请先中断仍在运行的回合','CONFLICT');
      const archived=[];
      for(const record of records.filter(item=>!item.archived)){
        check();signal?.throwIfAborted();
        const live=this.live.get(record.sessionId);
        if(record.hasTurns){
          const params={threadId:record.threadId};
          if(live){await live.ready;check();await live.server.call('thread/archive',params,{signal});}
          else await this.stored('thread/archive',params,options);
        }
        if(live)await this.disconnect(live);
        this.save({...record,archived:true});archived.push(record.sessionId);
      }
      return {archived};
    }
    const record=this.record(id,args);
    if(name==='events'){fields(args,[...common,'after','waitMs','epoch']);return this.events(record,args,options);}
    if(name==='approvals'){fields(args,common);return {requests:[...this.pending.values()].filter(item=>item.live.record.sessionId===record.sessionId).map(item=>this.approval(item))};}
    if(name==='reviewApproval'){fields(args,[...common,'approvalId']);return this.review(record,args,options);}
    if(name==='read'){
      const roomRead=id==='forge.agent-room'&&args.turnId!==undefined;
      fields(args,[...common,'cursor','limit',...(roomRead?['turnId']:[])]);const {cursor,limit=10}=args;
      const turnId=roomRead?identifier(args.turnId):null;
      need(Number.isSafeInteger(limit)&&limit>=1&&limit<=20&&(cursor===undefined||typeof cursor==='string'&&cursor.length<=2048),'历史分页参数无效');
      const live=this.live.get(record.sessionId),summary={session:this.describe(record),activeTurnId:live?.turnId??null};
      if(!record.hasTurns||roomRead&&live?.turnId===turnId)return {...summary,turns:[],cursor:null};
      const params={threadId:record.threadId,limit,cursor,itemsView:roomRead?'summary':'full',sortDirection:'desc'};
      const page=live?await live.server.call('thread/turns/list',params,{signal}):await this.stored('thread/turns/list',params,options);
      if(roomRead){
        // Keep command logs and diffs in the native thread, outside the plugin IPC envelope.
        const turn=page.data?.find(item=>item.id===turnId);
        if(!turn)return {...summary,turns:[],cursor:page.nextCursor||null};
        const messages=(turn.items||[]).filter(item=>item.type==='agentMessage'&&item.text);
        const answer=messages.findLast(item=>item.phase==='final_answer')?.text||
          messages.filter(item=>item.phase!=='commentary').map(item=>item.text).join('\n\n');
        const items=answer?[{type:'agentMessage',text:answer.length>24000?answer.slice(0,24000)+'\n[…]':answer}]:[];
        const error=turn.error?{message:turn.error.message?.slice(0,1500)}:null;
        return {...summary,turns:[{id:turn.id,status:turn.status,items,error}],cursor:page.nextCursor||null};
      }
      return {...summary,turns:page.data||[],cursor:page.nextCursor||null};
    }
    need(!record.archived,'线程已归档','CONFLICT');
    fields(args,name==='resume'?common:name==='send'?[...common,'text']:[...common,'turnId',...(name==='steer'?['text']:[])]);
    const value=['send','steer'].includes(name)?text(args.text,200000):undefined;
    const live=await this.open(record,principal,options),threadId=live.record.threadId;
    check();signal?.throwIfAborted();
    if(name==='resume')return this.describe(live.record);
    if(name==='send'){
      need(!live.turnId&&!live.starting,'线程已有运行中的回合','CONFLICT');live.starting=true;live.finishedTurn=null;live.turnAbort=new AbortController();
      try{
        const leader=record.pluginId==='forge.agent-room'&&record.tools.some(tool=>tool.name==='list_members'&&tool.method==='list_members');
        const input=[{type:'text',text:leader?await this.roomLeaderInput(record,value,signal):value}];
        check();signal?.throwIfAborted();
        const {turn}=await live.server.call('turn/start',{threadId,input,effort:record.effort,serviceTier:record.serviceTier},{signal});
        const turnId=identifier(turn?.id);live.turnId=turnId===live.finishedTurn?null:turnId;
        if(!live.record.hasTurns){live.record={...live.record,hasTurns:true};this.save(live.record);}
        return {turnId};
      }catch(error){await this.disconnect(live);throw error;}
      finally{live.starting=false;}
    }
    const turnId=identifier(args.turnId);
    need(turnId===live.turnId,'指定的回合已结束或不属于此线程','STALE_CONTEXT');
    if(name==='interrupt')await live.server.call('turn/interrupt',{threadId,turnId},{signal});
    else await live.server.call('turn/steer',{threadId,expectedTurnId:turnId,input:[{type:'text',text:value}]},{signal});
    return {turnId};
  }
}
module.exports={ForgeAgentSessions};
