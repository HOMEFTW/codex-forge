'use strict';
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { ForgeError } = require('./forge-errors.cjs');

class ForgeAppServer {
  constructor({executable,cwd,env,spawnImpl=spawn,onEvent,onRequest,onClose,flags=[],sampling=false}) {
    this.onEvent=onEvent; this.onRequest=onRequest; this.onClose=onClose;
    this.pending=new Map(); this.sequence=0;
    try { this.child=spawnImpl(executable,['app-server','--listen','stdio://',...(sampling?['-c','notify=[]','-c','features.hooks=false']:[]),...(env.CODEX_FORGE_MODEL_CATALOG?['-c','model_catalog_json='+JSON.stringify(env.CODEX_FORGE_MODEL_CATALOG)]:[]),...flags],{cwd,env:{...env},shell:false,windowsHide:true,stdio:['pipe','pipe','pipe']}); }
    catch { throw new ForgeError('CAPABILITY_UNAVAILABLE','原生服务无法启动'); }
    const child=this.child;
    this.exited=new Promise(resolve=>child.once('close',resolve));
    const exited=()=>this.close(new ForgeError('BACKEND_EXITED','原生服务连接已关闭'));
    child.on('error',()=>this.close(new ForgeError('CAPABILITY_UNAVAILABLE','原生服务无法启动')));
    child.on('exit',exited); child.stdin.on('error',exited); child.stdout.on('error',exited); child.stderr.resume();
    this.lines=readline.createInterface({input:child.stdout});
    this.lines.on('line',line=>this.receive(line));
  }
  receive(line) {
    if(this.error)return;
    if(line.length>4*1024*1024){this.close(new ForgeError('RESOURCE_EXHAUSTED','原生协议消息过长'));return;}
    let frame;try{frame=JSON.parse(line);}catch{return;}
    if(!frame||typeof frame!=='object')return;
    if(frame.id!=null&&typeof frame.method==='string'){
      Promise.resolve().then(()=>this.onRequest?.(frame)).catch(()=>this.close(new ForgeError('PERMISSION_DENIED','原生服务请求无法安全处理')));
    }else if(typeof frame.method==='string'){
      try{this.onEvent?.(frame);}catch{this.close(new ForgeError('BACKEND_PROTOCOL','原生服务事件无效'));}
    }
    else{
      const pending=this.pending.get(frame.id);if(!pending)return;
      if(frame.error)pending.finish(new ForgeError('MODEL_ERROR','原生服务拒绝了 '+pending.method));
      else pending.finish(null,frame.result);
    }
  }
  write(frame){if(this.error)throw this.error;this.child.stdin.write(JSON.stringify(frame)+'\n');}
  call(method,params,{signal,timeoutMs=15000}={}){
    if(this.error)return Promise.reject(this.error);
    if(signal?.aborted)return Promise.reject(signal.reason);
    return new Promise((resolve,reject)=>{
      const id=++this.sequence,abort=()=>finish(signal.reason);
      const finish=(error,result)=>{clearTimeout(timer);signal?.removeEventListener('abort',abort);this.pending.delete(id);error?reject(error):resolve(result);};
      const timer=setTimeout(()=>finish(new ForgeError('TIMEOUT','原生协议调用超时：'+method)),timeoutMs);
      this.pending.set(id,{method,finish});signal?.addEventListener('abort',abort,{once:true});
      try{this.write({id,method,params});}catch(error){finish(error);}
    });
  }
  async initialize(signal,{humanApproval=false}={}){
    await this.call('initialize',{clientInfo:{name:'codex_forge',version:'0.10.13'},capabilities:{experimentalApi:true,...(humanApproval?{requiredHumanApproval:true}:{})}},{signal});
    this.write({method:'initialized'});
  }
  reply(id,result){this.write({id,result});}
  reject(id){this.write({id,error:{code:-32601,message:'Server request unavailable in Forge'}});}
  close(error=new ForgeError('CANCELLED','原生服务已关闭'),{graceful=false}={}){
    if(this.error)return this.exited;
    this.error=error;
    for(const pending of this.pending.values())pending.finish(error);
    this.lines.close();
    const kill=()=>{this.child.stdin.destroy();this.child.stdout.destroy();this.child.stderr.destroy();this.child.kill();};
    if(graceful){const timer=setTimeout(kill,1500);this.exited.then(()=>clearTimeout(timer));this.child.stdin.end();}
    else kill();
    this.onClose?.(error);
    return this.exited;
  }
}
module.exports={ForgeAppServer};
