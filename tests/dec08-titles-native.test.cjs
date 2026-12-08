'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm'),http=require('node:http');
const {startNativeAppServer}=require('./fixtures/native-app-server.cjs'),{RemoteChat}=require('../runtime/remote-chat.cjs');
const functions=require('./fixtures/native-metadata-dec08.json'),desktop=require('./fixtures/native-desktop-title-dec08.json'),host=require('./fixtures/native-title-host-dec08.json');
test('Dec08 real desktop callback and web entry share native metadata generation, persistence and rename guards',{skip:!process.env.FORGE_NATIVE_CODEX,timeout:90000},async t=>{
  let appServer,service,generations=0,nextResponse=0,hold=false,release;const title='安排每周浇水',warnings=[];
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-native-title-'));
  const server=http.createServer(async(req,res)=>{const chunks=[];for await(const b of req)chunks.push(b);const input=JSON.parse(Buffer.concat(chunks));
    const naming=req.url.startsWith('/title/');
    if(naming){generations++;assert(input.text?.format?.schema?.properties?.title);assert.match(JSON.stringify(input.input),/short title/i);}
    const id='fixture-'+(++nextResponse);
    const finish=()=>{const item={id,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:naming?JSON.stringify({title,description:'每周浇水安排'}):'已收到。',annotations:[]}]};res.writeHead(200,{'content-type':'text/event-stream'});for(const e of [{type:'response.created',response:{id:'response-'+id,status:'in_progress'}},{type:'response.output_item.added',output_index:0,item:{...item,content:[],status:'in_progress'}},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'response-'+id,object:'response',model:input.model,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:10,total_tokens:20}}}])res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');res.end();};if(hold&&naming)release=finish;else finish();
  });
  t.after(async()=>{release?.();service?.dispose();await appServer?.close();server.closeAllConnections();await new Promise(r=>server.close(r));fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const baseUrl='http://127.0.0.1:'+server.address().port;
  fs.writeFileSync(path.join(root,'models.json'),JSON.stringify({models:[{...require('./fixtures/model-source-template.json'),slug:'gpt-6.2-sol'}]}));
  fs.writeFileSync(path.join(root,'config.toml'),[
    'model = "gpt-6.2-sol"','model_provider = "fixture"','approval_policy = "never"','model_catalog_json = '+JSON.stringify(path.join(root,'models.json')),
    '[model_providers.fixture]','name = "Local fixture"','base_url = '+JSON.stringify(baseUrl+'/v1'),'wire_api = "responses"','requires_openai_auth = false',
    '[mcp_servers.fast_canvas]','command = '+JSON.stringify(process.execPath),'args = '+JSON.stringify([path.resolve(__dirname,'../runtime/mcp.cjs')]),
    '[mcp_servers.fast_canvas.env]','CODEX_FAST_CONTEXT_TOKEN = ""','CODEX_FAST_CANVAS_DIR = '+JSON.stringify(path.join(root,'canvas')),'CODEX_FORGE_HOME = '+JSON.stringify(path.join(root,'forge'))
  ].join('\n')+'\n');
  appServer=await startNativeAppServer({executable:process.env.FORGE_NATIVE_CODEX,cwd:root,clientName:'forge_title_fixture'});
  service=new RemoteChat({defaultCwd:()=>root});service.bind(appServer.native.connection);
  const h={...appServer,root,service};
  const client={getUserSavedConfiguration:async()=>({model_provider:'fixture',mcp_servers:{fast_canvas:{enabled:true}}}),registerInternalNotificationHandler:fn=>h.native.connection.registerInternalNotificationHandler(fn),startThread:async args=>h.request('thread/start',{...args,model:'gpt-6.2-sol',config:{...args.config,'model_providers.fixture.base_url':baseUrl+'/title/v1'}}),startTurn:args=>h.request('turn/start',args),unsubscribeThread:threadId=>h.request('thread/unsubscribe',{threadId}),interruptTurn:args=>h.request('turn/interrupt',args)};
  const patched=(await import('../scripts/native-dec08-main.mjs')).patchDec08Metadata(functions.sj),schema={type:'object',properties:{title:{type:'string'},description:{type:'string'}},required:['title','description'],additionalProperties:false};
  const scope={console,AbortSignal,AbortController,DOMException,Error,Promise,setTimeout,clearTimeout,crypto:require('node:crypto').webcrypto,iI:'gpt-6.2-sol',R:{ToG:60,pZW:200,Wf1:'auto',AAe:s=>s.trim().slice(0,60),_qC:p=>p},iv:{Hr:()=> 'mcp_servers.codex_app'},ei(){},tL:()=>require('node:util').isDeepStrictEqual,sL:{safeParse:data=>({success:true,data})},sk:schema,sR:{safeParse:data=>({success:typeof data?.title==='string',data})}};
  const generate=vm.runInNewContext([functions.ea,functions.iC,functions.sM,functions.sB,patched,functions.sF,'sM'].join('\n'),scope);
  const metadata={generateTitle:args=>generate({...args,appServerClient:client,model:'gpt-6.2-sol'})};
  const threads=new Map(),nativeWriter=vm.runInNewContext('({'+host.titleWriter+'})',{_p:s=>s.trim().slice(0,60)||null});
  const store=Object.assign(Object.create(nativeWriter),{pendingThreadTitleWrites:new Map(),getConversation:id=>threads.get(id),updateConversationState:(id,fn)=>fn(threads.get(id)),persistThreadTitle:async(id,name)=>{await h.request('thread/name/set',{threadId:id,name});return true;},applyThreadTitleUpdate:(id,name)=>{threads.get(id).title=name;},hydrateActiveThread:async id=>{const {thread}=await h.request('thread/read',{threadId:id,includeTurns:false});threads.set(id,{title:thread.name,cwd:thread.cwd,modelProvider:'fixture'});}});
  const manager={threadStore:store,getCachedConversationMetadata:id=>threads.get(id),getHostId:async()=> 'local',setThreadTitle:(...a)=>store.setThreadTitle(...a)};
  h.service.setTitleService(metadata);const instance={resource:{control:{openForgeRemoteTitles:async()=>require('../runtime/remote-titles-native.cjs').open({manager,assertCurrent(){}})}}};h.service.managers={getCurrent:()=>instance};h.service.managerInstance=instance;
  const until=async predicate=>{const end=Date.now()+20000;while(!predicate()&&Date.now()<end)await new Promise(r=>setTimeout(r,15));assert(predicate(),'title timeout '+JSON.stringify(warnings));};
  const create=async()=> (await h.request('thread/start',{model:'gpt-6.2-sol',cwd:h.root})).thread.id;
  const d=await create();await store.hydrateActiveThread(d);
  const identity=x=>x,stubSchema={optional(){return this;},loose(){return this;},safeParse:data=>({success:true,data})};
  const modules={SZCv:require('node:util').isDeepStrictEqual,J6j4:{udX:()=>{let resolve;const promise=new Promise(r=>{resolve=r;});return{resolve,promise};}},IgxH:{i:identity},e0Zo:{nt:()=>null},t162:{uw:s=>s.trim().slice(0,60)||null},MJuY:{f:require('../runtime/thread-title-prompt.cjs').titlePrompt},IhIa:{OA:()=>null},NRIv:{Dh:identity},IBLs:{X(){}},OeLR:{dm:()=>false},Vsx4:{qe:()=>null},tQ31:identity,ASxG:{Ikc:()=>stubSchema,YjP:()=>stubSchema,euz:()=>stubSchema},pBlm:{},XNvh:{},tRL3:{},EULo:{C4:()=>[]},lsky:{},AdJ5:{},XpUB:{},KBsB:{W0:identity},INg2:{s:()=>()=>true},GaA7:{appServices:{threadMetadataGeneration:metadata}},WFY2:{v:{warning:(...a)=>warnings.push(a)}},xOEs:{},Q840:{vU:()=>({})},OWtl:{}};
  const exports={},loader=id=>{assert(Object.hasOwn(modules,id),'unexpected native dependency '+id);return modules[id];};loader.n=value=>()=>value;loader.d=(target,unused,items)=>{for(const[k,get]of Object.entries(items||unused))Object.defineProperty(target,k,{get});};
  const factory=vm.runInNewContext('({'+desktop.source+'})',{URLSearchParams,Promise,Map,Set,console})[desktop.id];factory({},exports,loader);
  const originalGenerate=metadata.generateTitle;metadata.generateTitle=async args=>{try{return await originalGenerate(args);}catch(e){warnings.push(e.stack);throw e;}};
  const first=exports.C(null,manager,{hostId:'local',cwd:h.root,turnTrigger:'composer',input:[{type:'text',text:'请帮我安排每周浇水的时间'}]});await first({conversationId:d,cwd:h.root});
  assert.equal((await h.request('thread/read',{threadId:d,includeTurns:false})).thread.name,title,JSON.stringify(warnings));assert.equal(generations,1);
  const web=(await h.service.request({method:'thread/start',params:{model:'gpt-6.2-sol'}})).thread.id;await h.service.request({method:'turn/start',params:{threadId:web,model:'gpt-6.2-sol',input:[{type:'text',text:'请帮我安排每周浇水的时间'}]}});await until(()=>h.service.titleTasks.size===0);assert.equal((await h.request('thread/read',{threadId:web,includeTurns:false})).thread.name,title);assert.equal(generations,2);
  await until(()=>h.notifications.some(n=>n.method==='turn/completed'&&n.params.threadId===web));
  await h.service.request({method:'turn/start',params:{threadId:web,model:'gpt-6.2-sol',input:[{type:'text',text:'再看看'}]}});assert.equal(generations,2);
  hold=true;const race=(await h.service.request({method:'thread/start',params:{model:'gpt-6.2-sol'}})).thread.id;await h.service.request({method:'turn/start',params:{threadId:race,model:'gpt-6.2-sol',input:[{type:'text',text:'测试手动标题'}]}});await until(()=>!!release);await store.setThreadTitle(race,'手动保留标题');release();release=null;await until(()=>h.service.titleTasks.size===0);assert.equal((await h.request('thread/read',{threadId:race,includeTurns:false})).thread.name,'手动保留标题');
  await until(()=>h.notifications.filter(n=>n.method==='turn/completed'&&n.params.threadId===web).length>=2);
  const read=(await h.request('thread/read',{threadId:web,includeTurns:false})).thread;
  const list=await h.request('thread/list',{limit:100,modelProviders:[],sourceKinds:['cli','vscode','exec','appServer','subAgent','subAgentReview','subAgentCompact','subAgentThreadSpawn','subAgentOther','unknown']});assert.equal(list.data.find(t=>t.id===web)?.name,title,JSON.stringify({list,source:read.source,modelProvider:read.modelProvider,path:read.path}));assert(h.notifications.some(n=>n.method==='thread/name/updated'&&n.params.threadId===web&&n.params.threadName===title));
  const dest=path.resolve(__dirname,'../output/native-1201/titles-native.json');fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,JSON.stringify({codexVersion:'26.1201.5006.0',desktopCallback:desktop.id,desktopGenerated:true,webGenerated:true,oncePerThread:true,persistedReadAndList:true,existingEventShape:true,manualRenamePreserved:true,provider:'localhost fixture',warnings:warnings.length},null,2));
});
