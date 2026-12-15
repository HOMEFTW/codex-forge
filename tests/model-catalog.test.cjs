const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { prepareModelCatalog } = require('../runtime/model-catalog.cjs');

test('6.2-Sol defaults to 500K for default and extra API sources despite a legacy disabled toggle', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-sol62-default-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const sol = { slug: 'gpt-6.2-sol', context_window: 272000, max_context_window: 922000, effective_context_window_percent: 95 };
  const astra = { slug: 'gpt-6.2-astra', context_window: 272000 };
  const file = path.join(home, 'models_cache.json'), original = JSON.stringify({ models: [sol, astra] });
  fs.writeFileSync(file, original);
  const source = { id: 'a'.repeat(24), name: 'Fixture key', enabled: true, models: [sol.slug, 'vendor-model'] };
  const { encodeModel } = require('../runtime/model-sources.cjs');
  for (const settings of [{}, { sol62Context500k: false }, { sol62Context500k: true }]) {
    const result = prepareModelCatalog({ codexHome: home, settings, sources: [source] });
    const models = JSON.parse(fs.readFileSync(result.path)).models;
    assert.deepEqual(models.find(model => model.slug === sol.slug), { ...sol, context_window: 500000, service_tiers: [{ id: 'priority', name: 'Fast', description: '使用优先处理档位；可用性与计费以模型服务为准。' }] });
    assert.equal(models.find(model => model.slug === encodeModel(source.id, sol.slug)).context_window, 500000);
    assert.equal(models.find(model => model.slug === encodeModel(source.id, 'vendor-model')).context_window, 128000);
    assert.deepEqual(models.find(model => model.slug === astra.slug), { ...astra, service_tiers: [{ id: 'priority', name: 'Fast', description: '使用优先处理档位；可用性与计费以模型服务为准。' }] });
    assert.equal(fs.readFileSync(file, 'utf8'), original);
  }
});

test('unreadable Fast settings clear inherited catalog and Fast startup flags', () => {
  const { applyFastModelSettings } = require('../runtime/model-catalog.cjs');
  const env = { CODEX_FORGE_MODEL_CATALOG: 'stale.json', CODEX_FORGE_FAST: '1', CODEX_FORGE_SPEED: 'fast' };
  const registry = { status: () => ({ enabled: true }), settings: () => { throw Error('invalid settings'); } };
  assert.throws(() => applyFastModelSettings({ registry, env }), /invalid settings/);
  assert.deepEqual(env, { CODEX_FORGE_FAST: '0', CODEX_FORGE_SPEED: 'native' });
});
test('Forge supplies independent Sol 500K defaults without changing the source catalog or config', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-models-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = { models: [{ slug: 'gpt-6-sol', context_window: 272000, max_context_window: 872000, supported_reasoning_levels: [{ effort: 'high' }] }, { slug: 'other', context_window: 128000 }] };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify(source));
  const result = prepareModelCatalog({ codexHome: home });
  const catalog = JSON.parse(fs.readFileSync(result.path));
  assert.deepEqual(catalog.models.slice(0, 2), source.models);
  assert.equal(catalog.models[2].context_window, 500000);
  assert.equal(catalog.models[2].effective_context_window_percent, 95);
  assert.equal(catalog.models.find(model => model.slug === 'gpt-6.2-sol').context_window, 500000);
  const terra = catalog.models.find(model => model.slug === 'gpt-6.1-terra');
  assert.equal(terra.visibility, 'list');
  assert.equal(terra.supported_in_api, true);
  assert.equal(terra.context_window, 272000, 'Terra must not inherit the Sol-only 500K override');
  assert.deepEqual(terra.service_tiers.map(tier => tier.id), ['priority']);
  assert.equal(result.effectiveWindow, 475000);
  assert.equal(result.derived, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'))), source);
  fs.writeFileSync(path.join(home, 'custom.json'), JSON.stringify({ models: [{ slug: 'gpt-6.1-sol', context_window: 100000, display_name: 'Custom Sol', instructions: 'custom' }] }));
  fs.writeFileSync(path.join(home, 'config.toml'), "model_catalog_json = 'custom.json'\n[profiles.test]\nmodel_catalog_json = 'ignored.json'\n");
  const custom = prepareModelCatalog({ codexHome: home });
  assert.equal(custom.derived, false);
  const model = JSON.parse(fs.readFileSync(custom.path)).models[0];
  assert.equal(model.context_window, 500000);
  assert.equal(model.instructions, 'custom');
  assert.equal(model.display_name, 'Custom Sol');
  assert.equal(JSON.parse(fs.readFileSync(path.join(home, 'custom.json'))).models[0].context_window, 100000);
});

