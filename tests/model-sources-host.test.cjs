'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm');
const {wrap}=require('../runtime/native-model-sources.cjs');
test('pinned native hook installs preparation for both desktop and internal requests',async()=>{
 const {patchModelSources}=await import('../scripts/native-model-sources-patch.mjs');
 const original='class Host{constructor(options){this.options=options;this.clientRequestQueue=new iW({prepareDesktopRequest:this.options.prepareDesktopRequest,other:true});}sendInternalRequest(e){return this.options.prepareDesktopRequest(e,false);}}';
 assert.throws(()=>patchModelSources(patchModelSources(original)),/already installed/);
 let called=0;const context={process:{resourcesPath:'fixture'},iW:class{constructor(options){this.options=options;}},require:id=>id==='node:path'?require('node:path'):{wrap:(connection,original)=>{assert(connection.options);return async(message,prewarm)=>{called++;return original(message,prewarm);};}}};
 const Host=vm.runInNewContext(patchModelSources(original)+';Host',context),h=new Host({prepareDesktopRequest:async e=>({...e,prepared:true})});assert.equal((await h.sendInternalRequest({method:'thread/start'})).prepared,true);assert.equal((await h.clientRequestQueue.options.prepareDesktopRequest({method:'thread/resume'})).prepared,true);assert.equal(called,2);assert.throws(()=>patchModelSources('unknown build'));
});
test('native preparation preserves permissions, workspace routing, original preparation and account lifetime',async()=>{
 let changed=false;const seen=[],connection={options:{hostId:'local'},captureRequestLifetime:()=>()=>{if(changed)throw Error('account changed');},sendInternalRequest:async m=>{seen.push(m.method);return {result:m.method==='config/read'?{config:{model_provider:'openai'}}:{account:{type:'chatgpt'},workspaceRouting:{backendOrigin:'https://workspace.example'}}};}};
 const sources={list:()=>[{enabled:true}],resolve:()=>({})},router={route:async base=>{assert.equal(base,'https://workspace.example/backend-api/codex');return 'http://127.0.0.1:1234/opaque';}};
 const prepare=wrap(connection,async e=>({...e,params:{...e.params,approvalPolicy:'on-request',permissions:{type:'preset',id:'fixture'},config:{'features.apps':false}}}),{sources,router,enabled:()=>true});
 const result=await prepare({method:'thread/start',params:{model:'gpt-6.2-sol'}});assert.equal(result.params.approvalPolicy,'on-request');assert.equal(result.params.permissions.id,'fixture');assert.equal(result.params.config['features.apps'],false);assert(!Object.hasOwn(result.params.config,'chatgpt_base_url'));assert.equal(result.params.config.openai_base_url,'http://127.0.0.1:1234/opaque');assert.deepEqual(seen,['config/read','account/read']);
 router.route=async()=>{changed=true;return 'http://127.0.0.1:1234/opaque';};await assert.rejects(prepare({method:'thread/start',params:{}}),/account changed/);
});
test('remote hosts and disabled plugin stay native; enabled Fast uses full review without extra keys',async()=>{
 const request={method:'thread/start',params:{model:'gpt-6.2-sol'}};
 for(const [hostId,enabled,entries]of [['ssh-host',true,[{}]],['local',false,[{}]],['local',true,[]]]){const connection={options:{hostId},sendInternalRequest:()=>assert.fail('must not read config')},prepare=wrap(connection,null,{enabled:()=>enabled,sources:{list:()=>entries}});const result=await prepare(request);if(hostId==='local'&&enabled)assert.deepEqual(result,{...request,params:{...request.params,config:{'features.guardianv2.enabled':false}}});else assert.strictEqual(result,request);}
});
