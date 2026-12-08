'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { compare, compatibility } = require('./forge-versions.cjs');
const { check } = require('./forge-manifest.cjs');
const { atomic, json } = require('./collaboration-store.cjs');
const nativeFeed = 'https://persistent.oaistatic.com/codex-app-prod/windows-store-update.json';
const blockedVersions = new Set(['26.1013.4894.0']);
const execFileAsync = promisify(execFile);
async function fetchJSON(url, { limit = 2*1024*1024 } = {}) {
  const response = await fetch(url, { headers: { Accept:'application/json','User-Agent':'Codex-Forge/0.9.6' }, signal:AbortSignal.timeout(20000) });
  if (!response.ok) {
    const retry = response.headers.get('retry-after');
    throw Error(`更新源 HTTP ${response.status}${response.status === 403 ? '（GitHub API 限流或拒绝匿名请求）' : response.status === 404 ? '（私有仓库或尚未发布版本）' : ''}${retry ? `；Retry-After ${retry}` : ''}`);
  }
  let size = 0; const chunks = [];
  for await (const chunk of response.body) { size += chunk.length; check(size <= limit,'更新清单过大'); chunks.push(chunk); }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
function rateLimited(error) { return /HTTP (?:403|429)|限流|rate.?limit|forbidden|拒绝匿名/i.test(String(error?.message || error)); }
async function githubReleaseManifests(repository, config, readJSON) {
  const apiURL = `https://api.github.com/repos/${repository}/releases?per_page=20`;
  try {
    const releases = await readJSON(apiURL);
    check(Array.isArray(releases), 'GitHub 发布列表无效');
    const manifests = [];
    for (const release of releases.filter(r=>!r.draft&&(config.channel==='preview'||!r.prerelease)).slice(0,10)) {
      const asset = release.assets?.find(a=>a.name==='codex-forge-release.json'); if (!asset) continue;
      const assetURL = new URL(asset.browser_download_url);
      check(assetURL.protocol==='https:'&&assetURL.hostname==='github.com'&&assetURL.pathname.startsWith('/'+repository+'/releases/download/'),'发布清单地址不属于仓库');
      manifests.push(validateRelease(await readJSON(assetURL.href),repository));
    }
    return { releases: manifests, source: 'github-api' };
  } catch (error) {
    if (!rateLimited(error)) throw error;
    // GitHub's unauthenticated Releases API is rate limited independently of
    // public release assets. The latest-download endpoint is CDN backed and
    // keeps update checks useful without putting credentials in the client.
    const latestURL = `https://github.com/${repository}/releases/latest/download/codex-forge-release.json`;
    const manifest = validateRelease(await readJSON(latestURL), repository);
    return { releases: [manifest], source: 'github-latest-manifest', warning: 'GitHub Releases API 返回 403，已改用公开的最新发布清单；若要选择预览版，请稍后重试。' };
  }
}
function releaseBuildVersion(value) { return value.codexBuildVersion || value.codexVersion; }
function validateRelease(value, repository) {
  check(value.schemaVersion === 3 && value.platform === 'win32-x64' && [1, 2, 3, 4, 5, 6, 7].includes(value.apiVersion), '发布清单格式不兼容');
  compare(value.forgeVersion,'0.0.0'); compare(value.codexVersion,'0.0.0'); compare(releaseBuildVersion(value),'0.0.0'); check(!blockedVersions.has(value.codexVersion) && !blockedVersions.has(releaseBuildVersion(value)),'被禁止的客户端版本');
  check(value.repository === repository && value.distribution === 'msi-portable' && value.containsOfficialClient === false && /^[a-f0-9]{64}$/.test(value.sha256) && Number.isSafeInteger(value.bytes) && value.bytes > 0 && value.bytes <= 256*1024*1024 && /^[a-f0-9]{64}$/.test(value.portableSha256) && Number.isSafeInteger(value.portableBytes) && value.portableBytes > 0 && value.portableBytes <= 256*1024*1024,'发布清单身份或摘要无效');
  const url = new URL(value.url); check(url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith('/'+repository+'/releases/download/') && !url.username && !url.password,'下载地址不属于配置仓库');
  const portableURL = new URL(value.portableUrl); check(portableURL.protocol === 'https:' && portableURL.hostname === 'github.com' && portableURL.pathname.startsWith('/'+repository+'/releases/download/') && !portableURL.username && !portableURL.password,'便携包地址不属于配置仓库');
  check(url.pathname.endsWith('.msi') && portableURL.pathname.endsWith('.zip'),'更新必须使用 MSI 安装器和便携 ZIP'); return value;
}
function matchUpdate({ config, plugins, releases, native }) {
  const assessed = releases.map(release => {
    const reasons = [];
    if (compare(release.codexVersion,config.codexVersion)<0 || compare(releaseBuildVersion(release),config.codexBuildVersion || config.codexVersion)<0 || compare(release.forgeVersion,config.version)<0) reasons.push('不自动降级客户端或 Forge');
    if (native?.buildVersion && compare(releaseBuildVersion(release),native.buildVersion)>0) reasons.push('客户端版本高于官方更新源');
    for (const plugin of plugins.filter(p=>!p.builtin)) { const result = compatibility(plugin,{codex:release.codexVersion,forge:release.forgeVersion,apiVersion:release.apiVersion}); if (!result.compatible) reasons.push(plugin.name+'：'+result.reasons.join('；')); }
    return {...release,compatible:!reasons.length,reasons};
  }).sort((a,b)=>compare(b.codexVersion,a.codexVersion)||compare(b.forgeVersion,a.forgeVersion));
  const currentBuild = config.codexBuildVersion || config.codexVersion;
  const plan = assessed.find(r=>r.compatible&&(compare(r.forgeVersion,config.version)>0||compare(r.codexVersion,config.codexVersion)>0||compare(releaseBuildVersion(r),currentBuild)>0)) || null;
  return {plan,candidates:assessed,requiresFullReinstallFromR:true};
}
async function checkUpdates({config,plugins,readJSON=fetchJSON}) {
  const repository = config.repository || config.githubRepository;
  const results = await Promise.allSettled([
    readJSON(nativeFeed).then(value=>{check(value.schemaVersion===1&&value.packageIdentity==='OpenAI.Codex'&&value.storeProductId==='9PLM9XGG6VKS','官方更新源产品身份不符');compare(value.buildVersion,config.codexBuildVersion||config.codexVersion);return value;}),
    (async()=>{
      if (!repository) return [];
      check(/^[\w.-]+\/[\w.-]+$/.test(repository),'更新仓库无效');
      return githubReleaseManifests(repository, config, readJSON);
    })()
  ]);
  const native = results[0].status==='fulfilled'?results[0].value:null;
  const forgeResult = results[1].status==='fulfilled' ? (Array.isArray(results[1].value) ? { releases: results[1].value, source: 'github-api' } : results[1].value) : null;
  const releases = forgeResult?.releases || [];
  const match=matchUpdate({config,plugins,releases,native});
  // A failed native lookup cannot establish that a new bundled Codex is official.
  if (!native && match.plan && (match.plan.codexVersion !== config.codexVersion || releaseBuildVersion(match.plan) !== (config.codexBuildVersion || config.codexVersion))) { match.plan=null; }
  return {...match,checkedAt:new Date().toISOString(),repository,native:native?{status:blockedVersions.has(native.buildVersion)?'blocked':compare(native.buildVersion,config.codexBuildVersion||config.codexVersion)>0?'available':'up_to_date',version:native.buildVersion,feed:nativeFeed}:{status:'unavailable',error:results[0].reason.message},forge:results[1].status==='fulfilled'?{status:releases.length?'checked':'no_release',releases:releases.length,source:forgeResult?.source,warning:forgeResult?.warning}:{status:'unavailable',error:results[1].reason.message}};
}
function portableRoot(installRoot) {
  if (!installRoot) return null;
  let root=path.resolve(installRoot);
  for(let depth=0;depth<4;depth++) {
    if(fs.existsSync(path.join(root,'portable.ini')))return root;
    if(fs.existsSync(path.join(root,'bootstrap.json')))return null;
    const parent=path.dirname(root);if(parent===root)break;root=parent;
  }
  return null;
}
function sevenZipExecutable() {
  const candidates=[path.join(__dirname,'../dist/fast-extension/vendor/7zip/7za.exe'),path.join(__dirname,'../vendor/7zip/7za.exe')];
  const file=candidates.find(candidate=>fs.existsSync(candidate));check(file,'便携更新所需的 7-Zip 未随 Forge 安装');return file;
}
async function runSevenZip(args, maxBuffer=8*1024*1024) {
  try { const result=await execFileAsync(sevenZipExecutable(),args,{windowsHide:true,timeout:120000,maxBuffer,encoding:'buffer'});return result.stdout; }
  catch(error) { throw Error('无法读取或解压便携更新包：'+(error.stderr?.toString('utf8').trim()||error.message)); }
}
function archivePath(name,directory) {
  const normalized=String(name).replaceAll('\\','/').replace(/^\.\//,'').replace(directory? /\/+$/ : /$^/,'');
  check(normalized&&normalized.length<=1024&&!normalized.startsWith('/')&&!/^[A-Za-z]:/.test(normalized),'更新包包含无效路径');
  const parts=normalized.split('/');
  check(parts.every(part=>part&&part!=='.'&&part!=='..'&&!/[<>:"|?*\x00-\x1f]/.test(part)&&!/[. ]$/.test(part)&&! /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i.test(part)),'更新包包含越界或无效路径');
  return normalized;
}
function listPortableArchive(listing, forgeVersion) {
  const names=new Map();let total=0;
  for(const block of listing.toString('utf8').trim().split(/\r?\n\r?\n/).filter(Boolean)) {
    const fields={};
    for(const line of block.split(/\r?\n/)){const at=line.indexOf(' = ');check(at>0,'便携更新包文件清单无效');const key=line.slice(0,at);check(!Object.hasOwn(fields,key),'便携更新包文件清单重复');fields[key]=line.slice(at+3);}
    check(typeof fields.Path==='string'&&fields.Encrypted==='-','不支持加密或无效的便携更新包');
    check(!Object.hasOwn(fields,'Symbolic Link')&&!Object.hasOwn(fields,'Hard Link')&&!/\bl[rwx-]{9}\b/i.test(fields.Attributes||''),'便携更新包不能包含链接');
    const directory=fields.Folder==='+'||/^D(?:\s|$)/.test(fields.Attributes||'')||/(?:^|\s)d[rwx-]{9}/i.test(fields.Attributes||'');
    if(fields.Path.replaceAll('\\','/').replace(/^\.\//,'').replace(/\/$/,'')==='.'&&directory)continue;
    const name=archivePath(fields.Path,directory),key=name.toLowerCase();
    check(!names.has(key),'便携更新包包含重复路径');
    check(/^\d+$/.test(fields.Size)&&Number.isSafeInteger(Number(fields.Size)),'便携更新包文件大小无效');
    total+=Number(fields.Size);check(total<=1024*1024*1024&&names.size<50000,'便携更新包解压内容超限');names.set(key,{name,directory});
  }
  for(const {name} of names.values()){const parts=name.split('/');while(parts.pop()&&parts.length){const parent=names.get(parts.join('/').toLowerCase());check(!parent||parent.directory,'便携更新包文件与目录冲突');}}
  for(const required of ['bootstrap.json','portable.ini','CodexForge.exe','forge/'+forgeVersion+'/forge-payload.json','forge/'+forgeVersion+'/CodexForgeBootstrap.exe']){
    const entry=names.get(required.toLowerCase());check(entry&&!entry.directory,'便携更新包缺少 '+required);
  }
  return names;
}
function safeArchivePath(root,relative) {
  archivePath(relative,false);const base=path.resolve(root),resolved=path.resolve(base,...relative.split('/'));
  check(resolved.toLowerCase().startsWith((base+path.sep).toLowerCase()),'便携更新包路径越界');return resolved;
}
function hashFile(file) { return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'); }
function portablePayloadFiles(root,relative='',files=[]) {
  for(const entry of fs.readdirSync(path.join(root,relative),{withFileTypes:true})) {
    const name=relative?relative+'/'+entry.name:entry.name;archivePath(name,entry.isDirectory());
    check(!entry.isSymbolicLink(),'Forge 载荷不能包含链接：'+name);
    if(entry.isDirectory())portablePayloadFiles(root,name,files);
    else {check(entry.isFile(),'Forge 载荷包含特殊文件：'+name);if(name!=='forge-payload.json')files.push(name);}
  }
  return files;
}
function verifyPortablePayload(payload,plan) {
  const manifestFile=path.join(payload,'forge-payload.json'),manifest=json(manifestFile);
  check(manifest.schemaVersion===1&&manifest.product==='Codex Forge'&&manifest.forgeVersion===plan.forgeVersion&&manifest.apiVersion===plan.apiVersion&&manifest.containsOfficialClient===false&&Array.isArray(manifest.files),'Forge 载荷身份与发布清单不匹配');
  const names=new Set(),rows=[];
  for(const item of manifest.files){
    check(item&&typeof item.path==='string'&&Number.isSafeInteger(item.bytes)&&item.bytes>=0&&/^[a-f0-9]{64}$/.test(item.sha256),'Forge 载荷文件清单无效');
    const relative=archivePath(item.path,false),key=relative.toLowerCase();check(!names.has(key),'Forge 载荷文件清单包含重复路径');names.add(key);
    const file=safeArchivePath(payload,relative),stat=fs.lstatSync(file);
    check(stat.isFile()&&!stat.isSymbolicLink()&&stat.size===item.bytes&&hashFile(file)===item.sha256,'Forge 文件摘要不符：'+relative);
    rows.push(`${relative}\0${item.bytes}\0${item.sha256}`);
  }
  const digest=crypto.createHash('sha256').update(rows.sort().join('\n')).digest('hex');
  check(digest===manifest.payloadDigest,'Forge 载荷摘要不符');
  const actual=portablePayloadFiles(payload).map(name=>name.toLowerCase()).sort(),declared=[...names].sort();
  check(actual.length===declared.length&&actual.every((name,index)=>name===declared[index]),'Forge 载荷文件清单与实际文件不一致');
  const config=json(path.join(payload,'forge.config.json'));
  check(config.version===plan.forgeVersion&&config.codexVersion===plan.codexVersion&&config.apiVersion===plan.apiVersion,'Forge 配置与发布清单不匹配');
  return manifest;
}
function processAlive(pid) { try { process.kill(pid,0);return true; } catch(error) { return error.code==='EPERM'; } }
function acquireMaintenanceLock(root) {
  const locked=path.join(root,'.forge-maintenance.lock');
  for(let attempt=0;attempt<4;attempt++) {
    const token=crypto.randomUUID(),candidate=path.join(root,`.forge-maintenance-${process.pid}-${token}`);
    fs.mkdirSync(candidate);fs.writeFileSync(path.join(candidate,'owner.txt'),`${process.pid}\n${token}\n`,{flag:'wx'});
    try { fs.renameSync(candidate,locked);return ()=>{try{const owner=fs.readFileSync(path.join(locked,'owner.txt'),'utf8').split(/\r?\n/);if(Number(owner[0])===process.pid&&owner[1]===token)fs.rmSync(locked,{recursive:true,force:true});}catch(error){if(error.code!=='ENOENT')throw error;}}; }
    catch(error) {
      fs.rmSync(candidate,{recursive:true,force:true});if(!fs.existsSync(locked))continue;
      let owner;try{owner=fs.readFileSync(path.join(locked,'owner.txt'),'utf8').split(/\r?\n/);}catch{throw Error('Forge 正在准备客户端或切换便携更新，请稍后重试。');}
      const pid=Number(owner[0]);check(Number.isSafeInteger(pid)&&pid>0,'Forge 维护锁内容无效，请检查安装目录');
      if(processAlive(pid))throw Error('Forge 正在准备客户端或切换便携更新，请稍后重试。');
      const stale=locked+'.stale-'+crypto.randomUUID();try{fs.renameSync(locked,stale);fs.rmSync(stale,{recursive:true,force:true});}catch(renameError){if(fs.existsSync(locked))throw Error('Forge 维护锁无法取得，请稍后重试。');}
    }
  }
  throw Error('Forge 维护锁无法取得，请稍后重试。');
}
async function installPortableUpdate(staged,root,plan,{runArchive=runSevenZip}={}) {
  validateRelease(plan,plan.repository);check(plan.compatible,'版本或插件不匹配');
  const receipt=json(staged.file+'.json');check(receipt.kind==='portable'&&receipt.file===staged.file&&receipt.artifactSha256===plan.portableSha256&&receipt.artifactBytes===plan.portableBytes,'便携更新下载记录不匹配');
  check(fs.existsSync(path.join(root,'portable.ini'))&&fs.existsSync(path.join(root,'CodexForge.exe')),'请从便携版 Codex Forge 启动');
  check(fs.statSync(staged.file).size===plan.portableBytes&&hashFile(staged.file)===plan.portableSha256,'便携更新包 SHA-256 已变化，请重新下载');
  const stage=path.join(root,'.forge-update-'+crypto.randomUUID());fs.mkdirSync(stage);
  try {
    const listing=await runArchive(['l','-slt','-ba','-p-','-sccUTF-8','-bd','--',path.resolve(staged.file)]);
    listPortableArchive(listing,plan.forgeVersion);
    await runArchive(['x','-y','-p-','-sccUTF-8','-bd','-bso0','-bsp0','-o'+stage,'--',path.resolve(staged.file)],1024*1024);
    const pointer=json(path.join(stage,'bootstrap.json'));check(pointer.directory===`forge/${plan.forgeVersion}`,'便携包版本与发布清单不符');
    const incoming=safeArchivePath(stage,pointer.directory);verifyPortablePayload(incoming,plan);
    const releaseLock=acquireMaintenanceLock(root);
    try {
      const payloadRoot=path.join(root,'forge'),target=safeArchivePath(root,pointer.directory);fs.mkdirSync(payloadRoot,{recursive:true});
      const payloadManifest=verifyPortablePayload(incoming,plan);let reusable=false;
      if(fs.existsSync(target)){const stat=fs.lstatSync(target);check(stat.isDirectory()&&!stat.isSymbolicLink(),'目标 Forge 版本路径无效');try{reusable=verifyPortablePayload(target,plan).payloadDigest===payloadManifest.payloadDigest;}catch{reusable=false;}}
      if(!reusable){
        let backup=null;if(fs.existsSync(target)){backup=target+'.previous-'+crypto.randomUUID();fs.renameSync(target,backup);}
        try{fs.renameSync(incoming,target);}catch(error){if(backup&&fs.existsSync(backup))fs.renameSync(backup,target);throw error;}
      }
      const bootstrap=path.join(root,'bootstrap.json'),previous=path.join(root,'bootstrap.json.previous');
      atomic(previous,json(bootstrap));atomic(bootstrap,{directory:pointer.directory});
    } finally { releaseLock(); }
    return {portable:true,installed:true,message:'便携版更新已安装。退出并重新启动 Codex Forge 后，新版本会自动准备对应客户端。'};
  } finally { fs.rmSync(stage,{recursive:true,force:true}); }
}
async function stageUpdate(plan, directory, fetcher=fetch, {installRoot=process.env.CODEX_FORGE_INSTALL_ROOT}={}) {
  validateRelease(plan,plan.repository);check(plan.compatible,'版本或插件不匹配');
  const portable=portableRoot(installRoot),kind=portable?'portable':'msi',url=portable?plan.portableUrl:plan.url,sha256=portable?plan.portableSha256:plan.sha256,bytes=portable?plan.portableBytes:plan.bytes;
  if(portable)directory=path.join(portable,'.cache','forge-updates');
  fs.mkdirSync(directory,{recursive:true});
  const file=path.join(directory,portable?`Codex-Forge-${plan.forgeVersion}-Windows-Portable.zip`:`codex-forge-${plan.forgeVersion}-${plan.codexVersion}.msi`),temporary=file+'.'+crypto.randomUUID()+'.partial';
  const response=await fetcher(url,{signal:AbortSignal.timeout(30*60*1000)});check(response.ok,'下载失败'+(response.status?'：HTTP '+response.status:''));
  const fd=fs.openSync(temporary,'wx'),hash=crypto.createHash('sha256');let received=0;
  try {
    try { for await (const chunk of response.body) { received+=chunk.length;check(received<=bytes,'下载大小超出清单');fs.writeSync(fd,chunk);hash.update(chunk); } fs.fsyncSync(fd); }
    finally { fs.closeSync(fd); }
    check(received===bytes&&hash.digest('hex')===sha256,'下载摘要不一致');fs.renameSync(temporary,file);
  } finally { fs.rmSync(temporary,{force:true}); }
  const receipt={...plan,kind,file,artifactSha256:sha256,artifactBytes:bytes,verifiedAt:new Date().toISOString(),message:portable?'便携更新包已下载并验证，可安装后重启客户端生效。':'MSI 更新包已下载并验证，可安装后重启客户端生效。'};atomic(file+'.json',receipt);return receipt;
}
function recheckPlan(plan,{config,plugins,native}) {
  check(plan,'请先检查匹配更新');validateRelease(plan,config.repository||config.githubRepository);
  check(native?.version||plan.codexVersion===config.codexVersion,'官方版本未确认，请重新检查更新');
  const result=matchUpdate({config,plugins,releases:[plan],native:{buildVersion:native?.version}});
  check(result.plan,result.candidates[0]?.reasons.join('；')||'更新计划已过期，请重新检查');return result.plan;
}
function launchDetached(file, args, spawnProcess, onFailure) {
  return new Promise((resolve, reject) => {
    const child=spawnProcess(file,args,{windowsHide:true,detached:true,stdio:'ignore',shell:false});
    let started=false;
    child.once('error',error=>{if(started)onFailure?.(error);else reject(error);});
    child.once('spawn',()=>{started=true;child.unref();resolve();});
    child.once('exit',(code,signal)=>{if(started&&![0,1641,3010,1602].includes(code))onFailure?.(Error(`Windows Installer 安装失败（${signal||code}）`));});
  });
}
function launchUpdate(staged, installRoot, executable, spawnProcess=spawn, onFailure, options) {
  const portable=portableRoot(installRoot);
  if(portable)return installPortableUpdate(staged,portable,staged,options);
  check(installRoot&&(fs.existsSync(path.join(installRoot,'forge-payload.json'))||fs.existsSync(path.join(installRoot,'forge-install.json'))),'请从已安装的 Codex Forge 启动');
  const receipt=json(staged.file+'.json');check(receipt.sha256===staged.sha256&&receipt.file===staged.file,'下载记录不匹配');
  // Windows Installer is handed the file directly, so re-hash the staged bytes
  // immediately before launching. The download receipt alone cannot prove the
  // file on disk was not replaced after staging.
  let verified;
  try { verified=crypto.createHash('sha256').update(fs.readFileSync(staged.file)).digest('hex'); }
  catch(error) { throw Error('升级包不可读：'+error.message); }
  check(verified===staged.sha256,'升级包 SHA-256 已变化，请重新下载');
  return launchDetached('msiexec.exe',['/i',staged.file,'/passive','/norestart'],spawnProcess,onFailure).then(()=>({scheduled:true,restartRequired:true,message:'正在打开 Windows Installer 更新；完成后请退出当前客户端并重新启动。'}));
}
module.exports={nativeFeed,fetchJSON,validateRelease,matchUpdate,checkUpdates,stageUpdate,recheckPlan,launchUpdate,installPortableUpdate,listPortableArchive,githubReleaseManifests,rateLimited,releaseBuildVersion};
