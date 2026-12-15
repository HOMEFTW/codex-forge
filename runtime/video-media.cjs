'use strict';
const fs=require('node:fs'),path=require('node:path');
const run=require('node:util').promisify(require('node:child_process').execFile);
function invalid(message){throw Object.assign(Error(message),{video:true});}
async function binary(){
  const candidates=[process.env.CODEX_FORGE_FFMPEG,...(process.env.PATH||'').split(path.delimiter)
    .filter(p=>path.isAbsolute(p)).map(p=>path.join(p,process.platform==='win32'?'ffmpeg.exe':'ffmpeg'))];
  const executable=p=>p&&path.isAbsolute(p)&&fs.statSync(p,{throwIfNoEntry:false})?.isFile();
  const file=candidates.find(executable);
  if(file)return file;
  // An already-running launcher can have an older environment block than the user.
  if(process.platform==='win32'){
    const reg=path.join(process.env.SystemRoot||'C:\\Windows','System32','reg.exe');
    try{
      const {stdout}=await run(reg,['query','HKCU\\Environment','/v','CODEX_FORGE_FFMPEG'],{windowsHide:true});
      const user=stdout.match(/^\s*CODEX_FORGE_FFMPEG\s+REG_(?:EXPAND_)?SZ\s+(.+)$/im)?.[1].trim();
      if(executable(user))return user;
    }catch{ /* No per-user FFmpeg configured. */ }
  }
  invalid('按需读取需要 FFmpeg。请将 FFmpeg 加入 PATH 或设置 CODEX_FORGE_FFMPEG 为可执行文件的完整路径。');
}
async function open(file,signal){
  const program=await binary();
  // Only decode the selected local container. Never follow playlists, remote URLs or nested media files.
  const args=['-nostdin','-hide_banner','-protocol_whitelist','file','-format_whitelist','mov,matroska,webm,avi','-i',file];
  const exec=async output=>{const seek=output[0]==='-ss'?output.splice(0,2):[];return run(program,seek.concat(args,output),{windowsHide:true,encoding:'buffer',signal,maxBuffer:48*1024*1024});};
  let info;
  try{info=(await exec(['-frames:v','1','-an','-f','null','-'])).stderr.toString().split('Stream mapping:')[0];}
  catch{signal?.throwIfAborted();invalid('FFmpeg 无法读取这个视频，请选择可播放的本地 MP4、MOV、WebM、MKV 或 AVI。');}
  const time=info.match(/Duration: (\d+):(\d+):([\d.]+)/);
  const dims=info.match(/Video: [^\r\n]*?\b(\d{2,})x(\d{2,})\b/);
  if(!time||!dims)invalid('视频缺少时长或分辨率信息。');
  const duration=+time[1]*3600 + +time[2]*60 + +time[3];
  let width=+dims[1],height=+dims[2];
  if(/rotation of -?(90|270)\.0/.test(info))[width,height]=[height,width];
  const fps=Number(info.match(/([\d.]+) fps/)?.[1]);
  const metadata={duration_seconds:duration,width,height,has_audio:/Stream #.*Audio:/.test(info)};
  if(fps>0)metadata.source_fps=fps;
  async function read(call){
    const start=call.start_seconds??0,end=Math.min(call.end_seconds??duration,duration);
    if(!Number.isFinite(start)||!Number.isFinite(call.end_seconds??duration)||start<0||end<=start)invalid('视频工具请求了无效时间段。');
    const segment=['-ss',String(start),'-t',String(end-start)];
    const modalities=call.modalities??['frames','audio'],result={};
    if(modalities.includes('frames')){
      const {fps=1,crop,size}=call.frames||{};
      if(!Number.isFinite(fps)||fps<=0||Math.ceil((end-start)*fps)>1024)invalid('请求的帧数过多或帧率无效，请分段读取。');
      const filters=['fps='+fps+':start_time=0:round=near'];
      if(crop){
        const {x,y,width:w,height:h}=crop;
        if(![x,y,w,h].every(Number.isSafeInteger)||Math.min(x,y)<0||Math.min(w,h)<1||x+w>width||y+h>height)invalid('视频裁剪范围无效。');
        filters.push('crop='+[w,h,x,y].join(':')+':exact=1');
      }
      if(size){
        if(![size.width,size.height].every(x=>Number.isSafeInteger(x)&&x>0&&x<=8192)||size.width*size.height>16777216)invalid('视频缩放尺寸无效。');
        filters.push('scale='+size.width+':'+size.height);
      }
      const {stdout}=await exec([...segment,'-an','-vf',filters.join(','),'-c:v','mjpeg','-q:v','3','-f','image2pipe','pipe:1']);
      const frames=[];let pos=0;
      for(let n=0;start+n/fps<end;n++){
        const last=stdout.indexOf(Buffer.from([255,217]),pos);
        if(last<0)break;
        frames.push({timestamp_seconds:start+n/fps,image_url:'data:image/jpeg;base64,'+stdout.toString('base64',pos,last+2)});
        pos=last+2;
      }
      if(!frames.length)invalid('此时间段未解码出视频帧。');
      result.frames=frames;
    }
    if(modalities.includes('audio')&&metadata.has_audio){
      const {stdout}=await exec([...segment,'-vn','-ac','1','-ar','24000','-c:a','pcm_s16le','-f','wav','pipe:1']);
      const data=stdout.indexOf('data',12);
      if(data<0||stdout.length<=data+8)invalid('视频音轨解码失败。');
      stdout.writeUInt32LE(stdout.length-8,4);stdout.writeUInt32LE(stdout.length-data-8,data+4);
      result.audio={start_seconds:start,audio_url:'data:audio/wav;base64,'+stdout.toString('base64')};
    }
    return Object.keys(result).length?result:'No audio track available.';
  }
  return {metadata,read};
}
module.exports={open,invalid,binary};
