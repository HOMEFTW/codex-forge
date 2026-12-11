'use strict';
const fs = require('node:fs'), path = require('node:path');
const { parts, ranges, compatibility, API_VERSIONS } = require('./forge-versions.cjs');
const { CAPABILITIES, normalize: normalizeCapabilities } = require('./forge-capabilities.cjs');
const { SLOTS } = require('./forge-slots.cjs');
const { ForgeError } = require('./forge-errors.cjs');
const api5 = require('./forge-api5-contract.cjs');
const api8 = require('./forge-api8-contract.cjs');
const { schemaDefinition, jsonValue } = require('./forge-backend-values.cjs');
const permissions = new Set([...api8.permissions, ...require('./forge-api7-contract.cjs').permissions, 'remote.control', ...api5.permissions, 'panels', 'sidebar', 'toolbar', 'composer', 'ui', 'devtools', 'conversation.read', 'conversation.title', 'conversation.predict', 'output', 'browser', 'storage', 'settings', 'network', 'events', 'dsh', 'dsh.manage', 'nexus.read', 'nexus.write', 'nexus.script']);
const surfaces = ['sidebar', 'toolbar', 'composer'];
const idPattern = /^[a-z][a-z0-9-]*(?:\.[a-z][a-z0-9-]*)+$/;
const localId = /^[a-zA-Z][\w-]{0,79}$/;
function check(value, message, code = 'INVALID_ARGUMENT') { if (!value) throw new ForgeError(code, message); }
function validateIcon(icon) {
  if (icon === undefined) return;
  check(icon && !Array.isArray(icon) && Object.keys(icon).every(key => ['viewBox', 'paths'].includes(key)) && icon.viewBox === '0 0 24 24', '按钮图标必须使用 0 0 24 24 视图与 SVG 路径');
  check(Array.isArray(icon.paths) && icon.paths.length > 0 && icon.paths.length <= 16 && icon.paths.every(d => typeof d === 'string' && d.length > 0 && d.length <= 2048 && /^[Mm][MmZzLlHhVvCcSsQqTtAaEe0-9+.,\s-]*$/.test(d)), '按钮图标路径无效');
  return { viewBox: icon.viewBox, paths: [...icon.paths] };
}
function safeFile(root, relative) {
  check(typeof relative === 'string' && relative.length < 250 && relative && !/[\x00-\x1f]/.test(relative) && !relative.includes('\\') && !relative.includes(':') && !relative.split('/').some(s => !s || s === '..' || s === '.'), '资源路径必须为包内相对路径');
  const base = fs.realpathSync(root), resolved = fs.realpathSync(path.join(base, relative));
  check(resolved.startsWith(base + path.sep) && fs.statSync(resolved).isFile(), '资源不可越出插件目录');
  return resolved;
}
function validate(input, root, { builtin = false } = {}) {
  check(input && typeof input === 'object' && !Array.isArray(input), '插件清单必须为对象');
  const m = JSON.parse(JSON.stringify(input));
  check(m.schemaVersion === 1 && API_VERSIONS.includes(m.apiVersion), '不支持的清单或 API 版本');
  check(idPattern.test(m.id) && m.id.length <= 100, '插件 ID 使用 publisher.name 格式');
  check(builtin || !m.id.startsWith('forge.'), 'forge.* 是内置插件保留命名空间');
  check(typeof m.name === 'string' && m.name.trim() && m.name.length <= 100, '插件名称无效');
  parts(m.version); ranges(m.compatibility?.forge);
  if (Object.hasOwn(m.compatibility, 'codex')) ranges(m.compatibility.codex);
  check(Array.isArray(m.permissions) && m.permissions.every(p => permissions.has(p)) && new Set(m.permissions).size === m.permissions.length, '插件声明了未知或重复权限');
  check(m.apiVersion>=5 || !m.permissions.some(p=>api5.permissions.includes(p)), '新增宿主权限需要 API 5');
  check(m.apiVersion>=8 || !m.permissions.some(p=>api8.permissions.includes(p)), '新增宿主权限需要 API 8');
  for (const permission of ['agent-sessions.manage','collaboration.room','backend.data']) if (m.permissions.includes(permission))
    check(m.backend && m.permissions.includes('backend.node'), permission + ' 需要声明 backend 和 backend.node');
  check(!m.permissions.includes('collaboration.room') || m.permissions.includes('collaboration.read'), 'collaboration.room 同时需要 collaboration.read');
  for(const [write,read] of [['canvas.write','canvas.read'],['todos.write','todos.read'],['skills.manage','skills.read'],['memory.write','memory.read'],['statistics.detect','statistics.read'],['collaboration.run','collaboration.read'],['files.write','files.read'],['plugins.manage','plugins.read'],['network.request','network'],['settings.write','settings'],['theme.write','theme.read'],['theme.register','theme.read']]) check(!m.permissions.includes(write)||m.permissions.includes(read),`${write} 同时需要 ${read}`);
  check(!m.permissions.includes('nexus.write') || m.permissions.includes('nexus.read'), 'nexus.write 同时需要 nexus.read 权限');
  check(!m.permissions.includes('nexus.script') || m.permissions.includes('nexus.read') && !m.permissions.includes('network'), 'nexus.script 需要 nexus.read，且不能同时使用 network 权限');
  check(!m.permissions.includes('devtools') || (builtin && m.id === 'forge.devtools'), 'devtools 仅限内置 forge.devtools 插件');
  check(!m.permissions.includes('conversation.predict') || (builtin && m.apiVersion >= 4 && m.id === 'forge.prompt-prediction' && m.permissions.includes('conversation.read') && m.permissions.includes('composer')), 'conversation.predict 仅限内置 forge.prompt-prediction，且需要 conversation.read 和 composer 权限');
  if(m.permissions.includes('remote.control')) check(m.apiVersion>=6 && m.permissions.includes('backend.node') && m.backend?.scope==='global', 'remote.control 需要 API 6、backend.node 和 global 后端');
  if(m.permissions.includes('desktop.capture')) check(builtin && m.id==='forge.web-chat' && m.apiVersion>=7 && m.permissions.includes('remote.control') && m.permissions.includes('backend.node') && m.backend?.scope==='global', 'desktop.capture 仅限 API 7 内置 forge.web-chat 的 remote.control global 后端');
  if(m.backend){
    check(m.apiVersion>=5&&m.permissions.includes('backend.node'),'插件后端需要 API 5 和 backend.node');
    check(m.backend&&typeof m.backend==='object'&&!Array.isArray(m.backend)&&Object.keys(m.backend).every(key=>['entry','methods','scope'].includes(key)),'后端声明无效');
    check(typeof m.backend.entry==='string'&&/\.(?:cjs|mjs|js)$/.test(m.backend.entry),'后端入口必须为 JavaScript');safeFile(root,m.backend.entry);
    check(m.backend.methods===undefined||Array.isArray(m.backend.methods)&&m.backend.methods.length<=64&&new Set(m.backend.methods).size===m.backend.methods.length&&m.backend.methods.every(name=>localId.test(name)),'后端方法声明无效');
    check(m.backend.scope===undefined||['global','session'].includes(m.backend.scope),'后端作用域无效');
  }
  if(m.consumes){check(m.apiVersion>=5&&m.permissions.includes('services.call'),'消费服务需要 API 5 和 services.call');check(Array.isArray(m.consumes.services)&&m.consumes.services.length<=64&&m.consumes.services.every(name=>typeof name==='string'&&idPattern.test(name)),'消费服务列表无效');}
  if (m.capabilities !== undefined) {
    check(Array.isArray(m.capabilities) && m.capabilities.length <= 32, 'capabilities 必须为数组');
    const declared = new Set();
    for (const item of m.capabilities) {
      check(item && typeof item === 'object' && !Array.isArray(item), '能力声明必须为对象');
      const unknown = Object.keys(item).find(key => !['name', 'version', 'optional'].includes(key));
      check(!unknown, '未知能力字段：' + unknown);
      check(typeof item.name === 'string' && /^[a-z][a-z0-9.-]{0,79}$/.test(item.name), '能力名称无效');
      const spec = Object.hasOwn(CAPABILITIES, item.name) && (m.apiVersion >= 8 || !Object.hasOwn(api8.capabilities,item.name)) ? CAPABILITIES[item.name] : null;
      const optional = m.apiVersion >= 3 && item.optional === true;
      check(spec || optional, '未知能力：' + item.name);
      check(!declared.has(item.name), '能力重复：' + item.name);
      declared.add(item.name);
      if (item.version !== undefined) check(Number.isSafeInteger(item.version) && item.version > 0, '能力版本必须为正整数');
      if (!spec) check(item.version !== undefined, '未知可选能力必须显式声明版本');
      if (spec && !optional && item.version !== undefined) check(item.version === spec.version, `能力 ${item.name} 版本无效，当前为 ${spec.version}`);
      if (item.optional !== undefined) check(typeof item.optional === 'boolean', '能力 optional 必须为布尔值');
      const required = spec?.permission;
      if (required) check(m.permissions.includes(required), `能力 ${item.name} 需要 ${required} 权限`);
    }
  }
  // 未声明的旧插件按 permissions 推断，保持 0.2.0 的行为不变。
  m.capabilities = normalizeCapabilities(m);
  if (m.dshClient) {
    const d = m.dshClient;
    check(d && typeof d === 'object' && !Array.isArray(d) && typeof d.packageName === 'string' && /^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/.test(d.packageName), 'DSH 客户端清单无效');
    check(m.permissions.includes('dsh') && m.permissions.includes('storage'), 'DSH 客户端需要 dsh 和 storage 权限');
    check(typeof d.entry === 'string' && d.entry.endsWith('.js'), 'DSH 客户端入口必须为 JavaScript');
    safeFile(root, d.entry); if (d.css) { check(d.css.endsWith('.css'), 'DSH 样式入口无效'); safeFile(root, d.css); }
  }
  if (m.entry) { check(m.entry.endsWith('.js'), '入口必须为浏览器 JavaScript'); safeFile(root, m.entry); }
  for (const [id, version] of Object.entries(m.dependencies || {})) { check(idPattern.test(id) && id !== m.id, '依赖 ID 无效'); ranges([version]); }
  const c = m.contributes ||= {}, commands = new Set(), views = new Set(), events = new Set();
  if (c.scopedTools !== undefined) {
    check(m.apiVersion >= 8 && m.permissions.includes('agent-sessions.manage') && m.capabilities.some(item=>item.name==='agent-sessions'&&item.version===1), '线程工具需要 API 8、agent-sessions 能力和 agent-sessions.manage 权限');
    check(Array.isArray(c.scopedTools) && c.scopedTools.length <= 32, '线程工具最多 32 个');
    jsonValue(c.scopedTools, 128 * 1024);
    const names = new Set();
    for (const tool of c.scopedTools) {
      check(tool && Object.keys(tool).every(key=>['name','method','description','inputSchema'].includes(key)) && typeof tool.name==='string' && /^[a-z][a-z0-9_]{0,63}$/.test(tool.name) && !names.has(tool.name), '线程工具名称无效或重复');
      check(typeof tool.method==='string' && m.backend.methods.includes(tool.method) && typeof tool.description==='string' && tool.description.trim() && tool.description.length<=2000 && tool.inputSchema?.type==='object', '线程工具需要已声明的后端方法、简介和对象 schema');
      schemaDefinition(tool.inputSchema); names.add(tool.name);
    }
  }
  for(const [kind,permission]of Object.entries({tools:'tools.register',providers:'llm.providers',services:'services.provide',hooks:'hooks.register',jobs:'jobs.manage'}))if(c[kind]!==undefined){
    check(m.apiVersion>=5&&m.backend&&m.permissions.includes(permission),'后端贡献需要 API 5、backend 和 '+permission);
    check(Array.isArray(c[kind])&&c[kind].length<=64,'后端贡献列表无效');const names=new Set();
    for(const item of c[kind]){
      check(item&&typeof item.name==='string'&&!names.has(item.name),'后端贡献名称无效或重复');names.add(item.name);
      if(kind==='hooks')check(api5.hookNames.includes(item.name),'未知执行钩子');
      else if(kind==='jobs')check(localId.test(item.name)&&(!item.method||localId.test(item.method)),'任务名称或方法无效');
      else check(item.name.startsWith(m.id+'.')&&idPattern.test(item.name),'后端贡献必须使用本插件命名空间');
      check(item.scope===undefined||['global','session'].includes(item.scope),'贡献作用域无效');
      check(item.order===undefined||Number.isSafeInteger(item.order)&&Math.abs(item.order)<=1000,'钩子顺序无效');
      if(kind==='services'&&item.methods)check(Array.isArray(item.methods)&&item.methods.length<=64&&item.methods.every(name=>localId.test(name)),'服务方法无效');
      if(kind==='tools'){const {schemaDefinition}=require('./forge-backend-values.cjs');if(item.inputSchema)schemaDefinition(item.inputSchema);if(item.outputSchema)schemaDefinition(item.outputSchema);}
    }
  }
  if (c.slots !== undefined) {
    check(Array.isArray(c.slots) && c.slots.length <= 32, 'contributes.slots 必须为数组');
    const slotKeys = new Set();
    for (const item of c.slots) {
      check(item && typeof item === 'object' && !Array.isArray(item), 'slot 条目必须为对象');
      const unknown = Object.keys(item).find(key => !['slot', 'id', 'key', 'view'].includes(key));
      check(!unknown, '未知 slot 字段：' + unknown);
      const spec = Object.hasOwn(SLOTS, item.slot) ? SLOTS[item.slot] : null;
      check(spec, '未知 slot：' + String(item.slot));
      check(m.permissions.includes(spec.permission), `slot ${item.slot} 需要 ${spec.permission} 权限`);
      check(localId.test(item.id), 'slot 条目 ID 无效');
      if (spec.kind === 'keyed') check(typeof item.key === 'string' && item.key.length > 0 && item.key.length <= 80, `slot ${item.slot} 需要 key`);
      else check(item.key === undefined, `slot ${item.slot} 不接受 key`);
      check(!slotKeys.has(item.slot + '\0' + (item.key || '')), '同一插件在同一 slot 重复声明');
      slotKeys.add(item.slot + '\0' + (item.key || ''));
      safeFile(root, item.view);
    }
  }
  for (const command of c.commands || []) { check(localId.test(command.id) && !commands.has(command.id), '命令 ID 无效或重复'); commands.add(command.id); check(typeof command.title === 'string' && command.title.length <= 100, '命令标题无效'); }
  for (const event of c.events || []) {
    check(event && typeof event.name === 'string' && /^plugin\.[a-z][a-z0-9.-]*\.[a-z][a-z0-9_.:-]{0,79}$/.test(event.name), '事件名称无效');
    check(event.name.startsWith('plugin.' + m.id + '.') && !events.has(event.name), '事件必须属于本插件且不能重复');
    if (event.title !== undefined) check(typeof event.title === 'string' && event.title.length <= 100, '事件标题无效');
    events.add(event.name);
  }
  if (events.size) check(m.permissions.includes('events'), '声明事件需要 events 权限');
  for (const view of c.panels || []) {
    check(localId.test(view.id) && !views.has(view.id), '面板 ID 无效或重复'); views.add(view.id);
    check(typeof view.title === 'string' && view.title.length <= 100, '面板标题无效');
    check(m.permissions.includes('panels'), '缺少 panels 权限');
    check(!view.placement || view.placement === 'right' || (view.placement === 'expanded' && typeof view.placementReason === 'string' && view.placementReason.length >= 6), '面板默认右侧；全宽例外必须说明功能原因');
    view.placement ||= 'right';
    if (view.builtinPage) check(builtin, '第三方插件不能占用内置页面'); else safeFile(root, view.entry);
  }
  for (const surface of surfaces) for (const item of c[surface] || []) {
    check(m.permissions.includes(surface), '缺少 '+surface+' 权限');
    check(localId.test(item.id) && typeof item.title === 'string' && item.title.length <= 100, '贡献按钮无效');
    validateIcon(item.icon);
    check(commands.has(item.command) || views.has(item.panel), '按钮必须引用本插件命令或面板');
  }
  for (const [key, field] of Object.entries(c.settings?.properties || {})) {
    check(localId.test(key) && ['string', 'boolean', 'number', 'array'].includes(field.type), '设置仅支持 string/boolean/number/string array');
    if (field.type === 'array') {
      check(field.items?.type === 'string' && !field.enum, '数组设置仅支持字符串元素');
      check(field.maxItems === undefined || Number.isInteger(field.maxItems) && field.maxItems > 0 && field.maxItems <= 1000, '数组设置长度无效');
    }
    check(typeof field.title === 'string', '设置字段需要标题');
    if (field.enum) check(Array.isArray(field.enum) && field.enum.length <= 50 && field.enum.every(v => typeof v === field.type), '设置枚举类型不匹配');
  }
  if (m.networkOrigins) { check(m.permissions.includes('network') && Array.isArray(m.networkOrigins), '网络地址需要声明 network 权限'); for (const origin of m.networkOrigins) { const u = new URL(origin); check(u.protocol === 'https:' && u.origin === origin && !u.username && !u.password, '仅支持明确的 HTTPS 网络源'); } }
  check(!m.description || typeof m.description === 'string' && m.description.length <= 20000, '插件描述过长');
  check(!m.changelog || Array.isArray(m.changelog) && m.changelog.length <= 100 && m.changelog.every(c=>c&&typeof c.version==='string'&&(!c.date||typeof c.date==='string')&&Array.isArray(c.items)&&c.items.every(i=>typeof i==='string'&&i.length<10000)), '升级日志无效');
  if(m.update){check(!builtin,'内置插件随 Forge 更新');const u=m.update;check(['github','server'].includes(u.provider),'更新源无效');if(u.provider==='github')check(/^[\w.-]+\/[\w.-]+$/.test(u.repository),'更新仓库无效');else{const url=new URL(u.manifestUrl);check(url.protocol==='https:'&&!url.username&&!url.password,'更新源需为无凭据的 HTTPS URL');}}
  if(commands.size&&!builtin)check(m.entry,'命令需要运行时入口');
  if(c.settings)check(m.permissions.includes('settings'),'缺少 settings 权限');
  if(m.permissions.includes('web.register'))check(m.apiVersion>=7,'web.register 需要 API 7');
  if(c.web!==undefined){
    check(m.apiVersion>=7&&m.permissions.includes('web.register'),'网页注册需要 API 7 和 web.register');
    check(c.web&&typeof c.web==='object'&&!Array.isArray(c.web)&&Object.keys(c.web).every(key=>['panels','methods','events'].includes(key)),'网页声明字段无效');
    for(const key of ['panels','methods','events']){const items=c.web[key]??[];check(Array.isArray(items)&&items.length<=64&&new Set(items).size===items.length&&items.every(value=>typeof value==='string'),'网页贡献列表无效');}
    check(Array.isArray(c.web.panels)&&c.web.panels.every(id=>views.has(id)),'网页面板必须引用本插件面板');
    check((c.web.methods||[]).every(name=>m.backend?.methods?.includes(name)),'网页方法必须引用已声明后端方法');
    check((c.web.events||[]).every(name=>events.has(name)),'网页事件必须引用本插件已声明事件');
  }
  validateSettings(m,{});
  return m;
}
function validateSettings(manifest, value) {
  check(value && typeof value === 'object' && !Array.isArray(value), '设置必须为对象');
  const fields = manifest.contributes?.settings?.properties || {}, result = {};
  for (const key of Object.keys(value)) check(Object.hasOwn(fields, key), '未知设置：'+key);
  for (const [key, field] of Object.entries(fields)) {
    const v = Object.hasOwn(value, key) ? value[key] : field.default;
    if (v === undefined) continue;
    check(field.type === 'array' ? Array.isArray(v) : typeof v === field.type && (field.type !== 'number' || Number.isFinite(v)), '设置类型不符：'+key);
    if (field.type === 'array') check(v.length <= (field.maxItems || 200) && v.every(item => typeof item === 'string' && item.length > 0 && item.length <= (field.items?.maxLength || 200)) && new Set(v).size === v.length, '字符串数组设置无效：'+key);
    check(!field.enum || field.enum.includes(v), '设置值不在选项内：'+key);
    if (typeof v === 'string') check(v.length <= (field.maxLength || 10000), '设置值过长');
    if (typeof v === 'number') check((field.minimum === undefined || v >= field.minimum) && (field.maximum === undefined || v <= field.maximum), '设置数值超出范围');
    result[key] = Array.isArray(v) ? [...v] : v;
  }
  return result;
}
module.exports = { validate, validateSettings, validateIcon, safeFile, compatibility, check, surfaces, idPattern };
