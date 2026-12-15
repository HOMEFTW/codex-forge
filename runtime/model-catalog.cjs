'use strict';
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const {encodeModel}=require('./model-sources.cjs');
// The builtin is beside runtime in the checkout and inside it in the client.
const fastPicker=()=>require(path.join(fs.existsSync(path.join(__dirname,'plugins'))?__dirname:path.dirname(__dirname),'plugins/forge.fast/picker.cjs'));
const MODEL = 'gpt-6.1-sol';
const CONTEXT_WINDOW = 500_000;
const TERRA_MODEL = 'gpt-6.1-terra';
const FAST_TIER = { id: 'priority', name: 'Fast', description: '使用优先处理档位；可用性与计费以模型服务为准。' };
const ULTRA_TIER = { id: 'ultrafast', name: 'Ultrafast', description: '超高速档位；需要模型服务支持，额度与计费以服务方为准。' };
const GPT62_MODELS = [
  { slug: 'gpt-6.2-sol', name: 'GPT-6.2-Sol', description: '面向日常工作、编码与智能体任务。', templates: [MODEL, 'gpt-6-sol', 'gpt-6-astra'] },
  { slug: 'gpt-6.2-astra', name: 'GPT-6.2-Astra', description: '面向高难度项目的推理、编码与电脑操作。', templates: ['gpt-6-astra', MODEL, 'gpt-6-sol'] },
];

function gpt62Descriptors(models) {
  return GPT62_MODELS.flatMap(({ slug, name, description, templates }) => {
    // Keep native descriptor fields and tiers while ensuring Forge Fast remains
    // available when a newer Codex catalog already contains either 6.2 model.
    const existing = models.find(model => model.slug === slug);
    if (existing) {
      if (existing.supported_in_api === false) return [];
      const tiers = Array.isArray(existing.service_tiers) ? existing.service_tiers : [];
      if (!tiers.some(tier => tier.id === 'priority')) existing.service_tiers = [...tiers, { ...FAST_TIER }];
      return [];
    }
    const template = templates.map(id => models.find(model => model.slug === id)).find(Boolean);
    if (!template) return [];
    const levels = (template.supported_reasoning_levels || []).filter(level => !['none', 'minimal'].includes(level.effort));
    if (!levels.length) levels.push({ effort: 'medium', description: 'medium' });
    // API total window 1,050,000 = 922,000 input + 128,000 output. Keep
    // Codex's default input window; never inherit Forge's later 6.1-Sol override.
    // https://developers.openai.com/api/docs/models/gpt-6.2-sol
    // https://developers.openai.com/api/docs/models/gpt-6.2-astra
    return [{ ...template, slug, display_name: name, description, visibility: 'list', supported_in_api: true,
      context_window: Math.min(Number(template.context_window) || 272_000, 922_000), max_context_window: 922_000,
      default_reasoning_level: levels.some(level => level.effort === 'medium') ? 'medium' : levels[0].effort,
      supported_reasoning_levels: levels, service_tiers: [{ ...FAST_TIER }],
      upgrade: null, availability_nux: null }];
  });
}

function terraDescriptor(models) {
  const existing = models.find(model => model.slug === TERRA_MODEL);
  if (existing) return existing;
  const template = ['gpt-6-terra', 'gpt-5.6-terra', MODEL, 'gpt-6-sol']
    .map(slug => models.find(model => model.slug === slug)).find(Boolean);
  if (!template) return null;
  // Keep the compatible Codex descriptor's tool/prompt and context defaults.
  // https://developers.openai.com/api/docs/models/gpt-6.1-terra
  // Terra does not advertise Sol's ultra reasoning level or its Forge 500K override.
  return { ...template, slug: TERRA_MODEL, display_name: 'GPT-6.1-Terra',
    description: '视觉推理、电脑操作与文本写作模型。', default_reasoning_level: 'medium',
    supported_reasoning_levels: ['none', 'low', 'medium', 'high', 'xhigh', 'max'].map(effort => ({ effort, description: effort })),
    service_tiers: [{ ...FAST_TIER }], upgrade: null, availability_nux: null };
}

