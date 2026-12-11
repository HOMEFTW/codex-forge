'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {ForgeRegistry}=require('../runtime/forge-registry.cjs');
const {ForgeAPI5}=require('../runtime/forge-api5.cjs');
const {ForgeAgentSessions}=require('../runtime/forge-agent-sessions.cjs');
const {CollaborationService}=require('../runtime/collaboration.cjs');
const {ApprovalProcessor}=require('../runtime/approval-broker.cjs');
const {encodeModel}=require('../runtime/model-sources.cjs');

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-api8-host-'));
  const registry=new ForgeRegistry({root,bundledRoot:path.join(root,'empty'),versions:{apiVersion:8,codex:'26.1201.5006.0',forge:'0.9.6'}});
  const program=`const fs=require('node:fs'),path=require('node:path');module.exports=forge=>{forge.handle('rpc',async ({method,args})=>forge.request(method,args));forge.handle('data',({text})=>{if(!forge.dataDir)return null;const file=path.join(forge.dataDir,'room.json');if(text)fs.writeFileSync(file,text);return {dir:forge.dataDir,text:fs.readFileSync(file,'utf8')};});forge.handle('assign',(args,{context})=>({args,room:context.roomId,session:context.sessionId}));};`;
  function install(id,permissions,capabilities,extra={}){
    const dir=path.join(root,'plugins',id);fs.mkdirSync(dir);fs.writeFileSync(path.join(dir,'backend.cjs'),program);
    const manifest={schemaVersion:1,apiVersion:8,id,name:id,version:'1.0.0',compatibility:{forge:['0.9.6']},
      permissions:['backend.node',...permissions],...(capabilities?{capabilities:[{name:'backend'},...capabilities.map(name=>({name}))]}:{}),
      backend:{entry:'backend.cjs',scope:'global',methods:['rpc','data','assign']},...extra};
    fs.writeFileSync(path.join(dir,'plugin.json'),JSON.stringify(manifest));
    registry.reload();registry.setEnabled(id,true);registry.recordReview(id);return dir;
  }
  let api;
  t.after(async()=>{await api?.dispose();fs.rmSync(root,{recursive:true,force:true,maxRetries:4,retryDelay:50});});
  function host(services={}){api=new ForgeAPI5({registry,services,executable:'fixture',nodePath:process.execPath});return api;}
  const call=(id,method,args={})=>api.backends.call(id,'rpc',{method,args});
  return {root,registry,install,host,call};
}

test('API 8 catalogs expose only projected model metadata and recheck declarations and disk changes',async t=>{
  const {root,install,host,call,registry}=fixture(t),dir=install('test.catalog',['llm.models','collaboration.read'],['model-catalog','agent-catalog']);
  install('test.missing',['llm.models']);install('test.legacy',['collaboration.read'],undefined,{apiVersion:7});
  const sourceId='a'.repeat(24),alias=encodeModel(sourceId,'model-two');
  const collaboration=new CollaborationService({root:path.join(root,'collaboration')});
  collaboration.capabilities=async id=>({available:id==='grok',supportsResume:true,reasoningEfforts:['high'],models:[{id:'external',label:'External',reasoningEfforts:['low'],secret:'private-token'}],error:'private-path',executable:'private-command'});
  host({collaboration,modelSources:()=>[{id:sourceId,name:'Second Key',enabled:true,models:['model-two'],baseUrl:'private-url',key:'private-key',reasoningLevels:{'model-two':['ultra']}}],
    modelCatalog:async()=>({data:[{id:'model-one',displayName:'Native',supportedReasoningEfforts:[{reasoningEffort:'low'}],serviceTiers:[{id:'priority'}],requestHeaders:{Authorization:'private-token'}}]})});
  const models=await call('test.catalog','llm.models');
  assert.deepEqual(models.models.map(model=>model.model),['model-one',alias]);
  assert.deepEqual(models.models[1].reasoningEfforts,['ultra']);assert.deepEqual(models.models[0].serviceTiers,['priority']);
  assert(!JSON.stringify(models).includes('private-'));
  const agents=await call('test.catalog','collaboration.agents');assert.deepEqual(agents.agents.map(agent=>agent.id),['claude','grok','dsh']);
  assert(agents.agents[1].available);assert(!JSON.stringify(agents).includes('private-'));
  await assert.rejects(call('test.missing','llm.models'),{code:'CAPABILITY_UNAVAILABLE',message:/model-catalog/});
  await assert.rejects(call('test.legacy','collaboration.agents'),{code:'CAPABILITY_UNAVAILABLE',message:/API 8/});
  fs.appendFileSync(path.join(dir,'backend.cjs'),'\n// changed');
  await assert.rejects(call('test.catalog','llm.models'),{code:'PLUGIN_CHANGED'});
  registry.setEnabled('test.missing',false);
  await assert.rejects(call('test.missing','llm.models'),{code:'PLUGIN_DISABLED'});
});

