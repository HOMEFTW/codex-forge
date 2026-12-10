import assert from 'node:assert/strict';
import fs from 'node:fs';
import {patchDec03Factory} from './native-dec03-patch.mjs';
import {patchNov09Factory} from './native-nov09-patch.mjs';
const title='{id:"codexForge.settings",defaultMessage:"Codex Forge 插件设置"}';
function replace(source,from,to,count=1){assert.equal(source.split(from).length,count+1,'Dec08 native anchor changed: '+from);return source.replaceAll(from,()=>to);}
export function patchDec08Factory(source,id,extension){
  switch(id){
    case 'G4w3': return patchNov09Factory(source,'PAzX',extension);
    case 'laJa':
      source=replace(source,'laJa:(function(e,t,n){','laJa:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source,'X=(0,o.gh)(c.GD),Z=(0,f.A)();','X=(0,o.gh)(c.GD),Z=(__forgeNativeRequire("EpL9").__forgeRememberScope(X),(0,f.A)());');
    case 'UTF2':
      source=replace(source,'let t=(0,_.G)(e.slug),','let t=e.slug==="codex-forge"?'+title+':(0,_.G)(e.slug),');
      return replace(source,'i=(0,w.y)(e.slug,b),','i=(0,w.y)(e.slug==="codex-forge"?"plugins-settings":e.slug,b),');
    case 'FRRX':
      source=replace(source,'nL=nM.flatMap(em),','nL=[...nM.flatMap(em),{slug:"codex-forge"}],');
      return replace(source,'let nz=nM.find(eB);','let nz=nM.find(eB)||(eS==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
    case 'IpGD':
      source=replace(source,'slugs:["plugins-settings","file-type-handlers"','slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source=replace(source,'(0,eR.G)(','__forgeSettingsTitle(',7);
      source=replace(source,'(0,ej.y)(','__forgeSettingsIcon(',2);
      source=replace(source,'(0,eM.OU)(','__forgePreloadSettings(',3);
      source=replace(source,'sections:tR.filter(e=>"billing"!==e||null==ei)','sections:__forgeNativeSearchSections(tR,ei)');
      source=replace(source,'u=tf?(0,s.jsx)(eY.gl,{','u=tf?e.slug==="codex-forge"?"Codex Forge 插件设置":(0,s.jsx)(eY.gl,{');
      source=replace(source,'label:(0,s.jsx)(eY.gl,{','label:e.slug==="codex-forge"?"Codex Forge 插件设置":(0,s.jsx)(eY.gl,{');
      return replace(source,'IpGD(e,t,a){',`IpGD(e,t,a){
        function __forgeSettingsTitle(slug,...args){return slug==="codex-forge"?${title}:(0,eR.G)(slug,...args);}
        function __forgeSettingsIcon(slug,...args){return (0,ej.y)(slug==="codex-forge"?"plugins-settings":slug,...args);}
        function __forgePreloadSettings(slug,...args){return slug==="codex-forge"?Promise.resolve():(0,eM.OU)(slug,...args);}
        function __forgeNativeSearchSections(slugs,billingUrl){return slugs.filter(slug=>slug!=="codex-forge"&&(slug!=="billing"||billingUrl==null));}
      `);
    case 'bprq':
      return replace(source,'shouldRenderRouteContent:p}=i;if(h){','shouldRenderRouteContent:p}=i;if(o==="codex-forge")return(0,l.jsx)("div",{"data-forge-settings-mount":"true","data-forge-settings-plugin":new URLSearchParams(s.search).get("plugin")||"",style:{width:"100%",height:"100%",minHeight:500,display:"flex"}});if(h){');
    case 'XADK':{
      const matches=[...source.matchAll(/e\(([\w$]+)\.\$Q,"72216192"\)\?\.get\("enable_i18n",!0\)\?\?!0/g)];assert.equal(matches.length,1,'Dec08 locale gate changed');return replace(source,matches[0][0],'!0');
    }
    case 'HHvo':{
      source=replace(source,'x?.get("enable_i18n",!1)','!0');
      const extra=JSON.parse(fs.readFileSync(new URL('../runtime/zh-cn-extra.json',import.meta.url),'utf8'));
      return replace(source,'let t=await (0,g.d5)(B);','let t=await (0,g.d5)(B);if(B.locale==="zh-CN")t={...t,...'+JSON.stringify(extra)+'};');
    }
    case 'IIEq':return replace(source,'b=(0,h.Zj)("1506311413")','b=(0,h.Zj)("1506311413")||globalThis.__codexForgeStartup?.computerUseEnabled===true');
    case 'yrds':return replace(source,'T=(0,d.Zj)("410262010")','T=(0,d.Zj)("410262010")||globalThis.__codexForgeStartup?.browserEnabled===true');
    default:return patchDec03Factory(source,id,extension);
  }
}
