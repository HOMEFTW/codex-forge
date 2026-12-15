'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const marker=/【视频 [^【】\r\n]+ · ([a-f0-9]{24})】/u;
function directory(){
  return path.join(process.env.CODEX_FORGE_HOME||path.join(process.env.CODEX_HOME||path.join(require('node:os').homedir(),'.codex'),'forge'),'video-drafts');
}
// Only trusted desktop drop/paste events can issue a ticket. The model never supplies a path.
function stage(file,dir=directory()){
  if(typeof file!=='string'||!path.isAbsolute(file)||file.startsWith('\\\\')||!/\.(mp4|mov|m4v|mkv|webm|avi)$/i.test(file))throw Error('请选择本机视频文件。');
  const stat=fs.statSync(file);
  if(!stat.isFile())throw Error('视频文件不可用。');
  const id=crypto.randomBytes(12).toString('hex');
  fs.mkdirSync(dir,{recursive:true});
  fs.writeFileSync(path.join(dir,id),JSON.stringify({file,mtimeMs:stat.mtimeMs,size:stat.size}),{flag:'wx',mode:0o600});
  return '【视频 '+path.basename(file).replace(/[【】\r\n]/g,'_')+' · '+id+'】';
}
function take(id,dir=directory()){
  if(!/^[a-f0-9]{24}$/.test(id))return null;
  try{
    const ticket=path.join(dir,id);
    const record=JSON.parse(fs.readFileSync(ticket,'utf8'));
    fs.unlinkSync(ticket);
    const stat=fs.statSync(record.file);
    return stat.mtimeMs===record.mtimeMs&&stat.size===record.size?record.file:null;
  }catch{return null;}
}
module.exports={stage,take,marker};
