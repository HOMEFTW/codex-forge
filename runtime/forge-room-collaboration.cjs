'use strict';
const crypto=require('node:crypto');
const {AGENTS,resolveCommand}=require('./agent-cli.cjs');
const {safe,unique}=require('./agent-capabilities.cjs');
const {ApprovalQueue,settled}=require('./approval-broker.cjs');
const {summary}=require('./collaboration.cjs');
const {terminal}=require('./collaboration-store.cjs');
const {need,fields,identifier,text,directory}=require('./forge-api8-values.cjs');
const {ForgeError}=require('./forge-errors.cjs');
const scope=(id,roomId)=>'forge-room-'+crypto.createHash('sha256').update(JSON.stringify([id,roomId])).digest('hex');
const owns=(job,thread)=>job.source==='forge-room'&&job.threadId===thread.id&&job.room?.pluginId===thread.room?.pluginId&&job.room?.roomId===thread.room?.roomId;
const project=job=>{const value=summary(job);return {...value,roomId:job.room.roomId,memberId:job.room.memberId,task:value.task.slice(0,32000),finalText:value.finalText.slice(0,48000),finalTruncated:value.finalTruncated||value.finalText.length>48000};};

class ForgeRoomCollaboration {
  constructor({collaboration,confirm,checkPlugin}){
    Object.assign(this,{collaboration,confirm,checkPlugin,store:collaboration.store});
    this.approvals=new ApprovalQueue(this.store);this.pending=new Set();this.launching=new Set();
  }
  async agents(args,context,{signal,check}){
    fields(args,['cwd']);const cwd=args.cwd===undefined?context.cwd:directory(args.cwd),agents=[];
    const active=context.threadId?this.store.thread(context.threadId):null;
    for(const [id,name] of Object.entries(AGENTS)){
      check();signal?.throwIfAborted();
      const meta=await this.collaboration.capabilities(id,undefined,{cwd});
      agents.push({id,name,enabled:!!active?.enabled&&active.agents.includes(id),available:meta.available===true,
        models:(meta.models||[]).slice(0,100).flatMap(model=>safe(model.id)?[{id:safe(model.id),name:safe(model.label)||safe(model.id),reasoningEfforts:unique(model.reasoningEfforts||[])}]:[]),
        reasoningEfforts:unique(meta.reasoningEfforts||[]),defaultModel:safe(meta.defaultModel)||null,defaultReasoningEffort:safe(meta.defaultReasoningEffort)||null,supportsResume:meta.supportsResume===true});
    }
    return {agents};
  }
  current(threadId,principal){
    const thread=this.store.thread(threadId);
    need(thread.enabled&&thread.source==='trusted-forge-room'&&thread.room?.pluginId===principal.id&&thread.room.fingerprint===principal.fingerprint,'请先在桌面授权本插件房间使用外部智能体','PERMISSION_DENIED');return thread;
  }
  async authorize(args,principal,options){
    fields(args,['roomId','cwd','agents']);const {roomId}=args,cwd=directory(args.cwd),threadId=scope(principal.id,roomId);
    need(Array.isArray(args.agents)&&args.agents.length<=3&&new Set(args.agents).size===args.agents.length&&args.agents.every(agent=>Object.hasOwn(AGENTS,agent)),'请选择受支持的外部智能体');
    const thread=this.store.thread(threadId),agents=[...args.agents].sort(),{signal,check}=options;
    if(thread.enabled&&thread.room?.fingerprint===principal.fingerprint&&thread.cwd===cwd&&JSON.stringify(thread.agents)===JSON.stringify(agents))return {enabled:true,agents,cwd};
    need(this.confirm,'桌面授权界面不可用','CAPABILITY_UNAVAILABLE');
    need(!this.pending.has(threadId),'此房间已有待确认的授权','CONFLICT');this.pending.add(threadId);
    try{
      const confirmed=await this.confirm({kind:'room-authorization',pluginId:principal.id,roomId,cwd,agents:agents.map(agent=>AGENTS[agent])},signal);
      check();signal?.throwIfAborted();
      need(confirmed===true,'用户未授权此房间使用外部智能体','PERMISSION_DENIED');
      this.store.saveThread({...thread,room:{pluginId:principal.id,fingerprint:principal.fingerprint,roomId},cwd,agents,enabled:agents.length>0,source:'trusted-forge-room',authorizationEventId:crypto.randomUUID(),revision:thread.revision+1,updatedAt:new Date().toISOString()});
      for(const job of this.store.jobs(threadId))if(!terminal.has(job.status))this.store.cancel(job.id);
      return {enabled:agents.length>0,agents,cwd};
    }finally{this.pending.delete(threadId);}
  }
  async run(args,principal,{check,signal},threadId){
    fields(args,['roomId','memberId','agent','task','cwd','model','reasoningEffort','resumeSessionId','timeoutMs']);
    const thread=this.current(threadId,principal),memberId=identifier(args.memberId),cwd=directory(args.cwd),agent=args.agent;
    need(Object.hasOwn(AGENTS,agent)&&thread.agents.includes(agent)&&thread.cwd===cwd,'此智能体或目录未获房间授权','PERMISSION_DENIED');
    text(args.task,200000);
    const key=threadId+':'+memberId;
    need(!this.launching.has(key),'此成员已有待启动任务','CONFLICT');this.launching.add(key);
    try{
      const jobs=this.store.jobs(threadId).filter(job=>owns(job,thread)&&job.room.memberId===memberId);
      need(!jobs.some(job=>!terminal.has(this.store.reconcile(job).status)),'此成员已有运行中的任务','CONFLICT');
      let previous;
      if(args.resumeSessionId!==undefined){
        text(args.resumeSessionId,200);need(!/[\r\n]/.test(args.resumeSessionId),'续跑 ID 无效');
        previous=jobs.find(job=>job.sessionId===args.resumeSessionId&&job.agent===agent&&job.cwd===cwd&&terminal.has(job.status));
        need(previous,'续跑 ID 不属于此房间成员、CLI 或目录','PERMISSION_DENIED');
      }
      const context={threadId,cwd};
      let config;
      try{config=await this.collaboration.selectedConfig(agent,args,context);resolveCommand(agent,config,this.collaboration.nodePath);}
      catch(error){throw new ForgeError('INVALID_ARGUMENT',error.message);}
      if(previous){
        const meta=await this.collaboration.capabilities(agent,undefined,context);
        need(meta.supportsResume,'当前 CLI 未声明续跑协议','CAPABILITY_UNAVAILABLE');
        need(config.model===previous.agentConfig.model&&config.provider===previous.agentConfig.provider,'续跑需要原先的模型和提供方','CONFLICT');
      }
      const beforeLaunch=()=>{check();signal?.throwIfAborted();need(this.current(threadId,principal).authorizationEventId===thread.authorizationEventId,'房间授权已变化','PERMISSION_DENIED');};
      beforeLaunch();
      const result=await this.collaboration.enqueue({...args,cwd},context,{...config,args:[],approvalMode:'codex'},
        {source:'forge-room',room:{...thread.room,memberId},...(previous?{resumeSessionId:previous.sessionId,resumedFrom:previous.id}:{})},beforeLaunch);
      return project(this.store.job(result.id));
    }finally{this.launching.delete(key);}
  }
  checkedJob(threadId,principal,args){
    let job;try{job=this.store.job(identifier(args.jobId));}catch{throw new ForgeError('NOT_FOUND','任务不属于此插件房间');}
    need(owns(job,{id:threadId,room:{pluginId:principal.id,roomId:args.roomId}}),'任务不属于此插件房间','NOT_FOUND');
    return this.store.reconcile(job);
  }
  async dispatch(name,args,principal,options){
    const threadId=scope(principal.id,identifier(args.roomId));
    if(name==='authorize')return this.authorize(args,principal,options);
    if(name==='run')return this.run(args,principal,options,threadId);
    const common=['roomId','jobId'];
    if(name==='list'){
      fields(args,['roomId','memberId']);if(args.memberId!==undefined)identifier(args.memberId);
      return {jobs:this.store.jobs(threadId).filter(job=>job.source==='forge-room'&&job.room?.pluginId===principal.id&&(!args.memberId||job.room.memberId===args.memberId)).slice(0,100).map(job=>{const {task,finalText,...rest}=project(this.store.reconcile(job));return rest;})};
    }
    fields(args,name==='read'?[...common,'afterSeq']:common);
    const job=this.checkedJob(threadId,principal,args);
    if(name==='cancel'){if(!terminal.has(job.status))this.store.cancel(job.id);return {cancellationRequested:!terminal.has(job.status)};}
    if(name==='approvals')return {requests:this.approvals.list().filter(request=>request.jobId===job.id&&!settled.has(request.state)&&this.approvals.valid(request)).slice(0,2).map(({id,action,state,createdAt})=>({id,state,createdAt,toolName:action.toolName,input:action.input}))};
    const after=args.afterSeq??0;need(Number.isSafeInteger(after)&&after>=0,'输出游标无效');
    const events=this.store.events(job.id,after,12),nextSeq=events.at(-1)?.seq??after;
    return {job:project(job),events,nextSeq,hasMore:!!this.store.events(job.id,nextSeq,1).length};
  }
  guardApproval(job){
    this.checkPlugin(job.room.pluginId,job.room.fingerprint);
    const thread=this.current(job.threadId,{id:job.room.pluginId,fingerprint:job.room.fingerprint});
    need(thread.authorizationEventId===job.authorizationEventId&&thread.cwd===job.cwd,'房间授权已变化','PERMISSION_DENIED');
  }
  sync(){
    for(const thread of this.store.threads().filter(item=>item.source==='trusted-forge-room'&&item.enabled)){
      try{this.checkPlugin(thread.room.pluginId,thread.room.fingerprint);}
      catch{for(const job of this.store.jobs(thread.id))if(!terminal.has(job.status))this.store.cancel(job.id);}
    }
  }
}
module.exports={ForgeRoomCollaboration};
