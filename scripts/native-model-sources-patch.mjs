import assert from 'node:assert/strict';
export function patchModelSources(source){
  assert(!source.includes('fast-extension/native-model-sources.cjs'),'Native model-source hook is already installed');
  const anchor='this.clientRequestQueue=new iW({prepareDesktopRequest:this.options.prepareDesktopRequest,';
  assert.equal(source.split(anchor).length,2,'Native model-source preparation anchor changed');
  return source.replace(anchor,'this.options.prepareDesktopRequest=require(require("node:path").join(process.resourcesPath,"fast-extension/native-model-sources.cjs")).wrap(this,this.options.prepareDesktopRequest),'+anchor);
}
