'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),vm=require('node:vm');
const {ModelSources,encodeModel}=require('../runtime/model-sources.cjs');
const {SourceHistory}=require('../runtime/model-source-history.cjs');
const {providerIdentity,requiresAccount}=require('../runtime/information-identity.cjs');
const credentials={isEncryptionAvailable:()=>true,encryptString:v=>Buffer.from('test:'+v),decryptString:v=>v.toString().slice(5)};
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-source-compat-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {root,sources:new ModelSources({root,credentials})};}

test('fingerprints decode the model but bind cached results to source and key revision',t=>{
  const {root,sources}=fixture(t),env={CODEX_FORGE_HOME:root};
  const args={name:'One',baseUrl:'https://example.test/v1',apiKey:'fixture-one',models:['gpt-6.2-sol']},one=sources.save(args)[0],two=sources.save({...args,name:'Two'})[1];
  const model=encodeModel(one.id,'gpt-6.2-sol'),identity=providerIdentity({},'openai',null,env,model);
  assert(identity);assert.notEqual(identity,providerIdentity({},'openai',null,env,encodeModel(two.id,'gpt-6.2-sol')));
  assert.equal(requiresAccount({},'openai',model),false);
  assert.equal(require('../runtime/information-stats.cjs').normalizeModel(model),'gpt-6.2-sol');
  assert.equal(require('../runtime/information-modeltrace.cjs').modelClass(model).id,'gpt-6.2-sol');
  const {verifyProbeThread}=require('../runtime/information-probe.cjs');
  assert.throws(()=>verifyProbeThread({thread:{id:'probe',ephemeral:true},model:encodeModel(two.id,'gpt-6.2-sol'),modelProvider:'openai'},{threadId:'current',model,provider:'openai'}),/不一致/);
  sources.save({...args,id:one.id,name:'Renamed',apiKey:''});assert.equal(identity,providerIdentity({},'openai',null,env,model));
  sources.save({...args,id:one.id,apiKey:'replacement'});assert.notEqual(identity,providerIdentity({},'openai',null,env,model));
  sources.remove(one.id);assert.equal(providerIdentity({},'openai',null,env,model),'');
});

test('encrypted history retains same-key reasoning across restart and rejects cross-key compaction',t=>{
  const {sources}=fixture(t),history=new SourceHistory(sources.file),owner=history.owner('https://example.test/v1',{authorization:'Bearer one'}),other=history.owner('https://example.test/v1',{authorization:'Bearer two'});
  const reasoning={type:'reasoning',encrypted_content:'opaque-reasoning',summary:[]},compact={type:'compaction',encrypted_content:'opaque-compact'};
  const observer=history.observe(owner,'text/event-stream'),data='data: '+JSON.stringify({type:'response.completed',response:{id:'resp-fixture',output:[reasoning,compact]}})+'\n\n';
  for(const char of data)observer.push(Buffer.from(char));observer.end();
  const restarted=new SourceHistory(sources.file),body={previous_response_id:'resp-fixture',input:[{type:'message',content:'text'},{type:'function_call_output',output:'result'},reasoning]};
  restarted.prepare(body,owner,true);assert.equal(body.input.length,3);assert.equal(body.previous_response_id,'resp-fixture');
  restarted.prepare(body,other,true);assert.equal(body.input.length,2);assert(!body.previous_response_id);assert.equal(body.input[1].output,'result');
  assert.throws(()=>restarted.prepare({input:[compact]},other,true),/加密压缩/);
  restarted.prepare({input:[compact]},owner,true);
  const saved=fs.readFileSync(history.file,'utf8');for(const secret of ['Bearer','opaque','resp-fixture','example.test'])assert(!saved.includes(secret));
});

test('sampling source wrapper uses selected auth, preserves permissions and closes its listener',async t=>{
  const {root,sources}=fixture(t),[source]=sources.save({name:'Key',baseUrl:'https://example.test/v1',apiKey:'fixture-key',models:['gpt-6.2-sol']}),model=encodeModel(source.id,'gpt-6.2-sol');
  let prepared;
  const raw=async(method,params)=>{if(method==='config/read')return {config:{model_provider:'fixture',model_providers:{fixture:{base_url:'https://default.test/v1'}}}};if(method==='thread/start'){prepared=params;return {thread:{id:'child'}};}return {};};
  const {sourceCall}=require('../runtime/native-model-sources.cjs'),controller=new AbortController();
  const routed=sourceCall(raw,{model,credentials,signal:controller.signal,env:{CODEX_FORGE_HOME:root,CODEX_FORGE_FAST:'1'}});t.after(()=>routed.close());
  await routed.call('thread/start',{model,approvalPolicy:'never',sandbox:'read-only',config:{'features.apps':false}});
  const url=prepared.config['model_providers.fixture.base_url'];assert.match(url,/^http:\/\/127\.0\.0\.1:/);assert.equal(prepared.approvalPolicy,'never');assert.equal(prepared.config['features.apps'],false);
  controller.abort();await assert.rejects(routed.call('turn/start',{}));await routed.close();await assert.rejects(fetch(url));
  const disabled=sourceCall(raw,{model,credentials,env:{CODEX_FORGE_HOME:root,CODEX_FORGE_FAST:'0'}});await assert.rejects(disabled.call('thread/start',{model}),/启用/);await disabled.close();
  assert.strictEqual(sourceCall(raw,{model:'ordinary'}).call,raw);
});

