const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const vm = require('node:vm');
const { execFileSync } = require('node:child_process');
const { ForgeRegistry } = require('../runtime/forge-registry.cjs');
const { validate } = require('../runtime/forge-manifest.cjs');
const { validateRelease, checkUpdates, matchUpdate } = require('../runtime/forge-updates.cjs');
const root = path.resolve(__dirname, '..');
const read = relative => JSON.parse(fs.readFileSync(path.join(root, relative), 'utf8'));
const config = read('forge.config.json');
const versions = { codex: config.codexVersion, forge: config.version, apiVersion: config.apiVersion };

test('6710 packaged builder preserves features and combines title and connection hooks', {
  skip: !process.env.FORGE_RELEASE_PAYLOAD || !process.env.FORGE_NATIVE_APP,
  timeout: 120_000,
}, t => {
  const payload = path.resolve(process.env.FORGE_RELEASE_PAYLOAD);
  const source = path.resolve(process.env.FORGE_NATIVE_APP);
  const target = fs.mkdtempSync(path.join(root, 'output', 'forge-release-client-'));
  t.after(() => fs.rmSync(target, { recursive: true, force: true }));
  execFileSync(process.execPath, [path.join(payload, 'scripts/build-client.mjs'), source, target], { windowsHide: true, timeout: 90_000 });

  const installation = JSON.parse(fs.readFileSync(path.join(target, 'forge-install.json'), 'utf8'));
  const adapter = read('adapters/' + installation.sourceMSIXVersion + '.json');
  const { desktopFeatures, metadataGeneration } = adapter.members;
  assert.notEqual(desktopFeatures, metadataGeneration);
  assert.equal(metadataGeneration, adapter.nativePredictionPolicy.member);
  assert.equal(installation.sourceMSIXVersion,config.codexVersion);
  assert.equal(installation.sourceBuildVersion,config.codexBuildVersion);
  assert.deepEqual(installation.degradedCapabilities,[]);
  assert.equal(installation.modifications.filter(({ member }) => member === desktopFeatures).length, 1);
  assert.equal(installation.modifications.filter(({ member }) => member === metadataGeneration).length, 1);
  assert.equal(installation.modifications.filter(({ member }) => member === adapter.nativePredictionPolicy.member).length, 1);

  const archive = fs.readFileSync(path.join(target, 'app/resources/app.asar'));
  const header = JSON.parse(archive.subarray(16, 16 + archive.readUInt32LE(12)));
  const entry = metadataGeneration.split('/').reduce((parent, name) => parent.files[name], header);
  const offset = 8 + archive.readUInt32LE(4) + Number(entry.offset);
  const patched = archive.toString('utf8', offset, offset + entry.size);
  // Exercise the same factory/reader pair as the native title service.
  const factory = patched.match(/class aN\{#J;constructor\(e\)\{this\.#J=e\}static read=e=>e\.#J\}function aB\(e\)\{return\(\.\.\.t\)=>new aN\(e\(\.\.\.t\)\)\}/);
  assert(factory && patched.includes('aZ=aN.read;'));
  assert.equal(vm.runInNewContext(factory[0]+';const aZ=aN.read; aZ(aB(prompt=>({prompt}))("title")).prompt'), 'title');
  const features = desktopFeatures.split('/').reduce((parent, name) => parent.files[name], header);
  const start = 8 + archive.readUInt32LE(4) + Number(features.offset);
  assert(archive.toString('utf8', start, start + features.size).includes('browserPane:process.env.CODEX_FAST_IAB'));
  for (const hook of ['attachNativePredictionPolicy','attachNativeConnection','attachNativeRemoteTitles','attachNativeRemoteApprovals']) {
    assert.equal(patched.split('.'+hook+'(').length, 2, hook);
  }
  assert(patched.includes('getThreadDefaults:async t=>({...await async function'));
  assert(patched.includes('["mcp_servers."+e+".enabled",!1]'));
  if (adapter.nativeApprovalRouter) {
    const member = adapter.nativeApprovalRouter.member;
    assert.equal(installation.modifications.filter(entry => entry.member === member).length, 1);
    const router = member.split('/').reduce((parent, name) => parent.files[name], header);
    const offset = 8 + archive.readUInt32LE(4) + Number(router.offset);
    const code = archive.toString('utf8', offset, offset + router.size);
    assert(code.includes('{authorize:forgeAuthorize}'));
    assert(code.includes('this.replies.send(e,t,n.admission,r,e=>this.manager?.onRequest(e),forgeAuthorize)'));
    const control = adapter.members.networkHost.split('/').reduce((parent, name) => parent.files[name], header);
    const pos = 8 + archive.readUInt32LE(4) + Number(control.offset);
    assert(archive.toString('utf8',pos,pos + control.size).includes('manager:this.#M,router:this.#D,assertCurrent:this.#$,lease:em.u'));
  }
});

test('API 8 host metadata and SDK agree while the API 7 builtins remain compatible', t => {
  assert.equal(config.version, '0.10.17'); assert.equal(config.apiVersion, 8);
  assert.equal(config.codexVersion, '26.1218.6710.0');
  const npmVersion = config.version.replace(/^(\d+\.\d+\.\d+)\.(\d+)$/, '$1+rev.$2');
  assert.equal(read('package.json').version, npmVersion);
  const lock = read('package-lock.json');
  assert.equal(lock.version, npmVersion); assert.equal(lock.packages[''].version, npmVersion);
  for (const name of fs.readdirSync(path.join(root, 'adapters'))) {
    const adapter = read('adapters/' + name);
    assert.equal(adapter.forgeVersion, config.version); assert.equal(adapter.apiVersion, ['26.1201.5006.0','26.1209.2770.0','26.1209.4107.0','26.1212.2500.0','26.1212.4238.0','26.1215.2850.0','26.1215.4371.0','26.1215.8310.0','26.1218.5643.0',config.codexVersion].includes(adapter.codexVersion)?8:7);
  }
  assert.deepEqual(read('sdk/plugin.schema.json').properties.apiVersion.enum, [1,2,3,4,5,6,7,8]);
  const window = { parent: { postMessage() {} }, addEventListener() {} };
  vm.runInNewContext(fs.readFileSync(path.join(root, 'runtime/forge-sdk.js'), 'utf8'), { window, parent: window.parent, setTimeout() {}, clearTimeout() {} });
  assert.equal(window.CodexForge.apiVersion, config.apiVersion);
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-api4-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const registry = new ForgeRegistry({ root: home, bundledRoot: path.join(root, 'plugins'), versions });
  const state = registry.list(); assert.deepEqual(state.errors, []); assert.equal(state.plugins.length, 11);
  assert(!state.plugins.some(plugin => ['forge.nexus','homeftw.nexus','forge.skills','homeftw.codeg-skills'].includes(plugin.id)));
  for (const plugin of state.plugins) {
    assert.equal(plugin.apiVersion, plugin.id === 'forge.agent-room' ? 8 : 7); assert.equal(plugin.version, config.version);
    assert.equal(plugin.enabled, !['forge.web-chat', 'forge.agent-room'].includes(plugin.id), plugin.id + ': ' + plugin.reasons.join(';'));
  }
  assert.equal(require('../runtime/forge-bundles.cjs').loadBundle(path.join(root, 'bundles/forge.builtin'), {builtin:true}).version, config.version);
  assert(new RegExp(read('sdk/plugin.schema.json').properties.version.pattern).test(config.version));
  const { entries } = read('bundles/forge.builtin/bundle.patch.json');
  assert.deepEqual(entries.map(item => item.id).sort(), state.plugins.map(item => item.id).sort());
  assert.equal(entries.find(item => item.id === 'forge.agent-room').enabled, false);
  assert.equal(read('examples/hello-forge/plugin.json').apiVersion, 5);
});

for (const apiVersion of [1, 2, 3]) test(`API ${apiVersion} manifests preserve data and still require a compatible Forge range`, t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-api4-migration-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const pluginRoot = path.join(home, 'plugins/test.legacy'); fs.mkdirSync(pluginRoot, { recursive: true });
  const manifest = { schemaVersion: 1, apiVersion, id: 'test.legacy', name: 'Legacy', version: '1.0.0', compatibility: { codex: [config.codexVersion], forge: ['>=0.1.0 <0.5.0'] }, permissions: ['storage'] };
  fs.writeFileSync(path.join(pluginRoot, 'plugin.json'), JSON.stringify(manifest));
  assert.equal(validate(manifest, pluginRoot).apiVersion, apiVersion);
  assert.throws(() => validate({ ...manifest, apiVersion: 9 }, pluginRoot), /API/);
  const registry = new ForgeRegistry({ root: home, bundledRoot: path.join(home, 'empty'), versions });
  const data = path.join(home, 'storage/test.legacy.json'); fs.writeFileSync(data, '{"user":"keep"}');
  assert.deepEqual(registry.list().errors, []);
  assert.equal(registry.status(manifest.id).enabled, false);
  assert.match(registry.status(manifest.id).reasons.join(';'), /forge .*不在声明兼容范围内/);
  assert.throws(() => registry.setEnabled(manifest.id, true), /forge .*不在声明兼容范围内/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(pluginRoot, 'plugin.json'))).apiVersion, apiVersion);
  assert.equal(fs.readFileSync(data, 'utf8'), '{"user":"keep"}');
});