test('Terra uses compatible Terra capabilities, current reasoning levels and an explicit Fast tier', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-terra-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = { models: [
    { slug: 'gpt-6-sol', context_window: 272000, base_instructions: 'Sol template' },
    { slug: 'gpt-5.6-terra', display_name: 'Old Terra', description: 'Old description', context_window: 272000,
      base_instructions: 'Terra template', default_reasoning_level: 'ultra',
      supported_reasoning_levels: [{ effort: 'ultra' }], service_tiers: [{ id: 'priority', name: 'Fast', description: 'Old speed claim' }],
      upgrade: { model: 'old-replacement' }, availability_nux: { message: 'Old announcement' } },
  ] };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify(source));
  const result = prepareModelCatalog({ codexHome: home });
  const models = JSON.parse(fs.readFileSync(result.path)).models;
  const terra = models.find(model => model.slug === 'gpt-6.1-terra');
  assert.equal(terra.display_name, 'GPT-6.1-Terra');
  assert.equal(terra.base_instructions, 'Terra template');
  assert.equal(terra.default_reasoning_level, 'medium');
  assert.deepEqual(terra.supported_reasoning_levels.map(level => level.effort), ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(terra.upgrade, null);
  assert.equal(terra.availability_nux, null);
  assert.equal(terra.context_window, 272000);
  assert.deepEqual(terra.service_tiers.map(tier => tier.id), ['priority']);
  assert.notEqual(terra.service_tiers[0].description, 'Old speed claim');
  assert.deepEqual(models.slice(0, 2), source.models);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'))), source);
});

test('an existing Terra descriptor keeps custom capabilities and tiers without requiring a Sol entry', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-terra-native-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const target = { slug: 'gpt-6.1-terra', display_name: 'My Terra', visibility: 'hide', supported_in_api: false,
    context_window: 128000, default_reasoning_level: 'low', supported_reasoning_levels: [{ effort: 'low' }],
    service_tiers: [{ id: 'flex', name: 'Flex', description: 'Custom tier' }], instructions: 'custom' };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [target] }));
  const result = prepareModelCatalog({ codexHome: home });
  const { models } = JSON.parse(fs.readFileSync(result.path));
  assert.equal(models.length, 1);
  assert.deepEqual(models[0], { ...target, visibility: 'list', supported_in_api: true, service_tiers: [...target.service_tiers, models[0].service_tiers[1]] });
  assert.equal(models[0].service_tiers[1].id, 'priority');
  assert.equal(result.contextWindow, null, 'Do not claim a Sol overlay when Sol is absent');
  const repeated = prepareModelCatalog({ codexHome: home, catalogPath: result.path });
  assert.deepEqual(JSON.parse(fs.readFileSync(repeated.path)).models, models);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'))).models, [target]);
});

test('an existing Terra Fast tier and unrelated catalogs are preserved without being rewritten', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-terra-tiers-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const target = { slug: 'gpt-6.1-terra', visibility: 'list', supported_in_api: true, context_window: 128000,
    service_tiers: [{ id: 'priority', name: 'Provider Fast', description: 'Provider terms' }] };
  const source = path.join(home, 'models_cache.json');
  fs.writeFileSync(source, JSON.stringify({ models: [target] }));
  const result = prepareModelCatalog({ codexHome: home });
  assert.deepEqual(JSON.parse(fs.readFileSync(result.path)).models, [target]);
  const unrelated = JSON.stringify({ models: [{ slug: 'unrelated', context_window: 10000 }] });
  fs.writeFileSync(source, unrelated);
  const preserved = prepareModelCatalog({ codexHome: home });
  assert.deepEqual(JSON.parse(fs.readFileSync(preserved.path)).models, JSON.parse(unrelated).models);
  assert.equal(fs.readFileSync(source, 'utf8'), unrelated);
});