function readModelCatalog({ codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), catalogPath } = {}) {
  if (!catalogPath) {
    const config = path.join(codexHome, 'config.toml');
    if (fs.existsSync(config)) {
      const top = fs.readFileSync(config, 'utf8').split(/^\s*\[/m)[0];
      const match = top.match(/^\s*model_catalog_json\s*=\s*("(?:[^"\\]|\\.)*"|'[^']*')/m);
      if (match) catalogPath = match[1][0] === '"' ? JSON.parse(match[1]) : match[1].slice(1, -1);
    }
  }
  const source = catalogPath ? path.resolve(codexHome, catalogPath) : path.join(codexHome, 'models_cache.json');
  if (!fs.existsSync(source)) throw Error('未找到模型目录；请先让 Codex 获取模型列表');
  const catalog = JSON.parse(fs.readFileSync(source, 'utf8'));
  if (!Array.isArray(catalog.models)) throw Error('模型目录缺少 models 数组');
  return { source, catalog, fromCache: !catalogPath };
}

function configuredModels({ catalog, fromCache }, { enableTerra = true, enable62Models = true, ultrafastModels = [] } = {}, picker) {
  const models = catalog.models.map(model => ({ ...(picker && fromCache ? picker.refreshCachedModel(model) : model) }));
  // Derive Terra before applying Sol's per-model context override.
  const terra = enableTerra ? terraDescriptor(models) : null;
  const gpt62 = enable62Models ? gpt62Descriptors(models) : [];
  let target = models.find(model => model.slug === MODEL);
  let derived = false;
  if (!target) {
    const template = models.find(model => model.slug === 'gpt-6-sol');
    if (template) {
      target = { ...template, slug: MODEL, display_name: 'GPT-6.1-Sol', visibility: 'list' };
      models.push(target);
      derived = true;
    }
  }
  if (target) {
    target.context_window = CONTEXT_WINDOW;
    target.max_context_window = Math.max(CONTEXT_WINDOW, Number(target.max_context_window) || 0);
    target.effective_context_window_percent = 95;
  }
  if (terra) {
    if (!models.includes(terra)) models.push(terra);
    terra.visibility = 'list';
    terra.supported_in_api = true;
    if (!terra.service_tiers?.some(tier => tier.id === 'priority')) terra.service_tiers = [...(terra.service_tiers || []), { ...FAST_TIER }];
  }
  models.push(...gpt62);
  picker?.addMissingModel(models);
  // Sol's default window is independent of the Fast plugin's optional settings.
  const sol = models.find(model => model.slug === 'gpt-6.2-sol');
  if (sol) {
    const limit = sol.max_context_window;
    sol.context_window = Number.isSafeInteger(limit) && limit > 0 ? Math.min(CONTEXT_WINDOW, limit) : CONTEXT_WINDOW;
  }
  for (const model of models) if (ultrafastModels.includes(model.slug) && picker?.allowUltrafastOverride(model.slug) !== false && !model.service_tiers?.some(tier => tier.id === 'ultrafast')) {
    model.service_tiers = [...(model.service_tiers || []), { ...ULTRA_TIER }];
  }
  if (picker) for (const model of models) picker.configure(model,model.slug,{original:catalog.models.find(m=>m.slug===model.slug)});
  return { models, target, derived };
}

function modelOptions({ settings = {}, ...options } = {}) {
  const { models } = configuredModels(readModelCatalog(options), settings, fastPicker());
  return models.filter(model => model.visibility !== 'hide').map(model => ({
    id: model.slug, name: model.display_name || model.slug,
    fast: !!model.service_tiers?.some(tier => tier.id === 'priority'),
    ultrafast: !!model.service_tiers?.some(tier => tier.id === 'ultrafast'),
  }));
}

function validateModelSelection(settings, options = {}) {
  if (!settings.hiddenModels?.length) return;
  const models = modelOptions({ ...options, settings });
  if (models.length && models.every(model => settings.hiddenModels.includes(model.id))) throw Error('请至少保留一个可选择的模型');
}

// Build a Forge-owned overlay, never change the user's config or model cache.
function prepareModelCatalog({ codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), root = path.join(codexHome, 'forge'), catalogPath, settings = {}, sources=[], reviewCurrentModel=false, picker } = {}) {
  const { source, catalog, fromCache } = readModelCatalog({ codexHome, catalogPath });
  const { models, target, derived } = configuredModels({catalog, fromCache}, settings, picker);
  const hidden = new Set(settings.hiddenModels || []), selectable = models.filter(model => model.visibility !== 'hide');
  // A refreshed catalog can remove the user's last visible model. Keep the picker
  // usable in that case; settings stay intact so the user can revise the selection.
  const visibilityFallback = selectable.length > 0 && selectable.every(model => hidden.has(model.slug));
  if (!visibilityFallback) for (const model of models) if (hidden.has(model.slug)) model.visibility = 'hide';
  if(sources.some(s=>s.enabled&&s.models.length)){
    const template=models.find(m=>m.slug==='gpt-6.2-sol')||models.find(m=>m.visibility!=='hide')||models[0];
    if(!template)throw Error('请先获取默认来源的模型目录');
    for(const source of sources.filter(s=>s.enabled))for(const id of source.models){
      const original=models.find(m=>m.slug===id),known=original||template;
      const levels=source.reasoningLevels?.[id];
      const contextWindow=source.contextWindows?.[id];
      const alias={...known,slug:encodeModel(source.id,id),display_name:source.name+' · '+id,description:'API 来源：'+source.name+'（Responses）',visibility:'list',supported_in_api:true,upgrade:null,availability_nux:null,
        ...(!original?{context_window:128000,max_context_window:128000,service_tiers:[],supported_reasoning_levels:[{effort:'low',description:'low'}],default_reasoning_level:'low'}:{}),
        ...(Number.isSafeInteger(contextWindow)&&contextWindow>0?{context_window:contextWindow,max_context_window:contextWindow}:{}),
        ...(levels?.length?{supported_reasoning_levels:levels.map(effort=>({effort,description:effort})),default_reasoning_level:levels.includes('medium')?'medium':levels[0]}:{})};
      picker?.configure(alias,id,{source,original});
      if(settings.ultrafastModels?.includes(id)&&picker?.allowUltrafastOverride(id,source)!==false&&!alias.service_tiers?.some(tier=>tier.id==='ultrafast'))alias.service_tiers=[...(alias.service_tiers||[]),{...ULTRA_TIER}];
      models.push(alias);
    }
  }
  // Native Guardian resolves this field from the model of each reviewed turn.
  // Keep the complete source alias so its normal routing also selects that Key.
  if (reviewCurrentModel) for (const model of models) {
    model.auto_review_model_override = model.slug;
    // Preserve coverage while replacing fixed-model adaptive scoring with a
    // full native review by the selected model. Native constraints still apply.
    if (model.guardian) model.guardian = Object.fromEntries(Object.entries(model.guardian).map(([key, value]) => [key, value === 'adaptive' ? 'synchronous' : value]));
  }
  const content = JSON.stringify({ ...catalog, models }, null, 2);
  fs.mkdirSync(root, { recursive: true });
  const file = path.join(root, 'model-catalog-500k.json');
  if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== content) {
    const temporary = file + '.' + crypto.randomUUID() + '.tmp';
    try { fs.writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 }); fs.renameSync(temporary, file); }
    finally { fs.rmSync(temporary, { force: true }); }
  }
  return { path: file, source, model: target ? MODEL : null, contextWindow: target ? CONTEXT_WINDOW : null, effectiveWindow: target ? 475_000 : null, derived, visibilityFallback };
}

