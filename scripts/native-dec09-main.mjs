import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {patchOct27Network} from './native-fast-patch.mjs';

const isDec18 = version => ['26.1218.5643.0', '26.1218.6710.0'].includes(version);
const isDec15 = version => isDec18(version) || ['26.1215.2850.0','26.1215.4371.0','26.1215.8310.0'].includes(version);
const isDec12 = version => ['26.1212.2500.0', '26.1212.4238.0'].includes(version);

function failLabel(context, fallback) {
  const host = context.codexVersion || '26.1209.2770.0';
  const feature = context.feature || 'core';
  const mod = context.module || 'unknown';
  return `[Codex ${host}] [${feature}] [${mod}] ${fallback}`;
}
function replace(source,from,to,context){assert.equal(source.split(from).length,2,failLabel(context,'Dec09 main anchor changed: '+from));return source.replace(from,()=>to);}
function pinned(source,sha256,context){assert.equal(createHash('sha256').update(source).digest('hex'),sha256,failLabel(context,'Dec09 main module changed'));}

export function patchDec09Network(source,host=false,context){
  const ctx = {feature: host ? 'core.networkHost' : 'core.network', module: host ? '.vite/build/app-server-host.js' : 'network', ...context};
  const {codexVersion}=ctx;
  const [name,flags,args]=isDec18(codexVersion)&&host?["V","L","D"]:isDec15(codexVersion)?[host?"j":"q","L","N"]:isDec12(codexVersion)?(host?["Z","B","U"]:["Y","M","N"]):[host?'ee':'et',host?'$':'j',host?'F':'D'];
  const original='function '+name+'(){let e='+flags+'.flatMap(({configKey:e,envVar:t})=>{let r=process.env[t]?.trim();return null==r||""===r?[]:["-c",`${e}=${JSON.stringify(r)}`]});return 0===e.length?[...'+args+',"app-server","--analytics-default-enabled"]:["app-server",...'+args+',...e,"--analytics-default-enabled"]}';
  const canonical=original.replace('function '+name+'()', 'function Z()').replace('e='+flags+'.flatMap','e=R.flatMap').replaceAll('...'+args+',','...A,');
  const patched=patchOct27Network(canonical,{version:'nov09'}).replace('function Z()','function '+name+'()').replace('e=R.flatMap','e='+flags+'.flatMap').replaceAll('...A,','...'+args+',');
  return replace(source,original,patched,ctx);
}

export function patchDec09Metadata(source,context){
  const ctx = {feature:'remoteTitles', module:'metadataGeneration', ...context};
  source=replace(source,'getThreadDefaults:async t=>({mcp_servers:await async function(e,t,r,n){','getThreadDefaults:async t=>({...await async function(e,t,r,n){',ctx);
  const parsed=isDec15(ctx.codexVersion)?'a':'s';
  const defaults='Object.fromEntries(Object.keys('+parsed+'.data).filter(e=>!r||"codex_apps"!==e).map(e=>[e,{enabled:!1}]))';
  return replace(source,defaults,defaults.replace('[e,{enabled:!1}]','["mcp_servers."+e+".enabled",!1]'),ctx);
}

