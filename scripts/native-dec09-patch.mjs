import assert from 'node:assert/strict';
import fs from 'node:fs';
import {patchDec08Factory} from './native-dec08-patch.mjs';
import {rewriteExtension} from './native-tabs-patch.mjs';

const title='Codex Forge \u63d2\u4ef6\u8bbe\u7f6e';
const message='{id:"codexForge.settings",defaultMessage:'+JSON.stringify(title)+'}';
function replace(source,from,to,count=1){assert.equal(source.split(from).length,count+1,'Dec09 native anchor changed: '+from);return source.replaceAll(from,()=>to);}

export function patchDec09Factory(source,id,extension,{settingsTitle='eD'}={}){
  switch(id){
    case 'EpL9': {
      const symbols={registryMap:'s',register:'t.v',controller:'n("ZU27").It',routeUnavailable:'n("tSEg").Rj',fullWidth:'n("QcW8").kF',
        react:'n("AApV")',openPanel:'n("XXJV").yI',layout:'((scope,target,options)=>n("WwnD").xO(scope,target.tab,options))',
        routeScope:'(0,n("fo2r").gh)(n("tSEg").GD)',fullWidthRead:'(0,n("fo2r").Ul)(n("QcW8").kF)'};
      assert(source.startsWith('EpL9:(function(e,t,n){')&&source.endsWith('})')&&source.includes('let s=new Map;function o(e){return s.get(e)}')&&source.includes('v:function(e,t,n){'));
      return source.slice(0,-2)+'\n/* FAST_NATIVE_WORKSPACE_TABS */\n'+rewriteExtension(extension,symbols)
        +'\nn.d(t,{__forgeRememberScope:()=>fastWorkspaceRememberScope});fastWorkspaceRegisterTabs();\n})';
    }
    case 'OHD8k':
      source=replace(source,'OHD8k:(function(e,t,n){','OHD8k:(function(e,t,n){const __forgeNativeRequire=n;');
      return replace(source,'e3=(0,o.gh)(d.GD),e4=(0,T.dz)()','e3=(0,o.gh)(d.GD),e4=(__forgeNativeRequire("EpL9").__forgeRememberScope(e3),(0,T.dz)())');
    case 'QIlL':
      source=replace(source,'nv=nm.flatMap(eu);','nv=[...nm.flatMap(eu),{slug:"codex-forge"}];');
      return replace(source,'let nx=nm.find(eI);','let nx=nm.find(eI)||(eH==="codex-forge"?{section:{slug:"codex-forge"},visible:true,pending:false,error:false}:void 0);');
    case 'E0CP':
      // Forge has a searchable section title but no native settings detail provider.
      source=replace(source,'sections:eN.filter(t=>"billing"!==t||null==e)','sections:eN.filter(t=>"codex-forge"!==t&&("billing"!==t||null==e))');
      source=replace(source,'slugs:["plugins-settings","file-type-handlers"','slugs:["plugins-settings","codex-forge","file-type-handlers"');
      source=replace(source,settingsTitle+'=e=>{if("codex-micro"',settingsTitle+'=e=>{if(e==="codex-forge")return '+JSON.stringify(title)+';if("codex-micro"');
      source=replace(source,'(0,eL.y)(e.slug,ee)','(0,eL.y)(e.slug==="codex-forge"?"plugins-settings":e.slug,ee)');
      source=replace(source,'(0,eL.y)("section"===e.kind?e.panelSlug:e.sectionSlug,y)','(0,eL.y)(e.panelSlug==="codex-forge"?"plugins-settings":"section"===e.kind?e.panelSlug:e.sectionSlug,y)');
      source=replace(source,'(0,eT.OU)(', '__forgePreloadSettings(',3);
      return replace(source,'E0CP(e,t,a){','E0CP(e,t,a){function __forgePreloadSettings(slug){return slug==="codex-forge"?Promise.resolve():(0,eT.OU)(slug)}');
    case 'US4D':
      return replace(source,'shouldRedirectToVisibleSettingsSection:u,shouldRenderRouteContent:h}=l;if(u){','shouldRedirectToVisibleSettingsSection:u,shouldRenderRouteContent:h}=l;if(o==="codex-forge")return(0,i.jsx)("div",{"data-forge-settings-mount":"true","data-forge-settings-plugin":new URLSearchParams(s.search).get("plugin")||"",style:{width:"100%",height:"100%",minHeight:500,display:"flex"}});if(u){');
    case 'UTF2':
      source=replace(source,'let t=(0,w.G)(e.slug),','let t=e.slug==="codex-forge"?'+message+':(0,w.G)(e.slug),');
      return replace(source,'i=(0,_.y)(e.slug,M),','i=(0,_.y)(e.slug==="codex-forge"?"plugins-settings":e.slug,M),');
    case 'HHvo': {
      source=replace(source,'M?.get("enable_i18n",!1)','!0');
      const extra=JSON.parse(fs.readFileSync(new URL('../runtime/zh-cn-extra.json',import.meta.url),'utf8'));
      return replace(source,'let t=await (0,g.d5)(q);','let t=await (0,g.d5)(q);if(q.locale==="zh-CN")t={...t,...'+JSON.stringify(extra)+'};');
    }
    case 'ipV4':
      for(const dependency of ['niyd','fo2r','eWgO','Biv6','h6fL','B81s'])assert(source.includes('("'+dependency+'")'),'Dec09 Fast dependency changed: '+dependency);
      return `ipV4(e,t,n){
        var cache=n("niyd"),signals=n("fo2r"),access=n("eWgO"),host=n("Biv6"),auth=n("h6fL"),query=n("B81s");
        function useAccess(options){
          let memo=(0,cache.c)(8),defaultHost=(0,signals.Ul)(host.Dc),hostId=options?.hostId??defaultHost,account=(0,auth.tn)(hostId);
          let enabled=globalThis.__codexForgeStartup?.fastEnabled===true,method=account?.authMethod??(enabled&&account?.requiresAuth===false?"apikey":null);
          let native=method==="chatgpt"||method==="personalAccessToken"||method==="amazonBedrock",api=enabled&&method==="apikey";
          let args=memo[0]===hostId&&memo[1]===method?memo[2]:(memo[0]=hostId,memo[1]=method,memo[2]={authMethod:method,hostId});
          let {data,isPending}=(0,signals._U)(query.b9,args),loading=!!account?.isLoading||(native||api)&&isPending;
          return memo[3]===data&&memo[4]===loading&&memo[5]===method&&memo[6]===enabled?memo[7]:(memo[3]=data,memo[4]=loading,memo[5]=method,memo[6]=enabled,memo[7]={serviceTierAccess:loading?null:native&&data!=null?(0,access.W6)(data):api?(0,access.W6)(data??{}):null,isLoading:loading});
        }
        n.d(t,{U:()=>useAccess});
      }`;
    default:return patchDec08Factory(source,id,extension);
  }
}