test('visibility hides picker entries without removing their descriptors or exposing native hidden models', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-visibility-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = { models: [{ slug: 'gpt-6-sol', visibility: 'list', context_window: 272000 }, { slug: 'internal', visibility: 'hide', instructions: 'internal' }] };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify(source));
  const { modelOptions } = require('../runtime/model-catalog.cjs');
  const settings = { enableTerra: true, hiddenModels: ['gpt-6-sol', 'gpt-6.1-terra'] };
  const result = prepareModelCatalog({ codexHome: home, settings });
  const models = JSON.parse(fs.readFileSync(result.path)).models;
  assert.equal(models.length, 6);
  assert.equal(models.find(m => m.slug === 'gpt-6-sol').visibility, 'hide');
  assert.equal(models.find(m => m.slug === 'gpt-6.1-terra').visibility, 'hide');
  assert.deepEqual(models.find(m => m.slug === 'internal'), source.models[1]);
  assert.deepEqual(modelOptions({ codexHome: home, settings }).map(m => m.id), ['gpt-6-sol', 'gpt-6.1-sol', 'gpt-6.1-terra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-6.3-astra']);
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'))), source);
  const reset = prepareModelCatalog({ codexHome: home, settings: { ...settings, hiddenModels: [] } });
  assert.equal(JSON.parse(fs.readFileSync(reset.path)).models.find(m => m.slug === 'gpt-6-sol').visibility, 'list');
});

test('saving rejects an empty picker while startup recovers if a refreshed catalog removes the last visible model', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-empty-picker-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-5.5', visibility: 'list' }] }));
  const settings = { enableTerra: false, hiddenModels: ['gpt-5.5'] };
  const { validateModelSelection } = require('../runtime/model-catalog.cjs');
  assert.throws(() => validateModelSelection(settings, { codexHome: home }), /至少保留/);
  const result = prepareModelCatalog({ codexHome: home, settings });
  assert.equal(result.visibilityFallback, true);
  assert.equal(JSON.parse(fs.readFileSync(result.path)).models[0].visibility, 'list');
});

test('the Fast plugin owns Terra, visibility and speed settings across disable and re-enable', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-fast-plugin-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify({ models: [{ slug: 'gpt-6-sol', visibility: 'list', context_window: 272000 }] }));
  const { ForgeRegistry } = require('../runtime/forge-registry.cjs');
  const { applyFastModelSettings } = require('../runtime/model-catalog.cjs');
  const config = require('../forge.config.json');
  const options = { root: path.join(home, 'forge'), codexHome: home, bundledRoot: path.join(__dirname, '../plugins'), versions: { codex: config.codexVersion, forge: config.version, apiVersion: config.apiVersion } };
  const registry = new ForgeRegistry(options), env = {};
  assert.deepEqual(registry.settings('forge.fast'), { defaultSpeed: 'fast', videoMode: 'client', enableTerra: true, hiddenModels: [], ultrafastModels: [] });
  registry.settings('forge.fast', { defaultSpeed: 'native', enableTerra: true, hiddenModels: ['gpt-6-sol'] });
  let result = applyFastModelSettings({ registry, codexHome: home, env });
  let models = JSON.parse(fs.readFileSync(result.path)).models;
  assert.equal(models.find(m => m.slug === 'gpt-6-sol').visibility, 'hide');
  assert(models.some(m => m.slug === 'gpt-6.1-terra'));
  assert(models.some(m => m.slug === 'gpt-6.2-sol'));
  assert(models.some(m => m.slug === 'gpt-6.2-astra'));
  assert.equal(env.CODEX_FORGE_FAST, '1'); assert.equal(env.CODEX_FORGE_SPEED, 'native'); assert.equal(env.CODEX_FORGE_VIDEO,'client');
  assert.equal(env.CODEX_FORGE_MODEL_CATALOG, result.path);
  assert.throws(() => registry.settings('forge.fast', { hiddenModels: models.map(m => m.slug) }), /至少保留/);
  assert.deepEqual(registry.settings('forge.fast').hiddenModels, ['gpt-6-sol']);
  registry.setEnabled('forge.fast', false);
  result = applyFastModelSettings({ registry, codexHome: home, env });
  models = JSON.parse(fs.readFileSync(result.path)).models;
  assert(!models.some(m => m.slug === 'gpt-6.1-terra'));
  assert(!models.some(m => m.slug.startsWith('gpt-6.2-')));
  assert.equal(models.find(m => m.slug === 'gpt-6-sol').visibility, 'list');
  assert.equal(models.find(m => m.slug === 'gpt-6.1-sol').context_window, 500000);
  assert.equal(env.CODEX_FORGE_FAST, '0');
  registry.setEnabled('forge.fast', true);
  const reloaded = new ForgeRegistry(options);
  result = applyFastModelSettings({ registry: reloaded, codexHome: home, env });
  assert.equal(JSON.parse(fs.readFileSync(result.path)).models.find(m => m.slug === 'gpt-6-sol').visibility, 'hide');
  reloaded.settings('forge.fast', { enableTerra: false });
  result = applyFastModelSettings({ registry: reloaded, codexHome: home, env });
  assert(!JSON.parse(fs.readFileSync(result.path)).models.some(m => m.slug === 'gpt-6.1-terra'));
  fs.rmSync(path.join(home, 'models_cache.json'));
  assert.throws(() => applyFastModelSettings({ registry: reloaded, codexHome: home, env }), /未找到模型目录/);
  assert.equal(env.CODEX_FORGE_MODEL_CATALOG, undefined);
});