export function patchDec09Host(source,context){
  const base = {module:'.vite/build/app-server-host.js', ...context};
  const dec12=isDec12(context?.codexVersion);
  const dec15=isDec15(context?.codexVersion);
  const dec18=isDec18(context?.codexVersion);
  const open=dec18?'openClient(){return this.#$(),new tw(()=>(this.#$(),this.#M),"client",this.#A)}':dec15?'openClient(){return this.#eN(),new D.g(()=>(this.#eN(),this.#eP),"client",this.#i)}':dec12?'openClient(){return this.#B(),new N.g(()=>(this.#B(),this.#M),"client",this.#i)}':'openClient(){return this.#G(),new P.g(()=>(this.#G(),this.#H),"client",this.#i)}';
  assert(source.includes('(r?.authorize==null||await r.authorize())&&r?.()!==!1&&this.messageDelivery.sendMessage'),failLabel({...base,feature:'remoteApprovals'},'Dec09 approval authorization contract changed'));
  const bridge='openForgeRemoteApprovals(){return this.#G(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-approvals-native.cjs")).open({manager:this.#H,router:this.#V,assertCurrent:this.#G,lease:M.u})}openForgeRemoteTitles(){return this.#G(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-titles-native.cjs")).open({manager:this.#H,assertCurrent:this.#G})}';
  if(dec18) assert(source.includes('this.#M=e,this.#D=t,this.#L=r,this.#$=n') && source.includes('em=r(79055)') &&
    source.includes('this.#D.deliverRequest(e,t)') && source.includes('em.u.subscribe(e,e=>this.#M.onAuthInvalidated(e))'),failLabel(base,'Dec18 control binding changed'));
  else if(dec15) assert(source.includes('this.#eP=e,this.#eM=t,this.#eO=r,this.#eN=n') && source.includes('N=r(76670)') && source.includes('this.#eM.deliverRequest(e,t)'),failLabel(base,'Dec15 control binding changed'));
  const bound=dec18?bridge.replaceAll('#G','#$$').replaceAll('#H','#M').replaceAll('#V','#D').replace('lease:M.u','lease:em.u')
    :dec15?bridge.replaceAll('#G','#eN').replaceAll('#H','#eP').replaceAll('#V','#eM').replace('lease:M.u','lease:N.u')
    :dec12?bridge.replaceAll('#G','#B').replaceAll('#H','#M').replaceAll('#V','#D'):bridge;
  source=replace(source,open,open+bound,{...base,feature:'remoteApprovals+remoteTitles'});
  const request='this.clientRequestQueue=new '+(context?.symbols?.requestQueue||'uq')+'({prepareDesktopRequest:this.options.prepareDesktopRequest,';
  return replace(source,request,'this.options.prepareDesktopRequest=require(require("node:path").join(process.resourcesPath,"fast-extension/native-model-sources.cjs")).wrap(this,this.options.prepareDesktopRequest),require(require("node:path").join(process.resourcesPath,"fast-extension/native-thread-contexts.cjs")).attach(this),'+request,{...base,feature:'modelSources+threadContexts'});
}

export function patchDec09ApprovalRouter(source,spec,context){
  // The control still owns the manager and lease. Its router now lives in a
  // separate chunk and must carry the authorizer to the final native send.
  const ctx = {feature:'remoteApprovals', module:spec?.member || 'nativeApprovalRouter', ...context};
  pinned(source,spec.sha256,ctx);
  const dec12=isDec12(context?.codexVersion);
  if(isDec18(ctx.codexVersion)){
    assert(source.includes('e.createControl(O,x,') && source.includes('let x=new pW(k,p)') &&
      source.includes('function _(e){try{return e(),!0}catch{return!1}}') &&
      source.includes('let a=()=>_(this.#n)&&this.#c.get(t.id)===i'),failLabel(ctx,'Dec18 approval owner changed'));
    source=replace(source,'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);','isCurrent(){return !this.disposed&&_(this.assertCurrent)}async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);',ctx);
    source=replace(source,'this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e))','this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e),forgeAuthorize)',ctx);
    source=replace(source,'async send(e,t,r,n,s){if(n&&"connected"!==this.#t.getConnectionState())','async send(e,t,r,n,s,forgeAuthorize){if(n&&"connected"!==this.#t.getConnectionState())',ctx);
    return replace(source,'this.#t.handleClientResponse(t,i.threadId,()=>o=a())','this.#t.handleClientResponse(t,i.threadId,Object.assign(()=>o=a(),{authorize:forgeAuthorize}))',ctx);
  }
  if(isDec15(ctx.codexVersion)){
    assert(source.includes('e.createControl(G,x,')&&source.includes('let x=new L(k,c)')&&source.includes('function R(e){try{return e(),!0}catch{return!1}}'),failLabel(ctx,'Dec15 approval router owner changed'));
    // Native replies now reserve argument five for the next question. Keep it
    // intact and pass the Forge authorization through to the final send.
    source=replace(source,'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);','isCurrent(){return !this.disposed&&R(this.assertCurrent)}async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);',ctx);
    source=replace(source,'this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e))','this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e),forgeAuthorize)',ctx);
    source=replace(source,'async send(e,t,r,n,a){if(n&&"connected"!==this.#t.getConnectionState())','async send(e,t,r,n,a,forgeAuthorize){if(n&&"connected"!==this.#t.getConnectionState())',ctx);
    return replace(source,'this.#t.handleClientResponse(t,s.threadId,()=>o=i())','this.#t.handleClientResponse(t,s.threadId,Object.assign(()=>o=i(),{authorize:forgeAuthorize}))',ctx);
  }
  assert(source.includes(dec12?'e.createControl(B,M,':'e.createControl(j,M,')&&source.includes(dec12?'let M=new hi(x,f)':'let M=new cz(x,f)'),failLabel(ctx,'Dec09 approval router owner changed'));
  source=replace(source,'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);','async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);',ctx);
  source=replace(source,'this.replies.send(e,t,n.admission,r)','this.replies.send(e,t,n.admission,r,forgeAuthorize)',ctx);
  source=replace(source,'async send(e,t,r,n){if(n&&"connected"!==this.#e.getConnectionState())','async send(e,t,r,n,forgeAuthorize){if(n&&"connected"!==this.#e.getConnectionState())',ctx);
  return replace(source,'this.#e.handleClientResponse(t,s.threadId,()=>i=this.#o()&&this.#n.get(t.id)===s)','this.#e.handleClientResponse(t,s.threadId,Object.assign(()=>i=this.#o()&&this.#n.get(t.id)===s,{authorize:forgeAuthorize}))',ctx);
}

