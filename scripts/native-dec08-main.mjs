import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {patchDec03Network} from './native-dec03-main.mjs';
const hostHash='456e424cd9fd66a37ba1501be80f8e3134d5485d6dec706ec4aaf411b1f6de54';
function replace(source,from,to){assert.equal(source.split(from).length,2,'Dec08 main anchor changed: '+from);return source.replace(from,()=>to);}
export function patchDec08Network(source,host=false){return patchDec03Network(source,host);}
export function patchDec08Metadata(source){
  source=replace(source,'getThreadDefaults:async t=>({mcp_servers:await async function(e,t,r,n){','getThreadDefaults:async t=>({...await async function(e,t,r,n){');
  return replace(source,'Object.fromEntries(Object.keys(o.data).filter(e=>!r||"codex_apps"!==e).map(e=>[e,{enabled:!1}]))','Object.fromEntries(Object.keys(o.data).filter(e=>!r||"codex_apps"!==e).map(e=>["mcp_servers."+e+".enabled",!1]))');
}
export function patchDec08RemoteControl(source){
  const open='openClient(){return this.#q(),new So(()=>(this.#q(),this.#D),"client",this.#R)}';
  // In the 26.1201 host control, #L is the request router passed to
  // deliverRequest; #R is the request owner forwarded to its client view.
  return replace(source,open,open+'openForgeRemoteApprovals(){return this.#q(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-approvals-native.cjs")).open({manager:this.#D,router:this.#L,assertCurrent:this.#q,lease:o_})}openForgeRemoteTitles(){return this.#q(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-titles-native.cjs")).open({manager:this.#D,assertCurrent:this.#q})}');
}
export function patchDec08RemoteHost(original,patched=original){
  assert.equal(createHash('sha256').update(original).digest('hex'),hostHash,'Dec08 remote host module changed');
  patched=patchDec08RemoteControl(patched);
  patched=replace(patched,'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);','async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);');
  patched=replace(patched,'this.replies.send(e,t,n.admission,r)','this.replies.send(e,t,n.admission,r,forgeAuthorize)');
  patched=replace(patched,'async send(e,t,r,n){if(n&&"connected"!==this.#ei.getConnectionState())','async send(e,t,r,n,forgeAuthorize){if(n&&"connected"!==this.#ei.getConnectionState())');
  return replace(patched,'this.#ei.handleClientResponse(t,i.threadId,()=>s=this.#eL()&&this.#eO.get(t.id)===i)','this.#ei.handleClientResponse(t,i.threadId,Object.assign(()=>s=this.#eL()&&this.#eO.get(t.id)===i,{authorize:forgeAuthorize}))');
}
export function patchDec08Main(original,patched,spec){
  assert.equal(createHash('sha256').update(original).digest('hex'),spec.sha256,'Dec08 main module changed');
  assert(original.includes('this.settings.getEffective(ee$.key)')&&original.includes('key:"composer-predictions-enabled"'),'Dec08 prediction contract changed');
  const prediction='this.disposables.add(this.cumberbatchController)';
  patched=replace(patched,prediction,prediction+',this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).attachNativePredictionPolicy({settings:e.settingsStore,connections:this.appServerConnectionRegistry,hostId:"local"}))');
  const managers='this.appServerManagersService=new P8(this.hostAppServerManagers,this.hostAppServerAccounts)';
  assert(original.indexOf('this.threadMetadataGeneration=new eFv(')<original.indexOf(managers),'Title service must precede manager attachment');
  return replace(patched,managers,managers+',this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).attachNativeRemoteApprovals(this.hostAppServerManagers,this.threadMetadataGeneration))');
}
export function patchDec08ModelSources(source){
  assert(!source.includes('fast-extension/native-model-sources.cjs'),'Native model-source hook already installed');
  const anchor='this.clientRequestQueue=new Rs({prepareDesktopRequest:this.options.prepareDesktopRequest,';
  return replace(source,anchor,'this.options.prepareDesktopRequest=require(require("node:path").join(process.resourcesPath,"fast-extension/native-model-sources.cjs")).wrap(this,this.options.prepareDesktopRequest),require(require("node:path").join(process.resourcesPath,"fast-extension/native-thread-contexts.cjs")).attach(this),'+anchor);
}
