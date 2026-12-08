'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm'),ts=require('typescript');
const factories=require('./fixtures/native-rspack-dec08.json'),adapter=require('../adapters/26.1201.5006.0.json'),metadata=require('./fixtures/native-metadata-dec08.json'),host=require('./fixtures/native-title-host-dec08.json');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex'),extension=fs.readFileSync(path.resolve(__dirname,'../runtime/native-tabs-renderer.js'),'utf8');
test('Dec08 every pinned frontend factory patches with valid syntax and changed sources are rejected',async()=>{
  const {patchRspackMember}=await import('../scripts/native-rspack-patch.mjs');let count=0;
  for(const [id,copies]of Object.entries(factories))for(const source of copies){const spec=adapter.rspackModules.find(m=>m.sha256===hash(source));assert(spec,id);const wrapped='({'+source+'})',entries=[{...spec,start:2,end:source.length+2}];const patched=patchRspackMember(wrapped,spec.member,entries,extension,'dec08');assert.deepEqual(ts.createSourceFile('f.js',patched,ts.ScriptTarget.Latest,true).parseDiagnostics,[],id);assert.throws(()=>patchRspackMember(wrapped.replace(id,'xxxx'),spec.member,entries,extension,'dec08'),/digest changed/);count++;}
  assert.equal(count,adapter.rspackModules.length);assert.equal(adapter.patchSet,'dec08');assert.equal(adapter.codexVersion,'26.1201.5006.0');
});
test('Dec08 settings outlet preserves native hook order and plugin links',async()=>{
  const {patchDec08Factory}=await import('../scripts/native-dec08-patch.mjs'),tree=ts.createSourceFile('f.js','({'+patchDec08Factory(factories.bprq[0],'bprq',extension)+'})',ts.ScriptTarget.Latest,true);let outlet;
  function visit(n){if(ts.isFunctionDeclaration(n)&&n.name?.text==='nJ')outlet=n.getText(tree);ts.forEachChild(n,visit);}visit(tree);assert(outlet);
  const calls=[],node=vm.runInNewContext('('+outlet+')()',{u:{c:()=>[]},P:{KC:()=>{calls.push('context');return{visibility:{activeSettingsSection:'codex-forge',shouldRenderRouteContent:true}};},zy:()=>{calls.push('location');return{search:'?plugin=test.preview'};},RQ:()=>{calls.push('route');return{params:{section:'codex-forge'}};}},l:{jsx:(type,props)=>({type,props})},URLSearchParams});
  assert.deepEqual(calls,['context','location','route']);assert.equal(node.props['data-forge-settings-plugin'],'test.preview');
});
test('Dec08 metadata disables configured MCP transports with flat keys and preserves native title request defaults',async()=>{
  const {patchDec08Metadata}=await import('../scripts/native-dec08-main.mjs');
  const helper=vm.runInNewContext([patchDec08Metadata(metadata.sj),metadata.sF,'sj'].join('\n'),{iI:'model',R:{_qC:p=>p},sL:{safeParse:data=>({success:true,data})}});
  const result=await helper({appServerClient:{getUserSavedConfiguration:async()=>({mcp_servers:{fast_canvas:{command:'node'},codex_apps:{url:'https://fixture.invalid'}}})},model:'fixture',cwd:'D:/fixture'},[]).getThreadDefaults();
  assert.equal(result['mcp_servers.fast_canvas.enabled'],false);assert.equal(result['mcp_servers.codex_apps.enabled'],false);assert.equal(result.mcp_servers,undefined);assert.equal(result['features.plugins'],false);
});
test('Dec08 native control opens and disposes the approval bridge against its request router',async()=>{
  const {patchDec08RemoteControl}=await import('../scripts/native-dec08-main.mjs');
  const native=require('../runtime/remote-approvals-native.cjs');
  const Control=vm.runInNewContext([host.o_,patchDec08RemoteControl(host.Sm),'Sm'].join('\n'),{
    rI:{TF:class{}},oS:()=>false,Map,Set,Symbol,process:{resourcesPath:'fixture'},
    require:id=>id==='node:path'?path:id.endsWith('remote-approvals-native.cjs')?native:require(id),
  });
  const listeners=new Set(),events=Object.fromEntries(['addApprovalRequestListener','addMcpElicitationRequestListener','addUserInputRequestListener','addApprovalResolvedListener','addConversationRemovedListener','addTurnCompletedListener','addNotificationCallback'].map(name=>[name,(...a)=>{const key={fn:a.at(-1)};listeners.add(key);return()=>listeners.delete(key);} ]));
  const sendResponse=async()=>true,router={requests:new Map(),cleanup:[],isCurrent:()=>true,sendResponse};
  const manager={events,getApprovalActionContext:()=>({})},identity=Object.freeze({kind:'chatgpt',userId:'fixture',accountId:'fixture'});
  const bridge=new Control(manager,router,null,()=>{},null,null,identity).openForgeRemoteApprovals();
  assert.deepEqual(bridge.snapshot(),[]);assert.notEqual(router.sendResponse,sendResponse);
  const subscription=bridge.subscribe(()=>{});assert.equal(listeners.size,7);assert.equal(typeof subscription[Symbol.dispose],'function');subscription[Symbol.dispose]();assert.equal(listeners.size,0);
  router.cleanup[0]();assert.equal(router.sendResponse,sendResponse);
});

test('Dec08 constructor attaches thread contexts before its shared native request queue',async()=>{
  const {patchDec08ModelSources}=await import('../scripts/native-dec08-main.mjs');
  const source='this.clientRequestQueue=new Rs({prepareDesktopRequest:this.options.prepareDesktopRequest,other:true})',seen=[];
  const owner=vm.runInNewContext('(function(){this.options={prepareDesktopRequest:()=>{}};'+patchDec08ModelSources(source)+';return this}).call({})',{process:{resourcesPath:'fixture'},Rs:class{constructor(options){seen.push('queue');this.options=options;}},require:id=>id==='node:path'?path:id.endsWith('native-model-sources.cjs')?{wrap:(_connection,prepare)=>{seen.push('sources');return prepare;}}:{attach:connection=>{seen.push('contexts');connection.options.prepareDesktopRequest='shared-context-preparation';}}});
  assert.deepEqual(seen,['sources','contexts','queue']);assert.equal(owner.clientRequestQueue.options.prepareDesktopRequest,'shared-context-preparation');
  assert.throws(()=>patchDec08ModelSources(patchDec08ModelSources(source)),/already installed/);
});
