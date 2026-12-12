import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {patchOct27Network} from './native-fast-patch.mjs';

function replace(source,from,to){assert.equal(source.split(from).length,2,'Dec09 main anchor changed: '+from);return source.replace(from,()=>to);}
function pinned(source,sha256){assert.equal(createHash('sha256').update(source).digest('hex'),sha256,'Dec09 main module changed');}

export function patchDec09Network(source,host=false){
  const name=host?'ee':'et', flags=host?'$':'j', args=host?'F':'D';
  const original='function '+name+'(){let e='+flags+'.flatMap(({configKey:e,envVar:t})=>{let r=process.env[t]?.trim();return null==r||""===r?[]:["-c",`${e}=${JSON.stringify(r)}`]});return 0===e.length?[...'+args+',"app-server","--analytics-default-enabled"]:["app-server",...'+args+',...e,"--analytics-default-enabled"]}';
  const canonical=original.replace('function '+name+'()', 'function Z()').replace('e='+flags+'.flatMap','e=R.flatMap').replaceAll('...'+args+',','...A,');
  const patched=patchOct27Network(canonical,{version:'nov09'}).replace('function Z()','function '+name+'()').replace('e=R.flatMap','e='+flags+'.flatMap').replaceAll('...A,','...'+args+',');
  return replace(source,original,patched);
}

export function patchDec09Metadata(source){
  source=replace(source,'getThreadDefaults:async t=>({mcp_servers:await async function(e,t,r,n){','getThreadDefaults:async t=>({...await async function(e,t,r,n){');
  return replace(source,'Object.fromEntries(Object.keys(s.data).filter(e=>!r||"codex_apps"!==e).map(e=>[e,{enabled:!1}]))','Object.fromEntries(Object.keys(s.data).filter(e=>!r||"codex_apps"!==e).map(e=>["mcp_servers."+e+".enabled",!1]))');
}

export function patchDec09Host(source){
  const open='openClient(){return this.#G(),new P.g(()=>(this.#G(),this.#H),"client",this.#i)}';
  assert(source.includes('(r?.authorize==null||await r.authorize())&&r?.()!==!1&&this.messageDelivery.sendMessage'),'Dec09 approval authorization contract changed');
  source=replace(source,open,open+'openForgeRemoteApprovals(){return this.#G(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-approvals-native.cjs")).open({manager:this.#H,router:this.#V,assertCurrent:this.#G,lease:M.u})}openForgeRemoteTitles(){return this.#G(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-titles-native.cjs")).open({manager:this.#H,assertCurrent:this.#G})}');
  const request='this.clientRequestQueue=new uq({prepareDesktopRequest:this.options.prepareDesktopRequest,';
  return replace(source,request,'this.options.prepareDesktopRequest=require(require("node:path").join(process.resourcesPath,"fast-extension/native-model-sources.cjs")).wrap(this,this.options.prepareDesktopRequest),require(require("node:path").join(process.resourcesPath,"fast-extension/native-thread-contexts.cjs")).attach(this),'+request);
}

export function patchDec09ApprovalRouter(source,spec){
  // The control still owns the manager and lease. Its router now lives in a
  // separate chunk and must carry the authorizer to the final native send.
  pinned(source,spec.sha256);
  assert(source.includes('e.createControl(j,M,')&&source.includes('let M=new cz(x,f)'),'Dec09 approval router owner changed');
  source=replace(source,'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);','async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);');
  source=replace(source,'this.replies.send(e,t,n.admission,r)','this.replies.send(e,t,n.admission,r,forgeAuthorize)');
  source=replace(source,'async send(e,t,r,n){if(n&&"connected"!==this.#e.getConnectionState())','async send(e,t,r,n,forgeAuthorize){if(n&&"connected"!==this.#e.getConnectionState())');
  return replace(source,'this.#e.handleClientResponse(t,s.threadId,()=>i=this.#o()&&this.#n.get(t.id)===s)','this.#e.handleClientResponse(t,s.threadId,Object.assign(()=>i=this.#o()&&this.#n.get(t.id)===s,{authorize:forgeAuthorize}))');
}

export function patchDec09Main(original,patched,spec){
  pinned(original,spec.sha256);
  const activeThread='setActiveThread(e){this.controller.setActiveThreadForWebContents(this.origin,e)}';
  patched=replace(patched,activeThread,activeThread.slice(0,-1)+';require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).setActiveThread(this.origin,e)}');
  assert(original.includes('this.settings.getEffective(eiZ.key)')&&original.includes('key:"composer-predictions-enabled"'),'Dec09 prediction contract changed');
  const prediction='this.disposables.add(this.cumberbatchController)';
  patched=replace(patched,prediction,prediction+',this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).attachNativePredictionPolicy({settings:e.settingsStore,connections:this.appServerConnectionRegistry,hostId:"local"}))');
  const managers='this.appServerManagersService=new Az(this.hostAppServerManagers,this.hostAppServerAccounts)';
  assert(original.indexOf('this.threadMetadataGeneration=new eWa(')>=0&&original.indexOf('this.threadMetadataGeneration=new eWa(')<original.indexOf(managers),'Title service must precede manager attachment');
  return replace(patched,managers,managers+',this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).attachNativeRemoteApprovals(this.hostAppServerManagers,this.threadMetadataGeneration))');
}
