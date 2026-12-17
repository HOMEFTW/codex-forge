'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');

test('Dec09 settings search keeps Forge in navigation but only queries native detail catalogs',async()=>{
  const {patchDec09Factory}=await import('../scripts/native-dec09-patch.mjs');
  const source=`E0CP(e,t,a){
    const group={slugs:["plugins-settings","file-type-handlers"]};
    const eD=e=>{if("codex-micro"===e)return "micro";return e};
    function icons(){(0,eL.y)(e.slug,ee);(0,eL.y)("section"===e.kind?e.panelSlug:e.sectionSlug,y)}
    function load(){(0,eT.OU)(1);(0,eT.OU)(2);(0,eT.OU)(3)}
    const eN=[...group.slugs,"billing"];
    return {titles:eN.map(eD),sections:eN.filter(t=>"billing"!==t||null==e)};
  }`;
  for (const version of ['26.1209.2770.0','26.1209.4107.0']) {
    const entry=require('../adapters/'+version+'.json').rspackModules.find(m=>m.id==='E0CP');
    const fixture=version==='26.1209.4107.0'?source.replaceAll('eD','eH'):source;
    const patched=patchDec09Factory(fixture,'E0CP',undefined,entry);
    const search=vm.runInNewContext('({'+patched+'}).E0CP');
    assert(search(null).titles.includes('Codex Forge 插件设置'));
    assert.deepEqual([...search(null).sections],['plugins-settings','file-type-handlers','billing']);
    assert.deepEqual([...search('account').sections],['plugins-settings','file-type-handlers']);
  }
});

test('Dec09 registers Forge against the native tab map without loading private UI dependencies',async()=>{
  const {patchDec09Factory}=await import('../scripts/native-dec09-patch.mjs');
  const extension=fs.readFileSync(require.resolve('../runtime/native-tabs-renderer.js'),'utf8');
  const source='EpL9:(function(e,t,n){let s=new Map;function o(e){return s.get(e)}n.d(t,{},{Br:o,v:function(e,t,n){const tab={...n,Component:t};s.set(e,tab);return tab}})})';
  const exports={},load=name=>{throw Error('Eager native dependency: '+name);};
  load.d=(target,getters,values)=>{Object.assign(target,values);for(const [key,get] of Object.entries(getters))Object.defineProperty(target,key,{get});};
  vm.runInNewContext('({'+patchDec09Factory(source,'EpL9',extension)+'}).EpL9({},exports,load)',{exports,load});
  assert.equal(typeof exports.__forgeRememberScope,'function');
  const registered=exports.Br('fast-workspace');
  assert.equal(typeof registered.Component,'function');
  assert.equal(registered.allowFullWidth,true);
  assert.throws(()=>patchDec09Factory(source.replace('let s=new Map','let s=[]'),'EpL9',extension));
});

