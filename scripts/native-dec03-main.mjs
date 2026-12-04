import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {patchOct27Network} from './native-fast-patch.mjs';
import {patchNov25Network} from './native-nov25-main.mjs';

function replace(source, from, to) {
  assert.equal(source.split(from).length, 2, 'Dec 03 main anchor changed: ' + from);
  return source.replace(from, () => to);
}

export function patchDec03Network(source, host = false) {
  if (!host) return patchNov25Network(source);
  const original = 'function et(){let e=F.flatMap(({configKey:e,envVar:t})=>{let r=process.env[t]?.trim();return null==r||""===r?[]:["-c",`${e}=${JSON.stringify(r)}`]});return 0===e.length?[...q,"app-server","--analytics-default-enabled"]:["app-server",...q,...e,"--analytics-default-enabled"]}';
  const canonical = original.replace('function et()', 'function Z()').replace('e=F.flatMap', 'e=R.flatMap').replaceAll('...q,', '...A,');
  const patched = patchOct27Network(canonical, {version:'nov09'}).replace('function Z()', 'function et()').replace('e=R.flatMap', 'e=F.flatMap').replaceAll('...A,', '...q,');
  return replace(source, original, patched);
}

export function patchDec03RemoteHost(original, patched = original) {
  assert.equal(createHash('sha256').update(original).digest('hex'), '36cd8585dca2c9c1f21f925dc737c2250ed6f8ef29e3a1a30352331cb98dd540', 'Dec 03 remote approval host module changed');
  const open = 'openClient(){return this.#P(),new SM(()=>(this.#P(),this.#C),"client",this.#_)}';
  // Match SF.watchWait/subscribeAuthChanges: RD is a request predicate, while
  // li owns subscriptions and their RPC/disposal lifecycle in this build.
  patched = replace(patched, open, open + 'openForgeRemoteApprovals(){return this.#P(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-approvals-native.cjs")).open({manager:this.#C,router:this.#R,assertCurrent:this.#P,lease:li})}openForgeRemoteTitles(){return this.#P(),require(require("node:path").join(process.resourcesPath,"fast-extension/remote-titles-native.cjs")).open({manager:this.#C,assertCurrent:this.#P})}');
  patched = replace(patched, 'async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);', 'async sendResponse(e,t,r=!1,forgeAuthorize){let n=this.requests.get(t.id);');
  patched = replace(patched, 'this.replies.send(e,t,n.admission,r)', 'this.replies.send(e,t,n.admission,r,forgeAuthorize)');
  patched = replace(patched, 'async send(e,t,r,n){if(n&&"connected"!==this.#Q.getConnectionState())', 'async send(e,t,r,n,forgeAuthorize){if(n&&"connected"!==this.#Q.getConnectionState())');
  return replace(patched, 'this.#Q.handleClientResponse(t,i.threadId,()=>s=this.#eI()&&this.#eb.get(t.id)===i)', 'this.#Q.handleClientResponse(t,i.threadId,Object.assign(()=>s=this.#eI()&&this.#eb.get(t.id)===i,{authorize:forgeAuthorize}))');
}

export function patchDec03RemoteMain(original, patched, spec) {
  assert.equal(createHash('sha256').update(original).digest('hex'), spec.sha256, 'Dec 03 remote approval main module changed');
  const anchor = 'this.appServerManagersService=new xV(this.hostAppServerManagers,this.hostAppServerAccounts)';
  return replace(patched, anchor, anchor + ',this.disposables.add(require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).attachNativeRemoteApprovals(this.hostAppServerManagers,this.threadMetadataGeneration))');
}

export function patchDec03ModelSources(source) {
  assert(!source.includes('fast-extension/native-model-sources.cjs'), 'Native model-source hook is already installed');
  const anchor = 'this.clientRequestQueue=new RP({prepareDesktopRequest:this.options.prepareDesktopRequest,';
  return replace(source, anchor, 'this.options.prepareDesktopRequest=require(require("node:path").join(process.resourcesPath,"fast-extension/native-model-sources.cjs")).wrap(this,this.options.prepareDesktopRequest),' + anchor);
}