export function patchDec09Main(original,patched,spec,context){
  const base = {module:spec?.member || 'nativeMain', ...context};
  pinned(original,spec.sha256,{...base,feature:'nativeConnection+promptPrediction+remoteApprovals+remoteTitles'});
  if (isDec18(context?.codexVersion)) {
    // 5643/6710 construct generation records with aN, but the bundled reader
    // was inlined as a second class. Private fields are scoped to their class.
    assert(original.includes('class aN{#J;constructor(e){this.#J=e}static read=e=>e.#J}function aB(e){return(...t)=>new aN(e(...t))}')
      && original.includes('eNl=aB((e,{maxTitleChars:') && original.includes('!aZ(e).prompt.trim()'),
      failLabel(base,'Native title generation contract changed'));
    patched=replace(patched,'aZ=(class{#J;constructor(e){this.#J=e}static read=e=>e.#J}).read','aZ=aN.read',{...base,feature:'remoteTitles'});
  }
  const activeThread='setActiveThread(e){this.controller.setActiveThreadForWebContents(this.origin,e)}';
  patched=replace(patched,activeThread,activeThread.slice(0,-1)+';require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).setActiveThread(this.origin,e)}',{...base,feature:'nativeConnection'});
  const {predictionSetting='eiZ',managerService='Az',metadataService='eWa'}=context?.symbols||{};
  assert(original.includes('this.settings.getEffective('+predictionSetting+'.key)')&&original.includes('key:"composer-predictions-enabled"'),failLabel({...base,feature:'promptPrediction'},'Dec09 prediction contract changed'));
  const attach = (feature, args) => `,(()=>{try{this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).${feature}(${args}))}catch(error){console.error("[Forge ${feature}]",error.message)}})()`;
  const usesEua=['26.1215.4371.0','26.1215.8310.0'].includes(context?.codexVersion);
  if(isDec15(context?.codexVersion)){
    assert(original.includes('get supportsDelivery(){return!1}'),failLabel(base,'Review WebView delivery before patching bundled UI'));
    assert(original.includes('this.cumberbatchController=new '+(isDec18(context?.codexVersion)?'eri':usesEua?'eua':'eui')+'(this.appServerConnectionRegistry,(e,t)=>this.fetchWrapper.fetchAuthenticatedJson(e,t),e.settingsStore,'),failLabel(base,'Dec15 native prediction settings changed'));
  }
  const connection = !usesEua&&isDec15(context?.codexVersion)?'this.appServerConnectionRegistry.addConnection("local",E)':(usesEua||isDec12(context?.codexVersion))?'this.appServerConnectionRegistry.addConnection("local",T)':'this.appServerConnectionRegistry.addConnection("local",R)';
  patched=replace(patched,connection,connection
    +attach('attachNativeConnection','{connections:this.appServerConnectionRegistry,hostId:"local",readAgentMode:()=>e.globalState?.getPersistedAtom?.("agent-mode-by-host-id")?.local}'),{...base,feature:'nativeConnection'});
  const prediction='this.disposables.add(this.cumberbatchController)';
  patched=replace(patched,prediction,prediction
    +attach('attachNativePredictionPolicy','{settings:e.settingsStore}'),{...base,feature:'promptPrediction'});
  const managers='this.appServerManagersService=new '+managerService+'(this.hostAppServerManagers,this.hostAppServerAccounts)';
  const metadataAt=original.indexOf('this.threadMetadataGeneration=new '+metadataService+'(');
  assert(metadataAt>=0&&metadataAt<original.indexOf(managers),failLabel({...base,feature:'remoteTitles'},'Title service must precede manager attachment'));
  return replace(patched,managers,managers
    +attach('attachNativeRemoteTitles','this.hostAppServerManagers,this.threadMetadataGeneration')
    +attach('attachNativeRemoteApprovals','this.hostAppServerManagers'),{...base,feature:'remoteTitles+remoteApprovals'});
}