test('Dec09 patch failures report host version, feature, and module, and adapter declares patchFeatures', async () => {
  const adapter = require('../adapters/26.1209.2770.0.json');
  for (const feature of ['core', 'nativeConnection', 'remoteApprovals', 'remoteTitles', 'modelSources', 'threadContexts', 'promptPrediction']) {
    assert(adapter.patchFeatures?.[feature]?.modules?.length > 0, 'Missing patchFeatures.' + feature);
  }
  assert(adapter.patchFeatures.remoteApprovals.modules.includes(adapter.nativeApprovalRouter.member));
  assert(adapter.patchFeatures.remoteTitles.modules.includes(adapter.members.metadataGeneration));
  assert(adapter.patchFeatures.modelSources.modules.includes(adapter.members.network));
  assert(adapter.patchFeatures.threadContexts.modules.includes(adapter.members.networkHost));
  assert(adapter.patchFeatures.promptPrediction.modules.includes(adapter.nativePredictionPolicy.member));
  const {patchDec09ApprovalRouter, patchDec09Host, patchDec09Main, patchDec09Network} = await import('../scripts/native-dec09-main.mjs');
  const {patchWebviewAsar} = await import('../scripts/native-webview-asar.mjs');
  const ctx = {codexVersion: '26.1209.2770.0', module: '.vite/build/app-server-host-240.js'};
  assert.throws(() => patchDec09Network('drifted', false, {module: adapter.members.network}), error =>
    error.message.startsWith(`[Codex 26.1209.2770.0] [core.network] [${adapter.members.network}]`));
  assert.throws(
    () => patchDec09ApprovalRouter('drifted', {sha256: '0'.repeat(64), member: ctx.module}, ctx),
    /\[Codex 26\.1209\.2770\.0\] \[remoteApprovals\] \[\.vite\/build\/app-server-host-240\.js\]/,
  );
  assert.throws(
    () => patchDec09Host('drifted', {codexVersion: '26.1209.2770.0', module: '.vite/build/app-server-host.js'}),
    /\[Codex 26\.1209\.2770\.0\] \[remoteApprovals\] \[\.vite\/build\/app-server-host\.js\]/,
  );
  assert.throws(
    () => patchDec09Main('drifted', 'drifted', {sha256: '0'.repeat(64), member: '.vite/build/early-bootstrap-916.js'}, {codexVersion: '26.1209.2770.0'}),
    /\[Codex 26\.1209\.2770\.0\] \[nativeConnection\+promptPrediction\+remoteApprovals\+remoteTitles\] \[\.vite\/build\/early-bootstrap-916\.js\]/,
  );
  assert.throws(
    () => patchWebviewAsar(Buffer.from('drifted'), adapter, '', []),
    /\[Codex 26\.1209\.2770\.0\] \[core\.webview\] \[webview\.asar\] Webview ASAR digest changed/,
  );
});

test('Dec09 initializes the connection, prediction, title and approval separately', async () => {
  const {patchDec09Main}=await import('../scripts/native-dec09-main.mjs');
  const source=`class Host {
    setActiveThread(e){this.controller.setActiveThreadForWebContents(this.origin,e)}
    constructor(e,R){
      // Native prediction anchors: this.settings.getEffective(eiZ.key), key:"composer-predictions-enabled"
      this.disposables={add(){}},this.appServerConnectionRegistry=new Registry,
      this.appServerConnectionRegistry.addConnection("local",R),
      this.disposables.add(this.cumberbatchController),
      this.threadMetadataGeneration=new eWa(),
      this.appServerManagersService=new Az(this.hostAppServerManagers,this.hostAppServerAccounts)
    }
  }`;
  const sha256=require('node:crypto').createHash('sha256').update(source).digest('hex');
  const seen=[],settingsStore={};
  const add=(feature,fail=false)=>(...args)=>{seen.push([feature,args]);if(fail)throw Error(feature);return {dispose(){}};};
  const attachments={
    attachNativeConnection:add('connection'),
    attachNativePredictionPolicy:add('prediction',true),
    attachNativeRemoteTitles:add('titles'),
    attachNativeRemoteApprovals:add('approvals',true),
  };
  const Host=vm.runInNewContext(patchDec09Main(source,source,{sha256})+'\nHost',{
    Registry:class{addConnection(){}},eWa:class{},Az:class{},
    console:{error(){}},process:{resourcesPath:'fixture'},
    require:name=>name==='node:path'?require(name):attachments,
  });
  let mode='guardian-approvals';
  const globalState={getPersistedAtom:key=>key==='agent-mode-by-host-id'?{local:mode}:null};
  const host=new Host({settingsStore,globalState},{});
  assert.equal(seen[0][1][0].readAgentMode(),'guardian-approvals');
  mode='read-only';
  assert.equal(seen[0][1][0].readAgentMode(),'read-only');
  assert.deepEqual(seen.map(([feature])=>feature),['connection','prediction','titles','approvals']);
  assert.equal(seen[0][1][0].connections,host.appServerConnectionRegistry);
  assert.deepEqual(Object.keys(seen[1][1][0]),['settings']);
  assert.equal(seen[1][1][0].settings,settingsStore);
  assert.equal(seen[2][1][1],host.threadMetadataGeneration);
  assert.equal(seen[3][1].length,1);
});
