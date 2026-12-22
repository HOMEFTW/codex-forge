'use strict';
const path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {open,invalid}=require('./video-media.cjs');
const run=require('node:util').promisify(require('node:child_process').execFile);
const attachment=require('./video-attachment.cjs');
const prefix=/^\s*#视频(?:\s+|$)/u;
const mime={'.mp4':'video/mp4','.mov':'video/quicktime','.webm':'video/webm','.mkv':'video/x-matroska','.avi':'video/x-msvideo','.m4v':'video/mp4'};
// The web composer sends a separate Markdown link, with a URL-encoded local path.
const webFile=/^[ \t]*本机文件[：:][ \t]*\[((?:\\[\[\]\\]|[^\]\\\r\n])*)\]\((?:<([^<>\r\n]+)>|([^\s)]+))\)[ \t]*\r?$/gm;
function videoPath(file){
  return /^[a-z]:[\\/][^\x00-\x1f:*?"<>|]+$/i.test(file)&&Object.hasOwn(mime,path.win32.extname(file).toLowerCase());
}
// Both forms of file mention require desktop confirmation before access.
function intent(body){
  const last=Array.isArray(body.input)&&body.input.at(-1);
  if(last?.role!=='user'||!Array.isArray(last.content))return;
  const files=[],ids=[],content=[];
  let command=false;
  for(const part of last.content){
    if(part.type!=='input_text'||typeof part.text!=='string'){content.push(part);continue;}
    const wrapped=/^\s*# Files mentioned by the user:\r?\n([\s\S]*?)\r?\n## My request:\s*([\s\S]*)$/u.exec(part.text);
    const other=[];
    if(wrapped){
      for(const line of wrapped[1].split(/\r?\n/)){
        if(!line.startsWith('## '))continue;
        const file=/^## .+?: (.+)$/.exec(line)?.[1].trimEnd();
        if(file&&videoPath(file))files.push(file);
        else other.push(line);
      }
    }
    const question=(wrapped?.[2]??part.text).replace(webFile,(raw,label,quoted,plain)=>{
      let file;
      try{file=decodeURIComponent(quoted??plain);}catch{return raw;}
      if(!videoPath(file)||path.win32.basename(file)!==label.replace(/\\([\[\]\\])/g,'$1'))return raw;
      files.push(file);return '';
    }).replace(new RegExp(attachment.marker,'gu'),(_,id)=>{ids.push(id);return '';}).trim();
    if(prefix.test(question))command=true;
    const text=[...other,question.replace(prefix,'')].filter(Boolean).join('\n\n');
    if(text)content.push({...part,text});
  }
  if(!command&&!files.length&&!ids.length)return;
  if(!content.some(p=>p.type==='input_text'))content.unshift({type:'input_text',text:'请概括视频的主要内容。'});
  const nativeOnly=content.some(p=>p.type==='input_text'&&/video_read|原生.{0,12}(?:视频|读取|查看|观看)/i.test(p.text));
  return {content,nativeOnly,duplicate:files.length+ids.length>1,id:ids[0],file:files[0]};
}
function requested(body){return !!intent(body);}
async function confirmMention(file,mode,origin,signal){
  // The app-server host may run outside the Electron main process. Use the same Windows helper as #视频.
  const exe=path.resolve(__dirname,'../../../CodexForge.exe');
  const {stdout}=await run(exe,['--confirm-video',mode,origin,file],{signal,windowsHide:true,encoding:'utf8'});
  return stdout==='yes';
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
  const refused=(status===400||status===422||status===null)&&/unsupported|not supported|does not support|unknown tool|unrecognized|not available|不支持/i.test(message||'');
  throw Object.assign(Error(reason+(status?'（HTTP '+status+'）':'')),{
    video:true,unsupported:refused&&/\b(video_read|input_video_reference)\b/i.test(message),
    audioUnsupported:refused&&/\b(input_audio|audio_url)\b/i.test(message)
  });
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
    if(e.type==='response.failed'||e.type==='error'){
      if(events.some(x=>x.type.startsWith('response.output_')))invalid('来源已开始回复后中断，未自动重试。');
      reject(null,e.response?.error?.message||e.error?.message||e.message);
    }
    events.push(e);
  }
  const end=events.find(e=>e.type==='response.completed'||e.type==='response.incomplete');
  if(!end)invalid('来源未返回完整的视频响应。');
  const output=end.response?.output?.length?end.response.output:events.filter(e=>e.type==='response.output_item.done').map(e=>e.item);
  return {data,events,output};
}
const videoCall=x=>x?.type==='video_metadata_call'||x?.type==='video_read_call';
// Keep local file paths and internal tool calls out of the model's tool arguments and Codex history.
const compatName='forge_video_read';
const compatTool={
  type:'function',name:compatName,strict:true,
  description:'Read a time range of the attached video. Choose start/end in seconds, sample rate in frames per second and whether to include audio. Use more calls for other ranges. Only describe the parts you sampled.',
  parameters:{type:'object',properties:{start_seconds:{type:'number'},end_seconds:{type:'number'},fps:{type:'number'},audio:{type:'boolean'}},
    required:['start_seconds','end_seconds','fps','audio'],additionalProperties:false}
};
async function compatible(options){
  const {body,localFile,signal}=options;
  signal.throwIfAborted();
  const media=await open(localFile,signal);
  const {width,height,duration_seconds,has_audio}=media.metadata;
  const ratio=Math.min(1,1024/Math.max(width,height));
  const size={width:Math.max(1,Math.round(width*ratio)),height:Math.max(1,Math.round(height*ratio))};
  const originalCount=body.input.length;
  const last=body.input.at(-1);
  last.content.push({type:'input_text',text:'\n[Forge 视频附件] '+JSON.stringify(media.metadata)+'。请调用 forge_video_read 按需查看。'});
  body.tools=[...(body.tools||[]).filter(t=>t.name!==compatName&&t.type!=='video_read'),compatTool];
  const choice=body.tool_choice;
  body.tool_choice={type:'function',name:compatName};
  const seen=new Set();
  let audioRejected=false,framesRead=0,audioSent=false;
  for(;;){
    signal.throwIfAborted();
    let result;
    try{result=await round(options,body);}
    catch(error){
      if(!error.audioUnsupported||!audioSent||audioRejected)throw error;
      audioRejected=true;
      for(const item of body.input.slice(originalCount))if(item.role==='user'&&item.content?.some?.(x=>x.type==='input_audio'&&x.audio_url)){
        item.content=item.content.map(x=>x.type==='input_audio'&&x.audio_url?{type:'input_text',text:'该来源不接受音频输入，仅使用画面。'}:x);
      }
      continue;
    }
    const {output,data}=result;
    const calls=output.filter(x=>x.type==='function_call'&&x.name===compatName);
    if(!calls.length){
      if(!framesRead)invalid('来源未调用兼容视频工具，没有读取画面。');
      const note=audioRejected?'，来源不支持音频':audioSent?'，含音频':'';
      return caption(data,'兼容读取 · 本地解码 '+framesRead+' 帧'+note);
    }
    if(output.some(x=>x.type==='custom_tool_call'||x.type==='function_call'&&x.name!==compatName))invalid('请将视频分析和其他工具任务分开发送。');
    body.tool_choice=choice;
    body.input.push(...output);
    const parts=[];
    for(const call of calls){
      if(!call.call_id||seen.has(call.call_id))invalid('重复或无效的视频请求。');
      seen.add(call.call_id);
      let args;
      try{args=JSON.parse(call.arguments);}catch{invalid('视频工具参数无法解析。');}
      const {start_seconds,end_seconds,fps,audio}=args||{};
      if(![start_seconds,end_seconds,fps].every(Number.isFinite)||typeof audio!=='boolean')invalid('视频时间段、帧率或音频选项无效。');
      const end=Math.min(duration_seconds,end_seconds);
      const result=await media.read({start_seconds,end_seconds:end,frames:{fps,size},
        modalities:audio&&has_audio&&!audioRejected?['frames','audio']:['frames']});
      framesRead+=result.frames.length;
      body.input.push({type:'function_call_output',call_id:call.call_id,output:JSON.stringify({start_seconds,end_seconds:end,frames:result.frames.length,audio:!!result.audio})});
      for(const frame of result.frames){
        parts.push({type:'input_text',text:'视频 '+frame.timestamp_seconds.toFixed(3)+' s'},{type:'input_image',image_url:frame.image_url,detail:'auto'});
      }
      if(result.audio){
        parts.push({type:'input_text',text:'音频 '+start_seconds+'–'+end+' s'},{type:'input_audio',audio_url:result.audio.audio_url});
        audioSent=true;
      }
    }
    body.input.push({role:'user',content:parts});
  }
}
// Keep the streamed text and completed message identical, including when Codex restores a thread.
function caption(data,label){
  const prefix='【视频 · '+label+'】\n\n';
  let delta=false,done=false,itemDone=false;
  function mark(item){
    const text=item?.type==='message'&&item.content?.find(x=>x.type==='output_text');
    if(text)text.text=prefix+text.text;
    return !!text;
  }
  return data.replace(/^(data:[ \t]*)(\{.+\})[ \t]*$/gm,(line,lead,raw)=>{
    const e=JSON.parse(raw);
    if(!delta&&e.type==='response.output_text.delta'){e.delta=prefix+e.delta;delta=true;}
    if(!done&&e.type==='response.output_text.done'){e.text=prefix+e.text;done=true;}
    if(!itemDone&&e.type==='response.output_item.done')itemDone=mark(e.item);
    if(e.type==='response.completed'||e.type==='response.incomplete')e.response?.output?.some(mark);
    return lead+JSON.stringify(e);
  });
}
async function exchange(options,reference){
  let media,reads=0;
  const {body,signal,mode}=options;
  const last=body.input.at(-1);
  body.input=[...body.input.slice(0,-1),{...last,content:[...last.content,reference]}];
  body.store=false;
  body.include=Array.from(new Set([...(body.include||[]),'reasoning.encrypted_content']));
  body.tools=[...(body.tools||[]).filter(t=>t.type!=='video_read'),{type:'video_read',execution:mode}];
  const seen=new Set();
  for(;;){
    signal.throwIfAborted();
    const {events,data,output}=await round(options,body);
    const calls=output.filter(videoCall);
    if(!calls.length)return caption(data,mode==='server'?'原生协议 · 整段上传':reads?'原生协议 · 按需读取':'原生协议 · 模型未读取画面或音频');
    if(mode==='server'){
      if(calls.some(c=>c.execution==='client'))invalid('来源要求在本机解码，请切换到按需读取。');
      return caption(events.filter(e=>!videoCall(e.item)&&!/^response\.video_/.test(e.type)).map(e=>{
        if(Array.isArray(e.response?.output))e.response.output=e.response.output.filter(x=>!videoCall(x));
        return 'event: '+e.type+'\ndata: '+JSON.stringify(e)+'\n\n';
      }).join(''),'原生协议 · 整段上传');
    }
    if(output.some(x=>x.type==='function_call'||x.type==='custom_tool_call'))invalid('来源同时请求视频和其他工具，请将视频任务单独发送。');
    body.input.push(...output);
    for(const c of calls){
      if(!c.call_id||seen.has(c.call_id)||c.video_id!==reference.video_id||c.execution==='server')invalid('视频调用引用无效或已处理，请重新选择文件。');
      seen.add(c.call_id);
      const result={type:c.type+'_output',call_id:c.call_id,execution:'client'};
      media??=await open(options.localFile,signal);
      if(c.type==='video_metadata_call')result.output=media.metadata;
      else {result.status='completed';result.output=await media.read(c);reads++;}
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
    const request=intent(body);
    if(!request||request.duplicate)invalid('请每次发送一个视频。');
    const {id,file:mention}=request;
    if(mention&&!await (options.confirmMention||confirmMention)(mention,mode,url.origin,signal))invalid('已取消读取视频。');
    const file=id?attachment.take(id):mention||await select(mode,url.origin,signal);
    if(id&&!file)invalid('视频已发送、已变化或已移除，请重新拖入视频。');
    body.input.at(-1).content=request.content;
    if(!file)invalid('已取消选择视频。');
    if(!path.isAbsolute(file)||!mime[path.extname(file).toLowerCase()]||!(await fs.promises.stat(file)).isFile())invalid('请选择本机视频文件。');
    signal.throwIfAborted();
    const ref={type:'input_video_reference',execution:mode};
    if(mode==='server'){fileId=await upload(options,file);ref.file_id=fileId;}
    else ref.video_id=crypto.randomUUID();
    options.localFile=file;
    // Only retry an explicit capability rejection before the first native round completed.
    const nativeBody={...body};
    try{data=await exchange({...options,body:nativeBody},ref);}
    catch(error){
      if(request.nativeOnly||!error.unsupported||nativeBody.input.length!==body.input.length)throw error;
      body.store=false;
      body.include=nativeBody.include;
      try{data=await compatible(options);}
      catch(failure){
        if(signal.aborted)throw failure;
        invalid(error.message+' 兼容读取失败。'+(failure.video?failure.message:'请检查来源连接与本机解码器。'));
      }
    }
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
