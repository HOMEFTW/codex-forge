'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {workerFixture}=require('./fixtures/remote-prediction-host.cjs');
const {encodeModel}=require('../runtime/model-sources.cjs');

test('remote model catalog adds only source display metadata through the real worker and keeps native paging',async t=>{
  const f=await workerFixture(t),one='a'.repeat(24),two='b'.repeat(24),name='Work · shared';
  let sources=[{id:one,name,baseUrl:'https://private.example',secret:'PRIVATE_CIPHER',hasKey:true,models:['gpt-6.2-sol'],enabled:true},{id:two,name,baseUrl:'https://another.example',secret:'OTHER_CIPHER',models:['gpt-6.2-sol'],enabled:true}];
  f.service.modelSources=()=>sources;
  const entries=[{id:'default',model:'gpt-6.2-sol',displayName:'Sol'},...[one,two].map(id=>({id:encodeModel(id,'gpt-6.2-sol'),model:encodeModel(id,'gpt-6.2-sol'),displayName:name+' · gpt-6.2-sol',supportedReasoningEfforts:['low','medium','high'].map(reasoningEffort=>({reasoningEffort})),defaultReasoningEffort:'medium',serviceTiers:[{id:'priority'}]}))];
  let nativeParams;
  f.native.connection.sendInternalRequest=async({method,params})=>{assert.equal(method,'model/list');nativeParams=params;return {result:{data:entries,nextCursor:'native+opaque/cursor='}};};
  const params={cursor:'start/opaque',limit:3,includeHidden:false};
  const page=await f.rpc('remoteChat.request',{method:'model/list',params});
  assert.deepEqual(nativeParams,params);assert.equal(page.nextCursor,'native+opaque/cursor=');assert.deepEqual(page.data[0],entries[0]);
  for(const [index,id]of [one,two].entries())assert.deepEqual(page.data[index+1],{...entries[index+1],modelSource:{id,name,model:'gpt-6.2-sol'}});
  assert(!JSON.stringify(page).includes('PRIVATE'));assert(!JSON.stringify(page).includes('example'));assert(!JSON.stringify(page).includes('hasKey'));
  assert(!Object.hasOwn(entries[1],'modelSource'),'native result is not mutated');
  sources=[];const deleted=await f.rpc('remoteChat.request',{method:'model/list',params:{}});assert.deepEqual(deleted.data,entries,'stale native alias is not replaced with default');
});

test('remote selected alias and effort/speed pass intact; upstream errors never retry a different key',async t=>{
  const f=await workerFixture(t),model=encodeModel('c'.repeat(24),'vendor-model'),calls=[];
  f.native.connection.sendInternalRequest=async message=>{calls.push(message);return {result:{turn:{id:'turn'}}};};
  const params={threadId:'thread',model,effort:'high',serviceTier:'priority',serviceTierForTurn:'default',collaborationMode:{mode:'plan',settings:{model,reasoning_effort:'high',developer_instructions:null}},input:[{type:'text',text:'fixture only'}]};
  await f.rpc('remoteChat.request',{method:'turn/start',params});assert.equal(calls.length,1);assert.deepEqual(calls[0].params,params);
  f.native.connection.sendInternalRequest=async message=>{calls.push(message);throw Error('该 API 来源已停用或删除');};
  await assert.rejects(f.rpc('remoteChat.request',{method:'turn/start',params}),/停用或删除/);assert.equal(calls.length,2);assert.equal(calls.at(-1).params.model,model);
});
