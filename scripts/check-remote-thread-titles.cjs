'use strict';
// Opt-in integration: unchanged web relay/connector, installed CLI, native RPC and title writer.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),vm=require('node:vm'),http=require('node:http');
const {once}=require('node:events');
const root=path.resolve(__dirname,'..'),web=path.resolve(root,'../codex-forge-web');
const {createHarness}=require(path.join(web,'tests/native-harness.cjs'));
const {WebSocket}=require(path.join(web,'node_modules/ws'));
const {createNativeApprovalHost}=require('../tests/fixtures/remote-approval-host.cjs');
const {loopback}=require('../tests/fixtures/native-rpc-loopback.cjs');
const {open}=require('../runtime/remote-titles-native.cjs');
const tick=()=>new Promise(resolve=>setTimeout(resolve,20));
const until=async check=>{const deadline=Date.now()+15000;while(!check()&&Date.now()<deadline)await tick();assert(check(),'Timed out');};
const title='安排每周浇水';
(async()=>{
  const [executable,sourcePath,reportPath]=process.argv.slice(2);
  assert(executable&&sourcePath&&reportPath,'Provide installed codex.exe, verified app-server-host.js and report path');
  let h,native,wire,ws,titleCalls=0;const pending=new Map(),events=[];let sequence=0;
  const server=http.createServer(async(req,res)=>{
    const chunks=[];for await(const chunk of req)chunks.push(chunk);
    assert(!req.headers.authorization);const input=JSON.parse(Buffer.concat(chunks));titleCalls++;
    assert.match(JSON.stringify(input.input),/short title/);
    const item={id:'title-message',type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:JSON.stringify({title,description:'模拟每周浇水任务'}),annotations:[]}]};
    res.writeHead(200,{'content-type':'text/event-stream'});
    for(const event of [{type:'response.created',response:{id:'title-response',status:'in_progress'}},{type:'response.output_item.added',output_index:0,item:{...item,status:'in_progress',content:[]}},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'title-response',object:'response',model:input.model,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:8,total_tokens:18}}}])res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
    res.end();
  });
  try{
    await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
    h=await createHarness({executable});native=await createNativeApprovalHost({sourcePath});
    const source=fs.readFileSync(sourcePath,'utf8'),start=source.indexOf('async setThreadTitle(e,t,r={}){'),end=source.indexOf('async persistThreadTitle(',start);
    assert(start>=0&&end>start);
    const methods=vm.runInNewContext('({'+source.slice(start,end)+'})',{lR:{uw:s=>s.trim().slice(0,60)||null,M4:60}});
    const conversations=new Map();
    const store=Object.assign(Object.create(methods),{
      pendingThreadTitleWrites:new Map(),getConversation:id=>conversations.get(id),
      updateConversationState:(id,fn)=>fn(conversations.get(id)),
      persistThreadTitle:async(id,name)=>{await h.request('thread/name/set',{threadId:id,name});return true;},
      applyThreadTitleUpdate:(id,name)=>{conversations.get(id).title=name;},
      hydrateActiveThread:async id=>{const {thread}=await h.request('thread/read',{threadId:id,includeTurns:false});conversations.set(id,{title:thread.name,cwd:thread.cwd});}
    });
    const manager={threadStore:store,getCachedConversationMetadata:id=>conversations.get(id),setThreadTitle:(...args)=>store.setThreadTitle(...args)};
    wire=loopback(native.rpc,open({manager,assertCurrent:()=>{}}));
    const instance={resource:{control:wire.control}};h.service.managers={getCurrent:()=>instance};h.service.managerInstance=instance;
    const fixture=require('../tests/fixtures/native-metadata-nov25.json');
    const {patchNov23Metadata}=await import('./native-nov23-main.mjs');
    const generate=vm.runInNewContext('('+patchNov23Metadata(fixture.source)+')',{
      la:{safeParse:data=>({success:true,data})},ei:()=>{},
      iw:async options=>{
        const {thread}=await h.request('thread/start',{model:'gpt-6.2-sol',modelProvider:'fixture',cwd:h.root,ephemeral:true,sandbox:'read-only',approvalPolicy:'never',threadSource:options.threadSource,
          config:{...options.config,'model_providers.fixture.base_url':'http://127.0.0.1:'+server.address().port+'/v1'}});
        try{
          const initial=h.notifications.length;
          await h.request('turn/start',{threadId:thread.id,input:[{type:'text',text:options.prompt}],outputSchema:options.schema,effort:'low'});
          await until(()=>h.notifications.slice(initial).some(e=>e.method==='turn/completed'&&e.params.threadId===thread.id));
          const answer=h.notifications.slice(initial).find(e=>e.method==='item/completed'&&e.params.threadId===thread.id&&e.params.item.type==='agentMessage');
          assert(answer);return JSON.parse(answer.params.item.text);
        }finally{await h.request('thread/unsubscribe',{threadId:thread.id});}
      }
    });
    h.service.setTitleService({generateTitle:args=>generate({appServerClient:{getUserSavedConfiguration:async()=>({})},model:'gpt-6.2-sol',cwd:args.cwd,feature:'thread_title',prompt:args.prompt,outputSchema:{type:'object',properties:{title:{type:'string'},description:{type:'string'}},required:['title','description'],additionalProperties:false}})});
    const login=await fetch(h.origin+'/api/login',{method:'POST',headers:{Origin:h.origin,'Content-Type':'application/json'},body:JSON.stringify({password:'local-test-only'})});assert.equal(login.status,200);
    ws=new WebSocket(h.origin.replace('http','ws')+'/ws/browser',{headers:{Origin:h.origin,Cookie:login.headers.get('set-cookie')}});
    ws.on('message',bytes=>{const message=JSON.parse(bytes);if(message.type==='event')events.push(message.event);else if(message.type==='reply'){const call=pending.get(message.id);if(call){pending.delete(message.id);message.error?call.reject(Error(message.error.message)):call.resolve(message.result);}}});await once(ws,'open');
    const call=(method,params={})=>new Promise((resolve,reject)=>{const id=String(++sequence);pending.set(id,{resolve,reject});ws.send(JSON.stringify({type:'call',id,method,params}));});
    const {thread}=await call('thread/start',{model:'gpt-6.2-sol'});
    await call('turn/start',{threadId:thread.id,input:[{type:'text',text:'请帮我安排每周浇水的时间'}]});
    await until(()=>events.some(e=>e.method==='thread/name/updated'&&e.params.threadId===thread.id));
    assert.equal((await call('thread/read',{threadId:thread.id,includeTurns:false})).thread.name,title);
    assert.equal((await call('thread/list',{limit:20})).data.find(t=>t.id===thread.id).name,title);
    await until(()=>h.service.titleTasks.size===0);
    assert.equal(titleCalls,1);assert.equal(h.requests.length,1);
    const report={forgeVersion:require('../forge.config.json').version,unchangedWebConnector:true,nativeRpc:true,nativeTitleWriter:true,cacheHydrated:true,titleGenerated:true,titlePersisted:true,browserNotified:true,ordinaryModelRequests:h.requests.length,titleModelRequests:titleCalls,provider:'localhost fixture',productionChanges:false};
    fs.writeFileSync(reportPath,JSON.stringify(report,null,2)+'\n');console.log(JSON.stringify(report));
  }finally{
    ws?.terminate();wire?.close();native?.dispose();if(h)await h.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  }
})().catch(error=>{console.error(error);process.exitCode=1;});
