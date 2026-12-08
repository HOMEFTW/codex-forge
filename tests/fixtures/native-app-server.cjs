'use strict';
const {spawn}=require('node:child_process');
const readline=require('node:readline');
const {createNativeConnection}=require('./remote-chat-host.cjs');

// Real engine, with the caller supplying the isolated home and local model fixture.
async function startNativeAppServer({executable,cwd,home=cwd,clientName}){
  const child=spawn(executable,['app-server','--listen','stdio://'],{cwd,env:{...process.env,CODEX_HOME:home},windowsHide:true,stdio:['pipe','pipe','pipe']});
  const waiting=new Map(),notifications=[];
  let nextId=0,stderr='';
  child.stderr.on('data',chunk=>{stderr+=chunk;});
  const fail=error=>{for(const entry of waiting.values()){clearTimeout(entry.timer);entry.reject(error);}waiting.clear();};
  child.on('error',fail);
  const closed=new Promise(resolve=>child.once('close',()=>{fail(Error('Native app-server closed'));resolve();}));
  const request=(method,params)=>new Promise((resolve,reject)=>{
    const id=++nextId,timer=setTimeout(()=>{waiting.delete(id);reject(Error(method+' timeout '+stderr.slice(-1000)));},20000);
    waiting.set(id,{resolve,reject,timer});
    child.stdin.write(JSON.stringify({id,method,params})+'\n');
  });
  const native=createNativeConnection({request});
  readline.createInterface({input:child.stdout}).on('line',line=>{
    const value=JSON.parse(line),entry=waiting.get(value.id);
    if(entry){
      clearTimeout(entry.timer);waiting.delete(value.id);
      if(value.error)entry.reject(Object.assign(Error(value.error.message),{code:value.error.code}));
      else entry.resolve(value.result);
    }else if(value.method){notifications.push(value);native.notify(value.method,value.params);}
  });
  const close=async()=>{
    if(child.pid&&child.exitCode===null&&child.signalCode===null){
      const timer=setTimeout(()=>child.kill(),5000);
      child.stdin.end();
      await closed;clearTimeout(timer);
    }
  };
  try{
    await request('initialize',{clientInfo:{name:clientName,version:'1'},capabilities:{experimentalApi:true}});
    child.stdin.write(JSON.stringify({method:'initialized'})+'\n');
    return {request,native,notifications,close,stderr:()=>stderr};
  }catch(error){await close();throw error;}
}
module.exports={startNativeAppServer};