test('API 4 runtime updater reads mixed API 1/2/3 history and checks target plugin compatibility', async () => {
  const repository = 'test/forge';
  const release = { schemaVersion: 3, platform: 'win32-x64', apiVersion: 3, forgeVersion: '0.4.0', codexVersion: config.codexVersion, codexBuildVersion: config.codexBuildVersion, repository, distribution: 'msi-portable', containsOfficialClient: false, url: 'https://github.com/test/forge/releases/download/v0.4.0/Forge.msi', sha256: 'a'.repeat(64), bytes: 100, portableUrl: 'https://github.com/test/forge/releases/download/v0.4.0/Forge.zip', portableSha256: 'b'.repeat(64), portableBytes: 200 };
  const history = [release, { ...release, apiVersion: 2, forgeVersion: '0.3.4' }, { ...release, apiVersion: 1, forgeVersion: '0.2.0' }];
  for (const item of history) assert.equal(validateRelease(item, repository).apiVersion, item.apiVersion);
  assert.throws(() => validateRelease({ ...release, apiVersion: 9 }, repository), /格式不兼容/);
  const feed = history.map(item => ({ assets: [{ name: 'codex-forge-release.json', browser_download_url: 'https://github.com/test/forge/releases/download/v' + item.forgeVersion + '/codex-forge-release.json' }] }));
  const oldConfig = { ...config, version: '0.3.4', apiVersion: 2, githubRepository: repository };
  const result = await checkUpdates({ config: oldConfig, plugins: [], readJSON: async url => url.includes('windows-store-update') ? { schemaVersion: 1, packageIdentity: 'OpenAI.Codex', storeProductId: '9PLM9XGG6VKS', buildVersion: config.codexBuildVersion } : url.includes('api.github.com') ? feed : history.find(item => url.includes('/v' + item.forgeVersion + '/')) });
  assert.equal(result.plan.forgeVersion, '0.4.0'); assert.equal(result.plan.apiVersion, 3);
  const external = { id: 'test.legacy', name: 'Legacy', apiVersion: 2, compatibility: { codex: [config.codexVersion], forge: ['>=0.3.0 <0.5.0'] } };
  const blocked = matchUpdate({ config: oldConfig, plugins: [external], releases: [release] });
  assert.equal(blocked.plan, null); assert.match(blocked.candidates[0].reasons.join(';'), /当前 3/);
  assert.equal(matchUpdate({ config: oldConfig, plugins: [{ ...external, apiVersion: 3 }], releases: [release] }).plan.forgeVersion, '0.4.0');
});

