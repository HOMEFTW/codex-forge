'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),readline=require('node:readline'),zlib=require('node:zlib'),{spawn}=require('node:child_process');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {ModelSourceRouter}=require('../runtime/model-source-router.cjs');
const {prepareModelCatalog}=require('../runtime/model-catalog.cjs');
const {wrap}=require('../runtime/native-model-sources.cjs');

test('official CLI applies configured non-GPT context and forwards the selected effort to its source', {skip:!process.env.FORGE_NATIVE_CODEX,timeout:60000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-reasoning-native-')),requests=[],notifications=[],pending=new Map();
 let child,router,serial=0,stderr='';
 const server=http.createServer(async(req,res)=>{
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);let bytes=Buffer.concat(chunks);
   if(req.headers['content-encoding']==='zstd')bytes=zlib.zstdDecompressSync(bytes);
   if(req.headers['content-encoding']==='gzip')bytes=zlib.gunzipSync(bytes);
   const body=JSON.parse(bytes);requests.push({url:req.url,authorization:req.headers.authorization,body});
   const item={id:'msg'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'fixture complete',annotations:[]}]};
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
 const source=sources.save({name:'Test vendor',baseUrl:base+'/vendor',apiKey:'fixture-only-vendor-key',models:['vendor-model'],reasoningLevels:{'vendor-model':['low','medium','high']},contextWindows:{'vendor-model':300000}})[0];
 const template=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/model-source-template.json')));
 fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[template]}));
 const catalog=prepareModelCatalog({codexHome:root,root,sources:sources.list()}),model=encodeModel(source.id,'vendor-model');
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
  else notifications.push(message);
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
 const models=await raw('model/list',{limit:100}),entry=models.data.find(entry=>entry.model===model);
 assert(entry,'configured source must be in native model/list');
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
});
