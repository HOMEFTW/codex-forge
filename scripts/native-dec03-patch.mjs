import assert from 'node:assert/strict';
import {patchNov25Factory} from './native-nov25-patch.mjs';

const title = '{id:"codexForge.settings",defaultMessage:"Codex Forge 插件设置"}';
function replace(source, from, to, count = 1) {
  assert.equal(source.split(from).length, count + 1, 'Dec 03 native anchor changed: ' + from);
  return source.replaceAll(from, () => to);
}

export function patchDec03Factory(source, id, extension) {
  switch (id) {
    case 'laJa':
      source = replace(source, 'laJa:(function(e,t,n){', 'laJa:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source, 'et=(0,o.gh)(c.GD),en=(0,f.A)();', 'et=(0,o.gh)(c.GD),en=(__forgeNativeRequire("EpL9").__forgeRememberScope(et),(0,f.A)());');
    case 'IB1v':
      return replace(source, 'shouldRenderRouteContent:p}=s;if(h){', 'shouldRenderRouteContent:p}=s;if(l==="codex-forge")return(0,i.jsx)("div",{"data-forge-settings-mount":"true","data-forge-settings-plugin":new URLSearchParams(o.search).get("plugin")||"",style:{width:"100%",height:"100%",minHeight:500,display:"flex"}});if(h){');
    case 'XADK': {
      const matches = [...source.matchAll(/e\(([bxy])\.\$Q,"72216192"\)\?\.get\("enable_i18n",!0\)\?\?!0/g)];
      assert.equal(matches.length, 1, 'Dec 03 locale gate changed');
      return replace(source, matches[0][0], '!0');
    }
    case 'IIEq':
      return replace(source, 'S=(0,h.Zj)("1506311413")', 'S=(0,h.Zj)("1506311413")||globalThis.__codexForgeStartup?.computerUseEnabled===true');
    case 'FRRX':
      source = replace(source, 'ny=nx.flatMap(ef),', 'ny=[...nx.flatMap(ef),{slug:"codex-forge"}],');
      return replace(source, 'let n_=nx.find(eB);', 'let n_=nx.find(eB)||(eS==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
    case 'a4Ud':
      source = replace(source, 'slugs:["plugins-settings","file-type-handlers"', 'slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source = replace(source, '(0,eI.G)(', '__forgeSettingsTitle(', 7);
      source = replace(source, '(0,ej.y)(', '__forgeSettingsIcon(', 2);
      source = replace(source, '(0,eM.OU)(', '__forgePreloadSettings(', 3);
      source = replace(source, 'sections:tj.filter(e=>"billing"!==e||null==ec)', 'sections:__forgeNativeSearchSections(tj,ec)');
      source = replace(source, 'u=tf?(0,s.jsx)(eB.gl,{', 'u=tf?e.slug==="codex-forge"?"Codex Forge 插件设置":(0,s.jsx)(eB.gl,{');
      source = replace(source, 'label:(0,s.jsx)(eB.gl,{', 'label:e.slug==="codex-forge"?"Codex Forge 插件设置":(0,s.jsx)(eB.gl,{');
      return replace(source, 'a4Ud(e,t,a){', `a4Ud(e,t,a){
        function __forgeSettingsTitle(slug,...args){return slug==="codex-forge"?${title}:(0,eI.G)(slug,...args);}
        function __forgeSettingsIcon(slug,...args){return (0,ej.y)(slug==="codex-forge"?"plugins-settings":slug,...args);}
        function __forgePreloadSettings(slug,...args){return slug==="codex-forge"?Promise.resolve():(0,eM.OU)(slug,...args);}
        function __forgeNativeSearchSections(slugs,billingUrl){return slugs.filter(slug=>slug!=="codex-forge"&&(slug!=="billing"||billingUrl==null));}
      `);
    default: return patchNov25Factory(source, id, extension);
  }
}