test('current update matcher accepts older installations with migrated independent API 4 plugins', () => {
  const release = { schemaVersion: 3, platform: 'win32-x64', apiVersion: config.apiVersion, forgeVersion: config.version, codexVersion: config.codexVersion, codexBuildVersion: config.codexBuildVersion, repository: config.githubRepository, distribution: 'msi-portable', containsOfficialClient: false, url: `https://github.com/${config.githubRepository}/releases/download/v${config.version}/Forge.msi`, sha256: 'a'.repeat(64), bytes: 100, portableUrl: `https://github.com/${config.githubRepository}/releases/download/v${config.version}/Forge.zip`, portableSha256: 'b'.repeat(64), portableBytes: 200 };
  validateRelease(release, config.githubRepository);
  const previous = { ...config, version: '0.4.0' };
  const plugin = { id: 'example.notes', name: 'Notes', apiVersion: 4, compatibility: { codex: [config.codexVersion], forge: ['>=0.6.0 <0.11.0'] } };
  assert.equal(matchUpdate({ config: previous, plugins: [plugin], releases: [release] }).plan.forgeVersion, config.version);
  const pinned = { ...plugin, compatibility: { ...plugin.compatibility, forge: ['0.4.0'] } };
  assert.equal(matchUpdate({ config: previous, plugins: [pinned], releases: [release] }).plan, null);
});
