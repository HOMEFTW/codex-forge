const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),vm=require('node:vm'),ts=require('typescript');
const fixture=require('./fixtures/native-rspack-dec03.json'),adapter=require('../adapters/26.1123.13983.0.json');
const extension=fs.readFileSync(path.join(__dirname,'../runtime/native-tabs-renderer.js'),'utf8');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');

test('Dec03 all pinned frontend factories patch with valid syntax and reject changed bytes',async()=>{
 const {patchRspackMember}=await import('../scripts/native-rspack-patch.mjs');
 const sources=[fixture.registry,...fixture.fast,...fixture.request,...fixture.locale,...['laJa','IB1v','HHvo','IIEq','jWaO','yrds','FRRX','a4Ud','UTF2'].map(id=>fixture[id])];
 assert.equal(sources.length,adapter.rspackModules.length);
 for(const source of sources){
  const spec=adapter.rspackModules.find(m=>m.sha256===hash(source));assert(spec);
  const wrapped='({'+source+'})',entries=[{...spec,start:2,end:source.length+2}];
  const patched=patchRspackMember(wrapped,spec.member,entries,extension,'dec03');
  assert.deepEqual(ts.createSourceFile('f.js',patched,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS).parseDiagnostics,[],spec.id);
  assert.throws(()=>patchRspackMember(wrapped.replace(spec.id,'xxxx'),spec.member,entries,extension,'dec03'),/digest changed/);
 }
});

test('Dec03 settings outlet calls native hooks and preserves plugin deep links',async()=>{
 const {patchDec03Factory}=await import('../scripts/native-dec03-patch.mjs');
 const tree=ts.createSourceFile('f.js','({'+patchDec03Factory(fixture.IB1v,'IB1v')+'})',ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);let outlet;
 function visit(n){if(ts.isFunctionDeclaration(n)&&n.name?.text==='nk')outlet=n.getText(tree);ts.forEachChild(n,visit);}visit(tree);assert(outlet);
 const calls=[],node=vm.runInNewContext('('+outlet+')()',{
  d:{c:()=>[]},R:{KC:()=>{calls.push('context');return {visibility:{activeSettingsSection:'codex-forge',shouldRenderRouteContent:true}};},zy:()=>{calls.push('location');return {search:'?plugin=forge.fast'};},RQ:()=>{calls.push('route');return {params:{section:'codex-forge'}};}},i:{jsx:(type,props)=>({type,props})},URLSearchParams,
 });
 assert.deepEqual(calls,['context','location','route']);assert.equal(node.props['data-forge-settings-mount'],'true');assert.equal(node.props['data-forge-settings-plugin'],'forge.fast');
});

test('Dec03 settings helpers preserve native title, icon, preloading and search behavior',async()=>{
 const {patchDec03Factory}=await import('../scripts/native-dec03-patch.mjs');
 const tree=ts.createSourceFile('f.js','({'+patchDec03Factory(fixture.a4Ud,'a4Ud')+'})',ts.ScriptTarget.Latest,true,ts.ScriptKind.JS),functions=[];
 function visit(n){if(ts.isFunctionDeclaration(n)&&n.name.text.startsWith('__forge'))functions.push(n.getText(tree));ts.forEachChild(n,visit);}visit(tree);
 const calls=[],marker={},native=kind=>(slug,...args)=>{assert.notEqual(slug,'codex-forge');calls.push({kind,slug,args});return marker;};
 const h=vm.runInNewContext(functions.join('\n')+';({title:__forgeSettingsTitle,icon:__forgeSettingsIcon,preload:__forgePreloadSettings,search:__forgeNativeSearchSections})',{eI:{G:native('title')},ej:{y:native('icon')},eM:{OU:native('preload')}});
 assert.equal(h.title('codex-forge').defaultMessage,'Codex Forge 插件设置');assert.equal(h.icon('codex-forge',true),marker);await h.preload('codex-forge');
 assert.deepEqual(calls.splice(0),[{kind:'icon',slug:'plugins-settings',args:[true]}]);
 for(const slug of ['general-settings','plugins-settings']){assert.equal(h.title(slug),marker);assert.equal(h.icon(slug),marker);assert.equal(h.preload(slug),marker);}
 assert.equal(calls.length,6);const slugs=Object.freeze(['general-settings','codex-forge','billing']);
 assert.deepEqual(Array.from(h.search(slugs,null)),['general-settings','billing']);assert.deepEqual(Array.from(h.search(slugs,'https://fixture.invalid')),['general-settings']);
});

