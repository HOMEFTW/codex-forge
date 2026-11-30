'use strict';
const fs=require('node:fs'),path=require('node:path');
const {workerFixture}=require('./remote-prediction-host.cjs');
async function fixture(t,{example=false}={}){
  const f=await workerFixture(t),source=path.join(__dirname,'../../plugins');
  for(const id of fs.readdirSync(source))if(id!=='forge.web-chat')fs.cpSync(path.join(source,id),path.join(f.root,'bundled',id),{recursive:true});
  const web=JSON.parse(fs.readFileSync(path.join(source,'forge.web-chat/plugin.json')));web.backend={entry:'backend.cjs',scope:'global',methods:['rpc']};
  fs.copyFileSync(path.join(source,'forge.web-chat/panel.html'),path.join(f.root,'bundled/forge.web-chat/panel.html'));
  fs.writeFileSync(path.join(f.root,'bundled/forge.web-chat/plugin.json'),JSON.stringify(web));
  const codexHome=path.join(f.root,'isolated-codex');fs.mkdirSync(codexHome);
  Object.assign(f.api.services,{
    canvas:new(require('../../runtime/store.cjs').CanvasStore)(path.join(f.root,'canvas')),
    todos:new(require('../../runtime/todos.cjs').TodoStore)(f.root),
    memory:new(require('../../runtime/codex-memory.cjs').CodexMemory)({root:path.join(f.root,'memory'),codexHome}),
    statistics:new(require('../../runtime/information-stats.cjs').InformationStats)({root:path.join(f.root,'stats'),codexHome,nerfedHome:path.join(f.root,'no-fingerprints')}),
    collaboration:new(require('../../runtime/collaboration.cjs').CollaborationService)({root:path.join(f.root,'collaboration')})
  });
  f.api.web.assetsRoot=path.join(__dirname,'../../dist/fast-extension/ui');
  if(example)fs.cpSync(path.join(__dirname,'../../examples/web-panel'),path.join(f.root,'plugins/example.web-panel'),{recursive:true});
  f.registry.reload();f.registry.recordReview('forge.web-chat');f.registry.setEnabled('forge.web-chat',true);await f.api.sync();
  if(example){f.registry.recordReview('example.web-panel');f.registry.setEnabled('example.web-panel',true);await f.api.sync();}
  t.after(()=>f.api.services.statistics.stop());
  const request=(action,args={},clientId='browser-A')=>f.rpc('remoteChat.plugins',{action,clientId,...args});
  return {...f,request,open:(pluginId,panelId,threadId=null,clientId='browser-A')=>request('open',{pluginId,panelId,threadId},clientId),call:(handle,method,args={},clientId='browser-A')=>request('call',{handle,method,args},clientId)};
}
module.exports={fixture};
