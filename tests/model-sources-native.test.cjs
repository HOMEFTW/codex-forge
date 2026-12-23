'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),readline=require('node:readline'),{spawn}=require('node:child_process'),zlib=require('node:zlib');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs'),{ModelSourceRouter}=require('../runtime/model-source-router.cjs'),{prepareModelCatalog}=require('../runtime/model-catalog.cjs'),{wrap}=require('../runtime/native-model-sources.cjs');
const executable=process.env.FORGE_NATIVE_CODEX;
for(const mode of ['api','subscription'])for(const customContext of [false,true])test('real native '+mode+' session switches default + two keys without changing thread or losing history'+(customContext?' with per-Key context windows':''), {skip:!executable,timeout:60000},async t=>{
 const provider=mode==='subscription'?'openai':'fixture';
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-multi-native-')),requests=[],notifications=[],pending=new Map();let serial=0,child,stderr='',replyText='';
 const server=http.createServer(async(req,res)=>{
  // 0.180 subscription clients fetch feature flags before the first turn.
  if(req.url==='/api/codex/statsig/bootstrap'){req.resume();res.writeHead(200,{'content-type':'application/json'});res.end('{}');return;}
  if(req.url.includes("analytics-events")){req.resume();res.writeHead(204);res.end();return;}if(req.method==="GET"){res.setHeader("content-type","application/json");res.end(JSON.stringify(req.url.endsWith("accounts/check")?{accounts:[{id:"fixture-account",workspace_backend_origin:"https://chatgpt.com",account_routing_override:"NO_CONSTRAINT"}]}:{}));return;}try{const parts=[];for await(const c of req)parts.push(c);let bytes=Buffer.concat(parts);if(req.headers['content-encoding']==='zstd')bytes=zlib.zstdDecompressSync(bytes);if(req.headers['content-encoding']==='gzip')bytes=zlib.gunzipSync(bytes);const body=JSON.parse(bytes);requests.push({url:req.url,headers:req.headers,body});const reasoning={id:'reasoning'+requests.length,type:'reasoning',summary:[],encrypted_content:'fixture-encrypted-origin-'+req.url};const item={id:'msg'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:replyText||'response-'+requests.length,annotations:[]}]};res.writeHead(200,{'content-type':'text/event-stream'});for(const e of [{type:'response.output_item.done',output_index:0,item:reasoning},{type:'response.output_item.done',output_index:1,item},{type:'response.completed',response:{id:'resp'+requests.length,status:'completed',output:[reasoning,item],usage:{input_tokens:10,output_tokens:1,total_tokens:11}}}])res.write('event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n');res.end();}catch(e){res.writeHead(500);res.end('fixture error');}});
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+server.address().port;
 // Test credentials contain no user data. Production uses systemCredentials.
 const sources=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:b=>b.toString()}});
 const one=sources.save({name:'First key',baseUrl:base+'/one',apiKey:'fixture-one',models:['gpt-6.2-sol'],...(customContext?{contextWindows:{'gpt-6.2-sol':200000}}:{})})[0],two=sources.save({name:'Second key',baseUrl:base+'/two',apiKey:'fixture-two',models:['gpt-6.2-sol'],...(customContext?{contextWindows:{'gpt-6.2-sol':1000000}}:{})})[1];
 const router=new ModelSourceRouter({sources});
 t.after(async()=>{if(child){child.kill();child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();}for(const value of pending.values()){clearTimeout(value.timer);value.reject(Error('closed'));}pending.clear();await router.close();server.closeAllConnections();await new Promise(r=>server.close(r));await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});});
 const template=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/model-source-template.json')));fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[{...template,slug:'gpt-6.2-sol'}]}));const catalog=prepareModelCatalog({codexHome:root,root,sources:sources.list()});
 fs.writeFileSync(path.join(root,'config.toml'),`model="gpt-6.2-sol"\nmodel_provider="${provider}"\nmodel_catalog_json=${JSON.stringify(catalog.path)}\nweb_search="disabled"\n[features]\napps=false\nplugins=false\n[model_providers.${provider}]\nname="Native default"\nbase_url="${base}/default"\nwire_api="responses"\nrequires_openai_auth=${mode==='subscription'}\nexperimental_bearer_token="default-fixture-key"\n`);
 if(mode==='subscription'){const file=path.join(root,'config.toml');fs.writeFileSync(file,'chatgpt_base_url='+JSON.stringify(base) +'\nopenai_base_url='+JSON.stringify(base+'/default')+'\n'+fs.readFileSync(file,'utf8').split('[model_providers.')[0]);}
 const jwt=claims=>Buffer.from(JSON.stringify({alg:'none'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture';
 const token=jwt({exp:Math.floor(Date.now()/1000)+3600,'https://api.openai.com/auth':{chatgpt_account_id:'fixture-account',chatgpt_plan_type:'plus'}});
 if(mode==='subscription')fs.writeFileSync(path.join(root,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{id_token:token,access_token:token,refresh_token:'fixture-unused',account_id:'fixture-account'},last_refresh:new Date().toISOString()}));
 const authBefore=mode==='subscription'?fs.readFileSync(path.join(root,'auth.json'),'utf8'):null;
 const env={...process.env,CODEX_HOME:root,OTEL_SDK_DISABLED:'true'};for(const key of Object.keys(env))if(/API_KEY|AUTH_TOKEN|BASE_URL|_PROXY$/i.test(key))delete env[key];
 child=spawn(executable,['app-server','--listen','stdio://'],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','pipe']});child.stderr.on('data',c=>stderr+=c);child.on('error',e=>{for(const p of pending.values())p.reject(e);});child.on('exit',code=>{for(const p of pending.values())p.reject(Error('Native exit '+code+' '+stderr.slice(-1000)));});
 readline.createInterface({input:child.stdout}).on('line',line=>{let m;try{m=JSON.parse(line)}catch{return}const p=pending.get(m.id);if(p){clearTimeout(p.timer);pending.delete(m.id);m.error?p.reject(Error(JSON.stringify(m.error))):p.resolve(m.result);}else notifications.push(m);});
 const raw=(method,params)=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('Native timeout '+method+' '+stderr.slice(-1000)));},15000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');});
 const connection={options:{hostId:'local'},sendInternalRequest:async m=>({result:await raw(m.method,m.params)})},prepare=wrap(connection,async m=>m,{sources,router,enabled:()=>true});
 const call=async(method,params)=>{const m=await prepare({method,params});return raw(m.method,m.params);};
 await raw('initialize',{clientInfo:{name:'forge_multi_source_test',version:'0.9.0'},capabilities:{experimentalApi:true}});child.stdin.write('{"method":"initialized"}\n');
 const models=await raw('model/list',{limit:100,includeHidden:false});for(const source of [one,two])assert(models.data.some(m=>m.model===encodeModel(source.id,'gpt-6.2-sol')),JSON.stringify(models.data.map(m=>({id:m.id,model:m.model}))));
 const started=await call('thread/start',{model:'gpt-6.2-sol',cwd:root,sandbox:'read-only',approvalPolicy:'never'}),threadId=started.thread.id;assert.equal(started.modelProvider,provider);
 for(const [index,model]of ['gpt-6.2-sol',encodeModel(one.id,'gpt-6.2-sol'),encodeModel(two.id,'gpt-6.2-sol'),'gpt-6.2-sol'].entries()){
  const begin=notifications.length;
  const turn=await call('turn/start',{threadId,model,input:[{type:'text',text:'fixture-message-'+index}]});
  let done;const deadline=Date.now()+12000;
  while(Date.now()<deadline){done=notifications.slice(begin).find(n=>n.method==='turn/completed'&&n.params.turn.id===turn.turn.id);if(done)break;await new Promise(r=>setTimeout(r,30));}
  assert.equal(done?.params.turn.status,'completed',`Turn ${index}: ${JSON.stringify(done)}; requests=${requests.map(r=>r.url).join(', ')}\n${stderr.slice(-2400)}`);
  const usage=notifications.slice(begin).filter(n=>n.method==='thread/tokenUsage/updated').at(-1)?.params.tokenUsage;
  assert.equal(usage?.modelContextWindow,customContext?[475000,190000,950000,475000][index]:475000,'context follows the selected source and retains the native 5% reserve');
 }
 assert.equal(requests.length,4,JSON.stringify(requests.map(x=>({url:x.url,model:x.body.model}))));assert.deepEqual(requests.map(x=>x.url),['/default/responses','/one/responses','/two/responses','/default/responses']);const defaultAuth='Bearer '+(mode==='subscription'?token:'default-fixture-key');assert.deepEqual(requests.map(x=>x.headers.authorization),[defaultAuth,'Bearer fixture-one','Bearer fixture-two',defaultAuth]);for(const request of requests)assert.equal(request.body.model,'gpt-6.2-sol');
 if(mode==='subscription'){assert.equal(requests[0].headers['chatgpt-account-id'],'fixture-account');assert.equal(requests[1].headers['chatgpt-account-id'],undefined);assert.equal(requests[2].headers['chatgpt-account-id'],undefined);}
 for(let i=1;i<4;i++)assert(requests[i].body.input.filter(x=>x.encrypted_content).every(x=>x.encrypted_content==='fixture-encrypted-origin-'+requests[i].url),'must not forward prior-source encrypted reasoning for turn '+i);
 for(let i=0;i<4;i++)for(let j=0;j<=i;j++)assert(JSON.stringify(requests[i].body.input).includes('fixture-message-'+j),'preserves history '+i+'/'+j);
 await raw('thread/unsubscribe',{threadId});await new Promise(r=>setTimeout(r,150));const resumed=await call('thread/resume',{threadId,excludeTurns:true});assert.equal(resumed.thread.id,threadId);assert.equal(resumed.modelProvider,provider);
 if(mode==='api'){
  t.mock.method(require('../runtime/forge-secrets.cjs'),'systemCredentials',()=>sources.credentials);
  const sampleEnv={...env,CODEX_FORGE_HOME:root,CODEX_FORGE_FAST:'1',CODEX_FORGE_MODEL_CATALOG:catalog.path};
  const selected=encodeModel(two.id,'gpt-6.2-sol');
  replyText='{"suggestion":"Continue checking."}';
  const predicted=await require('../runtime/prompt-prediction-runner.cjs').runLowPrediction({executable,env:sampleEnv,sourceThreadId:threadId,model:selected,modelProvider:provider,prompt:'fixture prediction',maxChars:320});
  assert.equal(JSON.parse(predicted).suggestion,'Continue checking.');
  const sample=await new(require('../runtime/forge-model-runtime.cjs').ForgeNativeModels)({executable,env:sampleEnv}).sample({prompt:'fixture sampling'},{threadId,model:selected,provider,effort:'low'});
  assert.equal(sample.text,replyText);
  for(const request of requests.slice(4)){assert.equal(request.url,'/two/responses');assert.equal(request.headers.authorization,'Bearer fixture-two');assert.equal(request.body.model,'gpt-6.2-sol');}
  assert.equal(requests.length,6);
  const pool=new(require('../runtime/forge-model-runtime.cjs').ForgeNativeModels)({executable,env:sampleEnv});
  try{
    for(const source of [one,two])await pool.sample({prompt:'API 8 local alias',model:encodeModel(source.id,'gpt-6.2-sol')},{provider},{api8:true});
    assert.equal(pool.workers.size,1);
    assert.deepEqual(requests.slice(6).map(request=>[request.url,request.headers.authorization,request.body.model]),[
      ['/one/responses','Bearer fixture-one','gpt-6.2-sol'],['/two/responses','Bearer fixture-two','gpt-6.2-sol'],
    ]);
  }finally{await pool.dispose();}
 }
 const authPath=path.join(root,'auth.json');if(authBefore)assert.equal(fs.readFileSync(authPath,'utf8'),authBefore);else assert(!fs.existsSync(authPath));
});