test('Dec03 both app-server launch paths retain native options and forward Forge features',async()=>{
 const {patchDec03Network}=await import('../scripts/native-dec03-main.mjs'),sources=require('./fixtures/native-network-dec03.json');
 for(const [role,source]of Object.entries(sources))for(const enabled of [false,true]){
  const env=enabled?{NATIVE_TEST:'keep',CODEX_FORGE_FAST:'1',CODEX_FORGE_SPEED:'ultrafast',CODEX_FAST_CANVAS:'1',CODEX_FORGE_HOME:'D:/test/forge',CODEX_FORGE_MODEL_CATALOG:'D:/test/catalog.json',CODEX_FAST_IAB:'1',CODEX_FORGE_NATIVE_PLUGINS:'1',CODEX_FORGE_COMPUTER_USE:'1'}:{NATIVE_TEST:'keep'};
  const config=[{configKey:'native.option',envVar:'NATIVE_TEST'}],args=['-c','native_default=true'];
  const scope={process:{env,resourcesPath:'D:/test/resources'},j:config,D:args,F:config,q:args},run=s=>Array.from(vm.runInNewContext('('+s+')()',scope));
  const original=run(source),actual=run(patchDec03Network(source,role==='networkHost'));
  if(!enabled)assert.deepEqual(actual,original);else{for(const arg of original)assert(actual.includes(arg));for(const arg of ['features.fast_mode=true','service_tier="ultrafast"','features.plugins=true','features.computer_use=true','mcp_servers.fast_canvas.enabled=true','model_catalog_json="D:/test/catalog.json"'])assert(actual.includes(arg),role+': '+arg);}
  assert.throws(()=>patchDec03Network(source+source,role==='networkHost'),/anchor changed|arguments changed/);
 }
});


test('26.1201 approval control forwards its actual router and native lease into Forge bridge',async()=>{
 const {patchDec08RemoteHost}=await import('../scripts/native-dec08-main.mjs');
 const source=fs.readFileSync(path.join(__dirname,'../output/native-1201/app-server-host.js'),'utf8');
 assert.equal(hash(source),'456e424cd9fd66a37ba1501be80f8e3134d5485d6dec706ec4aaf411b1f6de54');
 const patched=patchDec08RemoteHost(source),tree=ts.createSourceFile('host.js',patched,ts.ScriptTarget.Latest,true);let control;
 function visit(node){if(ts.isClassDeclaration(node)&&node.name?.text==='Sm')control=node.getText(tree);ts.forEachChild(node,visit);}visit(tree);assert(control);
 const method=control.slice(control.indexOf('openForgeRemoteApprovals(){'),control.indexOf('openForgeRemoteTitles(){'));
 assert.match(method,/manager:this\.#D,router:this\.#L,assertCurrent:this\.#q,lease:o_/);
 assert.match(patched,/handleClientResponse\(t,i\.threadId,Object\.assign\(\(\)=>s=this\.#eL\(\)&&this\.#eO\.get\(t\.id\)===i,\{authorize:forgeAuthorize\}\)\)/);
});

test('Dec03 model-source wrapper targets the new queue and rejects duplicate injection',async()=>{
 const {patchDec03ModelSources}=await import('../scripts/native-dec03-main.mjs');
 const source='this.clientRequestQueue=new RP({prepareDesktopRequest:this.options.prepareDesktopRequest,other:true})',calls=[],original=()=>{};
 const scope={process:{resourcesPath:'D:/fixture'},RP:class{constructor(options){this.options=options;}},require:name=>name==='node:path'?path:{wrap:(owner,prepare)=>{calls.push({owner,prepare});return ()=>42;}}};
 const owner=vm.runInNewContext('(function(){this.options={prepareDesktopRequest:original};'+patchDec03ModelSources(source)+';return this}).call({})',{...scope,original});
 assert.equal(calls.length,1);assert.equal(calls[0].owner,owner);assert.equal(calls[0].prepare,original);assert.equal(owner.clientRequestQueue.options.prepareDesktopRequest(),42);
 assert.throws(()=>patchDec03ModelSources(patchDec03ModelSources(source)),/already installed/);
});
