'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {workerFixture}=require('./fixtures/remote-prediction-host.cjs');
const {validate}=require('../runtime/forge-manifest.cjs');
const {supportsApi}=require('../runtime/forge-versions.cjs');
async function fixture(t){
  const f=await workerFixture(t),id='test.web',directory=path.join(f.root,'plugins',id);
  fs.mkdirSync(directory,{recursive:true});
  const manifest={schemaVersion:1,apiVersion:7,id,name:'Web fixture',version:'1.0.0',compatibility:{forge:['>=0.9.0 <0.11.0']},permissions:['web.register','panels','backend.node','storage','events','settings','settings.write'],backend:{entry:'backend.cjs',scope:'global',methods:['echo','wait','private']},contributes:{panels:[{id:'main',title:'Main',entry:'panel.html'}],settings:{properties:{text:{type:'string',title:'Text',default:''}}},events:[{name:'plugin.test.web.updated'}],web:{panels:['main'],methods:['echo','wait'],events:['plugin.test.web.updated']}}};
  fs.writeFileSync(path.join(directory,'plugin.json'),JSON.stringify(manifest));
  fs.writeFileSync(path.join(directory,'panel.html'),'<html><head></head><body>'+'.'.repeat(350000)+'</body></html>');
  fs.writeFileSync(path.join(directory,'backend.cjs'),`exports.activate=forge=>{forge.handle('echo',async args=>{await forge.request('web.publish',{name:'plugin.test.web.updated',value:args});return {args,context:await forge.request('context.get')};});forge.handle('private',()=>42);forge.handle('wait',(_args,{signal})=>new Promise((resolve,reject)=>{signal.addEventListener('abort',()=>reject(Error('cancelled')),{once:true});}));};`);
  f.registry.reload();f.registry.recordReview(id);f.registry.setEnabled(id,true);await f.api.sync();
  const request=(action,args={},clientId='browser-A')=>f.rpc('remoteChat.plugins',{action,clientId,...args});
  const opened=await request('open',{pluginId:id,panelId:'main',threadId:'A'});
  return {...f,id,directory,manifest,request,opened,call:(method,args={})=>request('call',{handle:opened.handle,method,args})};
}
test('API7 real worker opens chunked immutable panel without exposing package paths',async t=>{
  const f=await fixture(t),list=await f.request('list');assert.equal(list.plugins[0].id,f.id);assert.equal(f.opened.bridge,'sdk');
  const chunks=[];let offset=0;
  while(offset<f.opened.resource.size){const p=await f.request('resource',{handle:f.opened.handle,offset});assert.ok(p.nextOffset-offset<=262144);assert.equal(p.offset,offset);chunks.push(Buffer.from(p.data,'base64'));offset=p.nextOffset;}
  const html=Buffer.concat(chunks);assert.equal(crypto.createHash('sha256').update(html).digest('hex'),f.opened.resource.sha256);assert.ok(html.toString().includes('CodexForge'));assert.ok(!JSON.stringify(f.opened).includes(f.root));
  await assert.rejects(f.request('resource',{handle:f.opened.handle,offset:0,path:'backend.cjs'}),{code:'INVALID_ARGUMENT'});
  await assert.rejects(f.request('resource',{handle:f.opened.handle},'browser-B'),{code:'STALE_CONTEXT'});
});
test('target identity, declared methods, event scoping and settings permissions survive real worker RPC',async t=>{
  const f=await fixture(t),result=await f.call('backend.call',{method:'echo',args:{hello:'world'}});
  assert.deepEqual(result.args,{hello:'world'});assert.equal(result.context.pluginId,f.id);assert.equal(result.context.threadId,'A');assert.equal(result.context.source,'web');
  assert.equal(f.opened.context.apiVersion,7);assert.equal(f.opened.context.hostApiVersion,f.registry.versions.apiVersion);
  assert.equal(f.opened.roomApprovals,undefined);
  await assert.rejects(f.request('approval.read',{handle:f.opened.handle,roomId:'room',approvalId:'pending'}),{code:'PERMISSION_DENIED'});
  const capabilities=await f.call('capabilities.get');assert.equal(capabilities.apiVersion,7);assert.equal(capabilities.hostApiVersion,f.registry.versions.apiVersion);assert.ok(capabilities.supportedApiVersions.includes(f.registry.versions.apiVersion));
  const event=f.service.queue.find(({event})=>event.method==='webPlugins/event')?.event;assert.equal(event.params.clientId,'browser-A');assert.equal(event.params.handle,f.opened.handle);assert.equal(event.params.event.name,'plugin.test.web.updated');
  await assert.rejects(f.call('backend.call',{method:'private'}),{code:'PERMISSION_DENIED'});
  await assert.rejects(f.call('remoteChat.request',{method:'turn/start'}),{code:'DESKTOP_ONLY'});
  await assert.rejects(f.call('credentials.describe'),{code:'DESKTOP_ONLY'});
  const current=await f.call('settings.snapshot');await f.call('settings.set',{value:{text:'saved'},expectedRevision:current.revision});assert.equal((await f.call('settings.get')).text,'saved');
});
test('SDK cancellation is scoped to the owning browser and panel, and leaves the panel open',async t=>{
  const f=await fixture(t),handle=f.opened.handle;
  const other=await f.request('open',{pluginId:f.id,panelId:'main',threadId:'A'});
  const waiting=f.request('call',{handle,requestId:12,method:'backend.call',args:{method:'wait'}});
  const cancelled=assert.rejects(waiting,{code:'CANCELLED'});
  const worker=f.api.backends.workers.get(f.id);
  for(let i=0;i<100&&!worker.calls.size;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(worker.calls.size,1);
  await assert.rejects(f.request('call',{handle,method:'rpc.cancel',args:{requestId:12}},'browser-B'),{code:'STALE_CONTEXT'});
  assert.deepEqual(await f.request('call',{handle:other.handle,method:'rpc.cancel',args:{requestId:12}}),{cancelled:false});
  assert.deepEqual(await f.call('rpc.cancel',{requestId:12}),{cancelled:true});await cancelled;
  assert.equal(worker.calls.size,0);assert.equal((await f.call('metadata.get')).id,f.id);
});
test('close and plugin disable revoke handles and pending real backend calls',async t=>{
  const f=await fixture(t),pending=f.call('backend.call',{method:'wait'});pending.catch(()=>{});
  await new Promise(r=>setTimeout(r,50));await f.request('close',{handle:f.opened.handle});await assert.rejects(pending);await assert.rejects(f.call('storage.get',{key:'a'}),{code:'STALE_CONTEXT'});
  const opened=await f.request('open',{pluginId:f.id,panelId:'main',threadId:null});f.registry.setEnabled(f.id,false);await f.api.sync();
  await assert.rejects(f.request('call',{handle:opened.handle,method:'metadata.get',args:{}}),{code:'STALE_CONTEXT'});
  assert.ok(f.service.queue.some(({event})=>event.method==='webPlugins/invalidated'&&event.params.handle===opened.handle));
});
test('package changes invalidate old frame before returning data',async t=>{
  const f=await fixture(t);fs.appendFileSync(path.join(f.directory,'panel.html'),'changed');f.registry.reload();await f.api.sync();await assert.rejects(f.call('storage.get',{key:'a'}),{code:'STALE_CONTEXT'});
});
test('web registration rejects undeclared panels, backend methods and events',async t=>{
  const f=await fixture(t);for(const web of [{panels:['missing']},{panels:['main'],methods:['missing']},{panels:['main'],events:['plugin.other.x']}])assert.throws(()=>validate({...f.manifest,contributes:{...f.manifest.contributes,web}},f.directory));
  assert.throws(()=>validate({...f.manifest,apiVersion:6},f.directory),/API 7/);
  assert.throws(()=>validate({...f.manifest,permissions:f.manifest.permissions.filter(p=>p!=='web.register')},f.directory),/web.register/);
});
test('API1–6 compatibility remains while API7 remote bridges require current trusted builtin worker',async t=>{
  for(let api=1;api<=7;api++)assert.equal(supportsApi(api,{apiVersion:7,forge:'0.9.0'}),true);
  const f=await fixture(t);await assert.rejects(f.api.dispatch('forge.web-chat','remoteChat.plugins',{action:'list',clientId:'x'}),{code:'PERMISSION_DENIED'});
  const clone=f.registry.get('forge.web-chat').manifest;clone.apiVersion=6;await assert.rejects(f.request('list'),{code:'CAPABILITY_UNAVAILABLE'});
});
test('builtin registrations validate, with the API8 Agent Room limited to its web allowlist',async()=>{
  const root=path.join(__dirname,'../plugins');let count=0;
  for(const id of fs.readdirSync(root)){const directory=path.join(root,id);if(!fs.existsSync(path.join(directory,'plugin.json')))continue;const m=validate(JSON.parse(fs.readFileSync(path.join(directory,'plugin.json'))),directory,{builtin:true});assert.ok(m.contributes.web.panels.length);if(id==='forge.agent-room'){assert.equal(m.apiVersion,8);assert.deepEqual(m.contributes.web.methods,['rooms','catalog','configure','read','events','post','control','addGoal']);assert.deepEqual(m.contributes.web.events,['plugin.forge.agent-room.changed']);}else assert.equal(m.apiVersion,7);if(['forge.devtools','forge.web-chat'].includes(id))assert.equal(m.contributes.sidebar,undefined);count++;}
  assert.equal(count,11);
});
test('background thread state and cross-thread message notifications are forwarded without selection filter',()=>{
  const {RemoteChat}=require('../runtime/remote-chat.cjs');const service=new RemoteChat();
  for(const method of ['thread/status/changed','turn/started','item/started','item/completed'])service.observe({method,params:{threadId:'background',item:{type:'userMessage',content:[{type:'text',text:'<codex_delegation>hello</codex_delegation>'}]}}});
  assert.equal(service.queue.length,4);assert.ok(service.queue.every(x=>x.event.params.threadId==='background'));service.dispose();
});
module.exports={fixture};
test('builtins serve their declared UI; canvas, todo and memory roundtrip through the trusted worker',async t=>{
  const f=await require('./fixtures/web-plugins-host.cjs').fixture(t),list=await f.request('list');assert.equal(list.plugins.length,11);
  const views={};
  for(const p of list.plugins){if(p.id==='forge.agent-room'){assert.equal(p.enabled,false);assert.equal(p.reviewed,false);assert.equal(p.panels[0].bridge,'sdk');continue;}const v=await f.open(p.id,p.panels[0].id,'A');views[p.id]=v;const bootstrap=await f.call(v.handle,'bootstrap');assert.equal(bootstrap.threadId,'A');assert.equal(v.bridge,'fastCanvas');assert.ok(v.resource.size>100000);await f.call(v.handle,'list');}
  const canvas=views['forge.canvas'],created=await f.call(canvas.handle,'create',{title:'Browser canvas',threadId:'A'});assert.equal((await f.call(canvas.handle,'read',{canvasId:created.id})).title,'Browser canvas');
  const reopened=await f.open('forge.canvas',canvas.panelId,'A');assert.equal((await f.call(reopened.handle,'bootstrap')).canvasId,created.id);const fresh=await f.open('forge.canvas',canvas.panelId,null);assert.equal((await f.call(fresh.handle,'bootstrap')).canvasId,null);
  const memory=views['forge.codex-memory'],note=await f.call(memory.handle,'memory',{method:'create',args:{name:'web-note',content:'created'}});const saved=await f.call(memory.handle,'memory',{method:'write',args:{id:note.id,expectedHash:note.hash,content:'edited'}});assert.equal((await f.call(memory.handle,'memory',{method:'read',args:{id:note.id}})).content,'edited');assert.ok(saved.hash);
  const todos=views['forge.todos'],todo=await f.call(todos.handle,'todo_read',{threadId:'personal'});assert.ok(todo.revision>=0);
  await assert.rejects(f.call(todos.handle,'todo_read',{threadId:'other'}),{code:'STALE_CONTEXT'});
  const collab=views['forge.collaboration'];await f.call(collab.handle,'collaboration',{method:'bootstrap',threadId:'A'});await assert.rejects(f.call(collab.handle,'collaboration',{method:'configure',args:{}}),{code:'METHOD_NOT_FOUND'});
  const dev=views['forge.devtools'];await assert.rejects(f.call(dev.handle,'devtools.eval',{code:'42'}),{code:'DESKTOP_ONLY'});
  const chat=await f.call(views['forge.web-chat'].handle,'bootstrap');assert.ok(!JSON.stringify(chat).includes('token'));
  for(const id of ['forge.fast','forge.browser','forge.prompt-prediction']){const snapshot=await f.call(views[id].handle,'forge',{method:'snapshot'});assert.equal(snapshot.context.threadId,'A');assert.equal(snapshot.plugins.length,1);assert.equal(snapshot.plugins[0].id,id);await f.call(views[id].handle,'forge',{method:'settings',args:{id}});}
});
test('API7 example serves the same SDK in desktop and web and stores only its own data',async t=>{
  const f=await require('./fixtures/web-plugins-host.cjs').fixture(t,{example:true});const v=await f.open('example.web-panel','main',null);
  assert.equal(v.bridge,'sdk');assert.equal((await f.call(v.handle,'backend.call',{method:'echo',args:{text:'example'}})).text,'example');
  assert.equal((await f.call(v.handle,'storage.get',{key:'text'})),'example');
  await assert.rejects(f.call(v.handle,'memory.request',{method:'catalog',args:{}}),{code:'CAPABILITY_UNAVAILABLE'});
});
test('the built-in web statistics panel can start a bank update without a chat',async t=>{
  const f=await require('./fixtures/web-plugins-host.cjs').fixture(t),list=await f.request('list');
  const {id,panels}=list.plugins.find(item=>item.id==='forge.information-stats');
  const {handle}=await f.open(id,panels[0].id);
  const stats=f.api.services.statistics,requests=[];
  stats.detectors.fetch=async url=>{requests.push(url);return new Response('',{status:503});};
  const before=await f.call(handle,'statistics',{method:'snapshot'});
  await f.call(handle,'statistics',{method:'updateBank',args:{url:'https://not-used.example'}});
  await stats.detectors.work;
  const after=await f.call(handle,'statistics',{method:'snapshot'});
  assert.equal(after.threadId,null);
  assert.equal(after.bank.builtAt,before.bank.builtAt);
  assert.equal(after.bank.update.status,'failed');
  assert.deepEqual(requests,['https://lm.ikale.io/data/bundle.json']);
  await assert.rejects(f.api.business(id,'statistics','updateBank',{},{}),{code:'METHOD_NOT_FOUND'});
});
