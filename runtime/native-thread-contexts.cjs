'use strict';
// Dec08 desktop host requests can start threads without renderer MCP IPC.
// Bind at the shared native preparation/response boundary before releasing them.
function attach(connection,contexts){
  if(connection.options.hostId!=='local')return;
  contexts??=new(require('./context.cjs').ThreadContexts)(process.env.CODEX_FAST_CANVAS_DIR||require('./store.cjs').defaultRoot());
  const original=connection.options.prepareDesktopRequest,deliver=connection.deliverResponse,pending=new Map();
  const finish=(response,record)=>{
    pending.delete(response.id);
    if(contexts.pending.get(response.id)!==record.token)return;
    try{contexts.response({type:'mcp-response',message:response});}
    catch(error){console.warn('[Forge context] Native thread binding failed:',error.code||error.name);}
  };
  connection.options.prepareDesktopRequest=async function(message,prewarm){
    const check=connection.captureRequestLifetime();
    const prepared=await original?.call(this,message,prewarm)??message;
    if(!['thread/start','thread/resume','thread/fork'].includes(prepared.method)||contexts.pending.has(prepared.id)||prepared.params?.config?.['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'])return prepared;
    check();
    const request={...prepared,params:{...prepared.params}};
    contexts.prepare({type:'mcp-request',hostId:'local',request});
    pending.set(request.id,{token:contexts.pending.get(request.id),check});
    return request;
  };
  connection.deliverResponse=function(response,...rest){
    const record=pending.get(response.id);
    if(record){
      let current=true;try{record.check();}catch{current=false;}
      finish(current?response:{id:response.id,error:{message:'Native request source retired'}},record);
    }
    return deliver.call(this,response,...rest);
  };
  const clear=()=>{for(const[id,record]of pending)finish({id,error:{message:'Native connection changed'}},record);};
  connection.registerInternalConnectionStateHandler?.(clear);
  connection.registerInternalAuthenticatedPrincipalChangeHandler?.(clear);
}
module.exports={attach};
