import { globalsPath, installCua } from './native-windows-cua.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

export function stageDelivery(target, prepare, rename = fs.renameSync) {
  target = path.resolve(target);
  const parent = path.dirname(target);
  assert(parent !== target, 'Delivery directory must not be a volume root');
  fs.mkdirSync(parent, { recursive: true });
  // Keep the staged directory and the rollback copy on the target volume.
  const realParent = fs.realpathSync(parent);
  target = path.join(realParent, path.basename(target));
  const work = fs.mkdtempSync(path.join(realParent, `.${path.basename(target)}.build-`));
  const staging = path.join(work, 'delivery');
  const backup = path.join(work, 'previous');
  let keepBackup = false;
  try {
    fs.mkdirSync(staging);
    const result = prepare(staging);
    const previous = fs.lstatSync(target, { throwIfNoEntry: false });
    if (previous) {
      assert(previous.isDirectory(), `Delivery target is not a regular directory: ${target}`);
      rename(target, backup);
    }
    try {
      rename(staging, target);
    } catch (swapError) {
      if (previous) {
        try { rename(backup, target); }
        catch (rollbackError) {
          keepBackup = true;
          throw new AggregateError([swapError, rollbackError], `Delivery replacement failed and rollback could not restore ${target}; previous delivery kept at ${backup}: ${swapError.message}; ${rollbackError.message}`);
        }
      }
      throw swapError;
    }
    return result;
  } finally {
    const cleanup = keepBackup ? staging : work;
    try { fs.rmSync(cleanup, { recursive: true, force: true }); }
    catch (error) { console.warn(`Could not clean temporary delivery files at ${cleanup}: ${error.message}`); }
  }
}

