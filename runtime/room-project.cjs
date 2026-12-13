'use strict';
const fs=require('node:fs'),path=require('node:path');
const {execFile}=require('node:child_process');
const {promisify}=require('node:util');
const run=promisify(execFile);
const {need}=require('./forge-api8-values.cjs');
const {validateValue}=require('./forge-backend-values.cjs');

const file={type:'string',description:'Path relative to the room project. Use . for its root.'};
const tool=(name,description,properties)=>({type:'function',name,description,deferLoading:false,
  inputSchema:{type:'object',properties,required:Object.keys(properties),additionalProperties:false}});
const tools=[
  tool('project_list','List files and directories at a project path.',{path:file}),
  tool('project_search','Find literal source text recursively with ripgrep. Returns file names and line numbers. Narrow the path for large projects.',{path:file,query:{type:'string'}}),
  tool('project_read','Read numbered lines of a text file. Start at line 1. Up to 300 lines.',{path:file,start:{type:'integer'},count:{type:'integer'}}),
  tool('project_diff','Read tracked changes against HEAD in a project Git repository. Use a directory containing .git.',{path:file}),
];
const excluded=['.git','.ssh','.aws','.gnupg','.env','.env.*','*.pem','*.key','*.pfx','*.p12','*.local.json','auth.json','credentials.json','id_ed25519','id_rsa'];
const hidden=name=>excluded.some(pattern=>path.matchesGlob(name.toLowerCase(),pattern));
const shortened=value=>value.length>16000?value.slice(0,16000)+'\n[输出已截断，请缩小范围]':value;
function resolveIn(root,relative){
  need(typeof relative==='string'&&relative.length<=4096&&!path.isAbsolute(relative)&&!relative.includes(':')&&!relative.includes('\0'),'请使用房间内相对路径');
  let current=root;
  for(const part of relative.split(/[\\/]/)){
    if(!part||part==='.')continue;
    need(part!=='..'&&!/[. ]$/.test(part)&&!hidden(part),'路径超出可读范围');
    current=path.join(current,part);
    need(!fs.lstatSync(current).isSymbolicLink(),'禁止跟随符号链接或目录联接');
  }
  const real=fs.realpathSync.native(current),rel=path.relative(root,real);
  need(!path.isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+path.sep)&&!rel.split(path.sep).some(hidden),'路径超出可读范围');
  return real;
}

function projectReader({root,check},executable,signal){
  need(typeof root==='string'&&path.isAbsolute(root)&&fs.statSync(root).isDirectory(),'房间工作目录不可用');
  const base=fs.realpathSync.native(root);
  const rg=path.join(path.dirname(executable),process.platform==='win32'?'rg.exe':'rg');
  async function read(name,args){
    check();signal.throwIfAborted();
    const definition=tools.find(t=>t.name===name);
    need(definition,'未知的只读操作');
    validateValue(definition.inputSchema,args,'project');
    const target=resolveIn(base,args.path),info=await fs.promises.stat(target);
    if(name==='project_read'){
      need(info.isFile()&&info.size<=4*1024*1024,'仅支持不超过 4 MiB 的源码文本文件');
      need(args.start>=1&&args.count>=1&&args.count<=300,'行号从 1 开始，每次最多 300 行');
      const data=await fs.promises.readFile(target,{encoding:'utf8',signal});
      need(!data.includes('\0'),'请指定文本文件');
      return data.split(/\r?\n/).slice(args.start-1,args.start-1+args.count).map((line,i)=>(args.start+i)+': '+line).join('\n');
    }
    if(name==='project_list'){
      need(info.isDirectory(),'请指定目录');
      return (await fs.promises.readdir(target,{withFileTypes:true})).filter(e=>!hidden(e.name)&&(e.isFile()||e.isDirectory())).map(e=>e.name+(e.isDirectory()?'/':'')).join('\n');
    }
    const opts={cwd:base,signal,windowsHide:true,timeout:12000,maxBuffer:3*1024*1024};
    if(name==='project_search'){
      need(args.query.trim()&&args.query.length<=300&&(info.isDirectory()||info.isFile()),'请输入有效查询');
      const flags=excluded.flatMap(p=>['--iglob','!'+p]);
      try{
        const result=await run(rg,['--no-config','--no-follow','--color=never','--fixed-strings','--line-number','--with-filename','--max-count=40','--max-columns=350','--max-columns-preview','--max-filesize=4M',...flags,'--',args.query,path.relative(base,target)||'.'],opts);
        return result.stdout;
      }catch(error){if(error.code===1)return '没有匹配项';throw error;}
    }
    need(name==='project_diff'&&info.isDirectory()&&fs.lstatSync(path.join(target,'.git')).isDirectory(),'请指定项目内的 Git 仓库目录');
    const git=process.platform==='win32'?path.join(process.env.ProgramFiles,'Git','cmd','git.exe'):'/usr/bin/git';
    const result=await run(git,['--no-pager','--no-optional-locks','-c','core.fsmonitor=false','diff','--no-ext-diff','--no-textconv','--no-color','--ignore-submodules=all','HEAD','--','.',...excluded.map(p=>':(exclude,icase)'+p)],{...opts,cwd:target});
    return result.stdout||'没有已跟踪的改动';
  }
  return async params=>{
    try{
      const output=shortened(await read(params.tool,params.arguments));
      check();signal.throwIfAborted();
      return {success:true,contentItems:[{type:'inputText',text:output||'（空）'}]};
    }catch(error){
      const text=error.code==='INVALID_ARGUMENT'?error.message:error.code==='ENOENT'?'路径或程序未找到':'读取失败，请检查路径或缩小范围';
      return {success:false,contentItems:[{type:'inputText',text}]};
    }
  };
}
module.exports={tools,projectReader};
