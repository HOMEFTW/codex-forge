'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {ForgeError} = require('./forge-errors.cjs');
const {validateValue, jsonValue, schemaDefinition} = require('./forge-backend-values.cjs');
const protocol = require('./remote-chat-protocol.json');
const METHODS = Object.keys(protocol.requests);
const APPROVAL_METHODS = Object.keys(protocol.responses);
const need = (value, message, code = 'INVALID_ARGUMENT') => { if (!value) throw new ForgeError(code, message); };
const clone = value => jsonValue(value, 800 * 1024);
const object = value => value && typeof value === 'object' && !Array.isArray(value);
async function cancellable(operation, signal) {
  signal?.throwIfAborted();
  let abort;
  const aborted = new Promise((_, reject) => { abort = () => reject(new ForgeError('CANCELLED', '请求已取消')); signal?.addEventListener('abort', abort, {once: true}); });
  try { return await Promise.race([Promise.resolve().then(operation), aborted]); }
  finally { signal?.removeEventListener('abort', abort); }
}
function expand(schema, definitions, depth = 0) {
  need(depth < 32, '原生协议 schema 深度超限');
  if (schema.$ref) return expand(definitions[schema.$ref.slice('#/definitions/'.length)], definitions, depth + 1);
  const copy = {...schema};
  for (const key of ['anyOf', 'oneOf', 'allOf']) if (copy[key]) copy[key] = copy[key].map(item => expand(item, definitions, depth + 1));
  if (copy.properties) copy.properties = Object.fromEntries(Object.entries(copy.properties).map(([key, value]) => [key, expand(value, definitions, depth + 1)]));
  if (copy.items) copy.items = expand(copy.items, definitions, depth + 1);
  if (object(copy.additionalProperties)) copy.additionalProperties = expand(copy.additionalProperties, definitions, depth + 1);
  return copy;
}
const requests = Object.fromEntries(Object.entries(protocol.requests).map(([key, value]) => [key, expand(value.schema, value.definitions)]));
const responses = Object.fromEntries(Object.entries(protocol.responses).map(([key, value]) => [key, expand(value.schema, value.definitions)]));
function localPath(value, directory = false) {
  need(typeof value === 'string' && value.length <= 32767 && !/[\x00-\x1f]/.test(value) && path.isAbsolute(value), '需要本机绝对路径');
  // Network/device paths are not local attachments or workspace roots.
  need(!/^[\\/]{2}/.test(value), '不支持网络或设备路径');
  let stat; try { stat = fs.statSync(value); } catch { throw new ForgeError('INVALID_ARGUMENT', '本机路径不存在'); }
  need(directory ? stat.isDirectory() : stat.isFile(), directory ? '工作路径必须为目录' : '附件必须为本机文件');
}
function existingLocalDirectory(value) {
  try { localPath(value, true); return value; } catch { return null; }
}
function validateRequest(method, params) {
  need(METHODS.includes(method), '未开放的远程聊天方法', 'METHOD_NOT_FOUND');
  need(object(params), 'params 必须为对象');
  validateValue(requests[method], params, method);
  for (const name of ['threadId', 'turnId', 'expectedTurnId', 'ancestorThreadId', 'parentThreadId']) if (params[name] !== undefined && params[name] !== null) need(typeof params[name] === 'string' && /^[\w-]{1,200}$/.test(params[name]), name + ' 无效');
  if (method === 'thread/list') need(params.ancestorThreadId == null || params.parentThreadId == null, 'ancestorThreadId 与 parentThreadId 互斥');
  if (params.limit !== undefined && params.limit !== null) need(params.limit >= 1 && params.limit <= 100, '分页 limit 必须为 1–100');
  if (method === 'thread/items/read') need(params.itemIds.length >= 1 && params.itemIds.length <= 100 && params.itemIds.every(id => id.length > 0), 'itemIds 需要 1–100 个非空 ID');
  if (params.cwd != null) for (const cwd of Array.isArray(params.cwd) ? params.cwd : [params.cwd]) localPath(cwd, true);
  if (params.input) {
    need(params.input.length > 0 && params.input.length <= 64, 'input 需要 1–64 项');
    for (const item of params.input) {
      need(['text', 'localImage', 'localAudio', 'mention', 'skill'].includes(item.type), '仅支持文本与本机附件');
      if (item.type !== 'text') localPath(item.path);
    }
  }
  if (params.collaborationMode) {
    need(['default', 'plan'].includes(params.collaborationMode.mode), '协作模式仅支持 default/plan');
    need(params.collaborationMode.settings.developer_instructions == null, '远程模式不可覆盖开发者指令');
  }
  return params;
}
function validateResponse(request, result, {nativeManager = false} = {}) {
  need(object(result), 'result 必须为对象');
  validateValue(responses[request.method], result, request.method);
  const p = request.params;
  if (request.method === 'item/permissions/requestApproval') {
    need(nativeManager, '权限请求需要原生 manager 审批', 'PERMISSION_DENIED');
    need(result.scope === 'turn', '远程权限仅允许本回合授权');
    need(result.strictAutoReview !== false, '远程回复不可关闭逐次审查');
    const subset = (granted, asked) => {
      if (granted == null || granted === false) return true;
      if (Array.isArray(granted)) return Array.isArray(asked) && granted.every(item => asked.some(value => require('node:util').isDeepStrictEqual(value,item)));
      if (object(granted)) return Object.keys(granted).every(key => Object.hasOwn(asked || {},key) && subset(granted[key],asked[key]));
      return granted === asked;
    };
    need(subset(result.permissions,p.permissions), '授予权限超过原生请求范围');
  } else if (request.method.endsWith('/requestApproval')) {
    need(typeof result.decision === 'string', '远程审批仅支持原生单次或会话决定');
    if (nativeManager) need(['accept','acceptForSession','decline','cancel'].includes(result.decision), '审批决定无效');
    if (result.decision === 'acceptForSession') need(['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(request.method) && p.availableDecisions?.includes('acceptForSession'), '原生请求未声明会话授权');
    if (p.availableDecisions) need(p.availableDecisions.includes(result.decision), '审批决定不在原生允许列表中');
  }
  if (request.method === 'item/tool/requestUserInput') {
    const ids = new Set((p.questions || []).map(q => q.id));
    need(Object.keys(result.answers).every(id => ids.has(id)), '回答包含未知问题');
  }
  if (request.method === 'mcpServer/elicitation/request') {
    need(p.mode !== 'openai/userVerification', '此验证需要在桌面完成', 'PERMISSION_DENIED');
    // Codex Apps has an additional execution-bound confirmation check in its
    // native manager. Keep those approvals in that manager until an adapter
    // can call its public approval actions, rather than bypassing the check.
    need(nativeManager || result.action !== 'accept' || p.serverName !== 'codex_apps', 'Codex Apps 的确认需要在桌面完成', 'PERMISSION_DENIED');
    if (result._meta != null) {
      const persist = result._meta.persist, declared = p._meta?.persist;
      const modes = Array.isArray(declared) ? declared : typeof declared === 'string' ? [declared] : [];
      need(nativeManager && p.mode === 'form' && p._meta?.codex_approval_kind === 'mcp_tool_call' && p._meta?.connector_id === 'computer-use' && result.action === 'accept' && Object.keys(result._meta).length === 1 && ['session','always'].includes(persist) && modes.includes(persist), '原生请求未声明此持久授权');
    }
    if (result.action === 'accept' && p.mode === 'form') { schemaDefinition(p.requestedSchema); validateValue(p.requestedSchema, result.content, 'content'); }
  }
}
class RemoteChat {
  constructor({defaultCwd = () => null, enabled = () => true, modelSources = () => [], contexts = null, maxEvents = 2048, maxBytes = 4 * 1024 * 1024} = {}) {
    Object.assign(this, {defaultCwd, enabled, modelSources, contexts, maxEvents, maxBytes});
    this.connection = null; this.disposers = []; this.waiters = new Set(); this.sequence = 0;
    this.mcpThreads = new Map(); this.usageSnapshots = new Map();
    this.queue = []; this.bytes = 0; this.pending = new Map(); this.claimed = new Set(); this.titleTasks = new Map(); this.reset();
  }
  reset({preserveTitles = false} = {}) {
    if (!preserveTitles) { this.titleTasks.clear(); this.mcpThreads.clear(); this.titleEpoch = (this.titleEpoch || 0) + 1; }
    this.webPlugins?.reset();
    this.predictions?.reset();
    this.epoch = crypto.randomUUID(); this.queue = []; this.bytes = 0; this.floor = this.sequence;
    this.pending.clear(); this.claimed.clear(); this.wake();
  }
  wake() { for (const wake of [...this.waiters]) wake(); }
  connected() { return !!this.connection && (!this.connection.getConnectionState || this.connection.getConnectionState() === 'connected'); }
  setTitleService(service) { this.titleService = service; }
  async nameThread(record, input) {
    const {threadId, epoch, connection} = record, instance = this.managerInstance;
    const current = () => {
      record.check?.();
      need(this.enabled() && this.connected() && this.titleEpoch === epoch && this.connection === connection && this.titleTasks.get(threadId) === record && instance && this.managers?.getCurrent('local') === instance, '标题任务已过期', 'STALE_CONNECTION');
      return true;
    };
    try {
      current();
      const text = input.filter(item => item.type === 'text').map(item => item.text).join('\n').trim().slice(0, 2000);
      if (!text) return;
      const provisional = text.replace(/\s+/g, ' ').slice(0, 60).trim();
      const bridge = await instance.resource.control.openForgeRemoteTitles();
      current();
      const prepared = await bridge.prepare({threadId,provisional},current);
      if (!prepared) return;
      current();
      const generated = await this.titleService.generateTitle({hostId:'local',prompt:require('./thread-title-prompt.cjs').titlePrompt(text),cwd:prepared.cwd,serviceName:prepared.serviceName,readOnlyAppToolAllowlist:[]});
      current();
      record.state = 'writing';
      await bridge.commit({threadId,title:generated?.title?.trim() || provisional,expectedTitle:prepared.expectedTitle},current);
    } catch (error) {
      if (error.code !== 'STALE_CONNECTION') connection.logger?.warning('Forge remote title generation failed', {safe:{threadId},sensitive:{error}});
    } finally { if (this.titleTasks.get(threadId) === record) this.titleTasks.delete(threadId); }
  }
  setScreenshotHost(host) { this.screenshots=host; }
  screenshotStatus(allowed=false) {
    if(!allowed)return {version:1,state:'unavailable',reason:'请在桌面审阅并启用网页聊天的 desktop.capture 截图权限'};
    if(!this.enabled()||!this.connected())return {version:1,state:'unavailable',reason:'桌面连接尚未就绪'};
    return this.screenshots?.status()||{version:1,state:'unavailable',reason:'桌面截图服务尚未连接'};
  }
  async screenshot(args,{signal,check=()=>{},desktopScreenshotAllowed=false}={}) {
    need(object(args)&&Object.keys(args).every(key=>key==='userConfirmed'),'截图参数无效');
    need(args.userConfirmed===true,'需要用户逐次点击获取截屏','PERMISSION_DENIED');
    need(desktopScreenshotAllowed,'未授权桌面截图','PERMISSION_DENIED');
    const connection=this.connection,epoch=this.epoch;
    const guard=()=>{check();signal?.throwIfAborted();need(this.enabled()&&this.connected()&&this.connection===connection&&this.epoch===epoch,'桌面连接或授权已变化','STALE_CONNECTION');};
    guard();const status=this.screenshotStatus(true);need(status.state==='ready',status.reason,'CAPABILITY_UNAVAILABLE');
    const result=await cancellable(()=>this.screenshots.capture({signal,check:guard}),signal);guard();return clone(result);
  }
  setPredictionHost(host) {
    this.predictions?.reset();
    this.predictions = new (require('./remote-prediction.cjs').RemotePredictionViews)({host, available: () => this.enabled() && this.connected(), notify: (method, params) => this.push(method, params)});
  }
  attachManagers(managers) {
    this.managerDispose?.();
    this.managers = managers;
    const dispose = managers.subscribe('local', instance => this.bindManager(instance));
    this.managerDispose = () => { dispose(); this.bindManager(null); this.managers = null; };
    return {dispose: () => { this.managerDispose?.(); this.managerDispose = null; }};
  }
  async bindManager(instance) {
    const generation = this.managerGeneration = (this.managerGeneration || 0) + 1;
    this.approvalLease?.[Symbol.dispose]?.(); this.approvalLease = null;
    this.approvalBridge = null; this.managerInstance = instance; this.approvalsAvailable = false;
    this.reset();
    if (!instance) return;
    const current = () => generation === this.managerGeneration && this.managers?.getCurrent('local') === instance;
    let bridge, subscription;
    try {
      bridge = await instance.resource.control.openForgeRemoteApprovals();
      if (!current()) return;
      subscription = await bridge.subscribe(requests => { if (current() && this.approvalBridge === bridge) this.syncApprovals(requests); });
      if (!current()) { subscription[Symbol.dispose]?.(); return; }
    } catch { if (current()) {
      this.approvalLease?.[Symbol.dispose]?.(); this.approvalLease = null; this.approvalBridge = null;
      this.approvalsAvailable = false; this.reset({preserveTitles:true});
    } return; }
    this.approvalBridge = bridge; this.approvalLease = subscription; this.approvalsAvailable = true;
    // A browser may have bootstrapped while this RPC subscription was opening.
    // Signal its existing resync path, then restore all current native requests.
    this.reset({preserveTitles:true});
    // A transient snapshot failure must not tear down a live subscription.
    // The next bootstrap retries the snapshot, and later native events continue
    // to flow through the subscription.
    try { await this.refreshApprovals(); } catch {}
  }
  syncApprovals(requests) {
    const live = new Set();
    for (const request of this.enabled() ? requests : []) {
      if (!APPROVAL_METHODS.includes(request.method) || !request.params?.threadId) continue;
      live.add(request.id);
      if (this.pending.has(request.id)) continue;
      const record = {...clone(request), epoch:this.epoch, managed:true};
      this.pending.set(record.id,record); this.push('server/request',this.publicRequest(record));
    }
    for (const [id,record] of this.pending) if (record.managed && !live.has(id)) {
      this.pending.delete(id); this.push('serverRequest/resolved',{threadId:record.params.threadId,requestId:id});
    }
  }
  async refreshApprovals({signal, check = () => {}} = {}) {
    const bridge = this.approvalBridge, epoch = this.epoch;
    if (!bridge) return;
    const snapshot = await cancellable(() => { check(); return bridge.snapshot(); },signal);
    check(); signal?.throwIfAborted();
    if (bridge === this.approvalBridge && epoch === this.epoch) this.syncApprovals(snapshot);
  }
  bind(connection) {
    if (connection === this.connection) return;
    for (const dispose of this.disposers.splice(0)) dispose();
    this.connection = connection; this.approvalsAvailable = false; this.reset();
    if (!connection) return;
    this.disposers.push(connection.registerInternalNotificationHandler(event => this.observe(event)));
    this.disposers.push(connection.registerInternalConnectionStateHandler(() => this.reset()));
    this.disposers.push(connection.registerInternalAuthenticatedPrincipalChangeHandler(() => { this.usageSnapshots.clear(); this.reset(); }));
    const service = this, dispatch = connection.dispatchServerRequest, respond = connection.handleClientResponse;
    this.approvalsAvailable = this.managers
      ? !!this.approvalBridge && this.managers.getCurrent('local') === this.managerInstance
      : typeof dispatch === 'function' && typeof respond === 'function';
    if (!this.approvalsAvailable || this.managers) return;
    // Observe only the dispatch AFTER internal/desktop request handlers. Do not
    // register an internal responder (that would steal native review requests).
    const dispatchWrapper = function(request, ...rest) {
      const record = service.capture(request);
      try {
        const result = dispatch.call(this, request, ...rest);
        queueMicrotask(() => { if (record && service.pending.get(record.id) === record) service.push('server/request', service.publicRequest(record)); });
        return result;
      } catch (error) { if (record) service.pending.delete(record.id); throw error; }
    };
    const responseWrapper = async function(message, threadId, guard) {
      const record = [...service.pending.values()].find(item => item.nativeId === message.id);
      if (!record) { if (service.claimed.has(message.id)) return; return respond.call(this, message, threadId, guard); }
      if (record.sending) return;
      record.sending = true;
      const checked = () => {
        if (service.pending.get(record.id) !== record || record.epoch !== service.epoch) return false;
        if (guard?.() === false) return false;
        service.pending.delete(record.id); service.claimed.add(message.id);
        service.push('serverRequest/resolved', {threadId: record.params.threadId, requestId: record.id});
        return true;
      };
      checked.authorize = guard?.authorize;
      try { return await respond.call(this, message, threadId, checked); }
      finally { record.sending = false; }
    };
    connection.dispatchServerRequest = dispatchWrapper; connection.handleClientResponse = responseWrapper;
    this.disposers.push(() => {
      if (connection.dispatchServerRequest === dispatchWrapper) connection.dispatchServerRequest = dispatch;
      if (connection.handleClientResponse === responseWrapper) connection.handleClientResponse = respond;
    });
  }
  capture(request) {
    if (!this.enabled()) return null;
    if (!APPROVAL_METHODS.includes(request.method) || !request.params?.threadId || request.params.mode === 'openai/userVerification') return null;
    if ([...this.pending.values()].some(item => item.nativeId === request.id)) return null;
    this.claimed.delete(request.id);
    if (this.pending.size >= 256) return null; // Native desktop still owns it.
    let params; try { params = clone(request.params); } catch { return null; }
    const record = {id: crypto.randomUUID(), nativeId: request.id, method: request.method, params, epoch: this.epoch};
    this.pending.set(record.id, record); return record;
  }
  publicRequest(record) { return {id: record.id, method: record.method, params: record.params, ...record.remoteApproval ? {remoteApproval:record.remoteApproval} : {}}; }
  observe({method, params = {}}) {
    if (!/^(?:thread\/|turn\/|item\/|hook\/|model\/|serverRequest\/|error$)/.test(method)) return;
    if (method === 'thread/tokenUsage/updated' && typeof params.threadId === 'string' && object(params.tokenUsage)) {
      try {
        const snapshot = clone({threadId:params.threadId,tokenUsage:params.tokenUsage});
        this.usageSnapshots.delete(params.threadId);
        this.usageSnapshots.set(params.threadId, snapshot);
        while (this.usageSnapshots.size > 512) this.usageSnapshots.delete(this.usageSnapshots.keys().next().value);
      } catch { /* Invalid native payloads are not retained as snapshots. */ }
    }
    if (/^thread\/(?:closed|deleted|archived)$/.test(method)) this.mcpThreads.delete(params.threadId);
    if (/^thread\/(?:closed|deleted|archived)$/.test(method) || method === 'thread/name/updated' && this.titleTasks.get(params.threadId)?.state !== 'writing') this.titleTasks.delete(params.threadId);
    if (method === 'serverRequest/resolved') {
      const record = [...this.pending.values()].find(item => item.nativeId === params.requestId);
      if (record) { record.retired = true; this.pending.delete(record.id); this.push(method, {...params, requestId: record.id}); }
      return;
    }
    if (method === 'turn/completed' || /^thread\/(closed|deleted|archived)$/.test(method)) {
      for (const [id, item] of this.pending) if (item.params.threadId === params.threadId && (method !== 'turn/completed' || item.params.turnId === (params.turn?.id || params.turnId))) {
        item.retired = true;
        this.pending.delete(id); this.claimed.add(item.nativeId); this.push('serverRequest/resolved', {threadId: params.threadId, requestId: id});
      }
    }
    this.push(method, params);
  }
  push(method, params) {
    const sequence = ++this.sequence;
    let event; try { event = clone({sequence, method, params}); } catch { this.floor = sequence; this.queue = []; this.bytes = 0; this.wake(); return; }
    const bytes = Buffer.byteLength(JSON.stringify(event));
    if (bytes > 480 * 1024) { this.floor = sequence; this.queue = []; this.bytes = 0; this.wake(); return; }
    this.queue.push({event, bytes}); this.bytes += bytes;
    while (this.queue.length > this.maxEvents || this.bytes > this.maxBytes) { const removed = this.queue.shift(); this.floor = removed.event.sequence; this.bytes -= removed.bytes; }
    while (this.claimed.size > 1024) this.claimed.delete(this.claimed.values().next().value);
    this.wake();
  }
  async events({after = 0, waitMs = 0, connectionEpoch} = {}, {signal, check = () => {}} = {}) {
    need(Number.isSafeInteger(after) && after >= 0 && Number.isSafeInteger(waitMs) && waitMs >= 0 && waitMs <= 20000, '事件游标或等待时间无效');
    const epoch = this.epoch;
    const reset = () => after < this.floor || after > this.sequence || connectionEpoch !== undefined && connectionEpoch !== this.epoch || epoch !== this.epoch;
    check(); signal?.throwIfAborted();
    if (!reset() && after === this.sequence && waitMs) await new Promise((resolve, reject) => {
      const done = () => { clearTimeout(timer); this.waiters.delete(done); signal?.removeEventListener('abort', abort); resolve(); };
      const abort = () => { done(); reject(new ForgeError('CANCELLED', '请求已取消')); };
      const timer = setTimeout(done, waitMs); this.waiters.add(done); signal?.addEventListener('abort', abort, {once: true});
      if (signal?.aborted) abort();
    });
    check(); signal?.throwIfAborted();
    if (reset()) return {events: [], cursor: this.sequence, reset: true, connectionEpoch: this.epoch};
    let size = 0; const events = [];
    for (const item of this.queue) if (item.event.sequence > after) { if (size + item.bytes > 480 * 1024) break; size += item.bytes; events.push(item.event); }
    return clone({events, cursor: events.at(-1)?.sequence ?? this.sequence, reset: false, connectionEpoch: this.epoch});
  }
  hasMcpBinding(threadId) {
    const binding = this.mcpThreads.get(threadId);
    return binding === true || !!(binding && this.contexts.hasMcpStarted(binding));
  }
  async call(method, params, {signal, check = () => {}} = {}, {bindContext = true} = {}) {
    const connection = this.connection, epoch = this.epoch, identityEpoch = this.titleEpoch;
    const guard = () => { check(); signal?.throwIfAborted(); need(this.connected() && connection === this.connection && epoch === this.epoch, '桌面连接已变化，请重新同步', 'STALE_CONNECTION'); };
    guard();
    const lifetime = connection.captureRequestLifetime?.();
    const beforeSend = () => { guard(); lifetime?.(); };
    const result = await cancellable(async () => {
      beforeSend();
      const message = {type:'mcp-request', hostId:'local', request:{id:'forge-web-' + crypto.randomUUID(), method, params}};
      const confirmMcp = method === 'thread/resume' && !this.hasMcpBinding(params.threadId);
      const prepared = bindContext && this.contexts?.prepare(message, {confirmMcp});
      const token = prepared && this.contexts.pending.get(message.request.id);
      try {
        const value = await connection.sendAppServerRequest(method, params, beforeSend, {timeoutMs:20000});
        // The native session may already be running after a browser cancellation.
        // Bind its accepted response even when the browser stopped waiting.
        lifetime?.();
        need(this.connected() && connection === this.connection && identityEpoch === this.titleEpoch, '桌面连接已变化，请重新同步', 'STALE_CONNECTION');
        if (prepared) {
          const binding = this.contexts.response({type:'mcp-response', message:{id:message.request.id, result:value}});
          // A successful resume of an already loaded thread can ignore config.
          if (binding && !this.hasMcpBinding(binding.threadId)) this.mcpThreads.set(binding.threadId, confirmMcp ? token : true);
        }
        return value;
      } catch (error) {
        if (prepared) this.contexts.response({type:'mcp-response', message:{id:message.request.id, error:{message:error.message}}});
        throw error;
      }
    }, signal);
    guard(); return clone(result);
  }
  async request({method, params = {}}, options) {
    params = clone(params);
    if (method === 'thread/start' && typeof params.cwd === 'string' && params.cwd === this.defaultCwd() && !existingLocalDirectory(params.cwd)) delete params.cwd;
    validateRequest(method, params);
    if (method === 'thread/start' && params.cwd == null) { const cwd = existingLocalDirectory(this.defaultCwd()); if (cwd) params.cwd = cwd; }
    if (this.titleService && method === 'thread/start' && params.threadSource == null) params.threadSource = 'user';
    let bindContext = true;
    if (this.contexts && method === 'thread/resume' && !this.hasMcpBinding(params.threadId)) {
      // Unsubscribe only an idle thread. An active thread can already be viewed.
      const current = await this.call('thread/read', {threadId:params.threadId, includeTurns:false}, options);
      const status = current.thread?.status?.type;
      if (status === 'idle') await this.call('thread/unsubscribe', {threadId:params.threadId}, options);
      else if (status && status !== 'notLoaded') bindContext = false;
    }
    if (['thread/name/set','thread/archive','thread/delete'].includes(method)) this.titleTasks.delete(params.threadId);
    const result = await this.call(method, params, options, {bindContext});
    if (this.titleService && method === 'thread/start' && result.thread?.id && !result.thread.ephemeral && !result.thread.parentThreadId && !result.thread.forkedFromId) {
      const threadId = result.thread.id;
      this.titleTasks.set(threadId,{threadId,epoch:this.titleEpoch,connection:this.connection,state:'pending'});
    }
    const title = method === 'turn/start' && this.titleTasks.get(params.threadId);
    if (title?.state === 'pending') { title.state = 'generating'; title.check = options?.check; title.task = this.nameThread(title,params.input); }
    if (method === 'model/list' && Array.isArray(result.data)) {
      const sources = this.modelSources(), {decodeModel} = require('./model-sources.cjs');
      result.data = result.data.map(entry => {
        let selected; try { selected = decodeModel(entry.model); } catch { return entry; }
        const source = selected && sources.find(item => item.id === selected.id);
        return source ? {...entry, modelSource:{id:source.id,name:source.name,model:selected.model}} : entry;
      });
    }
    return clone(result);
  }
  async bootstrap(options={}) {
    await this.refreshApprovals(options);
    const defaults = {model: null, effort: null, serviceTier: null, cwd: existingLocalDirectory(this.defaultCwd())};
    if (this.connected()) {
      const result = await this.call('config/read', {includeLayers: false, cwd: defaults.cwd}, options);
      const config = result.config || {};
      defaults.model = typeof config.model === 'string' ? config.model : null;
      defaults.effort = typeof config.model_reasoning_effort === 'string' ? config.model_reasoning_effort : null;
      defaults.serviceTier = typeof config.service_tier === 'string' ? config.service_tier : null;
    }
    const available = this.connected() && this.approvalsAvailable;
    return {apiVersion: 7, webPlugins: {version:1,state:this.webPlugins?'ready':'unavailable'}, capabilityVersion: 1, hostId: 'local', connected: this.connected(), connectionEpoch: this.epoch, cursor: this.sequence, defaults, methods: METHODS, approvalMethods: available ? APPROVAL_METHODS.filter(method => this.approvalBridge || method !== 'item/permissions/requestApproval') : [], approvalStatus:{state:available ? 'ready' : 'unavailable',reason:available ? null : '原生人工审批通道尚未连接，请在桌面处理'},
      desktopScreenshot:this.screenshotStatus(options.desktopScreenshotAllowed),
      promptPrediction: this.predictions?.status() || {version:1,state:'unavailable',reason:'预测桥尚未连接',maxChars:null,timeoutMs:null}};
  }
  async respond({requestId, threadId, result, userConfirmed}, {signal, check = () => {}} = {}) {
    check(); signal?.throwIfAborted();
    const record = this.pending.get(requestId), connection = this.connection;
    need(record && record.params.threadId === threadId && record.epoch === this.epoch && this.connected(), '人工请求已过期或与聊天不匹配', 'STALE_REQUEST');
    if (record.managed) {
      need(userConfirmed === true, '需要用户逐次确认', 'PERMISSION_DENIED');
      need(record.remoteApproval?.supported, record.remoteApproval?.reason || '此请求需要在桌面完成', 'PERMISSION_DENIED');
      need(!record.sending, '该请求已有回复正在发送', 'STALE_REQUEST');
      const bridge = this.approvalBridge, epoch = this.epoch, instance = this.managerInstance;
      const authorize = () => {
        check(); signal?.throwIfAborted();
        need(this.enabled() && !record.retired && bridge && bridge === this.approvalBridge && connection === this.connection && epoch === this.epoch && this.connected() && this.managers?.getCurrent('local') === instance, '审批连接或授权已变化', 'STALE_CONNECTION');
        return true;
      };
      validateResponse(record,result,{nativeManager:true});
      record.sending = true;
      try {
        const accepted = await cancellable(() => { authorize(); return bridge.respond({requestId,threadId,result:clone(result),userConfirmed:true},authorize); },signal);
        need(accepted === true,'原生连接未接收该回复','STALE_REQUEST');
        if (this.pending.get(requestId) === record) { this.pending.delete(requestId); this.push('serverRequest/resolved',{threadId,requestId}); }
        return {accepted:true};
      } finally { record.sending = false; }
    }
    validateResponse(record, result);
    const epoch = this.epoch; let delivered = false;
    await cancellable(() => { check(); signal?.throwIfAborted(); return connection.handleClientResponse({id: record.nativeId, result: clone(result)}, threadId, () => {
      check(); signal?.throwIfAborted(); need(connection === this.connection && epoch === this.epoch && this.connected(), '审批连接已变化', 'STALE_CONNECTION'); delivered = true; return true;
    }); }, signal);
    need(delivered, '原生连接未接收该回复', 'STALE_REQUEST');
    return {accepted: true};
  }
  usageSnapshot(args, {signal, check = () => {}} = {}) {
    check(); signal?.throwIfAborted();
    need(object(args) && Object.keys(args).length === 1, '参数无效');
    const {threadId} = args;
    need(typeof threadId === 'string' && /^[\w-]{1,200}$/.test(threadId), 'threadId 无效');
    const snapshot = this.usageSnapshots.get(threadId);
    return snapshot ? clone(snapshot) : null;
  }
  dispatch(method, args, options) {
    if (method === 'remoteChat.screenshot') return this.screenshot(args,options);
    if (method === 'remoteChat.plugins') { need(this.webPlugins, '网页插件桥尚未连接', 'CAPABILITY_UNAVAILABLE'); return this.webPlugins.request(args, options); }
    if (method === 'remoteChat.prediction') { need(this.predictions, '预测桥尚未连接', 'CAPABILITY_UNAVAILABLE'); return this.predictions.request(args, options); }
    if (method === 'remoteChat.request') return this.request(args, options);
    if (method === 'remoteChat.events') return this.events(args, options);
    if (method === 'remoteChat.respond') return this.respond(args, options);
    if (method === 'remoteChat.bootstrap') return this.bootstrap(options);
    if (method === 'remoteChat.pending') {
      const pending = () => clone({requests: [...this.pending.values()].map(item => this.publicRequest(item)), cursor: this.sequence, connectionEpoch: this.epoch});
      return this.approvalBridge ? this.refreshApprovals(options).then(pending) : pending();
    }
    if (method === 'remoteChat.usageSnapshot') return this.usageSnapshot(args, options);
    throw new ForgeError('METHOD_NOT_FOUND', '未知远程聊天方法');
  }
  dispose() { this.managerDispose?.(); this.managerDispose = null; this.bind(null); }
}
module.exports = {RemoteChat, METHODS, APPROVAL_METHODS, validateRequest, validateResponse};
