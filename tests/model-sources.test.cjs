'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path'),crypto=require('node:crypto'),http=require('node:http');
const {ModelSources,encodeModel,decodeModel,modelUrls,parseModels}=require('../runtime/model-sources.cjs');
const {ModelSourceRouter}=require('../runtime/model-source-router.cjs');
test('room manager functions round-trip through custom Responses sources and leave other sessions alone',async t=>{
  const sources=fixture(t),models=['gemini-4-neon','gpt-6.3-astra','another-provider'];
  const [{id}]=sources.save({name:'fixture',baseUrl:'https://fixture.example/v1',apiKey:'fake',models});
  const fn={type:'function',name:'assign_task',description:'fixture',parameters:{type:'object',properties:{}}};
  const namespace={type:'namespace',name:'forge_room',tools:[fn]};
  const call={type:'function_call',name:'assign_task',namespace:'forge_room',call_id:'c1',arguments:'{"title":"中文"}'};
  const flat={type:'function_call',name:'forge_room_assign_task',call_id:'c1',arguments:call.arguments};
  const message={type:'message',role:'developer',content:'preserve forge_room_assign_task and role text'};
  const other={type:'function_call',name:'forge_room_unknown',arguments:'{}'};
  const seen=[];
  const fake=async(url,options)=>{
    const body=JSON.parse(options.body);seen.push(body);
    const output=[flat,other,message];
    if(!body.stream)return Response.json({output});
    const bytes=Buffer.from([{type:'response.output_item.added',item:flat},{type:'response.output_item.done',item:flat},
      {type:'response.completed',response:{output}}].map(e=>'data: '+JSON.stringify(e)+'\n\n').join('')+'data: [DONE]\n\n');
    return new Response(new ReadableStream({start(c){
      for(let i=0;i<bytes.length;i+=7)c.enqueue(bytes.subarray(i,i+7));c.close();
    }}),{headers:{'content-type':'text/event-stream'}});
  };
  for(const roomTools of [true,false]){
    const router=new ModelSourceRouter({sources,roomTools,fetchImpl:fake});
    t.after(()=>router.close());
    const url=await router.route('https://native.example/v1');
    for(const model of models)for(const stream of [true,false]){
      const response=await fetch(url+'/responses',{method:'POST',body:JSON.stringify({model:encodeModel(id,model),input:[message,call],tools:[namespace],stream})});
      assert.equal(response.status,200);
      assert.deepEqual(seen.at(-1).input,[message,roomTools?flat:call]);
      assert.deepEqual(seen.at(-1).tools,roomTools?[{...fn,name:flat.name}]:[namespace]);
      const expected=roomTools?call:flat;
      if(stream){
        const lines=(await response.text()).trim().split('\n\n');
        assert.equal(lines.pop(),'data: [DONE]');
        const [added,done,end]=lines.map(line=>JSON.parse(line.slice(6)));
        assert.deepEqual(added.item,expected);assert.deepEqual(done.item,expected);
        assert.deepEqual(end.response.output,[expected,other,message]);
      }else assert.deepEqual((await response.json()).output,[expected,other,message]);
    }
  }
});
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-sources-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const key=crypto.randomBytes(32);const credentials={isEncryptionAvailable:()=>true,encryptString:value=>{const iv=crypto.randomBytes(12),c=crypto.createCipheriv('aes-256-gcm',key,iv);return Buffer.concat([iv,c.update(value),c.final(),c.getAuthTag()]);},decryptString:bytes=>{const d=crypto.createDecipheriv('aes-256-gcm',key,bytes.subarray(0,12));d.setAuthTag(bytes.subarray(-16));return Buffer.concat([d.update(bytes.subarray(12,-16)),d.final()]).toString();}};return new ModelSources({root,credentials});}
test('API keys are encrypted, never returned, and endpoint changes require re-entry',t=>{const s=fixture(t),key='fixture-secret-987654';const list=s.save({name:'Work',baseUrl:'https://api.example.com/v1',apiKey:key,models:['model-a','model-a']});assert.equal(list.length,1);assert.equal(list[0].hasKey,true);assert.deepEqual(list[0].models,['model-a']);assert(!JSON.stringify(list).includes(key));assert(!fs.readFileSync(s.file,'utf8').includes(key));const id=list[0].id;assert.equal(s.resolve(id).key,key);assert.throws(()=>s.save({id,name:'Work',baseUrl:'https://other.example/v1',models:['model-a']}),/重新输入/);s.save({id,name:'Renamed',baseUrl:list[0].baseUrl,models:['model-a'],enabled:false});assert.throws(()=>s.resolve(id));});
test('model discovery parses catalogs, filters declared non-chat models and normalizes version paths',()=>{assert.deepEqual(modelUrls('https://api.example.com'),['https://api.example.com/v1/models']);assert.deepEqual(modelUrls('https://example.com/api/v4'),['https://example.com/api/v4/models','https://example.com/api/v4/v1/models']);assert.deepEqual(parseModels({data:[{id:'z'},{id:'a'},{id:'a'},{id:'image',supported_endpoint_types:['image-generation']}],models:{invalid:true}}),['a','z']);assert.deepEqual(parseModels({models:[{slug:'a'},{id:'b'},{}]}),['a','b']);assert.throws(()=>modelUrls('https://example.com/v1','https://other.test/models'));});
test('discovery falls back only for endpoint misses and does not echo credentials',async t=>{const s=fixture(t);const [{id}]=s.save({name:'Key',baseUrl:'https://example.com/api',apiKey:'private-test-key',models:[]});let calls=[];s.fetch=async(url,options)=>{calls.push({url,options});return calls.length===1?new Response('',{status:404}):Response.json({data:[{id:'one'}]});};assert.deepEqual(await s.discover(id),['one']);assert.equal(calls.length,2);assert.equal(calls[0].options.headers.Authorization,'Bearer private-test-key');s.fetch=async()=>new Response('private-test-key',{status:401});await assert.rejects(s.discover(id),e=>/401/.test(e.message)&&!e.message.includes('private'));});
test('model aliases distinguish equal models and reject malformed IDs',()=>{const id='a'.repeat(24),encoded=encodeModel(id,'vendor/model');assert.deepEqual(decodeModel(encoded),{id,model:'vendor/model'});assert.notEqual(encoded,encodeModel('b'.repeat(24),'vendor/model'));assert.equal(decodeModel('gpt-6.2-sol'),null);assert.throws(()=>decodeModel('forge-source/bad/x'));});
test('router separates keys/default authentication, passes streaming tools, and stops deleted keys',async t=>{
  const sources=fixture(t),seen=[];const fake=async(url,options)=>{seen.push({url,...options,body:JSON.parse(options.body)});return new Response('event: response.output_item.done\ndata: {"type":"function_call","arguments":"{}"}\n\n', {headers:{'content-type':'text/event-stream'}});};
  const [one]=sources.save({name:'One',baseUrl:'https://one.example/v1',apiKey:'key-one',models:['same']});const two=sources.save({name:'Two',baseUrl:'https://two.example/v1',apiKey:'key-two',models:['same']})[1];
  const router=new ModelSourceRouter({sources,fetchImpl:fake});t.after(()=>router.close());const url=await router.route('https://native.example/v1');
  const send=model=>fetch(url+'/responses',{method:'POST',headers:{authorization:'Bearer native-secret','chatgpt-account-id':'private-account','x-api-key':'native-key'},body:JSON.stringify({model,input:[{type:'message',content:'history'}]})});
  const responses=await Promise.all([send('native-model'),send(encodeModel(one.id,'same')),send(encodeModel(two.id,'same'))]);for(const response of responses)assert.match(await response.text(),/function_call/);
  assert.equal(seen[0].headers.authorization,'Bearer native-secret');for(const request of seen.slice(1)){assert(!JSON.stringify(request).includes('native-secret'));assert(!JSON.stringify(request).includes('private-account'));assert.equal(request.body.model,'same');}
  assert.deepEqual(seen.slice(1).map(x=>x.headers.authorization).sort(),['Bearer key-one','Bearer key-two']);sources.remove(one.id);assert.equal((await send(encodeModel(one.id,'same'))).status,502);assert.equal(seen.length,3);
  assert.equal((await fetch(url+'/responses',{method:'POST',headers:{origin:'https://evil.example'},body:'{}'})).status,502);
});
module.exports={fixture};
