const test=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),crypto=require('node:crypto');
const {EventEmitter}=require('node:events');
const {stageUpdate,launchUpdate,listPortableArchive}=require('../runtime/forge-updates.cjs');

test('portable client downloads and verifies ZIP, installs its payload, and switches bootstrap pointer',async t=>{
  const {root}=installation(t),plan=releasePlan(),nested=path.join(root,'clients','current');
  fs.mkdirSync(nested,{recursive:true});fs.writeFileSync(path.join(nested,'forge-install.json'),'{}');
  fs.writeFileSync(path.join(root,'portable.ini'),'[Portable]\n');fs.writeFileSync(path.join(root,'CodexForge.exe'),'existing launcher');fs.writeFileSync(path.join(root,'bootstrap.json'),JSON.stringify({directory:'forge/0.7.4'}));fs.writeFileSync(path.join(root,'current.json'),'keep current pointer');
  const source=path.join(root,'extracted'),payload=path.join(source,'forge',plan.forgeVersion);fs.mkdirSync(payload,{recursive:true});
  fs.writeFileSync(path.join(source,'portable.ini'),'[Portable]\n');fs.writeFileSync(path.join(source,'CodexForge.exe'),'archive launcher');fs.writeFileSync(path.join(source,'CodexForge.exe.config'),'launcher config');fs.writeFileSync(path.join(source,'bootstrap.json'),JSON.stringify({directory:`forge/${plan.forgeVersion}`}));
  fs.writeFileSync(path.join(payload,'forge.config.json'),JSON.stringify({version:plan.forgeVersion,codexVersion:plan.codexVersion,apiVersion:plan.apiVersion}));fs.writeFileSync(path.join(payload,'CodexForgeBootstrap.exe'),'bootstrap');fs.writeFileSync(path.join(payload,'CodexForgeBootstrap.exe.config'),'config');
  const files=['forge.config.json','CodexForgeBootstrap.exe','CodexForgeBootstrap.exe.config'].map(name=>{const file=path.join(payload,name),bytes=fs.statSync(file).size,sha256=crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');return {path:name,bytes,sha256};}),payloadDigest=crypto.createHash('sha256').update(files.map(file=>`${file.path}\0${file.bytes}\0${file.sha256}`).sort().join('\n')).digest('hex');
  fs.writeFileSync(path.join(payload,'forge-payload.json'),JSON.stringify({schemaVersion:1,product:'Codex Forge',forgeVersion:plan.forgeVersion,apiVersion:plan.apiVersion,containsOfficialClient:false,files,payloadDigest}));
  const archiveEntries=['bootstrap.json','portable.ini','CodexForge.exe','CodexForge.exe.config','forge/'+plan.forgeVersion+'/forge-payload.json','forge/'+plan.forgeVersion+'/forge.config.json','forge/'+plan.forgeVersion+'/CodexForgeBootstrap.exe','forge/'+plan.forgeVersion+'/CodexForgeBootstrap.exe.config'];
  const listing=Buffer.from(archiveEntries.map(name=>{const size=fs.statSync(path.join(source,...name.split('/'))).size;return `Path = ${name.replaceAll('/','\\')}\nFolder = -\nSize = ${size}\nEncrypted = -\nAttributes = -rw-r--r--`;}).join('\n\n'));
  const createArchiveRunner=mode=>async(args)=>{
    if(args[0]==='l')return listing;
    const target=args.find(arg=>arg.startsWith('-o')).slice(2);fs.mkdirSync(target,{recursive:true});
    for(const entry of archiveEntries){const from=path.join(source,...entry.split('/')),to=path.join(target,...entry.split('/'));fs.mkdirSync(path.dirname(to),{recursive:true});fs.copyFileSync(from,to);}
    if(mode==='corrupt')fs.writeFileSync(path.join(target,'forge',plan.forgeVersion,'forge.config.json'),'corrupt');
    if(mode==='extra')fs.writeFileSync(path.join(target,'forge',plan.forgeVersion,'injected.js'),'unexpected');
    return Buffer.alloc(0);
  };
  const archiveBytes=Buffer.from('portable archive fixture');plan.portableBytes=archiveBytes.length;plan.portableSha256=crypto.createHash('sha256').update(archiveBytes).digest('hex');
  const staged=await stageUpdate(plan,path.join(root,'downloads'),async url=>{assert.equal(url,plan.portableUrl);return {ok:true,body:[archiveBytes]};},{installRoot:nested});
  assert.equal(staged.kind,'portable');assert.equal(staged.artifactSha256,plan.portableSha256);
  const lock=path.join(root,'.forge-maintenance.lock');fs.mkdirSync(lock);fs.writeFileSync(path.join(lock,'owner.txt'),`${process.pid}\nheld-by-bootstrap\n`);
  await assert.rejects(launchUpdate(staged,nested,null,undefined,undefined,{runArchive:createArchiveRunner()}),/正在准备客户端或切换便携更新/);
  fs.rmSync(lock,{recursive:true,force:true});
  await assert.rejects(launchUpdate(staged,nested,null,undefined,undefined,{runArchive:createArchiveRunner('corrupt')}),/文件摘要不符/);
  await assert.rejects(launchUpdate(staged,nested,null,undefined,undefined,{runArchive:createArchiveRunner('extra')}),/文件清单与实际文件不一致/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'bootstrap.json'),'utf8')).directory,'forge/0.7.4');
  const result=await launchUpdate(staged,nested,null,undefined,undefined,{runArchive:createArchiveRunner(false)});
  assert.equal(result.portable,true);assert.equal(JSON.parse(fs.readFileSync(path.join(root,'bootstrap.json'),'utf8')).directory,`forge/${plan.forgeVersion}`);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root,'bootstrap.json.previous'),'utf8')).directory,'forge/0.7.4');
  assert.equal(fs.readFileSync(path.join(root,'CodexForge.exe'),'utf8'),'existing launcher');assert.equal(fs.readFileSync(path.join(root,'current.json'),'utf8'),'keep current pointer');
  assert.equal(fs.readFileSync(path.join(root,'forge',plan.forgeVersion,'forge.config.json'),'utf8'),JSON.stringify({version:plan.forgeVersion,codexVersion:plan.codexVersion,apiVersion:plan.apiVersion}));
});
test('portable ZIP listing rejects traversal paths and links',()=>{
  const traversal=Buffer.from('Path = ..\\escape.txt\nFolder = -\nSize = 4\nEncrypted = -\nAttributes = -rw-r--r--\n');
  assert.throws(()=>listPortableArchive(traversal,'0.7.5'),/越界或无效路径/);
  const link=Buffer.from('Path = forge\\0.7.5\\file\nFolder = -\nSize = 4\nEncrypted = -\nAttributes = lrwxrwxrwx\n');
  assert.throws(()=>listPortableArchive(link,'0.7.5'),/不能包含链接/);
});