test('API 8 backend data directories persist across workers and reject undeclared or redirected paths',async t=>{
  const {root,install,host,call}=fixture(t);install('test.data-a',['backend.data'],['backend-data']);
  install('test.data-b',['backend.data'],['backend-data']);install('test.no-data',['backend.data']);install('test.redirect',['backend.data'],['backend-data']);
  fs.mkdirSync(path.join(root,'plugin-data'));fs.symlinkSync(path.join(root,'plugins'),path.join(root,'plugin-data','test.redirect'),'junction');
  const api=host(),invoke=(id,text)=>api.backends.call(id,'data',{...(text?{text}:{})});
  const one=await invoke('test.data-a','x'.repeat(200000)),two=await invoke('test.data-b','other');
  assert.notEqual(one.dir,two.dir);assert.equal(one.dir,await call('test.data-a','backend.dataDir'));
  await api.backends.disposePlugin('test.data-a');assert.equal((await invoke('test.data-a')).text.length,200000);
  assert.equal(await invoke('test.no-data','none'),null);
  await assert.rejects(call('test.no-data','backend.dataDir'),{code:'CAPABILITY_UNAVAILABLE'});
  await assert.rejects(invoke('test.redirect','disallowed'),error=>['PERMISSION_DENIED','BACKEND_START_FAILED'].includes(error.code));
  await assert.rejects(api.dispatch('test.data-a','backend.dataDir'),{code:'PERMISSION_DENIED'});
});

