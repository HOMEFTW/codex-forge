'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),zlib=require('node:zlib');
const runtimeDir=process.env.FORGE_RUNTIME_DIR||path.resolve(__dirname,'../runtime'),runtime=name=>require(path.join(runtimeDir,name+'.cjs'));
const {ThreadContexts}=runtime('context'),{RemoteChat}=runtime('remote-chat'),{startNativeAppServer}=require('./fixtures/native-app-server.cjs');
const {ForgeRegistry}=runtime('forge-registry'),{ForgeBackendManager}=runtime('forge-backends'),{ForgePluginBroker,alias}=runtime('forge-api5-broker');
const {PNG}=require('pngjs'),jpeg=require('jpeg-js');
test('API7 native web and desktop turns keep their MCP identities, structured reports and actual image inputs', {skip:!process.env.FORGE_NATIVE_CODEX,timeout:90000}, async t=>{
  const dest=path.resolve(__dirname,'../output/native-1201');fs.mkdirSync(dest,{recursive:true});
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-results-native-')),home=path.join(root,'home'),canvas=path.join(root,'canvas'),source=path.join(root,'source');for(const p of [home,canvas,source])fs.mkdirSync(p);
  const contexts=new ThreadContexts(canvas),requests=[],tool='test.preview.render',png=PNG.sync.write({width:2,height:2,data:Buffer.alloc(16,190)}).toString('base64');let appServer,service,selectedTool=tool,selectedFormat='png',holding=false,releaseResponse;
  const imageTool='test.preview.image',jpg=jpeg.encode({width:2,height:2,data:Buffer.alloc(16,190)},85).data.toString('base64');
  const reportSchema={type:'object',properties:{threadId:{type:'string'},sourceHash:{type:'string'}},required:['threadId','sourceHash'],additionalProperties:false},definition={name:tool,description:'Produce a session-bound synthetic preview',inputSchema:{type:'object'},outputSchema:reportSchema,resultFormat:'mcp'};
  const imageDefinition={...definition,name:imageTool,outputSchema:undefined,inputSchema:{type:'object',properties:{format:{enum:['png','jpeg']}},additionalProperties:false}};
  fs.writeFileSync(path.join(source,'plugin.json'),JSON.stringify({schemaVersion:1,apiVersion:7,id:'test.preview',name:'Native preview fixture',version:'1.0.0',compatibility:{forge:['>=0.9.4 <0.10.0']},permissions:['backend.node','tools.register'],capabilities:[{name:'mcp-tool-results',version:1}],backend:{entry:'backend.cjs',methods:[]},contributes:{tools:[definition,imageDefinition]}}));
  fs.writeFileSync(path.join(source,'backend.cjs'),`exports.activate=async forge=>{await forge.tools.register(${JSON.stringify(definition)},(args,{context})=>({structuredContent:{threadId:context.threadId,sourceHash:'synthetic-hash'},content:[{type:'image',mimeType:'image/png',data:${JSON.stringify(png)}}]}));await forge.tools.register(${JSON.stringify(imageDefinition)},args=>({content:[{type:'image',mimeType:args.format==='jpeg'?'image/jpeg':'image/png',data:args.format==='jpeg'?${JSON.stringify(jpg)}:${JSON.stringify(png)}}]}));};`);
  const registry=new ForgeRegistry({root:path.join(root,'forge'),bundledRoot:path.join(root,'empty'),versions:{forge:'0.9.4',codex:require('../forge.config.json').codexVersion,apiVersion:7}}),manager=new ForgeBackendManager({registry});
  const broker=new ForgePluginBroker({root:registry.root,tools:()=>manager.tools(),callTool:(...args)=>manager.callTool(...args),contextFor:c=>contexts.binding(c.threadId).cwd===c.cwd?{threadId:c.threadId,cwd:c.cwd}: {}});
  const server=http.createServer(async(req,res)=>{
    if(!req.url.endsWith('/responses')){req.resume();res.writeHead(404);res.end('{}');return;}
    try{const chunks=[];for await(const b of req)chunks.push(b);let bytes=Buffer.concat(chunks);if(req.headers['content-encoding']==='zstd')bytes=zlib.zstdDecompressSync(bytes);if(req.headers['content-encoding']==='gzip')bytes=zlib.gunzipSync(bytes);const body=JSON.parse(bytes);requests.push(body);if(holding)await new Promise(resolve=>{releaseResponse=resolve;});
      const lastUser=body.input?.findLastIndex(x=>x.type==='message'&&x.role==='user')??-1,output=body.input?.slice(lastUser+1).some(x=>x.type==='function_call_output'),item=output?{id:'done-'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'fixture preview received',annotations:[]}]}:{type:'function_call',call_id:'preview-'+requests.length,name:alias(selectedTool),namespace:'mcp__fast_canvas',arguments:selectedTool===imageTool?JSON.stringify({format:selectedFormat}):'{}'};
      res.writeHead(200,{'content-type':'text/event-stream'});for(const event of [{type:'response.created',response:{id:'response-'+requests.length,status:'in_progress'}},{type:'response.output_item.added',output_index:0,item},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'response-'+requests.length,object:'response',model:body.model,status:'completed',output:[item],usage:{input_tokens:15,output_tokens:10,total_tokens:25}}}])res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');res.end();
    }catch(e){res.writeHead(500);res.end(String(e));}
  });
  t.after(async()=>{releaseResponse?.();service?.dispose();await appServer?.close();await broker.dispose();await manager.dispose();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true,maxRetries:8,retryDelay:100});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));registry.install(source);registry.setEnabled('test.preview',true);await manager.sync();await broker.start();
  const template=require('./fixtures/model-source-template.json');fs.writeFileSync(path.join(home,'models.json'),JSON.stringify({models:[{...template,slug:'fixture',input_modalities:['text','image']}]}));
  fs.writeFileSync(path.join(home,'config.toml'),`model = "fixture"\nmodel_provider = "fixture"\napproval_policy = "never"\nmodel_catalog_json = ${JSON.stringify(path.join(home,'models.json'))}\n[model_providers.fixture]\nname = "Local test"\nbase_url = "http://127.0.0.1:${server.address().port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n[mcp_servers.fast_canvas]\ndefault_tools_approval_mode = "approve"\ncommand = ${JSON.stringify(process.execPath)}\nargs = [${JSON.stringify(path.join(runtimeDir,'mcp.cjs'))}]\n[mcp_servers.fast_canvas.env]\nCODEX_FAST_CONTEXT_TOKEN = ""\nCODEX_FAST_CANVAS_DIR = ${JSON.stringify(canvas)}\nCODEX_FORGE_HOME = ${JSON.stringify(registry.root)}\n`);
  appServer=await startNativeAppServer({executable:process.env.FORGE_NATIVE_CODEX,cwd:root,home,clientName:'forge_results_fixture'});
  const {request:call,native,notifications,stderr}=appServer;
  service=new RemoteChat({contexts,defaultCwd:()=>root});service.bind(native.connection);
  const until=async predicate=>{const end=Date.now()+20000;while(!predicate()&&Date.now()<end)await new Promise(r=>setTimeout(r,20));if(!predicate()){fs.writeFileSync(path.join(dest,'mcp-failure.json'),JSON.stringify({requests,notifications,stderr:stderr()},null,2));assert.fail('Native event timeout '+stderr().slice(-700));}};
  const start=async()=> (await service.request({method:'thread/start',params:{model:'fixture'}})).thread.id;
  const turn=async(id)=>{const index=notifications.length;await service.request({method:'turn/start',params:{threadId:id,model:'fixture',input:[{type:'text',text:'Return the synthetic preview once.'}]}});await until(()=>notifications.slice(index).some(v=>v.method==='turn/completed'&&v.params.threadId===id));};
  const a=await start();await turn(a);await service.request({method:'thread/resume',params:{threadId:a}});await turn(a);
  const desktopConnection={options:{hostId:'local'},captureRequestLifetime:()=>()=>{},deliverResponse:value=>value,dispatchInternalRequest:async request=>{const response={id:request.id,result:await call(request.method,request.params)};desktopConnection.deliverResponse(response);return response;},sendInternalRequest:require('node:vm').runInNewContext('({'+require('./fixtures/native-thread-context-dec08.json').sendInternalRequest+'})').sendInternalRequest};
  runtime('native-thread-contexts').attach(desktopConnection,contexts);
  const open=threadId=>service.request({method:'thread/resume',params:{threadId,excludeTurns:true}});
  const release=()=>{holding=false;releaseResponse();releaseResponse=null;};
  const completedTurn=threadId=>notifications.findLast(n=>n.method==='turn/completed'&&n.params.threadId===threadId).params.turn.status;
  const reportAfter=(threadId,index)=>notifications.slice(index).some(n=>n.method==='item/completed'&&n.params.item?.status==='completed'&&n.params.item.result?.structuredContent?.threadId===threadId);
  const desktop=(await desktopConnection.sendInternalRequest({id:'desktop',method:'thread/start',params:{cwd:root}})).result.thread.id;
  const beforeDesktop=notifications.length;holding=true;
  const active=turn(desktop);await until(()=>!!releaseResponse);
  assert.equal((await open(desktop)).thread.status.type,'active');
  release();await active;
  assert.equal(completedTurn(desktop),'completed');assert(reportAfter(desktop,beforeDesktop));

  const unbound=(await call('thread/start',{cwd:root,model:'fixture'})).thread.id;
  await turn(unbound);
  const send=native.connection.sendAppServerRequest.bind(native.connection);
  let racedTurn;
  native.connection.sendAppServerRequest=async(method,params,...args)=>{
    const result=await send(method,params,...args);
    if(method==='thread/read'&&params.threadId===unbound&&!racedTurn){
      assert.equal(result.thread.status.type,'idle');holding=true;
      racedTurn=turn(unbound);await until(()=>!!releaseResponse);
    }
    return result;
  };
  assert.equal((await open(unbound)).thread.status.type,'active');
  assert(!service.hasMcpBinding(unbound),'ignored native config must not confirm binding');
  release();await racedTurn;
  assert.equal(completedTurn(unbound),'completed');
  const beforeBinding=notifications.length;
  await open(unbound);await turn(unbound);
  assert(reportAfter(unbound,beforeBinding),'idle retry must carry the native plugin context');
  assert(service.hasMcpBinding(unbound),'MCP initialization must confirm the new token');
  const beforeOpen=native.calls.length;await open(unbound);
  assert.deepEqual(native.calls.slice(beforeOpen).map(c=>c.method),['thread/resume']);
  selectedTool=imageTool;await turn(a);selectedFormat='jpeg';await turn(a);
  const completed=notifications.filter(v=>v.method==='item/completed'&&v.params.item?.type==='mcpToolCall'&&v.params.item.status==='completed');
  fs.writeFileSync(path.join(dest,'mcp-debug.json'),JSON.stringify({requests,notifications,stderr:stderr()},null,2));
  assert(completed.length>=3);const structured=completed.map(v=>v.params.item.result?.structuredContent);assert(structured.some(v=>v?.threadId===a));assert(structured.some(v=>v?.threadId===desktop));
  assert(requests.some(r=>JSON.stringify(r.input).includes('input_image')),'model request must include native image input');
  for(const mime of ['image/png','image/jpeg'])assert(requests.some(r=>JSON.stringify(r.input).includes('data:'+mime+';base64,')),mime+' missing from model input');
  for(const v of completed){assert.equal(v.params.item.result.content.filter(c=>c.type==='image').length,1);if(v.params.item.result.structuredContent)assert.equal(v.params.item.result.structuredContent.threadId,v.params.threadId);}
  const evidence={codexVersion:require('../forge.config.json').codexVersion,webThread:a,desktopThread:desktop,nativeDesktopPreparation:true,nativeCalls:completed.length,loadedResumeBound:true,activeTurnPreserved:true,activeDesktopOpened:true,resumeRaceRecovered:true,jpegModelInput:true,modelReceivedImage:true,structuredReports:true,modelRequests:requests.length,provider:'localhost fixture',runtimeDir};
  fs.writeFileSync(path.join(dest,'mcp-native.json'),JSON.stringify(evidence,null,2));
});
