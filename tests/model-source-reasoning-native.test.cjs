'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),readline=require('node:readline'),zlib=require('node:zlib'),{spawn,execFileSync}=require('node:child_process');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {ModelSourceRouter}=require('../runtime/model-source-router.cjs');
const {applyFastModelSettings}=require('../runtime/model-catalog.cjs');
const {wrap}=require('../runtime/native-model-sources.cjs');
const {probeWithRpc}=require('../runtime/information-probe.cjs');
const {discovered}=require('../plugins/forge.fast/picker.cjs');

test('official CLI lists saved extra-source models and sends their selections to the correct key', {skip:!process.env.FORGE_NATIVE_CODEX,timeout:60000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-reasoning-native-')),requests=[],notifications=[],pending=new Map(),listeners=new Set();
 let child,router,serial=0,stderr='';
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);let bytes=Buffer.concat(chunks);
   if(req.headers['content-encoding']==='zstd')bytes=zlib.zstdDecompressSync(bytes);
   if(req.headers['content-encoding']==='gzip')bytes=zlib.gunzipSync(bytes);
   const body=JSON.parse(bytes);requests.push({url:req.url,authorization:req.headers.authorization,body});
   const count=Number(JSON.stringify(body.input).match(/(?:of |exactly )(218|233|247) /)?.[1]);
   const text=count?JSON.stringify(Array.from({length:count},(_,i)=>(i*101)%355+1)):'fixture complete';
   const item={id:'msg'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text,annotations:[]}]};
   res.writeHead(200,{'content-type':'text/event-stream'});
   for(const event of [{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'resp'+requests.length,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:2,total_tokens:12}}}])res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
   res.end();
  }catch{res.writeHead(500);res.end('fixture error');}
 });
 t.after(async()=>{
  if(child){const exited=new Promise(resolve=>child.once('exit',resolve));if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();}
  for(const value of pending.values()){clearTimeout(value.timer);value.reject(Error('fixture closed'));}pending.clear();
  await router?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const base='http://127.0.0.1:'+server.address().port;
 const sources=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()}});
 const pair=['gpt-6.2-sol','gpt-6.2-astra'],astra63='gpt-6.3-astra';
 const version=execFileSync(process.env.FORGE_NATIVE_CODEX,['--version'],{encoding:'utf8',windowsHide:true}).match(/(\d+)\.(\d+)\.(\d+)/).slice(1).map(Number);
 const persistent=version[0]>0||version[1]>177||version[1]===177&&version[2]>=1;
 const astraEfforts=['low','medium','high','xhigh','max','ultra',...(persistent?['persistent']:[])];
 const sourceSettings={name:'Test vendor',baseUrl:base+'/vendor',models:['vendor-model',...pair,astra63],
  reasoningLevels:{'vendor-model':['low','medium','high']},contextWindows:{'vendor-model':300000}};
 const source=sources.save({...sourceSettings,apiKey:'fixture-only-vendor-key'})[0];
 sources.save({...sourceSettings,id:source.id,...discovered({data:[{id:astra63,supportedReasoningEfforts:astraEfforts}]},sourceSettings.models)});
 const limited={name:'Test no effort',baseUrl:base+'/limited',apiKey:'fixture-only-limited-key',models:[pair[0]]};
 const {id:limitedId}=sources.save(limited).at(-1);
 sources.save({...limited,id:limitedId,apiKey:'',...discovered({data:[{id:pair[0],supportedReasoningEfforts:[]}]},limited.models)});
 const template=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/model-source-template.json')));
 fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[template,...pair.map(slug=>({...template,slug,default_reasoning_level:'none',supported_reasoning_levels:[{effort:'none',description:'none'}],supports_reasoning_effort_updates:false,multi_agent_version:null,multi_agent_reasoning_effort:null}))]}));
 const catalog=applyFastModelSettings({codexHome:root,registry:{root,status:()=>({enabled:true}),settings:()=>({hiddenModels:[pair[0]]})},env:{},sources:sources.list()}),model=encodeModel(source.id,'vendor-model');
 fs.writeFileSync(path.join(root,'config.toml'),`model=${JSON.stringify(model)}\nmodel_provider="fixture"\nmodel_catalog_json=${JSON.stringify(catalog.path)}\nweb_search="disabled"\n[features]\napps=false\nplugins=false\n[model_providers.fixture]\nname="Local fixture"\nbase_url="${base}/default"\nwire_api="responses"\nrequires_openai_auth=false\nexperimental_bearer_token="fixture-default-key"\n`);
 const env={...process.env,CODEX_HOME:root,OTEL_SDK_DISABLED:'true'};
 for(const key of Object.keys(env))if(/API_KEY|AUTH_TOKEN|BASE_URL|_PROXY$/i.test(key))delete env[key];
 child=spawn(process.env.FORGE_NATIVE_CODEX,['app-server','--listen','stdio://'],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','pipe']});
 child.stderr.on('data',chunk=>stderr+=chunk);
 const failed=error=>{for(const value of pending.values()){clearTimeout(value.timer);value.reject(error);}pending.clear();};
 child.on('error',failed);child.on('exit',code=>failed(Error('Native exit '+code+' '+stderr.slice(-1500))));
 readline.createInterface({input:child.stdout}).on('line',line=>{
  let message;try{message=JSON.parse(line);}catch{return;}
  const value=pending.get(message.id);
  if(value){clearTimeout(value.timer);pending.delete(message.id);message.error?value.reject(Error(JSON.stringify(message.error))):value.resolve(message.result);}
  else {notifications.push(message);for(const listener of listeners)listener(message);}
 });
 const raw=(method,params)=>new Promise((resolve,reject)=>{
  const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('Native timeout '+method+' '+stderr.slice(-1500)));},20000);
  pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');
 });
 router=new ModelSourceRouter({sources});
 const connection={options:{hostId:'local'},sendInternalRequest:async m=>({result:await raw(m.method,m.params)})};
 const prepare=wrap(connection,async m=>m,{sources,router,enabled:()=>true});
 const call=async(method,params)=>{const message=await prepare({method,params});return raw(message.method,message.params);};
 await raw('initialize',{clientInfo:{name:'forge_reasoning_test',version:'0.9.1'},capabilities:{experimentalApi:true}});child.stdin.write('{"method":"initialized"}\n');
 const models=await raw('model/list',{limit:100,includeHidden:false});
 assert(!models.data.some(m=>m.model===pair[0]),'the default source keeps its hidden model preference\n'+stderr.slice(-3000));
 const entry=models.data.find(m=>m.model===model);
 assert(entry&&!entry.hidden,'the saved non-official model is available in the extra-source menu');
 const limitedEntry=models.data.find(m=>m.model===encodeModel(limitedId,pair[0]));
 assert.deepEqual(limitedEntry?.supportedReasoningEfforts.map(level=>level.reasoningEffort),['none']);
 assert.equal(limitedEntry.defaultReasoningEffort,'none');
 assert.deepEqual(entry.supportedReasoningEfforts.map(level=>level.reasoningEffort),['low','medium','high']);
 assert.equal(entry.defaultReasoningEffort,'medium');
 const started=await call('thread/start',{model,cwd:root,sandbox:'read-only',approvalPolicy:'never'});
 assert.equal(started.model,model);
 for(const effort of ['medium','high']){
  const begin=notifications.length;
  const response=await call('turn/start',{threadId:started.thread.id,model,effort,input:[{type:'text',text:'Local fixture for '+effort}]});
  let done;for(let i=0;i<300;i++){done=notifications.find(n=>n.method==='turn/completed'&&n.params.turn.id===response.turn.id);if(done)break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert.equal(done?.params.turn.status,'completed',JSON.stringify(done));
  const usage=notifications.slice(begin).filter(n=>n.method==='thread/tokenUsage/updated').at(-1)?.params.tokenUsage;
  assert.equal(usage?.modelContextWindow,285000,'non-GPT source uses the configured context with the native reserve');
 }
 assert.equal(requests.length,2);
 assert.deepEqual(requests.map(request=>request.body.reasoning?.effort),['medium','high']);
 for(const request of requests){assert.equal(request.url,'/vendor/responses');assert.equal(request.body.model,'vendor-model');assert.equal(request.authorization,'Bearer fixture-only-vendor-key');}
 for(const request of requests){
  const tools=request.body.tools||[];
  assert(tools.some(tool=>tool.type==='function'&&tool.name==='exec_command'),'ordinary vendor turns must expose the terminal directly');
  assert(!request.body.input.some(item=>item.type==='additional_tools'&&item.tools.some(tool=>tool.name==='functions')));
 }
 const probeCwd=path.join(root,'probe');fs.mkdirSync(probeCwd);
 const samples=await probeWithRpc({threadId:started.thread.id,model,provider:'fixture',effort:'high',probeCwd,call,
  subscribe(listener){listeners.add(listener);return ()=>listeners.delete(listener);}});
 assert.deepEqual(samples.map(sample=>JSON.parse(sample.text).length),[218,233,247]);
 for(const request of requests.slice(2,5)){
  assert.equal(request.url,'/vendor/responses');assert.equal(request.body.model,'vendor-model');
  assert.equal(request.authorization,'Bearer fixture-only-vendor-key');assert.equal(request.body.reasoning?.effort,'high');
 }
 for(const id of pair){
  const alias=encodeModel(source.id,id),row=models.data.find(m=>m.model===alias);
  assert.deepEqual(row?.supportedReasoningEfforts.map(x=>x.reasoningEffort),['low','medium','high','xhigh','max','ultra']);
  assert.equal(row.multiAgentVersion,'v2');
  const result=await call('turn/start',{threadId:started.thread.id,model:alias,effort:'ultra',input:[{type:'text',text:'Reply OK.'}]});
  let done;for(let i=0;i<300&&!done;i++){done=notifications.find(n=>n.method==='turn/completed'&&n.params.turn.id===result.turn.id);if(!done)await new Promise(r=>setTimeout(r,30));}
  assert.equal(done?.params.turn.status,'completed',JSON.stringify(done));
  const request=requests.at(-1);assert.equal(request.body.model,id);assert.equal(request.url,'/vendor/responses');assert.equal(request.authorization,'Bearer fixture-only-vendor-key');
  t.diagnostic(`${id}: turn effort=ultra, Responses reasoning.effort=${request.body.reasoning?.effort}`);
  assert.equal(request.body.reasoning?.effort,'xhigh','26.1123 uses its bundled delegation effort for ultra');
 }
 for(const [id,url,key] of [[astra63,'/default/responses','fixture-default-key'],[encodeModel(source.id,astra63),'/vendor/responses','fixture-only-vendor-key']]){
  const row=models.data.find(m=>m.model===id);
  assert.equal(row?.defaultReasoningEffort,id===astra63?'low':'medium');
  assert.deepEqual(row?.supportedReasoningEfforts.map(level=>level.reasoningEffort),astraEfforts);
  assert.deepEqual(row?.serviceTiers.map(tier=>tier.id),['priority']);
  const thread=await call('thread/start',{model:id,cwd:root,sandbox:'read-only',approvalPolicy:'never'});
  for(const [effort,serviceTier] of [['low',null],['max','priority'],['ultra','priority'],...(persistent?[['persistent',null]]:[])]){
   const result=await call('turn/start',{threadId:thread.thread.id,model:id,effort,serviceTier,input:[{type:'text',text:'Reply OK.'}]});
   let done;for(let i=0;i<300&&!done;i++){done=notifications.find(n=>n.method==='turn/completed'&&n.params.turn.id===result.turn.id);if(!done)await new Promise(r=>setTimeout(r,30));}
   assert.equal(done?.params.turn.status,'completed',JSON.stringify(done)+'\n'+stderr.slice(-2000));
   const request=requests.at(-1);
   assert.equal(request.body.model,astra63);assert.equal(request.url,url);assert.equal(request.authorization,'Bearer '+key);
   if(effort==='persistent')assert.deepEqual(request.body.reasoning,{effort:'disabled',context:'all_turns'});
   else assert.equal(request.body.reasoning?.effort,effort==='ultra'?'xhigh':effort);
   assert.equal(request.body.service_tier??null,serviceTier);
  }
 }
});