test('information snapshots isolate an identical model on the default key and two additional sources',async t=>{
  const {root,sources}=fixture(t),id='gemini-4-neon',base={baseUrl:'https://example.test/v1',models:[id]};
  const first=sources.save({...base,name:'First source',apiKey:'fixture-first'})[0];
  const second=sources.save({...base,name:'Second source',apiKey:'fixture-second'}).at(-1);
  const {InformationStats,CodexMetrics}=require('../runtime/information-stats.cjs');
  const {outputs}=require('./fixtures/information-lm-detector.json')[0];
  const calls=[];
  const service=new InformationStats({root,codexHome:root,modelSources:()=>sources.list(),probeRunner:async args=>{calls.push(args.model);return outputs;}});
  t.after(()=>service.stop());
  const env={CODEX_FORGE_HOME:root},config={model_providers:{fixture:{base_url:'https://default.test/v1'}}};
  const options={threadId:'thread',provider:'fixture',effort:'xhigh'};
  const current=model=>({...options,model,providerKey:providerIdentity(config,options.provider,null,env,model)});
  const [plain,one,two]=[id,encodeModel(first.id,id),encodeModel(second.id,id)].map(current);
  const metrics=new CodexMetrics();
  for(const [index,context] of [plain,one,two].entries()){
    metrics.addResponse({id:String(index),model:context.model,tps:10,input:index+1,cachedInput:0,output:1,reasoning:0,durationMs:100});
  }
  metrics.observation.events.push({kind:'model_change',detail:`${one.model} → ${two.model}`});
  service.readMetrics=async ({model})=>metrics.snapshot(model);
  for(const [index,context] of [plain,one,two].entries()){
    const empty=await service.snapshot(context);
    assert.equal(empty.fingerprint.prediction,null);
    assert.equal(empty.speed.responses,1);
    assert.equal(empty.speed.inputTokens,index+1);
    assert.equal(empty.modelName,id);
    assert.equal(empty.providerName,['fixture','First source','Second source'][index]);
    await service.dispatch('probe',{},context);
    await service.jobs.get(context.threadId).work;
    const result=await service.snapshot(context);
    assert.equal(result.fingerprint.expectedClass,id);
    assert.equal(result.effort,'xhigh');
    assert.equal(result.fingerprint.sampling.effort,'low');
    assert.equal(result.fingerprint.prediction,require('./fixtures/information-lm-detector.json')[0].model);
    assert.equal(result.fingerprint.verdict,'MISMATCH');
    assert.equal(result.history[0].modelName,id);
    assert.equal(result.speed.observation.events[0].detail,`${id} · First source → ${id} · Second source`);
    assert.doesNotMatch(JSON.stringify(result),/fixture-first|fixture-second|providerKey/);
  }
  assert.deepEqual(calls,[plain.model,plain.model,one.model,one.model,two.model,two.model]);
  assert.equal((await service.snapshot({...one,threadId:'another'})).fingerprint.reused,true);
  sources.save({...base,id:first.id,name:first.name,apiKey:'fixture-rotated'});
  assert.equal((await service.snapshot(current(one.model))).fingerprint.prediction,null);
  assert.equal((await service.snapshot(two)).fingerprint.verdict,'MISMATCH');
});

test('desktop network fetch selects Chromium proxy path and omits session cookies',async()=>{
  const calls=[],scope={module:{exports:{}},require:id=>{assert.equal(id,'electron');return {net:{fetch:async(...args)=>{calls.push(args);return 'ok';}}};}};
  vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../runtime/model-source-fetch.cjs'),'utf8'),scope);
  assert.equal(await scope.module.exports.sourceFetch('https://example.test/v1',{headers:{authorization:'Bearer fixture'},redirect:'error'}),'ok');
  assert.equal(calls[0][1].credentials,'omit');assert.equal(calls[0][1].headers.authorization,'Bearer fixture');assert.equal(calls[0][1].redirect,'error');
});

test('Windows source credentials can be reopened by a separate Node process without Electron',t=>{
  if(process.platform!=='win32')return;
  const {sources,root}=fixture(t),{sourceCredentials}=require('../runtime/model-sources.cjs');
  sources.credentials=sourceCredentials();
  const [source]=sources.save({name:'Windows fixture',baseUrl:'https://example.test/v1',apiKey:'dpapi-fixture-only',models:['fixture']});
  const code="const {ModelSources,sourceCredentials}=require(process.argv[1]);const s=new ModelSources({root:process.argv[2],credentials:sourceCredentials()});if(s.resolve(process.argv[3]).key!=='dpapi-fixture-only')process.exit(2);process.stdout.write('verified');";
  const result=require('node:child_process').spawnSync(process.execPath,['-e',code,path.resolve(__dirname,'../runtime/model-sources.cjs'),root,source.id],{encoding:'utf8',windowsHide:true,timeout:15000});
  assert.equal(result.status,0,result.stderr);assert.equal(result.stdout,'verified');assert(!fs.readFileSync(sources.file,'utf8').includes('dpapi-fixture-only'));
});