export function buildClient(sourceArg, targetArg, root = path.resolve(import.meta.dirname, '..')) {
const config=JSON.parse(fs.readFileSync(path.join(root,'forge.config.json'),'utf8'));
const adapter=JSON.parse(fs.readFileSync(path.join(root,'adapters',config.codexVersion+'.json'),'utf8'));
assert(sourceArg,'Provide the verified official app directory');
const source = path.resolve(sourceArg);
const target = path.resolve(targetArg || path.join(root, 'release', 'package-full'));
// patchSet 由适配器显式声明，避免用某个符号字面量推断客户端代际。旧适配器没有
// 该字段时才回退到符号判断。members 必须由适配器提供：静默回退到 legacy 文件名
// 会把旧补丁套到新客户端上。
const nativeVersion = ['dec12', 'dec15', 'dec18'].includes(adapter.patchSet) ? 'dec09' : adapter.patchSet || (adapter.nativeSymbols?.registryMap === 'QL' ? 'legacy' : 'current');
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
const codexVersion = config.codexVersion;
function patchFailure(feature, moduleName, error) {
  const message = String(error?.message || error);
  if (message.startsWith(`[Codex ${codexVersion}]`)) return error instanceof Error ? error : new Error(message);
  return new Error(`[Codex ${codexVersion}] [${feature}] [${moduleName}] ${message}`, error instanceof Error ? { cause: error } : undefined);
}
function runPatch(feature, moduleName, fn) {
  try { return fn(); } catch (error) { throw patchFailure(feature, moduleName, error); }
}
const degradedCapabilities = Array.isArray(adapter.degradedCapabilities) ? [...adapter.degradedCapabilities] : [];
if (process.env.FAST_NO_PATCH) degradedCapabilities.push({ feature: 'nativePatches', reason: 'FAST_NO_PATCH' });
const payloadManifest = JSON.parse(fs.readFileSync(path.join(root, 'forge-payload.json'), 'utf8'));
const payloadFiles = payloadManifest.files || [];
const forgePayloadSHA256 = payloadManifest.payloadDigest || hash(payloadFiles.map(file => `${file.path}\0${file.bytes}\0${file.sha256}`).sort().join('\n'));
assert.match(forgePayloadSHA256, /^[a-f0-9]{64}$/);
const base = runPatch('core.asar', 'resources/app.asar', () => {
  const bytes = fs.readFileSync(path.join(source, 'resources', 'app.asar'));
  assert.equal(hash(bytes), adapter.baseASARSHA256, 'Base app.asar SHA-256 mismatch');
  return bytes;
});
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
    changed = Buffer.from(guard + (modernMain ? runPatch('core.bootstrap', member, () => patchNov09Main(original.toString(), member)) : original.toString()));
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
    const host = member === members.networkHost, feature = host ? 'core.networkHost' : 'core.network';
    const patch = nativeVersion === 'dec09' ? patchDec09Network : nativeVersion === 'dec08' ? patchDec08Network : nativeVersion === 'dec03' ? patchDec03Network : nativeVersion === 'nov25' ? patchNov25Network : patchNov23Network;
    changed = Buffer.from(runPatch(feature, member, () => patch(original.toString(), host, { codexVersion, feature, module: member })));
  } else if (!process.env.FAST_NO_PATCH && member === members.network && ['oct27', 'oct27b', 'oct29', 'nov09', 'nov12', 'nov16'].includes(nativeVersion)) {
    changed = Buffer.from(patchOct27Network(original.toString(), { version: modernMain ? 'nov09' : nativeVersion }));
  } else if (!process.env.FAST_NO_PATCH && modernMain && member === 'package.json') {
    changed = runPatch('core.package', member, () => {
      const metadata = JSON.parse(original);
      assert.equal(metadata.codexWindowsAppContainedCore, '1', 'Embedded app-server flag changed');
      metadata.codexWindowsAppContainedCore = '0';
      return Buffer.from(JSON.stringify(metadata, null, 2));
    });
  } else if (!process.env.FAST_NO_PATCH && member === members.network) {
    const sourceText = original.toString(), start = sourceText.indexOf(`function ${currentAdapter ? 'Oc' : 'rc'}(`), end = sourceText.indexOf(`function ${currentAdapter ? 'kc' : 'ic'}(`, start);
    assert(start >= 0 && end > start);
    const replacement = currentAdapter
      ? 'function Oc(){let e=tc.flatMap(({configKey:e,envVar:t})=>{let n=process.env[t]?.trim();return n==null||n===``?[]:[`-c`,`${e}=${JSON.stringify(n)}`]}),t=process.env;if(t.CODEX_FORGE_FAST===`1`)e.push(`-c`,`features.fast_mode=true`);if(t.CODEX_FORGE_FAST===`1`&&t.CODEX_FORGE_SPEED===`fast`)e.push(`-c`,`service_tier="fast"`);if(t.CODEX_FAST_IAB===`1`)e.push(`-c`,`desktop.conversationDetailMode="STEPS_COMMANDS"`);if(t.CODEX_FAST_CANVAS===`1`){let n=process.resourcesPath.replace(/\\\\/g,`/`);e.push(`-c`,`mcp_servers.fast_canvas.command=`+JSON.stringify(n+`/cua_node/bin/node.exe`),`-c`,`mcp_servers.fast_canvas.args=`+JSON.stringify([n+`/fast-extension/mcp.cjs`]),`-c`,`mcp_servers.fast_canvas.enabled=true`,`-c`,`mcp_servers.fast_canvas.startup_timeout_sec=25`);if(t.CODEX_FORGE_HOME)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FORGE_HOME=`+JSON.stringify(t.CODEX_FORGE_HOME));if(t.CODEX_FAST_CANVAS_DIR)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FAST_CANVAS_DIR=`+JSON.stringify(t.CODEX_FAST_CANVAS_DIR))}return e.length===0?[...ec,`app-server`,`--analytics-default-enabled`]:[`app-server`,...ec,...e,`--analytics-default-enabled`]}'
      : 'function rc(){let e=[...Os,`app-server`,`--analytics-default-enabled`],t=process.env;for(let n of ks){let r=t[n.envVar]?.trim();r&&e.push(`-c`,n.configKey+`=`+JSON.stringify(r))}if(t.CODEX_FORGE_FAST===`1`)e.push(`-c`,`features.fast_mode=true`);if(t.CODEX_FORGE_FAST===`1`&&t.CODEX_FORGE_SPEED===`fast`)e.push(`-c`,`service_tier="fast"`);if(t.CODEX_FAST_IAB===`1`)e.push(`-c`,`desktop.conversationDetailMode="STEPS_COMMANDS"`);if(t.CODEX_FAST_CANVAS===`1`){let r=process.resourcesPath.replace(/\\\\/g,`/`);e.push(`-c`,`mcp_servers.fast_canvas.command=`+JSON.stringify(r+`/cua_node/bin/node.exe`),`-c`,`mcp_servers.fast_canvas.args=`+JSON.stringify([r+`/fast-extension/mcp.cjs`]),`-c`,`mcp_servers.fast_canvas.enabled=true`,`-c`,`mcp_servers.fast_canvas.startup_timeout_sec=25`);if(t.CODEX_FORGE_HOME)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FORGE_HOME=`+JSON.stringify(t.CODEX_FORGE_HOME));if(t.CODEX_FAST_CANVAS_DIR)e.push(`-c`,`mcp_servers.fast_canvas.env.CODEX_FAST_CANVAS_DIR=`+JSON.stringify(t.CODEX_FAST_CANVAS_DIR))}return e}';
    const withCatalog = patchModelCatalogArgs(replacement);
    changed = Buffer.from(sourceText.slice(0, start) + withCatalog + sourceText.slice(end));
  }
  if (!process.env.FAST_NO_PATCH && member === adapter.members.desktopFeatures) changed = Buffer.from(runPatch('core.desktopFeatures', member, () => patchNov09Main(original.toString(), member)));
  if (!process.env.FAST_NO_PATCH && member === members.metadataGeneration) changed = Buffer.from(runPatch('remoteTitles', member, () => (nativeVersion === 'dec09' ? patchDec09Metadata : nativeVersion === 'dec08' ? patchDec08Metadata : modernHost ? patchNov23Metadata : patchNov09Metadata)(changed.toString(), { codexVersion, module: member })));
  if (!process.env.FAST_NO_PATCH && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from(runPatch('nativeConnection+promptPrediction', member, () => (nativeVersion === 'dec09' ? patchDec09Main : nativeVersion === 'dec08' ? patchDec08Main : patchNativePredictionPolicy)(original.toString(), changed.toString(), adapter.nativePredictionPolicy, { codexVersion, module: member, symbols: adapter.nativeSymbols })));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === members.networkHost) changed = Buffer.from(runPatch('remoteApprovals', member, () => patchRemoteApprovalHost(original.toString(), changed.toString())));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === members.networkHost) changed = Buffer.from(runPatch('modelSources', member, () => patchModelSources(changed.toString())));

  if (!process.env.FAST_NO_PATCH && nativeVersion === 'nov25' && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from(runPatch('remoteApprovals', member, () => patchRemoteApprovalMain(original.toString(), changed.toString(), adapter.nativePredictionPolicy)));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec03' && member === members.networkHost) changed = Buffer.from(runPatch('remoteApprovals+modelSources', member, () => patchDec03ModelSources(patchDec03RemoteHost(original.toString(), changed.toString()))));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec08' && member === members.networkHost) changed = Buffer.from(runPatch('remoteApprovals+modelSources', member, () => patchDec08ModelSources(patchDec08RemoteHost(original.toString(), changed.toString()))));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec09' && member === members.networkHost) changed = Buffer.from(runPatch('remoteApprovals+remoteTitles+modelSources+threadContexts', member, () => patchDec09Host(changed.toString(), { codexVersion, module: member, symbols: adapter.nativeSymbols })));
  if (!process.env.FAST_NO_PATCH && member === adapter.nativeApprovalRouter?.member) changed = Buffer.from(runPatch('remoteApprovals', member, () => patchDec09ApprovalRouter(original.toString(), adapter.nativeApprovalRouter, { codexVersion, module: member })));
  if (!process.env.FAST_NO_PATCH && nativeVersion === 'dec03' && member === adapter.nativePredictionPolicy?.member) changed = Buffer.from(runPatch('remoteApprovals', member, () => patchDec03RemoteMain(original.toString(), changed.toString(), adapter.nativePredictionPolicy)));
  if (!changed.equals(original)) {
    assert(entry.integrity?.algorithm === 'SHA256' && Number.isSafeInteger(entry.integrity.blockSize) && entry.integrity.blockSize > 0,
      `[Codex ${codexVersion}] [core.asar] [${member}] Invalid ASAR member integrity metadata`);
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
const modifiedMembers = modifications.map(item => item.member);
const missingMember = expectedMembers.find(member => !modifiedMembers.includes(member));
const unexpectedMember = modifiedMembers.find(member => !expectedMembers.includes(member));
if (missingMember || unexpectedMember) {
  const member = missingMember || unexpectedMember;
  const owners = Object.entries(adapter.patchFeatures || {}).filter(([, spec]) => spec.modules.includes(member)).map(([feature]) => feature);
  throw patchFailure(owners.join('+') || 'core.asar', member, `Native patch member set changed (${missingMember ? 'missing' : 'unexpected'} member)`);
}
assert.equal(modifiedMembers.length, expectedMembers.length, `[Codex ${codexVersion}] [core.asar] [resources/app.asar] Duplicate patched members`);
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
return stageDelivery(target, staging => {
  fs.cpSync(source, path.join(staging, 'app'), { recursive: true });
  const fd = fs.openSync(path.join(staging, 'app', 'resources', 'app.asar'), 'w');
  const digest = crypto.createHash('sha256');
  try {
    for (const buffer of [prefix, ...payloads]) { fs.writeSync(fd, buffer); digest.update(buffer); }
  } finally { fs.closeSync(fd); }
  const asarSHA256 = digest.digest('hex');
  let webviewResult;
  if (externalWebview) {
    webviewResult = runPatch('core.webview', adapter.webviewArchive, () => {
      const input = fs.readFileSync(path.join(source, 'resources', adapter.webviewArchive));
      if (process.env.FAST_NO_PATCH) {
        const asarSHA256 = hash(input);
        assert.equal(asarSHA256, adapter.baseWebviewASARSHA256, 'Webview ASAR digest changed');
        const headerSHA256 = hash(input.subarray(16, 16 + input.readUInt32LE(12)));
        return { asarSHA256, headerSHA256, oldHeaderSHA256: headerSHA256 };
      }
      const uiDir = path.join(root, 'dist', 'fast-extension', 'ui');
      return patchWebviewAsar(input, adapter,
        fs.readFileSync(path.join(root, 'runtime/native-tabs-renderer.js'), 'utf8'),
        fs.readdirSync(uiDir).map(name => ({ name, bytes: fs.readFileSync(path.join(uiDir, name)) })));
    });
    if (webviewResult.archive) {
      fs.writeFileSync(path.join(staging, 'app', 'resources', adapter.webviewArchive), webviewResult.archive);
      modifications.push(...webviewResult.modifications);
    }
  }
  const exe = runPatch('core.exeIntegrity', 'ChatGPT.exe', () => {
    const bytes = fs.readFileSync(path.join(source, 'ChatGPT.exe'));
    assert.equal(hash(bytes), adapter.baseExecutableSHA256, 'Base ChatGPT.exe SHA-256 mismatch');
    return bytes;
  });
  const oldHash = hash(oldJSON), newHash = hash(json), at = exe.indexOf(Buffer.from(oldHash));
  runPatch('core.exeIntegrity', 'ChatGPT.exe', () => assert(at >= 0 && exe.indexOf(Buffer.from(oldHash), at + 1) < 0, 'ASAR EXE integrity anchor changed'));
  Buffer.from(newHash).copy(exe, at);
  let webviewIntegrityOffset;
  if (webviewResult) {
    webviewIntegrityOffset = exe.indexOf(Buffer.from(webviewResult.oldHeaderSHA256));
    runPatch('core.webviewIntegrity', 'ChatGPT.exe', () => assert(webviewIntegrityOffset >= 0 && exe.indexOf(Buffer.from(webviewResult.oldHeaderSHA256), webviewIntegrityOffset + 1) < 0, 'Webview EXE integrity anchor changed'));
    Buffer.from(webviewResult.headerSHA256).copy(exe, webviewIntegrityOffset);
  }
  fs.writeFileSync(path.join(staging, 'app', 'ChatGPT.exe'), exe);
  const extensionTarget = path.join(staging, 'app', 'resources', 'fast-extension');
  fs.rmSync(extensionTarget, { recursive: true, force: true });
  fs.cpSync(path.join(root, 'dist', 'fast-extension'), extensionTarget, { recursive: true });
  fs.copyFileSync(path.join(root, 'scripts', 'Launch-Codex-Forge.ps1'), path.join(staging, 'Launch-Codex-Forge.ps1'));
  fs.copyFileSync(path.join(root, 'dist', 'CodexForge.exe'), path.join(staging, 'CodexForge.exe'));
  fs.copyFileSync(path.join(root, 'dist', 'CodexForge.exe.config'), path.join(staging, 'CodexForge.exe.config'));
  fs.copyFileSync(path.join(root, 'assets', 'codex-forge.ico'), path.join(staging, 'codex-forge.ico'));
  if (!process.env.FAST_NO_PATCH && modernMain) {
    runPatch('core.cua', globalsPath, () => installCua(source, path.join(staging, 'app'), path.join(root, 'runtime'), adapter.cuaGlobalsSHA256));
  }
  const manifest = {
    product: 'Codex Forge', forgeVersion: config.version, apiVersion: config.apiVersion, fullInstallation: true,
    forgePayloadSHA256, sourceMSIXVersion: config.codexVersion,
    sourceBuildVersion: config.codexBuildVersion || adapter.codexBuildVersion || config.codexVersion,
    baseASARSHA256: hash(base), asarSHA256, headerSHA256: newHash, executableSHA256: hash(exe),
    executableIntegrityOffset: at, integrityChecksEnabled: true, fusesChanged: false,
    degradedCapabilities,
    ...(adapter.patchFeatures ? { patchFeatures: adapter.patchFeatures } : {}),
    modifications,
  };
  if (webviewResult) Object.assign(manifest, {
    baseWebviewASARSHA256: adapter.baseWebviewASARSHA256,
    webviewAsarSHA256: webviewResult.asarSHA256,
    webviewHeaderSHA256: webviewResult.headerSHA256,
    webviewExecutableIntegrityOffset: webviewIntegrityOffset,
  });
  const files = [];
  const receipt = path.join(staging, 'forge-install.json');
  function inventory(dir) {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const file = path.join(dir, entry.name);
      if (entry.isDirectory()) inventory(file);
      else if (file !== receipt) {
        assert(entry.isFile(), `Unexpected staged entry: ${path.relative(staging, file)}`);
        const bytes = fs.readFileSync(file);
        files.push({ path: path.relative(staging, file).replaceAll('\\', '/'), bytes: bytes.length, sha256: hash(bytes) });
      }
    }
  }
  inventory(staging);
  manifest.files = files;
  fs.writeFileSync(receipt, JSON.stringify(manifest, null, 2));
  // Validate the staged bytes and the EXE references before touching the delivery.
  const stagedExe = fs.readFileSync(path.join(staging, 'app', 'ChatGPT.exe'));
  runPatch('core.exeIntegrity', 'ChatGPT.exe', () => assert.equal(hash(stagedExe), manifest.executableSHA256, 'Staged ChatGPT.exe verification failed'));
  function verifyArchive(name, expectedHash, expectedHeader, integrityOffset) {
    const member = 'app/resources/' + name;
    runPatch('core.integrity', member, () => {
      assert.equal(files.find(file => file.path === member)?.sha256, expectedHash, `Inventoried ${name} digest changed`);
      assert.equal(stagedExe.toString('ascii', integrityOffset, integrityOffset + 64), expectedHeader, `Staged ${name} EXE integrity value changed`);
    });
  }
  verifyArchive('app.asar', asarSHA256, newHash, at);
  if (webviewResult) verifyArchive(adapter.webviewArchive, webviewResult.asarSHA256, webviewResult.headerSHA256, webviewIntegrityOffset);
  assert.deepEqual(JSON.parse(fs.readFileSync(receipt, 'utf8')), manifest, 'Staged install manifest changed');
  for (const entry of files) runPatch('core.integrity', entry.path, () => {
    const bytes = fs.readFileSync(path.join(staging, entry.path));
    assert(bytes.length === entry.bytes && hash(bytes) === entry.sha256, 'Staged file digest changed');
  });
  return manifest;
});
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const manifest = buildClient(process.argv[2] || process.env.CODEX_FORGE_SOURCE, process.argv[3]);
  console.log(JSON.stringify({ ...manifest, files: manifest.files.length }, null, 2));
}
