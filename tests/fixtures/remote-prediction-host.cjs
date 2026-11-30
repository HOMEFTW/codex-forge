'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {PromptPredictionHost}=require('../../runtime/prompt-prediction-host.cjs');
const {RemoteChat}=require('../../runtime/remote-chat.cjs');
const {ForgeRegistry}=require('../../runtime/forge-registry.cjs');
const {ForgeAPI5}=require('../../runtime/forge-api5.cjs');
const forgeConfig=require('../../forge.config.json');
const {createNativeConnection}=require('./remote-chat-host.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function until(check){for(let n=0;n<150;n++){if(check())return;await new Promise(resolve=>setTimeout(resolve,10));}assert.fail('Timed out waiting for fixture');}
function fixture(t) {
  const samples=[],outputs=[],states=new Map(),desktopEvents=[];
  const settings={enabled:true,prompt:'Prefer a concise follow-up.',maxChars:320,timeoutSeconds:5},nativeStatus={paused:false};
  let host;
  const native=createNativeConnection({request:async(method,params)=>{
    if(method==='config/read')return {config:{model:'gpt-6.2-astra'}};
    if(method==='thread/read')return {thread:{id:params.threadId,cwd:null}};
    assert.equal(method,'thread/resume');
    return {thread:{id:params.threadId},model:'gpt-6.2-astra',modelProvider:'local-fixture',serviceTier:'priority',
      initialTurnsPage:{data:[{id:host.latest.get(params.threadId)?.turnId,status:'completed',items:[{type:'userMessage',content:[{type:'text',text:'Check it'}]},{type:'agentMessage',phase:'final_answer',text:'Checked'}]}]}};
  }});
  const service=new RemoteChat();service.bind(native.connection);
  host=new PromptPredictionHost({states,settings:()=>settings,nativeStatus:()=>nativeStatus,available:()=>service.connected(),
    call:(_state,method,params,options)=>service.call(method,params,options),
    sample:args=>new Promise((resolve,reject)=>{samples.push({...args,resolve});args.signal.addEventListener('abort',()=>reject(args.signal.reason),{once:true});}),
    recordOutput:value=>{outputs.push(value);return '/private/prediction-output.json';},notify:(_state,value)=>desktopEvents.push(value),statusChanged:()=>service.predictions.statusChanged()});
  service.setPredictionHost(host);native.connection.registerInternalNotificationHandler(({method,params})=>host.observeNotification(method,params));
  const desktop={threadId:'A',win:{id:1,isDestroyed:()=>false}};states.set(1,desktop);
  t.after(()=>{service.dispose();host.stop();});
  const send=args=>service.dispatch('remoteChat.prediction',args);
  const context=(clientId,threadId='A')=>send({action:'context',clientId,threadId});
  const status=clientId=>send({action:'status',clientId});
  const action=(value,action='ready')=>({clientId:value.clientId,action,threadId:value.threadId,ticket:value.ticket,generation:value.generation,...(['ready','accept'].includes(action)?{expectedText:''}:{})});
  const observe=(turnId,method='turn/completed',threadId='A')=>native.notify(method,{threadId,turn:{id:turnId,status:method==='turn/completed'?'completed':'inProgress'}});
  return {host,service,native,samples,outputs,states,desktop,settings,nativeStatus,send,context,status,action,observe};
}
async function workerFixture(t,{id='forge.web-chat',builtin=true,permissions=[]}={}) {
  const f=fixture(t),root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-remote-prediction-'));
  const directory=path.join(root,builtin?'bundled':'plugins',id);fs.mkdirSync(directory,{recursive:true});
  fs.writeFileSync(path.join(directory,'plugin.json'),JSON.stringify({schemaVersion:1,apiVersion:7,id,name:'Prediction fixture',version:'1.0.0',compatibility:{forge:['>=0.9.0 <0.10.0']},permissions:['backend.node','remote.control',...permissions],backend:{entry:'backend.cjs',scope:'global',methods:['rpc']}}));
  fs.writeFileSync(path.join(directory,'backend.cjs'),"exports.activate=forge=>forge.handle('rpc',args=>forge.request(args.method,args.args));");
  const registry=new ForgeRegistry({root,bundledRoot:path.join(root,'bundled'),versions:{forge:forgeConfig.version,apiVersion:forgeConfig.apiVersion,codex:forgeConfig.codexVersion}});
  const api=new ForgeAPI5({registry,services:{remoteChat:f.service},nodePath:process.execPath});
  t.after(async()=>{await api.dispose();fs.rmSync(root,{recursive:true,force:true});});
  registry.recordReview(id);registry.setEnabled(id,true);await api.sync();
  const rpc=(method,args,options)=>api.backends.call(id,'rpc',{method,args},{threadId:null,cwd:null},options);
  const send=(args,options)=>rpc('remoteChat.prediction',args,options);
  return {...f,api,registry,id,root,rpc,send,context:(clientId,threadId='A')=>send({action:'context',clientId,threadId}),status:clientId=>send({action:'status',clientId})};
}

module.exports={fixture,workerFixture,until,tick};