test('6.2 models preserve family capabilities and apply 500K only to Sol', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-gpt62-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const levels = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].map(effort => ({ effort, description: effort }));
  const source = { models: [
    { slug: 'gpt-6.1-sol', context_window: 272000, max_context_window: 872000, base_instructions: 'Sol', supported_reasoning_levels: levels, default_reasoning_level: 'none' },
    { slug: 'gpt-6-astra', context_window: 272000, base_instructions: 'Astra', supported_reasoning_levels: levels, upgrade: { model: 'old' }, availability_nux: { message: 'old' } },
  ] };
  const file = path.join(home, 'models_cache.json'); fs.writeFileSync(file, JSON.stringify(source));
  const result = prepareModelCatalog({ codexHome: home, settings: { hiddenModels: ['gpt-6.2-astra'] } });
  const models = JSON.parse(fs.readFileSync(result.path)).models;
  for (const [slug, instructions] of [['gpt-6.2-sol', 'Sol'], ['gpt-6.2-astra', 'Astra']]) {
    const model = models.find(m => m.slug === slug);
    assert.equal(model.base_instructions, instructions);
    assert.equal(model.context_window, slug === 'gpt-6.2-sol' ? 500000 : 272000);
    assert.equal(model.max_context_window, 922000);
    assert.equal(model.default_reasoning_level, 'medium');
    assert.deepEqual(model.supported_reasoning_levels.map(l => l.effort), ['low', 'medium', 'high', 'xhigh', 'max', 'ultra']);
    assert.deepEqual(model.service_tiers.map(tier => tier.id), ['priority']);
    assert.equal(model.upgrade, null); assert.equal(model.availability_nux, null);
    assert.equal(model.visibility, slug.endsWith('astra') ? 'hide' : 'list');
  }
  assert.equal(models.find(m => m.slug === 'gpt-6.1-sol').context_window, 500000);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), source);
  const repeated = prepareModelCatalog({ codexHome: home, catalogPath: result.path });
  assert.deepEqual(JSON.parse(fs.readFileSync(repeated.path)).models, models, 'Repeated overlays must not duplicate or alter native descriptors');
});

test('legacy 6.2-Sol settings migrate to default 500K while respecting provider limits', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-sol62-window-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const { ForgeRegistry } = require('../runtime/forge-registry.cjs');
  const { applyFastModelSettings } = require('../runtime/model-catalog.cjs');
  const config = require('../forge.config.json');
  const options = { root: path.join(home, 'forge'), codexHome: home, bundledRoot: path.join(__dirname, '../plugins'), versions: { codex: config.codexVersion, forge: config.version, apiVersion: config.apiVersion } };
  const registry = new ForgeRegistry(options), file = path.join(home, 'models_cache.json');
  const sol = { slug: 'gpt-6.2-sol', context_window: 272000, max_context_window: 922000, effective_context_window_percent: 90, supported_reasoning_levels: [{effort:'high'}] };
  const catalog = { models: [sol, { slug: 'gpt-6.2-astra', context_window: 192000 }, { slug: 'gpt-6.1-sol', context_window: 272000 }] };
  fs.writeFileSync(file, JSON.stringify(catalog));
  const settingsFile = path.join(options.root, 'storage', 'forge.fast.settings.json');
  fs.writeFileSync(settingsFile, JSON.stringify({ sol62Context500k: false, defaultSpeed: 'native' }));
  assert.equal(Object.hasOwn(new ForgeRegistry(options).settings('forge.fast'), 'sol62Context500k'), false);
  assert.equal(new ForgeRegistry(options).settings('forge.fast').defaultSpeed, 'native');
  const overlay = () => JSON.parse(fs.readFileSync(applyFastModelSettings({ registry: new ForgeRegistry(options), codexHome: home, env: {} }).path)).models;
  const original = overlay();
  const reviewer = { auto_review_model_override: sol.slug };
  assert.deepEqual(original[0], { ...sol, ...reviewer, context_window: 500000, service_tiers: [{ id: 'priority', name: 'Fast', description: '使用优先处理档位；可用性与计费以模型服务为准。' }] });
  registry.settings('forge.fast', { sol62Context500k: false, defaultSpeed: 'native' });
  assert.equal(Object.hasOwn(JSON.parse(fs.readFileSync(settingsFile)), 'sol62Context500k'), false);
  const on = overlay();
  assert.deepEqual(on, original);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)), catalog);
  registry.setEnabled('forge.fast', false);
  assert.deepEqual(overlay()[0], { ...sol, context_window: 500000 });
  registry.setEnabled('forge.fast', true);
  sol.max_context_window = 320000;
  fs.writeFileSync(file, JSON.stringify(catalog));
  assert.deepEqual(overlay()[0], { ...sol, ...reviewer, context_window: 320000, service_tiers: [{ id: 'priority', name: 'Fast', description: '使用优先处理档位；可用性与计费以模型服务为准。' }] });
  assert.throws(() => registry.settings('forge.fast', { unknownSetting: true }), /未知设置/);
});