function releasePlan(){const hash=crypto.createHash('sha256').update('fixture').digest('hex');return {schemaVersion:3,platform:'win32-x64',apiVersion:5,forgeVersion:'0.7.5',codexVersion:'26.1117.4957.0',repository:'test/forge',distribution:'msi-portable',containsOfficialClient:false,sha256:hash,bytes:7,portableSha256:hash,portableBytes:7,url:'https://github.com/test/forge/releases/download/v0.7.5/setup.msi',portableUrl:'https://github.com/test/forge/releases/download/v0.7.5/portable.zip',compatible:true};}

test('installed client still downloads, verifies and launches MSI',async t=>{
  const {root}=installation(t);const plan=releasePlan();const urls=[];
  const staged=await stageUpdate(plan,path.join(root,'downloads'),async url=>{urls.push(url);return {ok:true,body:[Buffer.from('fixture')]};},{installRoot:root});
  assert.deepEqual(urls,[plan.url]);assert.equal(path.extname(staged.file),'.msi');
  let invocation;const child=new EventEmitter();child.unref=()=>{};
  const result=launchUpdate(staged,root,null,(file,args)=>{invocation={file,args};return child;});child.emit('spawn');
  assert.equal((await result).scheduled,true);assert.deepEqual(invocation,{file:'msiexec.exe',args:['/i',staged.file,'/passive','/norestart']});
});
test('MSI download retries with a stale partial and only publishes bytes that pass verification',async t=>{
  const {root}=installation(t),plan=releasePlan(),directory=path.join(root,'downloads');
  const file=path.join(directory,'codex-forge-'+plan.forgeVersion+'-'+plan.codexVersion+'.msi'),stale=file+'.partial';
  const options={installRoot:root};
  fs.mkdirSync(directory);fs.writeFileSync(stale,'old download');
  const interrupted={ok:true,body:(async function*(){yield Buffer.from('fix');throw Error('network interrupted');})()};
  await assert.rejects(stageUpdate(plan,directory,async()=>interrupted,options),/network interrupted/);
  assert.deepEqual(fs.readdirSync(directory),[path.basename(stale)]);
  await assert.rejects(stageUpdate(plan,directory,async()=>({ok:true,body:[Buffer.from('corrupt')]}),options),/下载摘要不一致/);
  assert.deepEqual(fs.readdirSync(directory),[path.basename(stale)]);
  const staged=await stageUpdate(plan,directory,async()=>({ok:true,body:[Buffer.from('fixture')]}),options);
  assert.equal(staged.file,file);
  assert.equal(fs.readFileSync(file,'utf8'),'fixture');
  assert.equal(fs.readFileSync(stale,'utf8'),'old download');
  assert.equal(JSON.parse(fs.readFileSync(file+'.json','utf8')).sha256,plan.sha256);
});
test('client update download failures are reported to the caller',async t=>{
  const {root}=installation(t),plan=releasePlan();
  await assert.rejects(stageUpdate(plan,path.join(root,'downloads'),async()=>{throw Error('network unavailable');},{installRoot:root}),/network unavailable/);
});
function installation(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-fallback-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));const file=path.join(root,'setup.msi'),sha256=crypto.createHash('sha256').update('fixture').digest('hex');fs.writeFileSync(file,'fixture');fs.writeFileSync(file+'.json',JSON.stringify({file,sha256}));fs.writeFileSync(path.join(root,'forge-install.json'),'{}');return {root,staged:{file,sha256}};}
test('MSI startup and installer failures are reported to the client',async t=>{
  const {root,staged}=installation(t);const child=new EventEmitter();child.unref=()=>{};
  const failed=launchUpdate(staged,root,null,()=>child);child.emit('error',Error('spawn denied'));await assert.rejects(failed,/spawn denied/);
  const installer=new EventEmitter();installer.unref=()=>{};const errors=[];
  const started=launchUpdate(staged,root,null,()=>installer,error=>errors.push(error.message));installer.emit('spawn');assert.equal((await started).scheduled,true);installer.emit('exit',1603,null);assert.match(errors[0],/1603/);
});
test('MSI success, restart and user cancellation do not trigger fallback',async t=>{
  const {root,staged}=installation(t);for(const code of [0,1641,3010,1602]){const child=new EventEmitter();child.unref=()=>{};let failures=0;const result=launchUpdate(staged,root,null,()=>child,()=>failures++);child.emit('spawn');await result;child.emit('exit',code,null);assert.equal(failures,0);}
});
