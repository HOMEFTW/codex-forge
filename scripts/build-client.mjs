import { installCua } from './native-windows-cua.mjs';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { patchSettingsPage, patchSettingsVisibility } from './native-settings-patch.mjs';
import { patchNativeTabs, patchNativeWorkspace } from './native-tabs-patch.mjs';
import { patchFastAccess, patchModelCatalogArgs, patchOct27Network } from './native-fast-patch.mjs';
import { patchNov09Main, patchNov09Metadata, patchNativePredictionPolicy } from './native-nov09-main.mjs';
import { patchModelSources } from './native-model-sources-patch.mjs';
import { patchNov23Network, patchNov23Metadata } from './native-nov23-main.mjs';
import { patchNov25Network } from './native-nov25-main.mjs';
import { patchDec03Network, patchDec03RemoteHost, patchDec03RemoteMain, patchDec03ModelSources } from './native-dec03-main.mjs';
import { patchDec08Network, patchDec08Metadata, patchDec08RemoteHost, patchDec08Main, patchDec08ModelSources } from './native-dec08-main.mjs';
import { patchDec09Network, patchDec09Metadata, patchDec09Host, patchDec09ApprovalRouter, patchDec09Main } from './native-dec09-main.mjs';
import { patchWebviewAsar } from './native-webview-asar.mjs';
import { patchRemoteApprovalHost, patchRemoteApprovalMain } from './native-remote-approvals.mjs';
import { patchRspackMember, patchRspackIndex } from './native-rspack-patch.mjs';
const root = path.resolve(import.meta.dirname, '..');
const config=JSON.parse(fs.readFileSync(path.join(root,'forge.config.json'),'utf8'));
const adapter=JSON.parse(fs.readFileSync(path.join(root,'adapters',config.codexVersion+'.json'),'utf8'));
const sourceArg=process.argv[2]||process.env.CODEX_FORGE_SOURCE;
assert(sourceArg,'Provide the verified official app directory');
const source = path.resolve(sourceArg);
const target = path.resolve(process.argv[3] || path.join(root, 'release', 'package-full'));
// patchSet 由适配器显式声明，避免用某个符号字面量推断客户端代际。旧适配器没有
// 该字段时才回退到符号判断。members 必须由适配器提供：静默回退到 legacy 文件名
// 会把旧补丁套到新客户端上。
const nativeVersion = adapter.patchSet || (adapter.nativeSymbols?.registryMap === 'QL' ? 'legacy' : 'current');
const modernHost = ['nov23', 'nov25', 'dec03', 'dec08', 'dec09'].includes(nativeVersion);
const modernMain = modernHost || ['nov09', 'nov12', 'nov16'].includes(nativeVersion);
const rspackAdapter = modernMain || nativeVersion === 'oct29';
const externalWebview = ['dec03', 'dec08', 'dec09'].includes(nativeVersion);
assert(rspackAdapter || ['legacy', 'current', 'oct23', 'oct27', 'oct27b'].includes(nativeVersion), `Invalid adapter patchSet: ${nativeVersion}`);
if (externalWebview) assert.equal(adapter.webviewArchive, 'webview.asar');
const currentAdapter = nativeVersion !== 'legacy';
const members = adapter.members;
if (modernMain) assert(members?.metadataGeneration, '适配器必须声明标题生成模块');
assert(members && (rspackAdapter ? ['network'] : ['renderer', 'settingsPage', 'visibleSettings', 'network']).every(key => typeof members[key] === 'string' && members[key]), '适配器必须声明原生模块');
const rspackMembers = rspackAdapter ? [...new Set(adapter.rspackModules.map(item => item.member))] : [];
if (['oct23', 'oct27', 'oct27b'].includes(nativeVersion)) assert(members.workspaceRenderer, '适配器必须声明主页面工作区模块');
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const payloadManifest = JSON.parse(fs.readFileSync(path.join(root, 'forge-payload.json'), 'utf8'));
const payloadFiles = payloadManifest.files || [];
const forgePayloadSHA256 = payloadManifest.payloadDigest || hash(payloadFiles.map(file => `${file.path}\0${file.bytes}\0${file.sha256}`).sort().join('\n'));
assert.match(forgePayloadSHA256, /^[a-f0-9]{64}$/);
fs.mkdirSync(target, { recursive: true });
if (!fs.existsSync(path.join(target, 'app', 'resources', 'app.asar'))) fs.cpSync(source, path.join(target,'app'), { recursive: true });
const base = fs.readFileSync(path.join(source, 'resources', 'app.asar'));
assert.equal(hash(base), adapter.baseASARSHA256);
const oldHeaderSize = base.readUInt32LE(4), oldJsonSize = base.readUInt32LE(12);
const oldJSON = base.subarray(16, 16 + oldJsonSize), header = JSON.parse(oldJSON.toString());
const all = [];
function walk(directory, prefix = '') {
  for (const [name, entry] of Object.entries(directory.files || {})) {
    const member = prefix + name;
    if (entry.files) walk(entry, member + '/');
    else if (!entry.unpacked && !entry.link) all.push({ member, entry, offset: Number(entry.offset) });
  }
}
walk(header); all.sort((a, b) => a.offset - b.offset);
const modifications = [], payloads = [];
let position = 0;
for (const { member, entry, offset } of all) {
  const original = base.subarray(8 + oldHeaderSize + offset, 8 + oldHeaderSize + offset + entry.size);
  let changed = original;
  if(!process.env.FAST_NO_PATCH && member === 'webview/index.html'){
    if(rspackAdapter) changed=Buffer.from(patchRspackIndex(original.toString()));
    else { const anchor='frame-src &#39;self&#39;';assert.equal(original.toString().split(anchor).length,2);changed=Buffer.from(original.toString().replace(anchor,anchor+' codex-forge:')); }
  } else if (!process.env.FAST_NO_PATCH && member === '.vite/build/early-bootstrap.js') {
    const guard = (process.env.FAST_EXTENSION_DEBUG ? 'require("node:fs").writeFileSync(require("node:path").join(process.env.CODEX_HOME,"early-reached.txt"),"reached");try{' : '') + 'require(require("node:path").join(process.resourcesPath,"fast-extension/main.cjs")).install();' + (process.env.FAST_EXTENSION_DEBUG ? '}catch(error){require("node:fs").writeFileSync(require("node:path").join(process.env.CODEX_HOME,"extension-error.txt"),error.stack);throw error}' : '') + '\n';
    changed = Buffer.from(guard + (modernMain ? patchNov09Main(original.toString(), member) : original.toString()));
  } else if (!process.env.FAST_NO_PATCH && member === '.vite/build/preload.js') {
    const version = hash(fs.readFileSync(path.join(root, 'dist/fast-extension/ui/app.js'))).slice(0, 16);
    const preload = fs.readFileSync(path.join(root,'runtime','forge-preload.cjs'),'utf8')+'\n'+fs.readFileSync(path.join(root,'runtime','prompt-prediction-preload.cjs'),'utf8')+'\n'+fs.readFileSync(path.join(root, 'runtime', 'host-preload.cjs'), 'utf8').replaceAll('__FAST_UI_VERSION__', version) + '\n' + fs.readFileSync(path.join(root, 'runtime', 'host-workspace.cjs'), 'utf8');
    changed = Buffer.concat([original, Buffer.from('\n' + preload)]);
  } else if (!process.env.FAST_NO_PATCH && rspackMembers.includes(member)) {
    changed = Buffer.from(patchRspackMember(original.toString(), member, adapter.rspackModules, fs.readFileSync(path.join(root, 'runtime/native-tabs-renderer.js'), 'utf8'), nativeVersion));
  } else if (!process.env.FAST_NO_PATCH && member === members.renderer) {
    let renderer=original.toString();
    if (!currentAdapter) {
      const labelAnchor='function oPl(e,t=!1,n=!1){';assert.equal(renderer.split(labelAnchor).length,2);
      renderer=renderer.replace(labelAnchor,labelAnchor+'if(e===`codex-forge`)return {id:`codexForge.settings`,defaultMessage:`Codex Forge 插件设置`};');
    }
    renderer=patchFastAccess(renderer,{version:nativeVersion});
    changed = Buffer.from(patchNativeTabs(renderer, fs.readFileSync(path.join(root, 'runtime/native-tabs-renderer.js'), 'utf8'), {version:nativeVersion,exportScope:!!members.workspaceRenderer}));
  } else if (!process.env.FAST_NO_PATCH && member === members.workspaceRenderer) {
    changed = Buffer.from(patchNativeWorkspace(original.toString(), {version:nativeVersion,renderer:members.renderer}));
  } else if(!process.env.FAST_NO_PATCH && member===members.settingsPage) {
    changed=Buffer.from(patchSettingsPage(original.toString(),{version:nativeVersion}));
  } else if(!process.env.FAST_NO_PATCH && member===members.visibleSettings) {
    changed=Buffer.from(patchSettingsVisibility(original.toString(),{version:nativeVersion}));
  } else if (!process.env.FAST_NO_PATCH && modernHost && [members.network, members.networkHost].includes(member)) {
    changed = Buffer.from((nativeVersion === 'dec09' ? patchDec09Network : nativeVersion === 'dec08' ? patchDec08Network : nativeVersion === 'dec03' ? patchDec03Network : nativeVersion === 'nov25' ? patchNov25Network : patchNov23Network)(original.toString(), member === members.networkHost));
  } else if (!process.env.FAST_NO_PATCH && member === members.network && ['oct27', 'oct27b', 'oct29', 'nov09', 'nov12', 'nov16'].includes(nativeVersion)) {
    changed = Buffer.from(patchOct27Network(original.toString(), { version: modernMain ? 'nov09' : nativeVersion }));
  } else if (!process.env.FAST_NO_PATCH && modernMain && member === 'package.json') {
    const metadata = JSON.parse(original);
    assert.equal(metadata.codexWindowsAppContainedCore, '1');
    metadata.codexWindowsAppContainedCore = '0';
    changed = Buffer.from(JSON.stringify(metadata, null, 2));
  } else if (!process.env.FAST_NO_PATCH && member === members.network) {
    const sourceText = original.toString(), start = sourceText.indexOf(`function ${currentAdapter ? 'Oc' : 'rc'}(`), end = sourceText.indexOf(`function ${currentAdapter ? 'kc' : 'ic'}(`, start);
    assert(start >= 0 && end > start);
    const replacement = currentAdapter
      ? 'function Oc(){let e=tc.flatMap(({configKey:e,envVar:t})=>{let n=process.env[t]?.trim();return n==null||n===``?[]:[`-c`,`${e}=${JSON.stringify(n)}`]}),t=process.env;if(t.CODEX_FORGE_FAST===`1`)e.push(`-c`,`features.fast_mode=true`);if(t.CODEX_FORGE_FAST===`1`&&t.CODEX_FORGE_SPEED===`fast`)e.push(`-c`,`service_tier="fast"`);if(t.CODEX_FAST_IAB===`1`)e.push(`-c`,`desktop.conversationDetailMode="STEPS_COMMANDS"`);if(t.CODEX_FAST_CANVAS===`1`){let n=process.resourcesPath.replace(/\\\\/g,`/`);e.push(`-c`,`mcp_servers.fast_canvas.command=`+JSON.stringify(n+`/cua_node/bin/node.exe`),`-c`,`mcp_servers.fast_canvas.args=`+JSON.stringify([n+`/fast-extension/mcp.cjs`]),`-c`,`mcp_servers.fast_canvas.enabled=true`,`-c`,`mcp_servers.fast_canvas.startup_timeout_sec=25`);if(t.CODEX_FORGE_HOME)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FORGE_HOME=`+JSON.stringify(t.CODEX_FORGE_HOME));if(t.CODEX_FAST_CANVAS_DIR)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FAST_CANVAS_DIR=`+JSON.stringify(t.CODEX_FAST_CANVAS_DIR))}return e.length===0?[...ec,`app-server`,`--analytics-default-enabled`]:[`app-server`,...ec,...e,`--analytics-default-enabled`]}'
      : 'function rc(){let e=[...Os,`app-server`,`--analytics-default-enabled`],t=process.env;for(let n of ks){let r=t[n.envVar]?.trim();r&&e.push(`-c`,n.configKey+`=`+JSON.stringify(r))}if(t.CODEX_FORGE_FAST===`1`)e.push(`-c`,`features.fast_mode=true`);if(t.CODEX_FORGE_FAST===`1`&&t.CODEX_FORGE_SPEED===`fast`)e.push(`-c`,`service_tier="fast"`);if(t.CODEX_FAST_IAB===`1`)e.push(`-c`,`desktop.conversationDetailMode="STEPS_COMMANDS"`);if(t.CODEX_FAST_CANVAS===`1`){let r=process.resourcesPath.replace(/\\\\/g,`/`);e.push(`-c`,`mcp_servers.fast_canvas.command=`+JSON.stringify(r+`/cua_node/bin/node.exe`),`-c`,`mcp_servers.fast_canvas.args=`+JSON.stringify([r+`/fast-extension/mcp.cjs`]),`-c`,`mcp_servers.fast_canvas.enabled=true`,`-c`,`mcp_servers.fast_canvas.startup_timeout_sec=25`);if(t.CODEX_FORGE_HOME)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FORGE_HOME=`+JSON.stringify(t.CODEX_FORGE_HOME));if(t.CODEX_FAST_CANVAS_DIR)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FAST_CANVAS_DIR=`+JSON.stringify(t.CODEX_FAST_CANVAS_DIR))}return e}';
    const withCatalog = patchModelCatalogArgs(replacement);
    changed = Buffer.from(sourceText.slice(0, start) + withCatalog + sourceText.slice(end));
  }
  if (!process.env.FAST_NO_PATCH && member === adapter.members.desktopFeatures) changed = Buffer.from(patchNov09Main(original.toString(), member));
  if (!process.env.FAST_NO_PATCH && member === members.metadataGeneration) changed = Buffer.from((nativeVersion === 'dec09' ? patchDec09Metadata : nativeVersion === 'dec08' ? patchDec08Metadata : modernHost ? patchNov23Metadata : patchNov09Metadata)(changed.toString()));
  if (!process.env.FAST_NO_PATCH && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from((nativeVersion === 'dec09' ? patchDec09Main : nativeVersion === 'dec08' ? patchDec08Main : patchNativePredictionPolicy)(original.toString(), changed.toString(), adapter.nativePredictionPolicy));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === members.networkHost) changed = Buffer.from(patchRemoteApprovalHost(original.toString(), changed.toString()));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === members.networkHost) changed = Buffer.from(patchModelSources(changed.toString()));

  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from(patchRemoteApprovalMain(original.toString(), changed.toString(), adapter.nativePredictionPolicy));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec03' && member === members.networkHost) changed = Buffer.from(patchDec03ModelSources(patchDec03RemoteHost(original.toString(), changed.toString())));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec08' && member === members.networkHost) changed = Buffer.from(patchDec08ModelSources(patchDec08RemoteHost(original.toString(), changed.toString())));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec09' && member === members.networkHost) changed = Buffer.from(patchDec09Host(changed.toString()));
  if (!process.env.FAST_NO_PATCH && member === adapter.nativeApprovalRouter?.member) changed = Buffer.from(patchDec09ApprovalRouter(original.toString(), adapter.nativeApprovalRouter));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec03' && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from(patchDec03RemoteMain(original.toString(), changed.toString(), adapter.nativePredictionPolicy));
  if (!changed.equals(original)) {
    assert(entry.integrity?.algorithm === 'SHA256');
    const blockSize = entry.integrity.blockSize;
    entry.integrity.hash = hash(changed); entry.integrity.blocks = [];
    for (let block = 0; block < changed.length; block += blockSize) entry.integrity.blocks.push(hash(changed.subarray(block, block + blockSize)));
    modifications.push({ member, beforeSHA256: hash(original), afterSHA256: hash(changed), sizeBefore: original.length, sizeAfter: changed.length });
  }
  entry.size = changed.length; entry.offset = String(position); position += changed.length; payloads.push(changed);
}
const expectedMembers = process.env.FAST_NO_PATCH ? [] : [...new Set([
  ...(!externalWebview ? ['webview/index.html'] : []), '.vite/build/early-bootstrap.js', '.vite/build/preload.js',
  ...(externalWebview ? [] : rspackAdapter ? rspackMembers : [members.renderer, members.settingsPage, members.visibleSettings]), members.network,
  ...(modernMain ? ['package.json', members.desktopFeatures, members.metadataGeneration] : []),
  ...(modernHost ? [members.networkHost] : []),
  ...(adapter.nativeApprovalRouter ? [adapter.nativeApprovalRouter.member] : []),
  ...(adapter.nativePredictionPolicy ? [adapter.nativePredictionPolicy.member] : []),
  ...(members.workspaceRenderer ? [members.workspaceRenderer] : []),
])];
assert.deepEqual(modifications.map(item => item.member).sort(), expectedMembers.sort(), 'Native patch member set changed');
if (!process.env.FAST_NO_PATCH && !externalWebview) {
  header.files.webview.files['fast-canvas'] = { files: {} };
  for (const name of fs.readdirSync(path.join(root, 'dist', 'fast-extension', 'ui'))) {
    const bytes = fs.readFileSync(path.join(root, 'dist', 'fast-extension', 'ui', name));
    const integrity = { algorithm: 'SHA256', hash: hash(bytes), blockSize: 4194304, blocks: [] };
    for (let block = 0; block < bytes.length; block += integrity.blockSize) integrity.blocks.push(hash(bytes.subarray(block, block + integrity.blockSize)));
    header.files.webview.files['fast-canvas'].files[name] = { size: bytes.length, offset: String(position), integrity };
    payloads.push(bytes); position += bytes.length;
    modifications.push({ member: 'webview/fast-canvas/' + name, added: true, afterSHA256: hash(bytes), sizeAfter: bytes.length });
  }
}
const json = Buffer.from(JSON.stringify(header)), padded = Math.ceil(json.length / 4) * 4;
const prefix = Buffer.alloc(16 + padded);
prefix.writeUInt32LE(4, 0); prefix.writeUInt32LE(8 + padded, 4); prefix.writeUInt32LE(4 + padded, 8); prefix.writeUInt32LE(json.length, 12); json.copy(prefix, 16);
const fd = fs.openSync(path.join(target, 'app', 'resources', 'app.asar'), 'w');
const digest = crypto.createHash('sha256');
for (const buffer of [prefix, ...payloads]) { fs.writeSync(fd, buffer); digest.update(buffer); }
fs.closeSync(fd);
let webviewResult;
if (!process.env.FAST_NO_PATCH && externalWebview) {
  const uiDir=path.join(root,'dist','fast-extension','ui');
  webviewResult=patchWebviewAsar(fs.readFileSync(path.join(source,'resources',adapter.webviewArchive)),adapter,fs.readFileSync(path.join(root,'runtime/native-tabs-renderer.js'),'utf8'),fs.readdirSync(uiDir).map(name=>({name,bytes:fs.readFileSync(path.join(uiDir,name))})));
  fs.writeFileSync(path.join(target,'app','resources',adapter.webviewArchive),webviewResult.archive);
  modifications.push(...webviewResult.modifications);
}
const exe = fs.readFileSync(path.join(source, 'ChatGPT.exe'));
assert.equal(hash(exe), adapter.baseExecutableSHA256);
const oldHash = hash(oldJSON), newHash = hash(json), at = exe.indexOf(Buffer.from(oldHash));
assert(at >= 0 && exe.indexOf(Buffer.from(oldHash), at + 1) < 0);
Buffer.from(newHash).copy(exe, at);
let webviewIntegrityOffset;
if (webviewResult) {
  webviewIntegrityOffset=exe.indexOf(Buffer.from(webviewResult.oldHeaderSHA256));
  assert(webviewIntegrityOffset>=0 && exe.indexOf(Buffer.from(webviewResult.oldHeaderSHA256),webviewIntegrityOffset+1)<0,'Webview EXE integrity anchor changed');
  Buffer.from(webviewResult.headerSHA256).copy(exe,webviewIntegrityOffset);
}
fs.writeFileSync(path.join(target, 'app', 'ChatGPT.exe'), exe);
// Replace the extension directory instead of merging into it, so files removed
// from runtime/ (for example the retired apply-update.ps1) cannot survive in a
// rebuilt client.
const extensionTarget = path.join(target, 'app', 'resources', 'fast-extension');
fs.rmSync(extensionTarget, { recursive: true, force: true });
fs.cpSync(path.join(root, 'dist', 'fast-extension'), extensionTarget, { recursive: true });
fs.copyFileSync(path.join(root,'scripts','Launch-Codex-Forge.ps1'),path.join(target,'Launch-Codex-Forge.ps1'));
fs.copyFileSync(path.join(root,'dist','CodexForge.exe'),path.join(target,'CodexForge.exe'));
fs.copyFileSync(path.join(root,'dist','CodexForge.exe.config'),path.join(target,'CodexForge.exe.config'));
fs.copyFileSync(path.join(root,'assets','codex-forge.ico'),path.join(target,'codex-forge.ico'));
const oldCmd=path.join(target,'Start-Codex-Forge.cmd');if(fs.existsSync(oldCmd))fs.unlinkSync(oldCmd);
if (!process.env.FAST_NO_PATCH && modernMain) installCua(source, path.join(target,'app'), path.join(root,'runtime'), adapter.cuaGlobalsSHA256);
const manifest = { product: 'Codex Forge', forgeVersion: config.version, apiVersion:config.apiVersion, fullInstallation:true, forgePayloadSHA256, sourceMSIXVersion: config.codexVersion, sourceBuildVersion: config.codexBuildVersion || adapter.codexBuildVersion || config.codexVersion, baseASARSHA256: hash(base), asarSHA256: digest.digest('hex'), headerSHA256: newHash, executableSHA256: hash(exe), executableIntegrityOffset: at, integrityChecksEnabled: true, fusesChanged: false, modifications };
if (webviewResult) Object.assign(manifest,{baseWebviewASARSHA256:adapter.baseWebviewASARSHA256,webviewAsarSHA256:webviewResult.asarSHA256,webviewHeaderSHA256:webviewResult.headerSHA256,webviewExecutableIntegrityOffset:webviewIntegrityOffset});
const files=[];function inventory(dir){for(const name of fs.readdirSync(dir)){const file=path.join(dir,name);if(fs.statSync(file).isDirectory())inventory(file);else if(file!==path.join(target,'forge-install.json'))files.push({path:path.relative(target,file).replaceAll('\\','/'),bytes:fs.statSync(file).size,sha256:hash(fs.readFileSync(file))});}}inventory(target);manifest.files=files;
fs.writeFileSync(path.join(target,'forge-install.json'),JSON.stringify(manifest,null,2));
console.log(JSON.stringify({...manifest,files:manifest.files.length}, null, 2));