test('existing 6.2 descriptors retain provider limits, hidden status, instructions and restricted tiers', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-gpt62-native-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = { models: ['gpt-6.2-sol', 'gpt-6.2-astra'].map(slug => ({ slug, display_name: 'Provider '+slug,
    visibility: 'hide', supported_in_api: false, context_window: 64000, max_context_window: 128000,
    base_instructions: 'Provider', default_reasoning_level: 'high', supported_reasoning_levels: [{ effort: 'high' }],
    service_tiers: [{ id: 'flex', name: 'Provider tier', description: 'Provider limits' }] })) };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify(source));
  const result = prepareModelCatalog({ codexHome: home });
  assert.deepEqual(JSON.parse(fs.readFileSync(result.path)), { models: [{ ...source.models[0], context_window: 128000 }, source.models[1]] });
  assert.deepEqual(JSON.parse(fs.readFileSync(path.join(home, 'models_cache.json'))), source);
});

test('both native network adapters forward the generated catalog as a model catalog override', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../scripts/build-client.mjs'), 'utf8');
  const vm = require('node:vm');
  const { patchModelCatalogArgs } = await import('../scripts/native-fast-patch.mjs');
  assert.throws(() => patchModelCatalogArgs('changed source'));
  const values = [...source.matchAll(/^\s+([?:]) '(function (?:Oc|rc)\(\)\{.*)'[;]?$/gm)];
  assert.equal(values.length, 2);
  for (const match of values) {
    const replacement = vm.runInNewContext("'" + match[2] + "'");
    const patched = patchModelCatalogArgs(replacement);
    const scope = { process: { env: { CODEX_FORGE_MODEL_CATALOG: 'D:/fixture/catalog.json' }, resourcesPath: 'D:/app/resources' }, tc: [], ec: [], Os: [], ks: [] };
    const args = vm.runInNewContext('(' + patched + ')()', scope);
    assert(args.includes('model_catalog_json="D:/fixture/catalog.json"'));
    assert(!args.some(arg => arg.startsWith('model_context_window=')), 'no global per-model limit leak');
  }
});

test('existing GPT-6.2 catalog entries expose Fast while preserving detected service tiers', t => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-62-fast-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const source = { models: [
    { slug: 'gpt-6.2-sol', service_tiers: [{ id: 'standard' }, { id: 'ultrafast' }] },
    { slug: 'gpt-6.2-astra', service_tiers: [{ id: 'standard' }] },
  ] };
  fs.writeFileSync(path.join(home, 'models_cache.json'), JSON.stringify(source));

  const result = prepareModelCatalog({ codexHome: home });
  const models = JSON.parse(fs.readFileSync(result.path)).models;
  const sol = models.find(model => model.slug === 'gpt-6.2-sol');
  const astra = models.find(model => model.slug === 'gpt-6.2-astra');
  assert.deepEqual(sol.service_tiers.map(tier => tier.id), ['standard', 'ultrafast', 'priority']);
  assert.deepEqual(astra.service_tiers.map(tier => tier.id), ['standard', 'priority']);
});

test('official model-picker snapshot follows the adapted Codex and includes Ultra delegation',()=>{
 const snapshot=JSON.parse(fs.readFileSync(path.join(__dirname,'../plugins/forge.fast/official-picker.json'),'utf8'));
 assert.equal(snapshot.codexVersion,'26.1201.5006.0');
 for(const id of ['gpt-6.2-sol','gpt-6.2-astra']){
  const model=snapshot.models.find(item=>item.id===id);assert(model);assert(model.efforts.includes('ultra'));
  assert.equal(model.multiAgentVersion,'v2');assert.equal(model.multiAgentEffort,'xhigh');
 }
});
