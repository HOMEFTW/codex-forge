'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const vm = require('node:vm');
const context = {codexVersion:'26.1215.2850.0'};

test('2850 approval dispatch keeps the native question callback and final authorization separate',async()=>{
  const {patchDec09ApprovalRouter} = await import('../scripts/native-dec09-main.mjs');
  const source = `
  function R(e){try{return e(),!0}catch{return!1}}
  function owner(e,k,c,G){let x=new L(k,c);e.createControl(G,x,null)}
  class L{
    requests=new Map([[1,{admission:1}]])
    manager={onRequest:e=>this.question=e}
    replies=this
    assertCurrent=()=>{}
    #t={getConnectionState:()=>"connected",handleClientResponse:async(t,thread,guard)=>{
      if((guard?.authorize==null||await guard.authorize())&&guard())this.sent=t.id
    }}
    async sendResponse(e,t,r=!1){let n=this.requests.get(t.id);
      return this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e))}
    async send(e,t,r,n,a){if(n&&"connected"!==this.#t.getConnectionState())throw Error();
      let o=!1,i=()=>true,s={threadId:"T"};
      await this.#t.handleClientResponse(t,s.threadId,()=>o=i());
      if(!o)a("retry");return o
    }
  }
  L`;
  const spec={sha256:createHash('sha256').update(source).digest('hex')};
  const Router=vm.runInNewContext(patchDec09ApprovalRouter(source,spec,context));
  const router=new Router();
  assert(router.isCurrent());
  assert.equal(await router.sendResponse('question',{id:1},true,async()=>false),false);
  assert.equal(router.question,'retry');
  assert.equal(router.sent,undefined);
  assert.equal(await router.sendResponse('question',{id:1},true,async()=>true),true);
  assert.equal(router.sent,1);
  router.disposed=true;
  assert.equal(router.isCurrent(),false);
  assert.throws(()=>patchDec09ApprovalRouter(source+' ',spec,context),/module changed/);
});

test('4371 settings route adds Forge once and leaves unrelated selections alone',async()=>{
  const {patchDec12Factory}=await import('../scripts/native-dec12-patch.mjs');
  const source='(function(eF,eV,nq){let ey=e=>[e.section],eE=e=>{let{section:t}=e;return t.slug===(eV??eF)};let nR=nq.flatMap(ey);let nj=nq.find(eE);return [nR,nj]})';
  const render=vm.runInNewContext(patchDec12Factory(source,'QIlL','','dec15'));
  const row={section:{slug:'account'}};
  assert.equal(render('account',undefined,[row])[1],row);
  assert.equal(render('account','codex-forge',[row])[1].section.slug,'codex-forge');
  assert.equal(render('missing',undefined,[row])[1],undefined);
  assert.equal(render('codex-forge',undefined,[row])[0].length,2);
});
test('2850 settings search filters the synthetic slug and the native route mounts the plugin',async()=>{
  const {patchDec12Factory}=await import('../scripts/native-dec12-patch.mjs');
  const patch=(source,id)=>patchDec12Factory(source,id,'','dec15');
  const fixture=`(function(eO,e){
    let eB=e=>{if("codex-micro"===e)return e};
    function icon(){return eL.y(e.slug,ea)}
    function search(){return eL.y("section"===e.kind?e.panelSlug:e.sectionSlug,v)}
    function prefetch(t){if(eE.O(t).catch(()=>{}))return}
    return {sections:eO.filter(t=>"billing"!==t||null==e),slugs:["plugins-settings","file-type-handlers"],eB,prefetch}
  })`;
  const settings=vm.runInNewContext(patch(fixture,'FAW3'))(['billing','codex-forge','agent'],{});
  assert.deepEqual([...settings.sections],['agent']);
  assert.equal(settings.eB('codex-forge'),'Codex Forge 插件设置');
  assert.doesNotThrow(()=>settings.prefetch('codex-forge'));
  for(const id of ['DdoP','JrIJ']){
    const route=patch('(function(s,i,r,o,l){let {shouldRenderRouteContent:c}=r;if(o){return "redirect"}return "native"})',id);
    const render=vm.runInNewContext(route,{URLSearchParams});
    const mount=render('codex-forge',{search:'?plugin=forge.fast'},{},true,{jsx:(_,props)=>props});
    assert.equal(mount['data-forge-settings-plugin'],'forge.fast');
    assert.equal(render('agent',{}, {},false),'native');
  }
});
