'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {open,invalid}=require('./video-media.cjs');
const run=require('node:util').promisify(require('node:child_process').execFile);
const attachment=require('./video-attachment.cjs');
const prefix=/^\s*#视频(?:\s+|$)/u;
const mime={'.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.mkv':'video/x-matroska','.avi':'video/x-msvideo','.m4v':'video/mp4'};
function requested(body){
  const last=Array.isArray(body.input)&&body.input.at(-1);
  if(last?.role!=='user'||!Array.isArray(last.content))return false;
  const part=last.content.find(p=>p.type==='input_text');
  return typeof part?.text==='string'&&(prefix.test(part.text)||attachment.marker.test(part.text));
}
async function choose(mode,origin,signal){
  const exe=path.resolve(__dirname,'../../../CodexForge.exe');
  const {stdout}=await run(exe,['--choose-video',mode,origin],{signal,windowsHide:true,encoding:'utf8'});
  return stdout;
}
function fileHeaders(headers){
  const result={accept:'application/json'};
  for(const [key,value] of Object.entries(headers))if(/^(authorization|x-api-key|openai-organization|openai-project|chatgpt-account-id)$/i.test(key))result[key]=value;
  return result;
}
async function upload({base,headers,fetch,signal},file){
  const ext=path.extname(file).toLowerCase(),form=new FormData();
  form.append('purpose','user_data');
  form.append('file',await fs.openAsBlob(file,{type:mime[ext]}),'video'+ext);
  const result=await fetch(base+'/files',{method:'POST',headers:fileHeaders(headers),body:form,redirect:'error',signal});
  if(!result.ok){await result.body?.cancel();invalid('视频上传失败（HTTP '+result.status+'），当前来源须支持 Files API。');}
  const {id}=await result.json();
  if(typeof id!=='string'||!/^file[-_][a-zA-Z0-9_-]+$/.test(id))invalid('视频来源未返回有效文件 ID，请在来源端检查上传记录。');
  return id;
}
async function cleanup({base,fetch,headers},fileId){
  try{
    const result=await fetch(base+'/files/'+encodeURIComponent(fileId),{method:'DELETE',headers:fileHeaders(headers),signal:AbortSignal.timeout(15000),redirect:'error'});
    await result.body?.cancel();
    return result.ok||result.status===404;
  }catch{return false;}
}
function reject(status,message){
  const reason=typeof message==='string'&&/video_read|video tool|video input|input_video_reference/i.test(message)
    ?'当前来源拒绝了 video_read 视频请求，请使用支持该协议的来源。':'当前来源的视频请求失败，请检查模型、来源和视频格式。';
  invalid(reason+(status?'（HTTP '+status+'）':''));
}
// Codex has no wire variants for native video calls. Consume just the intermediate
// rounds here and give its normal SSE parser the final response.
async function round({base,query='',headers,fetch,signal},body){
  const reply=await fetch(base+'/responses'+query,{method:'POST',headers,body:JSON.stringify(body),signal,redirect:'error'});
  if(!reply.ok){
    const error=await reply.json().catch(()=>null);
    reject(reply.status,error?.error?.message);
  }
  const data=await reply.text();
  const events=[];
  for(const line of data.split(/\r?\n/)){
    if(!line.startsWith('data:'))continue;
    const payload=line.slice(5).trim();
    if(!payload||payload==='[DONE]')continue;
    const e=JSON.parse(payload);
    if(e.type==='response.failed'||e.type==='error')reject(null,e.response?.error?.message||e.message);
    events.push(e);
  }
  const end=events.find(e=>e.type==='response.completed'||e.type==='response.incomplete');
  if(!end)invalid('来源未返回完整的视频响应。');
  const output=end.response?.output?.length?end.response.output:events.filter(e=>e.type==='response.output_item.done').map(e=>e.item);
  return {data,events,output};
}
const videoCall=x=>x?.type==='video_metadata_call'||x?.type==='video_read_call';
async function exchange(options,reference){
  let media;
  const {body,signal,mode}=options,last=body.input.at(-1);
  const text=last.content.find(x=>x.type==='input_text');
  text.text=text.text.replace(attachment.marker,'').trim().replace(prefix,'')||'请概括视频的主要内容。';
  last.content.push(reference);
  body.store=false;
  body.include=Array.from(new Set([...(body.include||[]),'reasoning.encrypted_content']));
  body.tools=[...(body.tools||[]).filter(t=>t.type!=='video_read'),{type:'video_read',execution:mode}];
  const seen=new Set();
  for(;;){
    signal.throwIfAborted();
    const {events,data,output}=await round(options,body);
    const calls=output.filter(videoCall);
    if(!calls.length)return data;
    if(mode==='server'){
      if(calls.some(c=>c.execution==='client'))invalid('来源要求在本机解码，请切换到按需读取。');
      return events.filter(e=>!videoCall(e.item)&&!/^response\.video_/.test(e.type)).map(e=>{
        if(Array.isArray(e.response?.output))e.response.output=e.response.output.filter(x=>!videoCall(x));
        return 'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n';
      }).join('');
    }
    if(output.some(x=>x.type==='function_call'||x.type==='custom_tool_call'))invalid('来源同时请求视频和其他工具，请将视频任务单独发送。');
    body.input.push(...output);
    for(const c of calls){
      if(!c.call_id||seen.has(c.call_id)||c.video_id!==reference.video_id||c.execution==='server')invalid('视频调用引用无效或已处理，请重新选择文件。');
      seen.add(c.call_id);
      const result={type:c.type+'_output',call_id:c.call_id,execution:'client'};
      media??=await open(options.localFile,signal);
      if(c.type==='video_metadata_call')result.output=media.metadata;
      else {result.status='completed';result.output=await media.read(c);}
      body.input.push(result);
    }
  }
}
async function respond(options){
  const {body,mode,select=choose,base,signal,res,history,owner}=options;
  let fileId,data,problem;
  try{
    if(body.model!=='gpt-6.3-astra')invalid('原生视频理解需要选择 GPT-6.3 Astra。');
    const url=new URL(base);
    if(url.protocol!=='https:'&&!['127.0.0.1','localhost','[::1]'].includes(url.hostname))invalid('视频传输需要 HTTPS 或本机来源。');
    const text=body.input.at(-1).content.find(x=>x.type==='input_text').text;
    const token=attachment.marker.exec(text);
    if(token&&attachment.marker.test(text.replace(attachment.marker,'')))invalid('请每次发送一个视频。');
    const file=token?attachment.take(token[1]):await select(mode,url.origin,signal);
    if(token&&!file)invalid('视频已发送、已变化或已移除，请重新拖入视频。');
    if(!file)invalid('已取消选择视频。');
    if(!path.isAbsolute(file)||!mime[path.extname(file).toLowerCase()]||!(await fs.promises.stat(file)).isFile())invalid('请选择本机视频文件。');
    signal.throwIfAborted();
    const ref={type:'input_video_reference',execution:mode};
    if(mode==='server'){fileId=await upload(options,file);ref.file_id=fileId;}
    else {options.localFile=file;ref.video_id=crypto.randomUUID();}
    data=await exchange(options,ref);
  }catch(error){problem=error.video?error.message:'视频处理失败，请检查来源连接与本机解码器。';}
  finally{
    if(fileId&&!await cleanup(options,fileId)){
      const warning='远端视频清理失败，请到来源端删除文件 '+fileId+'。';
      if(problem)problem+=' '+warning;
      else data=data.replace(/^(data:\s*\{.+)$/gm,line=>{
        const e=JSON.parse(line.slice(5));
        if(e.type==='response.output_text.done')e.text+='\n\n'+warning;
        if(e.item?.type==='message'&&e.item.content?.length)e.item.content.at(-1).text+='\n\n'+warning;
        return 'data: '+JSON.stringify(e);
      });
    }
  }
  if(signal.aborted||res.destroyed)return;
  if(problem){
    res.writeHead(400,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:problem,type:'invalid_request_error'}}));return;
  }
  const observer=history.observe(owner,'text/event-stream');
  observer.push(Buffer.from(data));observer.end();
  res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-store'});
  res.end(data);
}
module.exports={requested,respond};
