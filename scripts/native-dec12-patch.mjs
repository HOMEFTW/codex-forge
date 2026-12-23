import assert from 'node:assert/strict';
import fs from 'node:fs';
import {rewriteExtension} from './native-tabs-patch.mjs';
import {patchNov09Factory} from './native-nov09-patch.mjs';

function replace(source,from,to){
  assert.equal(source.split(from).length,2,'Dec12 native anchor changed: '+from);
  return source.replace(from,()=>to);
}
const title='Codex Forge 插件设置';
export function patchDec12Factory(source,id,extension,version='dec12'){
  const dec15=version==='dec15'||version==='dec18';
  switch(id){
    case 'gNWz': {
      assert(source.startsWith('gNWz:(function(e,t,n){') && source.endsWith('})') &&
        source.includes('let o=new Map;function l(e){return o.get(e)}') && source.includes('v:function(e,t,n){'));
      const symbols={registryMap:'o',register:'t.v',controller:'n("yA04").I',routeUnavailable:'n("HDKH").R',fullWidth:'n("UBVV").k',
        react:'n("PsLZ")',openPanel:'n("Rgrv").y',layout:'((scope,target,options)=>n("YiBk").x(scope,target.tab,options))',
        routeScope:'n("KQsa").g(n("HDKH").G)',fullWidthRead:'n("KQsa").y(n("UBVV").k)'};
      return source.slice(0,-2)+'\n/* FAST_NATIVE_WORKSPACE_TABS */\n'+rewriteExtension(extension,symbols)
        +'\nn.d(t,{__forgeRememberScope:()=>fastWorkspaceRememberScope});fastWorkspaceRegisterTabs();\n})';
    }
    case 'lVuL':
      source=replace(source,'lVuL:(function(e,t,n){','lVuL:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source,'B=s.g(N.G),W=T.d()','B=s.g(N.G),W=(__forgeNativeRequire("gNWz").__forgeRememberScope(B),T.d())');
    case 'cyct':
      assert(source.includes('return t.slug===(eq??eF)'), '5643 settings route changed');
      source=replace(source,'nU=nH.flatMap(ey);','nU=[...nH.flatMap(ey),{slug:"codex-forge"}];');
      return replace(source,'let nR=nH.find(eU);','let nR=nH.find(eU)||((eq??eF)==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
    case 'EwNp':
      source=replace(source,'e=e=>"billing"!==e||null==ew','e=e=>"codex-forge"!==e&&("billing"!==e||null==ew)');
      source=replace(source,'slugs:["plugins-settings","file-type-handlers"','slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source=replace(source,'w=e=>{if("codex-micro"','w=e=>{if(e==="codex-forge")return '+JSON.stringify(title)+';if("codex-micro"');
      source=replace(source,'eN.y(e.slug,tM)','eN.y(e.slug==="codex-forge"?"plugins-settings":e.slug,tM)');
      source=replace(source,'eN.y(k,_)','eN.y(k==="codex-forge"?"plugins-settings":k,_)');
      return replace(source,'if(eE.O(t).catch','if(t==="codex-forge")return;if(eE.O(t).catch');
    case 'Ys6M':
      source=replace(source,'let t=x.G(e.slug),','let t=e.slug==="codex-forge"?{id:"codexForge.settings",defaultMessage:'+JSON.stringify(title)+'}:x.G(e.slug),');
      return replace(source,'i=v.y(e.slug,I),','i=v.y(e.slug==="codex-forge"?"plugins-settings":e.slug,I),');
    case 'EpL9': {
      assert(source.startsWith('EpL9:(function(e,t,n){')&&source.endsWith('})')&&source.includes('let s=new Map;function o(e){return s.get(e)}')&&source.includes('v:function(e,t,n){'));
      const symbols={registryMap:'s',register:'t.v',controller:'n("ZU27").I',routeUnavailable:'n("tSEg").R',fullWidth:'n("QcW8").k',
        react:dec15?'n("PsLZ")':'n("AVZA")',openPanel:'n("XXJV").y',layout:'((scope,target,options)=>n("WwnD").x(scope,target.tab,options))',
        routeScope:'n("fo2r").g(n("tSEg").G)',fullWidthRead:'n("fo2r").y(n("QcW8").k)'};
      return source.slice(0,-2)+'\n/* FAST_NATIVE_WORKSPACE_TABS */\n'+rewriteExtension(extension,symbols)
        +'\nn.d(t,{__forgeRememberScope:()=>fastWorkspaceRememberScope});fastWorkspaceRegisterTabs();\n})';
    }
    case 'P2jG':
      source=replace(source,'P2jG:(function(e,t,n){','P2jG:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source,'K=s.g(L.G),H=T.d()','K=s.g(L.G),H=(__forgeNativeRequire("EpL9").__forgeRememberScope(K),T.d())');
    case 'kuTU':
      source=replace(source,'kuTU:(function(e,t,n){','kuTU:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source,'e2=o.g(d.G),e5=k.d()','e2=o.g(d.G),e5=(__forgeNativeRequire("EpL9").__forgeRememberScope(e2),k.d())');
    case 'QIlL':
      if(dec15&&source.includes('nR=nq.flatMap(ey);')){
        assert(source.includes('return t.slug===(eV??eF)'), '4371 settings route changed');
        source=replace(source,'nR=nq.flatMap(ey);','nR=[...nq.flatMap(ey),{slug:"codex-forge"}];');
        return replace(source,'let nj=nq.find(eE);','let nj=nq.find(eE)||((eV??eF)==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
      }
      if(dec15){
        source=replace(source,'nG=nq.flatMap(ev);','nG=[...nq.flatMap(ev),{slug:"codex-forge"}];');
        return replace(source,'let nR=nq.find(eV);','let nR=nq.find(eV)||((ej??eW)==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
      }
      source=replace(source,'nM=n_.flatMap(eg);','nM=[...n_.flatMap(eg),{slug:"codex-forge"}];');
      return replace(source,'let nk=n_.find(eA);','let nk=n_.find(eA)||((eS??eH)==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
    case 'FAW3':
      source=replace(source,'sections:eO.filter(t=>"billing"!==t||null==e)','sections:eO.filter(t=>"codex-forge"!==t&&("billing"!==t||null==e))');
      source=replace(source,'slugs:["plugins-settings","file-type-handlers"','slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source=replace(source,'eB=e=>{if("codex-micro"','eB=e=>{if(e==="codex-forge")return '+JSON.stringify(title)+';if("codex-micro"');
      source=replace(source,'eL.y(e.slug,ea)','eL.y(e.slug==="codex-forge"?"plugins-settings":e.slug,ea)');
      source=replace(source,'eL.y("section"===e.kind?e.panelSlug:e.sectionSlug,v)','eL.y(e.panelSlug==="codex-forge"?"plugins-settings":"section"===e.kind?e.panelSlug:e.sectionSlug,v)');
      return replace(source,'if(eE.O(t).catch','if(t==="codex-forge")return;if(eE.O(t).catch');
    case 'Wlfu':
      source=replace(source,'sections:eP.filter(t=>"billing"!==t||null==e)','sections:eP.filter(t=>"codex-forge"!==t&&("billing"!==t||null==e))');
      source=replace(source,'slugs:["plugins-settings","file-type-handlers"','slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source=replace(source,'eF=e=>{if("codex-micro"','eF=e=>{if(e==="codex-forge")return '+JSON.stringify(title)+';if("codex-micro"');
      source=replace(source,'eL.y(e.slug,X)','eL.y(e.slug==="codex-forge"?"plugins-settings":e.slug,X)');
      source=replace(source,'eL.y("section"===e.kind?e.panelSlug:e.sectionSlug,_)','eL.y(e.panelSlug==="codex-forge"?"plugins-settings":"section"===e.kind?e.panelSlug:e.sectionSlug,_)');
      return replace(source,'if(eP.O(t).catch','if(t==="codex-forge")return;if(eP.O(t).catch');
    case 'wkLk':
    case 'JrIJ':
    case 'DdoP':
      return replace(source,'shouldRenderRouteContent:c}=r;if(o){','shouldRenderRouteContent:c}=r;if(s==="codex-forge")return(0,l.jsx)("div",{"data-forge-settings-mount":"true","data-forge-settings-plugin":new URLSearchParams(i.search).get("plugin")||"",style:{width:"100%",height:"100%",minHeight:500,display:"flex"}});if(o){');
    case 'NVxK':
    case 'nPOj':
      return replace(source,'shouldRenderRouteContent:c}=r;if(o){','shouldRenderRouteContent:c}=r;if(l==="codex-forge")return(0,s.jsx)("div",{"data-forge-settings-mount":"true","data-forge-settings-plugin":new URLSearchParams(i.search).get("plugin")||"",style:{width:"100%",height:"100%",minHeight:500,display:"flex"}});if(o){');
    case 'UTF2':
      if(dec15){
        source=replace(source,'let t=w.G(e.slug),','let t=e.slug==="codex-forge"?{id:"codexForge.settings",defaultMessage:'+JSON.stringify(title)+'}:w.G(e.slug),');
        return replace(source,'i=x.y(e.slug,M),','i=x.y(e.slug==="codex-forge"?"plugins-settings":e.slug,M),');
      }
      source=replace(source,'let t=_.G(e.slug),','let t=e.slug==="codex-forge"?{id:"codexForge.settings",defaultMessage:'+JSON.stringify(title)+'}:_.G(e.slug),');
      return replace(source,'i=w.y(e.slug,S),','i=w.y(e.slug==="codex-forge"?"plugins-settings":e.slug,S),');
    case 'oXqZ':
    case 'HHvo': {
      source=replace(source,'D?.get("enable_i18n",!1)','!0');
      const extra=JSON.parse(fs.readFileSync(new URL('../runtime/zh-cn-extra.json',import.meta.url),'utf8'));
      if(version==='dec18')return replace(source,'let t=await g.d(B);','let t=await g.d(B);if(W==="zh-CN")t={...t,...'+JSON.stringify(extra)+'};');
      if(dec15)return replace(source,'let t=await g.d(j);' ,'let t=await g.d(j);if(W==="zh-CN")t={...t,...'+JSON.stringify(extra)+'};');
      return replace(source,'let t=await _.d(W);','let t=await _.d(W);if(j==="zh-CN")t={...t,...'+JSON.stringify(extra)+'};');
    }
    case 'SsQy':
    case 'XADK': {
      const gate=source.match(/e\([LNzIx]\.\$,"72216192"\)\?\.get\("enable_i18n",!0\)/);
      assert(gate,'Dec12 locale gate changed');
      return replace(source,gate[0],'!0');
    }
    case 'mh0N':
    case 'ipV4': {
      // Preserve the native access policy, loading status and retry callback.
      const method=source.match(/(\w+)\?\.authMethod;/)?.[1];
      assert(method);
      source=replace(source,'"amazonBedrock"===e}', '"amazonBedrock"===e||globalThis.__codexForgeStartup?.fastEnabled===true&&e==="apikey"}');
      const normalized='('+method+'?.authMethod??(globalThis.__codexForgeStartup?.fastEnabled===true&&'+method+'?.requiresAuth===false?"apikey":null))';
      assert.equal(source.split(method+'?.authMethod').length,3);
      return source.replaceAll(method+'?.authMethod',()=>normalized);
    }
    case 'E8TH':
    case 'G4w3':return patchNov09Factory(source,'PAzX',extension);
    case 'XEf4':
    case 'IIEq':return replace(source,'h.Z("1506311413")','h.Z("1506311413")||globalThis.__codexForgeStartup?.computerUseEnabled===true');
    case 'mPe8':
    case 'jWaO':return replace(source,'u.Z("410065390")','u.Z("410065390")||globalThis.__codexForgeStartup?.externalBrowserEnabled===true');
    case 'jYci':return replace(source,'c.Z("410262010")','c.Z("410262010")||globalThis.__codexForgeStartup?.browserEnabled===true');
    case 'yrds':return replace(source,'d.Z("410262010")','d.Z("410262010")||globalThis.__codexForgeStartup?.browserEnabled===true');
    default:throw Error('Unexpected Dec12 module '+id);
  }
}
