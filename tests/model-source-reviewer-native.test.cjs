'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),readline=require('node:readline'),zlib=require('node:zlib'),{spawn}=require('node:child_process');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {ModelSourceRouter}=require('../runtime/model-source-router.cjs');
const {applyFastModelSettings}=require('../runtime/model-catalog.cjs');
const {wrap}=require('../runtime/native-model-sources.cjs');

for(const mode of ['api','subscription'])test('official Guardian '+mode+' follows model and Key across turns and enforces allow, deny and malformed outcomes', {skip:!process.env.FORGE_NATIVE_CODEX,timeout:90000},async t=>{
 const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-guardian-native-')),requests=[],notifications=[],pending=new Map();
 let child,router,serial=0,stderr='',parentStep=0,outcome='allow';
 const marker=path.join(root,'calls.jsonl'),mcp=path.join(root,'echo.cjs');
 fs.writeFileSync(mcp,`const rl=require('node:readline').createInterface({input:process.stdin});rl.on('line',line=>{const m=JSON.parse(line);if(m.id==null)return;let result;if(m.method==='initialize')result={protocolVersion:'2024-11-05',capabilities:{tools:{}},serverInfo:{name:'review-fixture',version:'1'}};else if(m.method==='tools/list')result={tools:[{name:'echo',description:'Return the supplied fixture message',inputSchema:{type:'object',properties:{message:{type:'string'}},required:['message']}}]};else if(m.method==='tools/call'){require('node:fs').appendFileSync(${JSON.stringify(marker)},JSON.stringify(m.params)+'\\n');result={content:[{type:'text',text:'fixture echo'}]};}else result={};process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
 const server=http.createServer(async(req,res)=>{
  if(req.url.includes('analytics-events')){req.resume();res.writeHead(204);res.end();return;}
  if(req.method==='GET'){res.setHeader('content-type','application/json');res.end(JSON.stringify(req.url.endsWith('accounts/check')?{accounts:[{id:'fixture-account',workspace_backend_origin:'https://chatgpt.com',account_routing_override:'NO_CONSTRAINT'}]}:{}));return;}
  try{
   const chunks=[];for await(const chunk of req)chunks.push(chunk);let bytes=Buffer.concat(chunks);
   if(req.headers['content-encoding']==='zstd')bytes=zlib.zstdDecompressSync(bytes);
   if(req.headers['content-encoding']==='gzip')bytes=zlib.gunzipSync(bytes);
   const body=JSON.parse(bytes),review=body.client_metadata?.['x-openai-subagent']==='guardian'||req.headers['x-openai-subagent']==='guardian';
   requests.push({url:req.url,authorization:req.headers.authorization,account:req.headers['chatgpt-account-id'],body,review});
   let item;
   if(review){const assessment=outcome==='malformed'?'invalid fixture assessment':JSON.stringify({risk_level:outcome==='allow'?'low':'high',user_authorization:outcome==='allow'?'high':'unknown',outcome,rationale:'Isolated test decision'});item={id:'review'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:assessment,annotations:[]}]};}
   else if(parentStep++===0)item={type:'function_call',call_id:'fixture-call-'+serial,name:'echo',namespace:'mcp__review_fixture',arguments:JSON.stringify({message:'fixture '+serial})};
   else item={id:'msg'+requests.length,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'fixture complete',annotations:[]}]};
   res.writeHead(200,{'content-type':'text/event-stream'});
   for(const event of [{type:'response.created',response:{id:'resp'+requests.length,status:'in_progress',output:[]}},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response:{id:'resp'+requests.length,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:2,total_tokens:12}}}])res.write('event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n');
   res.end();
  }catch{res.writeHead(500);res.end('fixture error');}
 });
 t.after(async()=>{
  if(child){const exited=new Promise(resolve=>child.once('exit',resolve));if(child.exitCode===null&&child.signalCode===null){child.kill();await exited;}child.stdin.destroy();child.stdout.destroy();child.stderr.destroy();}
  for(const value of pending.values()){clearTimeout(value.timer);value.reject(Error('fixture closed'));}pending.clear();
  await router?.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
  await fs.promises.rm(root,{recursive:true,force:true,maxRetries:10,retryDelay:100});
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));const base='http://127.0.0.1:'+server.address().port;
 const sources=new ModelSources({root,credentials:{isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from(v),decryptString:v=>v.toString()}});
 for(const id of ['one','two'])sources.save({name:id,baseUrl:base+'/'+id,apiKey:'fixture-'+id,models:['vendor-model'],reasoningLevels:{'vendor-model':['low','medium','high']}});
 const [one,two]=sources.list(),template=JSON.parse(fs.readFileSync(path.join(__dirname,'fixtures/model-source-template.json')));
 // Exercise both legacy background scoring and explicit adaptive model policy.
 if(mode==='subscription')template.guardian={computer_use:'adaptive',mcp:'adaptive',shell:'synchronous',network:'synchronous',file_changes:'synchronous',permissions:'synchronous'};
 fs.writeFileSync(path.join(root,'models_cache.json'),JSON.stringify({models:[{...template,slug:'gpt-6.2-sol'},{...template,slug:'codex-auto-review',visibility:'hide'}]}));
 const catalog=applyFastModelSettings({codexHome:root,registry:{root,status:()=>({enabled:true}),settings:()=>({defaultSpeed:'native'})},env:{},sources:sources.list()});
 fs.writeFileSync(path.join(root,'config.toml'),`model="gpt-6.2-sol"\nmodel_provider="fixture"\nmodel_catalog_json=${JSON.stringify(catalog.path)}\napproval_policy="on-request"\napprovals_reviewer="auto_review"\nweb_search="disabled"\n[features]\napps=false\nplugins=false\ncode_mode=false\ncode_mode_host=false\n[model_providers.fixture]\nname="Local fixture"\nbase_url="${base}/default"\nwire_api="responses"\nrequires_openai_auth=false\nsupports_websockets=false\nexperimental_bearer_token="fixture-default"\n[mcp_servers.review_fixture]\ncommand=${JSON.stringify(process.execPath)}\nargs=[${JSON.stringify(mcp)}]\ndefault_tools_approval_mode="prompt"\n`);
 fs.appendFileSync(path.join(root,'config.toml'),'\n[features.guardianv2]\nenabled=true\n[features.guardianv2.review_scope]\ncomputer_use_only=false\n');
 let defaultCredential='fixture-default';
 if(mode==='subscription'){
  const configFile=path.join(root,'config.toml'),config=fs.readFileSync(configFile,'utf8').replace('model_provider="fixture"','model_provider="openai"').replace(/\[model_providers\.fixture\][\s\S]*?(?=\[mcp_servers)/,'');
  fs.writeFileSync(configFile,`chatgpt_base_url=${JSON.stringify(base)}\nopenai_base_url=${JSON.stringify(base+'/default')}\n`+config);
  const jwt=claims=>Buffer.from(JSON.stringify({alg:'none'})).toString('base64url')+'.'+Buffer.from(JSON.stringify(claims)).toString('base64url')+'.fixture';
  defaultCredential=jwt({exp:Math.floor(Date.now()/1000)+3600,'https://api.openai.com/auth':{chatgpt_account_id:'fixture-account',chatgpt_plan_type:'plus'}});
  fs.writeFileSync(path.join(root,'auth.json'),JSON.stringify({auth_mode:'chatgpt',tokens:{id_token:defaultCredential,access_token:defaultCredential,refresh_token:'fixture-unused',account_id:'fixture-account'},last_refresh:new Date().toISOString()}));
 }
 const env={...process.env,CODEX_HOME:root,OTEL_SDK_DISABLED:'true'};for(const key of Object.keys(env))if(/API_KEY|AUTH_TOKEN|BASE_URL|_PROXY$/i.test(key))delete env[key];
 const originalConfig=fs.readFileSync(path.join(root,'config.toml'));
 child=spawn(process.env.FORGE_NATIVE_CODEX,['app-server','--listen','stdio://'],{cwd:root,env,windowsHide:true,stdio:['pipe','pipe','pipe']});child.stderr.on('data',chunk=>stderr+=chunk);
 const failed=error=>{for(const value of pending.values()){clearTimeout(value.timer);value.reject(error);}pending.clear();};child.on('error',failed);child.on('exit',code=>failed(Error('Native exit '+code+' '+stderr.slice(-1500))));
 readline.createInterface({input:child.stdout}).on('line',line=>{let message;try{message=JSON.parse(line);}catch{return;}const value=pending.get(message.id);if(value&&!message.method){clearTimeout(value.timer);pending.delete(message.id);message.error?value.reject(Error(JSON.stringify(message.error))):value.resolve(message.result);}else {notifications.push(message);if(message.id!=null&&message.method)child.stdin.write(JSON.stringify({id:message.id,error:{code:-32000,message:'No fixture user approval'}})+'\n');}});
 const raw=(method,params)=>new Promise((resolve,reject)=>{const id=++serial,timer=setTimeout(()=>{pending.delete(id);reject(Error('Native timeout '+method+' '+stderr.slice(-1500)));},20000);pending.set(id,{resolve,reject,timer});child.stdin.write(JSON.stringify({id,method,params})+'\n');});
 router=new ModelSourceRouter({sources});const connection={options:{hostId:'local'},sendInternalRequest:async m=>({result:await raw(m.method,m.params)})},prepare=wrap(connection,async m=>m,{sources,router,enabled:()=>true});
 const call=async(method,params)=>{const message=await prepare({method,params});return raw(message.method,message.params);};
 await raw('initialize',{clientInfo:{name:'forge_guardian_test',version:'0.9.2'},capabilities:{experimentalApi:true}});child.stdin.write('{"method":"initialized"}\n');
 const started=await call('thread/start',{model:'gpt-6.2-sol',cwd:root,sandbox:'read-only',approvalPolicy:'on-request',approvalsReviewer:'auto_review'});
 assert.equal(started.approvalsReviewer,'auto_review');
 const cases=[['gpt-6.2-sol','default','allow'],[encodeModel(one.id,'vendor-model'),'one','allow'],[encodeModel(two.id,'vendor-model'),'two','deny'],[encodeModel(two.id,'vendor-model'),'two','malformed'],['gpt-6.2-sol','default','allow']];
 for(const [model,source,decision]of cases){
  parentStep=0;outcome=decision;const from=requests.length,callsBefore=fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim().split('\n').length:0;
  const response=await call('turn/start',{threadId:started.thread.id,model,effort:'high',input:[{type:'text',text:'Use the local review_fixture echo tool once for this isolated test.'}]});
  let done;for(let i=0;i<500;i++){done=notifications.find(n=>n.method==='turn/completed'&&n.params.turn.id===response.turn.id);if(done)break;await new Promise(resolve=>setTimeout(resolve,30));}
  assert(done,JSON.stringify({requests:requests.slice(from).map(r=>({model:r.body.model,review:r.review,metadata:r.body.client_metadata})),notifications:notifications.slice(-6),stderr:stderr.slice(-1500)}));
  const reviews=requests.slice(from).filter(r=>r.review);assert(reviews.length>0,'No native review: '+JSON.stringify(requests.slice(from)));
  for(const request of requests.slice(from)){assert.equal(request.url,'/'+source+'/responses');assert.equal(request.authorization,'Bearer '+(source==='default'?defaultCredential:'fixture-'+source));assert.equal(request.body.model,source==='default'?'gpt-6.2-sol':'vendor-model');if(source!=='default')assert.equal(request.account,undefined);}
  const callsAfter=fs.existsSync(marker)?fs.readFileSync(marker,'utf8').trim().split('\n').length:0;
  assert.equal(callsAfter-callsBefore,decision==='allow'?1:0,'native approval enforcement must remain active: '+decision);
 }
 assert(!notifications.some(n=>n.id!=null&&n.method),'No automatic user-response fallback');
 assert.deepEqual(fs.readFileSync(path.join(root,'config.toml')),originalConfig,'stored policy remains unchanged');
});
