'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const {ForgeError} = require('./forge-errors.cjs');
const {validateValue, jsonValue, schemaDefinition} = require('./forge-backend-values.cjs');
const protocol = require('./remote-chat-protocol.json');
const METHODS = Object.keys(protocol.requests);
const APPROVAL_METHODS = Object.keys(protocol.responses);
const need = (value, message, code = 'INVALID_ARGUMENT') => { if (!value) throw new ForgeError(code, message); };
const clone = value => jsonValue(value, 800 * 1024);

// Native deferral can leave the full MCP result in a history page. Keep the
// original in Codex and let thread/items/read retrieve it when expanded.
function historyPage(result, defer) {
  if (!defer || !Array.isArray(result?.data)) return result;
  return {...result, data: result.data.map(entry => {
    const item = entry.item;
    if (entry.outputDeferred || !item?.id || item.status !== 'completed') return entry;
    if (defer.mcpToolCall && item.type === 'mcpToolCall' && item.result && !item.error && !item.result.isError) {
      const encoded = JSON.stringify(item.result);
      if (Buffer.byteLength(encoded) <= 16 * 1024) return entry;
      // Media is shown outside the collapsed tool details, including images
      // nested in JSON text. Preserve it on the initial page.
      if (/"(?:type|mimeType)"\s*:\s*"(?:image|inputImage|input_image|audio|inputAudio)/i.test(encoded.replaceAll('\\"','"'))) return entry;
      return {...entry, outputDeferred:true, item:{...item, result:null}};
    }
    if (defer.commandExecution && item.type === 'commandExecution' && item.exitCode === 0
        && typeof item.aggregatedOutput === 'string' && Buffer.byteLength(item.aggregatedOutput) > 16 * 1024)
      return {...entry, outputDeferred:true, item:{...item, aggregatedOutput:null}};
    return entry;
  })};
}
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
function validateRequest(method, params) {
  need(METHODS.includes(method), '未开放的远程聊天方法', 'METHOD_NOT_FOUND');
  need(object(params), 'params 必须为对象');
  validateValue(requests[method], params, method);
  for (const name of ['threadId', 'turnId', 'expectedTurnId', 'ancestorThreadId', 'parentThreadId']) if (params[name] !== undefined && params[name] !== null) need(typeof params[name] === 'string' && /^[\w-]{1,200}$/.test(params[name]), name + ' 无效');
  if (method === 'skills/list') {
    need(Array.isArray(params.cwds) && params.cwds.length <= 1, '只查询当前工作目录的技能');
    for (const cwd of params.cwds) localPath(cwd, true);
  }
  if (method === 'thread/goal/set') need(params.origin === 'user' && params.objective?.trim(), '请输入目标');
  if (method === 'project/create') {
    need(params.name.trim() && params.idempotencyKey.trim(), '项目名称和请求标识不能为空');
    need(params.roots.length === 1 && Object.keys(params.roots[0]).length === 1, '请选择一个项目文件夹');
    localPath(params.roots[0].path, true);
  }
  if (method === 'project/delete' || method === 'thread/metadata/update') {
    need((method === 'thread/metadata/update' && params.projectId === '') ||
      (typeof params.projectId === 'string' && /^[\w-]{1,200}$/.test(params.projectId)), '项目 ID 无效');
  }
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
function nativeApprovalScopes(request) {
  const p = request.params;
  if (['item/commandExecution/requestApproval','item/fileChange/requestApproval'].includes(request.method) && Array.isArray(p.availableDecisions) && p.availableDecisions.includes('acceptForSession')) return {acceptForSession:true};
  if (request.method === 'mcpServer/elicitation/request' && p.mode === 'form') {
    const advertised = p._meta?.persist;
    const persist = ['session','always'].filter(mode => advertised === mode || Array.isArray(advertised) && advertised.includes(mode));
    if (persist.length) return {persist};
  }
  return {};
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
    if (nativeManager) need(['accept','decline','cancel'].includes(result.decision) || result.decision === 'acceptForSession' && nativeApprovalScopes(request).acceptForSession, '会话级审批必须由原生请求明确允许');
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
      const allowed = nativeApprovalScopes(request).persist?.includes(result._meta?.persist);
      need(nativeManager && result.action === 'accept' && object(result._meta) && Object.keys(result._meta).length === 1 && allowed, '原生请求未允许此持久确认', 'PERMISSION_DENIED');
    }
    if (result.action === 'accept' && p.mode === 'form') { schemaDefinition(p.requestedSchema); validateValue(p.requestedSchema, result.content, 'content'); }
  }
}
// Only a thread/read that captured a completed turn issues a writable receipt.
const desktopBadge = (unread,revision = 'desktop:badge') => ({
  firstUnread:unread ? {type:'threadStart'} : null,revision
});
class RemoteChat {
  constructor({defaultCwd = () => null, enabled = () => true, modelSources = () => [], hostConnection, maxEvents = 2048, maxBytes = 4 * 1024 * 1024} = {}) {
    Object.assign(this, {defaultCwd, enabled, modelSources, hostConnection, maxEvents, maxBytes});
    this.connection = null; this.disposers = []; this.waiters = new Set(); this.sequence = 0;
    this.queue = []; this.bytes = 0; this.pending = new Map(); this.claimed = new Set(); this.titleTasks = new Map();
    this.edits = new Set();
    this.desktopReceipts = new Map();
    this.approvalSubmissions = new Map();
    this.reset();
  }
  reset({preserveTitles = false} = {}) {
    if (!preserveTitles) { this.titleTasks.clear(); this.titleEpoch = (this.titleEpoch || 0) + 1; }
    this.approvalSnapshotError = null;
    this.approvalSnapshotReady = false;
    this.desktopReceipts.clear();
    this.epoch = crypto.randomUUID(); this.queue = []; this.bytes = 0; this.floor = this.sequence;
    this.pending.clear(); this.claimed.clear(); this.approvalSubmissions.clear(); this.wake();
    this.webPlugins?.reset();
    try { this.predictions?.reset(); }
    catch (error) { this.connection?.logger?.warning('Forge remote prediction reset failed', {sensitive:{error}}); }
  }
  approvalStatus() {
    if (!this.connected() || !this.approvalsAvailable || this.managers && !this.managerCurrent()) return {state: 'unavailable', reason: '原生人工审批通道尚未连接，请在桌面处理'};
    if (this.approvalSnapshotError) return {state: 'degraded', reason: this.approvalSnapshotError};
    if (this.approvalBridge && !this.approvalSnapshotReady) return {state: 'degraded', reason: '正在同步审批状态'};
    return {state: 'ready', reason: null};
  }
  titleStatus() {
    const ready = this.connected() && typeof this.titleService?.generateTitle === 'function' && !this.titleBridgeFailed
      && typeof this.managerInstance?.resource?.control?.openForgeRemoteTitles === 'function'
      && this.managerCurrent();
    return {state: ready ? 'ready' : 'unavailable', reason: ready ? null : '原生标题服务尚未连接'};
  }
  wake() { for (const wake of [...this.waiters]) wake(); }
  connected() { return !!this.connection && (!this.connection.getConnectionState || this.connection.getConnectionState() === 'connected'); }
  managerCurrent(instance = this.managerInstance) {
    return !!instance && (!instance.connection || this.connection === instance.connection)
      && this.managers?.getCurrent('local') === instance;
  }
  setTitleService(service) {
    this.titleService = service;
    this.titleBridgeFailed = false;
    this.titleTasks.clear();
    this.titleEpoch++;
  }
  async regenerateTitle({threadId}, options = {}) {
    need(this.titleStatus().state === 'ready', '原生标题服务尚未连接', 'CAPABILITY_UNAVAILABLE');
    need(!this.titleTasks.has(threadId), '标题生成中，请稍后再试');
    const record = {threadId,epoch:this.titleEpoch,connection:this.connection,state:'generating',retry:true,
      check:()=>{options.check?.();options.signal?.throwIfAborted();}};
    this.titleTasks.set(threadId,record);
    try {
      const {thread} = await this.request({method:'thread/read',params:{threadId,includeTurns:false}},options);
      const text = thread?.preview?.trim();
      need(thread?.id === threadId && !thread.ephemeral && text && thread.name === text.replace(/\s+/g,' ').slice(0,60).trim(),
        '当前标题已修改或缺少首条消息，已保留原标题');
      return await this.nameThread(record,[{type:'text',text}]);
    } finally { if (this.titleTasks.get(threadId) === record) this.titleTasks.delete(threadId); }
  }
  async nameThread(record, input) {
    const {threadId, epoch, connection} = record, instance = this.managerInstance;
    const current = () => {
      record.check?.();
      need(this.enabled() && this.connected() && this.titleEpoch === epoch && this.connection === connection && this.titleTasks.get(threadId) === record && this.managerCurrent(instance), '标题任务已过期', 'STALE_CONNECTION');
      return true;
    };
    try {
      current();
      const text = input.filter(item => item.type === 'text').map(item => item.text).join('\n').trim().slice(0, 2000);
      if (!text) return;
      const provisional = text.replace(/\s+/g, ' ').slice(0, 60).trim();
      let bridge;
      try { bridge = await instance.resource.control.openForgeRemoteTitles(); }
      catch (error) { current(); this.titleBridgeFailed = true; throw error; }
      current();
      this.titleBridgeFailed = false;
      const prepared = await bridge.prepare({threadId,provisional,retry:record.retry},current);
      if (record.retry) need(prepared, '标题已变化，已保留当前标题');
      if (!prepared) return;
      current();
      const generated = await this.titleService.generateTitle({hostId:'local',prompt:require('./thread-title-prompt.cjs').titlePrompt(text),cwd:prepared.cwd,serviceName:prepared.serviceName,readOnlyAppToolAllowlist:[]});
      current();
      record.state = 'writing';
      const title = generated?.title?.trim();
      if (record.retry) need(title && title !== provisional, '未生成新标题，已保留原标题');
      const written = await bridge.commit({threadId,title:title || provisional,expectedTitle:prepared.expectedTitle,retry:record.retry},current);
      if (record.retry) {
        need(written, '标题已变化，已保留当前标题');
        return {title};
      }
    } catch (error) {
      if (record.retry) throw error;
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
  ensureManagers(managers) {
    if (!managers) return;
    if (this.managers === managers && this.managerDispose) return;
    this.managerDispose?.();
    this.managers = managers;
    const dispose = managers.subscribe('local', instance => this.onManagerChanged(instance));
    this.managerDispose = () => { dispose(); this.onManagerChanged(null); this.managers = null; };
    this.onManagerChanged(managers.getCurrent('local'));
  }
  maybeDisposeManagers() {
    if (!this.approvalsAttached && !this.titlesAttached) {
      this.managerDispose?.();
      this.managerDispose = null;
    }
  }
  attachApprovals(managers) {
    const wasAttached = this.approvalsAttached;
    this.usesManagerApprovals = true;
    if (!wasAttached && !this.approvalBridge) {
      this.approvalsAvailable = false;
      if ([...this.pending.values()].some(record => !record.managed)) this.reset();
    }
    this.approvalsAttached = true;
    try { this.ensureManagers(managers); }
    catch (error) { this.approvalsAttached = wasAttached; throw error; }
    if (this.managerInstance && this.approvalBinding !== this.managerInstance) void this.bindApprovalManager(this.managerInstance);
    return {dispose: () => {
      this.approvalsAttached = false;
      this.unbindApprovalManager();
      this.maybeDisposeManagers();
    }};
  }
  attachTitleService(managers, service) {
    this.ensureManagers(managers);
    this.titlesAttached = true;
    this.setTitleService(service);
    return {dispose: () => {
      this.titlesAttached = false;
      this.setTitleService(null);
      this.maybeDisposeManagers();
    }};
  }
  attachManagers(managers) {
    return this.attachApprovals(managers);
  }
  onManagerChanged(instance) {
    if ((instance || null) === (this.managerInstance || null)) return;
    this.managerInstance = instance || null;
    this.titleBridgeFailed = false;
    this.reset();
    this.unbindApprovalManager();
    if (instance && this.approvalsAttached) void this.bindApprovalManager(instance);
  }
  unbindApprovalManager() {
    this.managerGeneration = (this.managerGeneration || 0) + 1;
    this.desktopReceipts.clear();
    try { this.readLease?.[Symbol.dispose]?.(); }
    catch (error) { this.connection?.logger?.warning('Desktop read lease disposal failed',{sensitive:{error}}); }
    this.readLease = null;
    const lease = this.approvalLease;
    this.approvalLease = null;
    this.approvalBinding = null;
    this.approvalBridge = null; this.approvalsAvailable = false;
    this.approvalSnapshotReady = false;
    for (const [id, record] of this.pending) if (record.managed) this.pending.delete(id);
    this.push('approval/status', this.approvalStatus());
    try { lease?.[Symbol.dispose]?.(); } catch (error) { this.connection?.logger?.warning('Forge approval lease disposal failed', {sensitive:{error}}); }
  }
  async bindApprovalManager(instance) {
    const generation = this.managerGeneration = (this.managerGeneration || 0) + 1;
    if (!instance || !this.approvalsAttached) return;
    this.approvalBinding = instance;
    const current = () => this.approvalsAttached && generation === this.managerGeneration && this.managers?.getCurrent('local') === instance;
    try {
      const bridge = await instance.resource.control.openForgeRemoteApprovals();
      if (!current()) return;
      const subscription = await bridge.subscribe(requests => {
        if (current() && this.approvalBridge === bridge && this.connected() && this.managerCurrent(instance)) this.syncApprovals(requests);
      });
      if (!current()) { subscription[Symbol.dispose]?.(); return; }
      this.approvalBridge = bridge; this.approvalLease = subscription; this.approvalsAvailable = true;
      this.push('approval/status', this.approvalStatus());
      void this.refreshApprovals();
      void this.bindDesktopReads(bridge, current);
    } catch { if (current()) this.unbindApprovalManager(); }
  }
  async bindDesktopReads(bridge,current) {
    if (typeof bridge.subscribeDesktopReads !== 'function') return;
    try {
      const lease = await bridge.subscribeDesktopReads(({threadId,unread}) => {
        if (!current() || !this.enabled() || !this.connected() || !this.managerCurrent() || this.agentSessions?.hidden(threadId)) return;
        this.desktopReceipts.delete(threadId);
        this.push('thread/readState/changed',{threadId,readState:desktopBadge(unread)});
      });
      if (current()) this.readLease = lease;
      else lease?.[Symbol.dispose]?.();
    } catch (error) { this.connection?.logger?.warning('Desktop read subscription failed',{sensitive:{error}}); }
  }
  async latestTurn(threadId,options) {
    const {data} = await this.call('thread/turns/list',{threadId,limit:1,sortDirection:'desc',itemsView:'notLoaded'},options);
    return data?.[0]?.status === 'inProgress' ? null : data?.[0]?.id;
  }
  async mergeDesktopReads(method,result,options) {
    const bridge = this.approvalBridge, epoch = this.epoch;
    if (!this.managerCurrent() || typeof bridge?.desktopUnread !== 'function') return;
    const list = method === 'thread/list';
    const ids = list ? result.data.filter(t=>!result.readStates?.[t.id]?.firstUnread).map(t=>t.id)
      : result.thread?.id && !result.readState?.firstUnread ? [result.thread.id] : [];
    if (!ids.length) return;
    const check = () => {
      options?.check?.(); options?.signal?.throwIfAborted();
      need(this.epoch === epoch && bridge === this.approvalBridge && this.managerCurrent(), '桌面连接已变化','STALE_CONNECTION');
    };
    let unread;
    try { unread = await bridge.desktopUnread(ids); }
    catch (error) { check(); this.connection?.logger?.warning('Desktop unread lookup failed',{sensitive:{error}}); return; }
    check();
    if (!unread.length) return;
    if (list) {
      result.readStates ??= {};
      for (const id of unread) result.readStates[id] = desktopBadge(true);
      return;
    }
    const id = result.thread.id;
    let turnId;
    try { turnId = await this.latestTurn(id,options); }
    catch (error) { check(); this.connection?.logger?.warning('Desktop receipt lookup failed',{sensitive:{error}}); return; }
    check();
    if (!turnId) return;
    let receipt = this.desktopReceipts.get(id);
    if (!receipt || receipt.turnId !== turnId) {
      receipt = {turnId,revision:'desktop:'+crypto.randomUUID()};
      this.desktopReceipts.set(id,receipt);
      if (this.desktopReceipts.size > 512) this.desktopReceipts.delete(this.desktopReceipts.keys().next().value);
    }
    result.readState = desktopBadge(true,receipt.revision);
  }
  async acknowledgeDesktopRead({threadId,expectedRevision,operation},options) {
    const bridge = this.approvalBridge, receipt = this.desktopReceipts.get(threadId);
    const current = () => {
      options?.check?.(); options?.signal?.throwIfAborted();
      need(operation.type === 'read' && receipt?.revision === expectedRevision && this.desktopReceipts.get(threadId) === receipt &&
        this.enabled() && this.connected() && bridge && this.approvalBridge === bridge && this.managerCurrent(), '未读状态已变化','STALE_REQUEST');
      return true;
    };
    current();
    const turnId = await this.latestTurn(threadId,options);
    current();
    need(turnId && turnId === receipt.turnId, '会话有新消息，请刷新后再读','STALE_REQUEST');
    await bridge.markDesktopRead(threadId,turnId,current);
    if (this.desktopReceipts.get(threadId) === receipt) this.desktopReceipts.delete(threadId);
    return {readState:desktopBadge(false)};
  }
  syncApprovals(requests) {
    this.approvalSnapshotRevision = (this.approvalSnapshotRevision || 0) + 1;
    if (!Array.isArray(requests)) {
      const reason = String(requests?.error?.message || '审批快照读取失败，请在桌面核对').slice(0, 500);
      const changed = this.approvalSnapshotError !== reason;
      this.approvalSnapshotError = reason;
      if (changed) this.push('approval/status', this.approvalStatus());
      return;
    }
    const recovered = !this.approvalSnapshotReady || !!this.approvalSnapshotError;
    this.approvalSnapshotReady = true;
    this.approvalSnapshotError = null;
    const live = new Set();
    for (const request of this.enabled() ? requests : []) {
      if (typeof request?.id !== 'string' || !APPROVAL_METHODS.includes(request.method) || !request.params?.threadId) continue;
      const id = crypto.createHmac('sha256', this.epoch).update(request.id).digest('hex');
      live.add(id);
      const current = this.pending.get(id);
      if (current) {
        if (request.outcome && request.outcome.state !== current.outcome?.state) {
          current.outcome = request.outcome;
          this.push('server/request', this.publicRequest(current));
        }
        continue;
      }
      const record = {...clone(request), id, bridgeId:request.id, epoch:this.epoch, managed:true};
      this.pending.set(record.id,record); this.push('server/request',this.publicRequest(record));
    }
    for (const [id,record] of this.pending) if (record.managed && !live.has(id)) {
      this.pending.delete(id); this.push('serverRequest/resolved',{threadId:record.params.threadId,requestId:id});
    }
    if (recovered) this.push('approval/status', this.approvalStatus());
  }
  refreshApprovals() {
    const bridge = this.approvalBridge, epoch = this.epoch;
    if (!bridge || !this.connected() || !this.managerCurrent()) return;
    if (this.approvalRefresh?.bridge === bridge && this.approvalRefresh.epoch === epoch) return this.approvalRefresh.promise;
    const revision = this.approvalSnapshotRevision;
    const refresh = {bridge, epoch};
    const current = () => bridge === this.approvalBridge && epoch === this.epoch
      && revision === this.approvalSnapshotRevision && this.managerCurrent();
    refresh.promise = cancellable(() => bridge.snapshot(), AbortSignal.timeout(5000))
      .then(requests => { if (current()) this.syncApprovals(requests); })
      .catch(error => { if (current()) this.syncApprovals({ok:false,error:{message:error?.message}}); })
      .finally(() => { if (this.approvalRefresh === refresh) this.approvalRefresh = null; });
    this.approvalRefresh = refresh;
    return refresh.promise;
  }
  bind(connection) {
    if (connection === this.connection) return;
    const hadConnection = !!this.connection;
    for (const dispose of this.disposers.splice(0)) dispose();
    this.connection = connection; this.approvalsAvailable = false; this.reset();
    if (hadConnection && this.approvalsAttached) this.unbindApprovalManager();
    if (!connection) return;
    if (!this.hostConnection) {
      this.disposers.push(connection.registerInternalNotificationHandler(event => this.observe(event)));
      this.disposers.push(connection.registerInternalConnectionStateHandler(() => this.connectionStateChanged()));
      this.disposers.push(connection.registerInternalAuthenticatedPrincipalChangeHandler(() => this.principalChanged()));
    }
    const service = this, dispatch = connection.dispatchServerRequest, respond = connection.handleClientResponse;
    this.approvalsAvailable = this.approvalsAttached
      ? !!this.approvalBridge && this.managerCurrent()
      : this.usesManagerApprovals || this.managers || this.hostConnection && !this.hostConnection.legacyApprovals
        ? false
        : typeof dispatch === 'function' && typeof respond === 'function';
    if (this.approvalBridge) void this.refreshApprovals();
    else if (this.approvalsAttached && !this.approvalBinding && this.managerCurrent()) void this.bindApprovalManager(this.managerInstance);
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
    if (!this.enabled() || this.usesManagerApprovals || this.managers) return null;
    if (!APPROVAL_METHODS.includes(request.method) || !request.params?.threadId || request.params.mode === 'openai/userVerification') return null;
    if ([...this.pending.values()].some(item => item.nativeId === request.id)) return null;
    this.claimed.delete(request.id);
    if (this.pending.size >= 256) return null; // Native desktop still owns it.
    let params; try { params = clone(request.params); } catch { return null; }
    const record = {id: crypto.randomUUID(), nativeId: request.id, method: request.method, params, epoch: this.epoch};
    this.pending.set(record.id, record); return record;
  }
  connectionStateChanged() {
    this.reset();
    if (!this.approvalsAttached) return;
    this.unbindApprovalManager();
    if (this.connected() && this.managerCurrent()) void this.bindApprovalManager(this.managerInstance);
  }
  principalChanged() {
    // The native registry confirms the authenticated manager after this event.
    if (this.managerInstance) this.onManagerChanged(null);
    else this.reset();
  }
  publicRequest(record) {
    const outcome = this.approvalSubmissions.get(record.id) || record.outcome;
    return {id: record.id, method: record.method, params: record.params,
      ...(record.remoteApproval && {remoteApproval:record.remoteApproval}), ...(outcome && {outcome})};
  }
  observe({method, params = {}}) {
    if (!/^(?:project\/changed$|thread\/|turn\/|item\/|hook\/|model\/|serverRequest\/|error$)/.test(method)) return;
    if (/^thread\/(?:closed|deleted|archived)$/.test(method) || method === 'thread/name/updated' && this.titleTasks.get(params.threadId)?.state !== 'writing') this.titleTasks.delete(params.threadId);
    if (['turn/started','turn/completed','thread/readState/changed','thread/archived','thread/deleted'].includes(method)) this.desktopReceipts.delete(params.threadId);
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
  async call(method, params, {signal, check = () => {}} = {}, project) {
    const connection = this.connection, epoch = this.epoch;
    const guard = () => { check(); signal?.throwIfAborted(); need(this.connected() && connection === this.connection && epoch === this.epoch, '桌面连接已变化，请重新同步', 'STALE_CONNECTION'); };
    guard();
    const lifetime = connection.captureRequestLifetime?.();
    const beforeSend = () => { guard(); lifetime?.(); };
    const result = await cancellable(() => { beforeSend(); return connection.sendAppServerRequest(method, params, beforeSend, {timeoutMs: 20000}); }, signal);
    guard();
    if (project) return project(result);
    return clone(method === 'thread/items/list' ? historyPage(result, params.deferOutput) : result);
  }
  // Only the trusted desktop chooses a profile. Resolve roots from native
  // project records, never from an arbitrary path in a remote RPC.
  async inheritDesktop(params, options) {
    const mode = this.hostConnection?.readAgentMode?.();
    if (!['guardian-approvals','auto','read-only','granular','full-access'].includes(mode)) return;
    const cwd = this.defaultCwd();
    const same = (a,b) => a && b && path.relative(path.resolve(a),path.resolve(b)) === '';
    let roots = cwd ? [cwd] : [];
    if (params.projectId || (params.cwd && !same(params.cwd,cwd))) {
      let cursor = null, project;
      do {
        const page = await this.call('project/list', {limit:100, cursor}, options);
        project = page.data.find(p => params.projectId ? p.id === params.projectId : p.roots?.some(r => same(r.path,params.cwd)));
        cursor = page.nextCursor;
      } while (!project && cursor);
      if (!project && !params.projectId) {
        // A typed, unregistered folder keeps its native access boundary.
        params.approvalsReviewer = mode === 'guardian-approvals' ? 'auto_review' : 'user';
        params.approvalPolicy = 'on-request';
        params.permissions = ':read-only';
        return;
      }
      need(project, '请在网页重新选择桌面项目目录');
      roots = project.roots.map(r => r.path);
      need(roots.length && (!params.cwd || roots.some(root => same(root, params.cwd))), '工作目录与所选项目不匹配');
    }
    // Empty roots allow ordinary chat without granting the server working directory.
    roots.forEach(root => localPath(root, true));
    if (roots.length) params.cwd ||= roots[0];
    else delete params.cwd;
    params.runtimeWorkspaceRoots = roots;
    params.approvalsReviewer = mode === 'guardian-approvals' ? 'auto_review' : 'user';
    params.approvalPolicy = mode === 'full-access' ? 'never' : mode === 'granular'
      ? {granular:{sandbox_approval:false,rules:false,skill_approval:false,request_permissions:true,mcp_elicitations:true}} : 'on-request';
    params.permissions = mode === 'read-only' ? ':read-only' : mode === 'full-access' ? ':danger-full-access' : ':workspace';
    if (mode === 'guardian-approvals') {
      const {config} = await this.call('config/read', {includeLayers:false,cwd:params.cwd ?? null}, options);
      if (config?.sandbox_mode === 'read-only') params.permissions = ':read-only';
      else if (config?.sandbox_mode === 'workspace-write') {
        delete params.permissions;
        params.sandbox = 'workspace-write';
      }
    }
  }
  // Only the reviewed web connector can perform the coupled revert + resend.
  // Fetch original attachments here. A browser cannot inject replacement paths.
  async editMessage(args,options={}) {
    const {threadId,turnId,itemId,expectedLatestTurnId,text,settings,userConfirmed}=clone(args);
    need(userConfirmed===true && [threadId,turnId,itemId,expectedLatestTurnId].every(x=>typeof x==='string'&&x.length>0),
      '请确认要重新发送的消息');
    need(typeof text==='string' && text.trim() && object(settings),'请输入修改后的提问');
    need(!this.agentSessions?.hidden(threadId),'此会话由插件工作区管理','PERMISSION_DENIED');
    need(!this.edits.has(threadId),'正在编辑本次对话');
    this.edits.add(threadId);
    const epoch=this.epoch;
    const checked={...options,check:()=>{
      options.check?.();
      need(epoch===this.epoch && this.enabled(),'连接已更改，请刷新后再编辑','STALE_CONNECTION');
    }};
    try {
      const {thread}=await this.call('thread/read',{threadId,includeTurns:false},checked);
      need(thread?.id===threadId && !thread.parentThreadId && !thread.ephemeral && thread.status?.type!=='active','请等待主会话空闲后再编辑');
      const row=await this.call('thread/items/list',{threadId,turnId,limit:1,sortDirection:'asc'},checked,r=>r.data?.[0]);
      need(row?.turnId===turnId && row.item?.id===itemId && row.item.type==='userMessage','只能编辑该轮的起始提问，请刷新后核对');
      const input=row.item.content.map(part=>({...part}));
      const index=input.findIndex(part=>part.type==='text');
      need(index>=0 && input[index].text===args.original && input[index].text!==text,'原提问已变化或没有修改');
      input[index]={type:'text',text,text_elements:[]};
      const params={...settings,threadId,input,clientUserMessageId:crypto.randomUUID()};
      // Validate the complete replacement before changing any history.
      validateRequest('turn/start',params);
      const latest=await this.latestTurn(threadId,checked);
      need(latest===expectedLatestTurnId,'会话已更新，请刷新并核对新消息后再编辑','STALE_REQUEST');
      await this.call('thread/revert',{threadId,beforeTurnId:turnId},checked,r=>{
        need(r?.thread?.id===threadId,'未确认会话回退结果，请刷新后检查');
      });
      try {
        return await this.call('turn/start',params,checked);
      } catch(error) {
        throw new ForgeError('EDIT_RESEND_FAILED','对话已回退，重发结果待确认。请刷新核对后再发送。'+error.message);
      }
    } finally { this.edits.delete(threadId); }
  }
  async request({method, params = {}}, options) {
    params = clone(params); validateRequest(method, params);
    need(!['threadId','parentThreadId','ancestorThreadId','attachedToThreadId'].some(key=>this.agentSessions?.hidden(params[key])), '此会话由插件工作区管理', 'PERMISSION_DENIED');
    if (method==='turn/start'||method==='turn/steer') need(!this.edits.has(params.threadId),'请等消息编辑完成后再发送');
    if (method === 'thread/start') await this.inheritDesktop(params, options);
    if (method === 'thread/start' && params.cwd == null && !params.runtimeWorkspaceRoots) { const cwd = this.defaultCwd(); if (cwd) { localPath(cwd, true); params.cwd = cwd; } }
    const titleEnabled = typeof this.titleService?.generateTitle === 'function' && this.managerCurrent();
    if (titleEnabled && method === 'thread/start' && params.threadSource == null) params.threadSource = 'user';
    if (['thread/name/set','thread/archive','thread/delete'].includes(method)) this.titleTasks.delete(params.threadId);
    if (method === 'thread/readState/update' && params.expectedRevision.startsWith('desktop:')) return this.acknowledgeDesktopRead(params,options);
    const response = await this.call(method, params, options);
    const result = method==='thread/list'?this.agentSessions?.filterList(response)??response:response;
    if (method === 'thread/list' || method === 'thread/read') await this.mergeDesktopReads(method,result,options);
    if (titleEnabled && method === 'thread/start' && result.thread?.id && !result.thread.ephemeral && !result.thread.parentThreadId && !result.thread.forkedFromId) {
      const threadId = result.thread.id;
      this.titleTasks.set(threadId,{threadId,epoch:this.titleEpoch,connection:this.connection,state:'pending'});
    }
    const title = method === 'turn/start' && this.titleTasks.get(params.threadId);
    if (title?.state === 'pending') { title.state = 'generating'; title.check = options?.check; title.task = this.nameThread(title,params.input); }
    // The slash menu only needs labels and counts, never server URLs or tool schemas.
    if (method === 'mcpServerStatus/list') return clone({
      data: result.data.map(({name, authStatus, tools}) => ({name, authStatus, toolCount: Object.keys(tools || {}).length})),
      nextCursor: result.nextCursor
    });
    if (method === 'skills/list') return clone({data: result.data.map(({skills}) => ({
      skills: skills.filter(s => s.enabled && path.isAbsolute(s.path)).map(s => ({
        name: s.name, path: s.path, description: (s.shortDescription || s.description || '').slice(0, 180)
      }))
    }))});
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
    void this.refreshApprovals();
    const defaults = {model: null, effort: null, serviceTier: null, cwd: this.defaultCwd()};
    if (this.connected()) {
      const result = await this.call('config/read', {includeLayers: false, cwd: defaults.cwd}, options);
      const config = result.config || {};
      defaults.model = typeof config.model === 'string' ? config.model : null;
      defaults.effort = typeof config.model_reasoning_effort === 'string' ? config.model_reasoning_effort : null;
      defaults.serviceTier = typeof config.service_tier === 'string' ? config.service_tier : null;
    }
    const approvalStatus = this.approvalStatus();
    const available = approvalStatus.state !== 'unavailable';
    let promptPrediction = {version:1,state:'unavailable',reason:'预测桥尚未连接',maxChars:null,timeoutMs:null};
    try { if (this.predictions) promptPrediction = this.predictions.status(); }
    catch (error) { this.connection?.logger?.warning('Forge remote prediction status failed', {sensitive:{error}}); }
    return {apiVersion: 7, webPlugins: {version:1,state:this.webPlugins?'ready':'unavailable'}, capabilityVersion: 1, hostId: 'local', connected: this.connected(), connectionEpoch: this.epoch, cursor: this.sequence, defaults, methods: METHODS, approvalMethods: available ? APPROVAL_METHODS.filter(method => this.approvalBridge || method !== 'item/permissions/requestApproval') : [], approvalStatus, titleStatus: {...this.titleStatus(),canRegenerate:true},
      editMessage:true,localTrash:typeof this.trashItem==='function',
      desktopScreenshot:this.screenshotStatus(options.desktopScreenshotAllowed),
      promptPrediction};
  }
  async respond({requestId, threadId, result, userConfirmed}, {signal, check = () => {}} = {}) {
    check(); signal?.throwIfAborted();
    const record = this.pending.get(requestId), connection = this.connection;
    need(record && record.params.threadId === threadId && record.epoch === this.epoch && this.connected(), '人工请求已过期或与聊天不匹配', 'STALE_REQUEST');
    if (record.managed) {
      need(this.approvalStatus().state === 'ready', '审批状态待确认，请在桌面处理或等待同步恢复', 'APPROVAL_SNAPSHOT_UNAVAILABLE');
      need(userConfirmed === true, '需要用户逐次确认', 'PERMISSION_DENIED');
      need(record.remoteApproval?.supported, record.remoteApproval?.reason || '此请求需要在桌面完成', 'PERMISSION_DENIED');
      need(!record.sending && !record.outcome && !this.approvalSubmissions.has(requestId), '审批已有提交，请在桌面端核对', 'APPROVAL_OUTCOME_UNKNOWN');
      const bridge = this.approvalBridge, epoch = this.epoch, instance = this.managerInstance;
      const sameLifetime = () => bridge === this.approvalBridge && connection === this.connection && epoch === this.epoch
        && this.connected() && this.managerCurrent(instance);
      const authorize = () => {
        check(); signal?.throwIfAborted();
        need(this.enabled() && !record.retired && this.pending.get(requestId) === record && bridge && sameLifetime(), '审批连接或授权已变化', 'STALE_CONNECTION');
        need(this.approvalStatus().state === 'ready', '审批快照不可用，请在桌面端核对', 'APPROVAL_SNAPSHOT_UNAVAILABLE');
        return true;
      };
      validateResponse(record,result,{nativeManager:true});
      record.sending = true;
      try {
        const accepted = await cancellable(() => {
          authorize();
          return bridge.respond({requestId:record.bridgeId,threadId,result:clone(result),userConfirmed:true},authorize);
        },signal);
        need(sameLifetime(), '审批连接已变化，请在桌面端核对结果', 'APPROVAL_OUTCOME_UNKNOWN');
        need(accepted === true,'原生连接未接收该回复','STALE_REQUEST');
        this.approvalSubmissions.set(requestId, {state:'accepted'});
        if (this.pending.get(requestId) === record) this.push('server/request',this.publicRequest(record));
        void this.refreshApprovals();
        return {accepted:true};
      } catch (error) {
        if (!['PERMISSION_DENIED','INVALID_ARGUMENT','STALE_REQUEST','APPROVAL_SNAPSHOT_UNAVAILABLE'].includes(error.code)) {
          if (sameLifetime()) {
            this.approvalSubmissions.set(requestId, {state:'uncertain'});
            if (this.pending.get(requestId) === record) this.push('server/request',this.publicRequest(record));
          }
          throw new ForgeError('APPROVAL_OUTCOME_UNKNOWN', error.message);
        }
        throw error;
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
  dispatch(method, args, options) {
    if (method === 'remoteChat.trash') {
      options?.check?.();options?.signal?.throwIfAborted();
      need(this.trashItem && this.enabled(), '回收站服务未连接', 'CAPABILITY_UNAVAILABLE');
      const file=args?.path;
      need(typeof file==='string'&&path.isAbsolute(file)&&!/^[/\\]{2}/.test(file)&&path.resolve(file)===file&&file!==path.parse(file).root&&!/[:\x00-\x1f]/.test(file.slice(path.parse(file).root.length)), '请指定本机文件或文件夹');
      const stat=fs.lstatSync(file);
      need((stat.isDirectory()||stat.isFile())&&args.version===[stat.dev,stat.ino,stat.size,stat.mtimeMs,stat.ctimeMs].join(':'), '文件已变化，请刷新后再试');
      return this.trashItem(file).then(()=>({recycled:true}),()=>({recycled:false}));
    }
    if (method === 'remoteChat.screenshot') return this.screenshot(args,options);
    if (method === 'remoteChat.plugins') { need(this.webPlugins, '网页插件桥尚未连接', 'CAPABILITY_UNAVAILABLE'); return this.webPlugins.request(args, options); }
    if (method === 'remoteChat.prediction') { need(this.predictions, '预测桥尚未连接', 'CAPABILITY_UNAVAILABLE'); return this.predictions.request(args, options); }
    if (method === 'remoteChat.editMessage') return this.editMessage(args,options);
    if (method === 'remoteChat.regenerateTitle') return this.regenerateTitle(args, options);
    if (method === 'remoteChat.request') return this.request(args, options);
    if (method === 'remoteChat.events') return this.events(args, options);
    if (method === 'remoteChat.respond') return this.respond(args, options);
    if (method === 'remoteChat.bootstrap') return this.bootstrap(options);
    if (method === 'remoteChat.pending') {
      const {check = () => {}, signal} = options || {};
      const pending = () => clone({
        requests: [...this.pending.values()].map(item => this.publicRequest(item)),
        cursor: this.sequence,
        connectionEpoch: this.epoch,
        authoritative: this.approvalStatus().state === 'ready',
        approvalStatus: this.approvalStatus(),
      });
      check(); signal?.throwIfAborted();
      const refreshed = this.refreshApprovals();
      return refreshed ? cancellable(() => refreshed, signal).then(() => { check(); return pending(); }) : pending();
    }
    throw new ForgeError('METHOD_NOT_FOUND', '未知远程聊天方法');
  }
  dispose() { this.managerDispose?.(); this.managerDispose = null; this.bind(null); }
}
module.exports = {RemoteChat, METHODS, APPROVAL_METHODS, validateRequest, validateResponse, nativeApprovalScopes};