test('API 8 session tools, turns, approval and hidden history remain scoped to the owning room',async t=>{
  const {root,install,host,call}=fixture(t);
  const tool={name:'assign_task',method:'assign',description:'Assign task',inputSchema:{type:'object',properties:{text:{type:'string'}},required:['text'],additionalProperties:false}};
  install('test.roles',['agent-sessions.manage'],['agent-sessions'],{contributes:{scopedTools:[tool]}});
  install('test.other',['agent-sessions.manage'],['agent-sessions']);
  const api=host(),servers=[],answers=[],options={root,executable:'fixture',adaptCatalog:false,confirm:async request=>{answers.push(request);return true;},
    callTool:(record,method,args,signal)=>api.backends.call(record.pluginId,method,args,{roomId:record.roomId,sessionId:record.sessionId,threadId:record.threadId,cwd:record.cwd},{signal}),
    serverFactory:callbacks=>{
      const index=servers.length+1,calls=[],replies=[],id='thread-'+index,turnId='turn-'+index;
      const server={calls,replies,id,turnId,async initialize(){},async call(method,params){calls.push({method,params});
        if(method==='thread/start')return {model:params.model,thread:{id,ephemeral:false}};
        if(method==='turn/start'){callbacks.onEvent({method:'turn/started',params:{threadId:id,turn:{id:turnId}}});return {turn:{id:turnId}};}
        return {};
      },async close(){if(!server.error){server.error=Error('closed');callbacks.onClose();}},reply(id,value){replies.push({id,value});},reject(id){replies.push({id,rejected:true});},request:callbacks.onRequest,event:callbacks.onEvent};
      servers.push(server);return server;
    }};
  api.agentSessions=new ForgeAgentSessions(options);
  const run=(method,args)=>call('test.roles','agentSessions.'+method,{roomId:'r1',...args});
  await assert.rejects(api.dispatch('test.roles','agentSessions.list',{roomId:'r1'}),{code:'PERMISSION_DENIED'});
  await assert.rejects(run('create',{cwd:'.'}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(run('create',{cwd:root,approvalPolicy:'never'}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(run('create',{cwd:root,tools:['unknown']}),{code:'PERMISSION_DENIED'});
  const leader=await run('create',{cwd:root,roleInstructions:'Leader fixture',tools:['assign_task'],serviceTier:'priority'}),member=await run('create',{cwd:root});
  assert.equal(servers[0].calls[0].params.approvalsReviewer,'user');assert(!('approvalPolicy' in servers[0].calls[0].params));
  assert.deepEqual(servers[0].calls[0].params.dynamicTools[0].tools.map(value=>value.name),['assign_task']);assert.deepEqual(servers[1].calls[0].params.dynamicTools,[]);
  const first={sessionId:leader.sessionId},second={sessionId:member.sessionId};
  const {turnId}=await run('send',{...first,text:'fixture task'});await run('send',{...second,text:'reply'});
  await run('steer',{...first,turnId,text:'stick to docs'});
  const callTool=(server,id,params={})=>server.request({id,method:'item/tool/call',params:{namespace:'forge_room',tool:'assign_task',threadId:server.id,turnId:server.turnId,arguments:{text:'docs'},supportedResultFormat:'structuredContent',...params}});
  await callTool(servers[0],1);await callTool(servers[1],2);await callTool(servers[0],3,{threadId:servers[1].id});
  assert.deepEqual(servers[0].replies[0],{id:1,value:{success:true,structuredContent:{args:{text:'docs'},room:'r1',session:leader.sessionId}}});
  assert.equal(servers[0].replies[1].rejected,true);assert.equal(servers[1].replies[0].value.success,false);
  const pending={id:4,method:'item/commandExecution/requestApproval',params:{threadId:leader.threadId,turnId,itemId:'cmd',command:'local fixture command',availableDecisions:['accept','decline']}};
  await servers[0].request(pending);
  const approvals=await run('approvals',first),approvalId=approvals.requests[0].id;
  assert.equal(servers[0].replies.length,2);
  await assert.rejects(run('reviewApproval',{...first,approvalId,accepted:true}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(run('reviewApproval',{...second,approvalId}),{code:'STALE_REQUEST'});
  assert.deepEqual(await run('reviewApproval',{...first,approvalId}),{accepted:true});assert.equal(answers.length,1);
  assert.deepEqual(servers[0].replies.at(-1),{id:4,value:{decision:'accept'}});
  assert((await run('events',first)).events.some(event=>event.method==='approval/resolved'));
  await assert.rejects(call('test.other','agentSessions.read',{...first,roomId:'r1'}),{code:'NOT_FOUND'});
  await assert.rejects(call('test.roles','agentSessions.read',{...first,roomId:'r2'}),{code:'NOT_FOUND'});
  await run('interrupt',{...first,turnId});
  servers[0].event({method:'turn/completed',params:{threadId:leader.threadId,turn:{id:turnId,status:'interrupted'}}});
  assert.deepEqual(await run('archive',first),{archived:[leader.sessionId]});
  assert.deepEqual(api.agentSessions.filterList({data:[{id:leader.threadId},{id:'ordinary'}]}).data,[{id:'ordinary'}]);
});

test('API 8 room grants and native approvals require the host; resume and output stay with their member',async t=>{
  const {root,install,host,call}=fixture(t);
  install('test.rooms',['collaboration.room','collaboration.read'],['room-collaboration']);
  install('test.other',['collaboration.room','collaboration.read'],['room-collaboration']);
  const launches=[],cli=path.join(root,'mock-cli.cjs');fs.writeFileSync(cli,'// fixture executable');
  const collaboration=new CollaborationService({root:path.join(root,'collaboration'),nodePath:process.execPath,launchWorker:async(_root,_node,job)=>launches.push(job)});
  collaboration.store.configure({agents:{claude:{command:cli}}});
  collaboration.capabilities=async()=>({supportsResume:true});
  let confirmed=false,dialogs=0;
  const api=host({collaboration,confirmApi8:async()=>{dialogs++;return confirmed;}});
  const config={roomId:'alpha',cwd:root,agents:['claude']},task={roomId:'alpha',memberId:'editor',agent:'claude',cwd:root,task:'Check fixture'};
  const room=(method,args)=>call('test.rooms','collaboration.room.'+method,args);
  await assert.rejects(room('run',task),{code:'PERMISSION_DENIED'});
  await assert.rejects(room('authorize',{...config,userConfirmed:true}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(room('authorize',config),{code:'PERMISSION_DENIED'});assert.equal(launches.length,0);
  confirmed=true;await room('authorize',config);assert.equal(dialogs,2);
  const started=await room('run',task);assert.equal(launches[0].agentConfig.approvalMode,'codex');
  const queue=api.rooms.approvals,approval=queue.request(launches[0],{toolName:'fixture',input:{path:'test'},nativeDecision:'ask'});
  const pending=(await room('approvals',{roomId:'alpha',jobId:started.id})).requests[0];assert.equal(pending.state,'pending');
  let human=0;const processor=new ApprovalProcessor({queue,review:()=>assert.fail('room approvals must skip model review'),human:async()=>{human++;return {approved:false};}});
  await processor.process(pending.id);assert.equal((await approval).behavior,'deny');assert.equal(human,1);
  const previous={...collaboration.store.job(started.id),status:'completed',sessionId:'owned-cli-session'};
  collaboration.store.appendEvent(previous,'output','local model stub output');
  const read=await room('read',{roomId:'alpha',jobId:started.id});assert.equal(read.events[0].text,'local model stub output');
  await assert.rejects(call('test.other','collaboration.room.read',{roomId:'alpha',jobId:started.id}),{code:'NOT_FOUND'});
  await assert.rejects(room('run',{...task,memberId:'other',resumeSessionId:previous.sessionId}),{code:'PERMISSION_DENIED'});
  const resumed=await room('run',{...task,resumeSessionId:previous.sessionId});assert.equal(resumed.resumedFrom,started.id);
  assert.deepEqual(await room('cancel',{roomId:'alpha',jobId:resumed.id}),{cancellationRequested:true});assert(collaboration.store.cancelled(resumed.id));
  await room('authorize',{...config,agents:[]});await assert.rejects(room('run',task),{code:'PERMISSION_DENIED'});
});