function applyFastModelSettings({ registry, codexHome, env = process.env, sources=[] }) {
  // Never inherit a stale overlay or Fast flag when settings cannot be read.
  delete env.CODEX_FORGE_MODEL_CATALOG;
  delete env.CODEX_FORGE_VIDEO;
  env.CODEX_FORGE_FAST = '0';
  env.CODEX_FORGE_SPEED = 'native';
  try {
    const enabled = registry.status('forge.fast').enabled;
    const settings = enabled ? registry.settings('forge.fast') : { defaultSpeed: 'native', enableTerra: false, enable62Models: false, hiddenModels: [] };
    env.CODEX_FORGE_FAST = enabled ? '1' : '0';
    if (enabled && settings.videoMode !== 'off') env.CODEX_FORGE_VIDEO = settings.videoMode === 'server' ? 'server' : 'client';
    env.CODEX_FORGE_SPEED = settings.defaultSpeed;
    const result = prepareModelCatalog({ codexHome, root: registry.root, settings, sources:enabled?sources:[], reviewCurrentModel:enabled, picker:enabled?fastPicker():null });
    env.CODEX_FORGE_MODEL_CATALOG = result.path;
    return result;
  } catch (error) { delete env.CODEX_FORGE_MODEL_CATALOG; throw error; }
}
module.exports = { prepareModelCatalog, modelOptions, validateModelSelection, applyFastModelSettings, fastPicker, MODEL, CONTEXT_WINDOW, TERRA_MODEL };
