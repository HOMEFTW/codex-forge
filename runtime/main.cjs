'use strict';
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { CanvasStore } = require('./store.cjs');
const { TodoStore } = require('./todos.cjs');
const { ThreadContexts, userSubmission } = require('./context.cjs');
const { CollaborationService } = require('./collaboration.cjs');
const { atomic } = require('./collaboration-store.cjs');
const { NativeDirectHistory } = require('./native-direct-history.cjs');
const { InstalledSkills } = require('./skills.cjs');
const { ApprovalQueue, ApprovalProcessor, settled } = require('./approval-broker.cjs');
const { runCodexReview } = require('./approval-reviewer.cjs');
const { NativeApprovals } = require('./native-approvals.cjs');
const { InformationStats, isRoutedModel } = require('./information-stats.cjs');
const { runInformationProbe } = require('./information-probe.cjs');
const { providerIdentity, requiresAccount } = require('./information-identity.cjs');
const { CodexMemory } = require('./codex-memory.cjs');
const { NexusService } = require('./nexus.cjs');
const { PromptPredictionHost } = require('./prompt-prediction-host.cjs');
const { runLowPrediction } = require('./prompt-prediction-runner.cjs');
const { NativeHostConnection } = require('./native-host-connection.cjs');
const { NativePredictionPolicy } = require('./native-prediction-policy.cjs');
let activeHostConnection;
let activePredictionPolicy;
function attachNativeConnection(options) { return activeHostConnection.attach(options); }
function attachNativePredictionPolicy({settings, connections, hostId}) {
  // Pre-Dec09 adapters still pass the registry through this entry point.
  const legacyConnection = connections && !activeHostConnection.attached
    ? attachNativeConnection({connections, hostId, legacyApprovals:true}) : null;
  try {
    const policy = activePredictionPolicy.attach({settings});
    return {dispose() { try { policy.dispose(); } finally { legacyConnection?.dispose(); } }};
  } catch (error) {
    activePredictionPolicy.dispose();
    console.error('[Forge prediction]', error.message);
    return {dispose: () => legacyConnection?.dispose()};
  }
}
let activeRemoteChat;
let onActiveThread;
function setActiveThread(sender, threadId) { onActiveThread?.(sender, threadId); }
function attachNativeRemoteTitles(managers, metadata) { return activeRemoteChat.attachTitleService(managers, metadata); }
function attachNativeRemoteApprovals(managers, metadata) {
  // Pre-Dec09 adapters still supply metadata at the original entry point.
  const titles = metadata && attachNativeRemoteTitles(managers, metadata);
  const approvals = activeRemoteChat.attachApprovals(managers);
  return {dispose() { try { approvals.dispose(); } finally { titles?.dispose(); } }};
}
const { applyFastModelSettings } = require('./model-catalog.cjs');
const defaultTarget = () => ({ agent: 'codex', model: '', reasoningEffort: '' });
function install() {
  const { app, BrowserWindow, ipcMain, Menu, MenuItem, dialog, shell } = require('electron');
  ipcMain.on('forge:video-drop',(event,file)=>{
    const frame=event.senderFrame,main=event.sender.mainFrame;
    if(!frame||!main||frame.routingId!==main.routingId||frame.processId!==main.processId||!event.sender.getURL().startsWith('app://-/')||!process.env.CODEX_FORGE_VIDEO){event.returnValue=null;return;}
    let marker=null;
    try{marker=require('./video-attachment.cjs').stage(file);}catch{ /* The editor reports a rejected file. */ }
    event.returnValue=marker;
  });
  ipcMain.on('forge:startup-flags', event => {
    const frame = event.senderFrame, main = event.sender.mainFrame;
    const trusted = frame && main && frame.routingId === main.routingId && frame.processId === main.processId && event.sender.getURL().startsWith('app://-/');
    event.returnValue = { videoEnabled: !!trusted && !!process.env.CODEX_FORGE_VIDEO, fastEnabled: !!trusted && process.env.CODEX_FORGE_FAST === '1', browserEnabled: !!trusted && process.env.CODEX_FAST_IAB === '1', externalBrowserEnabled: !!trusted && process.env.CODEX_FORGE_EXTERNAL_BROWSER === '1', computerUseEnabled: !!trusted && process.env.CODEX_FORGE_COMPUTER_USE === '1' };
  });
  app.setName?.('Codex Forge');
  app.setAppUserModelId?.('HOMEFTW.CodexForge');
  app.on('browser-window-created',(_event,win)=>{try{win.setIcon(path.join(__dirname,'codex-forge.ico'));}catch{}});
  const store = new CanvasStore(process.env.CODEX_FAST_CANVAS_DIR), states = new Map();
  const todos = new TodoStore(store.root), contexts = new ThreadContexts(store.root);
  const skills = new InstalledSkills({ root: path.join(store.root, 'skills'), registry: () => forge?.registry });
  const collaboration = new CollaborationService({ root: path.join(store.root, 'collaboration'), nodePath: path.join(process.resourcesPath || '', 'cua_node/bin/node.exe'), promptCatalog: agent => skills.promptCatalog(agent) });
  const directHistory = new NativeDirectHistory(collaboration.store), nativeRequests = new Map(), internalRequests = new Map();
  const statistics = new InformationStats({ root:path.join(store.root,'information-stats'),
    settings: () => forge?.enabled('forge.information-stats') ? forge.registry.settings('forge.information-stats') : { autoDetect: false },
    modelSources: () => forge?.modelSources.list() || [],
    probeRunner:context => runInformationProbe({ executable:path.join(process.resourcesPath,'codex.exe'), ...context }) });
  const codexMemory = new CodexMemory();
  const nexus = new NexusService({ root: path.join(store.root, 'nexus') });
  const informationContexts = new Map();
  const pages = new Set(['canvas', 'updates', 'todos', 'collaboration', 'information-stats', 'codex-memory']);
  let forge;
  const sampleOwners = new Map();
  const predictionSettings = () => {
    if (!forge?.enabled('forge.prompt-prediction')) return null;
    const entry = forge.registry.get('forge.prompt-prediction');
    if (!entry.builtin || !entry.manifest.permissions.includes('conversation.predict') || !entry.manifest.capabilities.some(c => c.name === 'prompt-prediction' && c.version === 1)) return null;
    const settings = forge.registry.settings(entry.manifest.id);
    if (!Number.isSafeInteger(settings.maxChars) || !Number.isSafeInteger(settings.timeoutSeconds)) return null;
    return settings;
  };
  const nativeHostConnection = new NativeHostConnection(error => report(error));
  activeHostConnection = nativeHostConnection;
  const remoteChat = new (require('./remote-chat.cjs').RemoteChat)({hostConnection: nativeHostConnection, modelSources: () => forge?.modelSources.list() || [], enabled: () => !!forge && [...forge.registry.entries.values()].some(entry => entry.manifest.permissions.includes('remote.control') && forge.registry.status(entry.manifest.id).enabled && forge.registry.reviewed(entry.manifest.id)), defaultCwd: () => {
    const state = [...states.values()].find(item => item.threadId && !item.win.isDestroyed());
    const cwd = state && contexts.binding(state.threadId).cwd;
    if (cwd && path.relative(path.dirname(process.execPath), path.resolve(cwd)) !== '' && fs.statSync(cwd, {throwIfNoEntry:false})?.isDirectory()) return cwd;
    const documents = path.join(app.getPath('documents'), 'Codex');
    return fs.statSync(documents, {throwIfNoEntry:false})?.isDirectory() ? documents : null;
  }});
  activeRemoteChat = remoteChat;
  remoteChat.trashItem = file => require('electron').shell.trashItem(file);
  remoteChat.setScreenshotHost(new (require('./desktop-screenshot.cjs').DesktopScreenshot)(require('electron')));
  nativeHostConnection.onConnection(connection => remoteChat.bind(connection));
  nativeHostConnection.onConnectionState(() => remoteChat.connectionStateChanged());
  nativeHostConnection.onPrincipalChange(() => remoteChat.principalChanged());
  nativeHostConnection.onNotification(event => remoteChat.observe(event));
  nativeHostConnection.onNotification(event => predictions.observeNotification(event.method, event.params));
  nativeHostConnection.onNotification(event => statistics.observeNotification(event.method, event.params));
  nativeHostConnection.onNotification(event => {
    for (const state of states.values()) if (state.threadId === event.params?.threadId) {
      try { forge?.api5.observe(state, event.method, event.params); } catch (error) { report(error); }
    }
  });
  const nativePredictionPolicy = new NativePredictionPolicy(() => {
    try { predictions.nativeChanged(); } catch (error) { report(error); }
  }, { hostConnection: nativeHostConnection });
  activePredictionPolicy = nativePredictionPolicy;
  const predictions = new PromptPredictionHost({ states, settings: predictionSettings, call: nativeCall,
    sample: options => runLowPrediction({ ...options, executable: path.join(process.resourcesPath, 'codex.exe') }),
    recordOutput: record => {
      if (process.env.CODEX_FORGE_PREDICTION_DIAGNOSTICS === '0') return null;
      const directory = path.join(forge.registry.root, 'diagnostics', 'prompt-prediction-outputs', record.threadId);
      fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
      const file = path.join(directory, record.sourceTurnId + '.json');
      atomic(file, record); return file;
    },
    notify: (state, value) => {
      notify(state, value);
      if (process.env.CODEX_FORGE_PREDICTION_DIAGNOSTICS !== '0' && forge) {
        try {
          const directory = path.join(forge.registry.root, 'diagnostics'); fs.mkdirSync(directory, { recursive: true });
          const safeAttempt = attempt => attempt ? { ...attempt, error: attempt.error ? { code: attempt.error.code } : undefined } : null;
          fs.writeFileSync(path.join(directory, 'prompt-prediction.json'), JSON.stringify({ at: Date.now(), pid: process.pid,
            threadId: value.threadId, phase: value.phase, native: value.native, error: value.error ? { code: value.error.code } : null,
            ...value.diagnostics, lastAttempt: safeAttempt(value.diagnostics.lastAttempt), recentAttempts: value.diagnostics.recentAttempts.map(safeAttempt) }));
        } catch (error) { console.warn('[Forge prediction diagnostics]', error.code || 'WRITE_FAILED'); }
      }
    }, nativeStatus: () => nativePredictionPolicy.snapshot(), statusChanged: () => remoteChat.predictions?.statusChanged(),
    available: state => !!state.bridge || typeof nativeHostConnection.connection?.sendAppServerRequest === 'function' });
  remoteChat.setPredictionHost(predictions);
  let predictionSettingsKey = '';
  const refreshPredictionSettings = () => {
    const next = JSON.stringify(predictionSettings());
    if (next !== predictionSettingsKey) { predictionSettingsKey = next; predictions.refresh(); }
  };
  const active = id => !forge || forge.enabled(id);
  const canvasSessions = new (require('./canvas-sessions.cjs').CanvasSessions)({store,states,context:state=>threadContext({sender:state.win.webContents},state).threadId,open,notify,enabled:()=>active('forge.canvas')});
  const contextRequests = new Map();
  const report = error => console.error('[FAST extension]', error.message || error);
  const approvalQueue = new ApprovalQueue(collaboration.store), humanApprovals = new NativeApprovals({ states }), promptAuthorizationRequests = new Map();
  let confirmation=Promise.resolve();
  function confirmApi8(request,signal){
    const result=confirmation.then(async()=>{
      signal?.throwIfAborted();
      const windows=[...states.values()].map(state=>state.win).filter(win=>!win.isDestroyed());
      const active=BrowserWindow.getFocusedWindow?.(),win=windows.includes(active)?active:windows[0];
      if(!win)throw new (require('./forge-errors.cjs').ForgeError)('CAPABILITY_UNAVAILABLE','请打开 Forge 桌面窗口处理审批');
      const authorization=request.kind==='room-authorization',revoke=authorization&&!request.agents.length;
      const detail=authorization?(revoke?'撤销本房间的外部智能体授权，并停止未完成任务。':'外部智能体可产生费用，也可按其权限执行命令及修改文件。\n智能体：'+request.agents.join('、')):request.method+'\n'+request.detail;
      const answer=await dialog.showMessageBox(win,{type:'warning',title:'Codex Forge',
        message:authorization?(revoke?'撤销此房间的协作授权？':'授权此房间使用外部智能体？'):'允许这一次操作？',
        detail:`插件：${request.pluginId}\n房间：${request.roomId}\n目录：${request.cwd}\n\n${detail}`,
        buttons:['拒绝',revoke?'撤销授权':authorization?'授权此房间':'仅允许此次'],defaultId:0,cancelId:0,noLink:true});
      signal?.throwIfAborted();return answer.response===1&&!win.isDestroyed();
    });
    confirmation=result.catch(()=>{});return result;
  }
  function requestPromptAuthorization(state, captured) {
    const pending = captured?.authorizationPending, key = pending ? pending.eventId + ':' + captured.id : '';
    if (!pending || promptAuthorizationRequests.has(key)) return;
    const request = { kind: 'collaboration-authorization', id: 'collaboration-authorization-' + crypto.randomUUID(), threadId: captured.id, cwd: contexts.binding(captured.id).cwd, agents: pending.agents, prompt: captured.lastUserPrompt || '', reason: '用户明确请求启动协作，但本对话尚未勾选协作开关。', action: { toolName: '开启本对话智能体协作', input: { agents: pending.agents }, nativeDecision: 'ask' } };
    const promise = humanApprovals.request({ request }).then(answer => {
      const result = collaboration.approvePromptAuthorization(captured.id, pending.eventId, answer?.approved === true, { source: 'host', trusted: true });
      notify(state, { type: 'refresh' }); return result;
    }).catch(error => { report(error); }).finally(() => promptAuthorizationRequests.delete(key));
    promptAuthorizationRequests.set(key, promise);
  }
  const approvalProcessor = new ApprovalProcessor({ queue: approvalQueue,
    review: async ({ request, job, signal }) => {
      const state = [...states.values()].find(s => s.bridge && !s.win.isDestroyed());
      if (!state) throw Error('原生 Codex 连接尚未就绪');
      const { thread } = await nativeCall(state, 'thread/read', { threadId: request.threadId, includeTurns: false });
      if (!thread?.model || !thread.modelProvider) throw Error('无法确认当前对话的 Codex 模型');
      return runCodexReview({ executable: path.join(process.resourcesPath, 'codex.exe'), request, job, model: thread.model, modelProvider: thread.modelProvider, reasoningEffort: thread.reasoningEffort, signal });
    }, human: async args => {
      const {job,request,signal}=args;
      if(job.source!=='forge-room')return humanApprovals.request(args);
      const rooms=forge?.api5.rooms;if(!rooms)return {approved:false};
      rooms.guardApproval(job);
      const detail=JSON.stringify(request.action.input,null,2);if(detail.length>12000)return {approved:false};
      const approved=await confirmApi8({kind:'room-approval',pluginId:job.room.pluginId,roomId:job.room.roomId,cwd:job.cwd,method:request.action.toolName,detail},signal);
      rooms.guardApproval(job);return {approved};
    }, onChange: () => { for (const state of states.values()) notify(state, { type: 'refresh' }); },
  });
  const approvalTimer = setInterval(() => {
    if (![...states.values()].some(s => s.bridge && !s.win.isDestroyed())) return;
    try { for (const request of approvalQueue.list()) if (!settled.has(request.state)) approvalProcessor.process(request.id).catch(report); } catch (error) { report(error); }
  }, 350);
  approvalTimer.unref?.();
  function nativeCall(state, method, params, { signal, timeoutMs = 15000, prediction = false, hostConnection = false } = {}) {
    // Normal native chats use the host's app-server connection, and need not
    // establish the legacy renderer RPC bridge exercised by older UI fixtures.
    const connection = (prediction || hostConnection || !nativeHostConnection.legacyApprovals) && nativeHostConnection.connection;
    if (typeof connection?.sendAppServerRequest === 'function') {
      const epoch = nativeHostConnection.epoch;
      const check = () => {
        if (signal?.aborted) throw signal.reason || Error('请求已取消');
        if (state.win.isDestroyed() || epoch !== nativeHostConnection.epoch || connection !== nativeHostConnection.connection) throw Error('原生会话连接已变化');
      };
      return new Promise((resolve, reject) => {
        const abort = () => reject(signal.reason || Error('请求已取消'));
        signal?.addEventListener('abort', abort, { once: true });
        Promise.resolve().then(() => {
          check();
          const lifetime = connection.captureRequestLifetime?.();
          return connection.sendAppServerRequest(method, params, () => { check(); lifetime?.(); }, { timeoutMs });
        })
          .then(result => { check(); resolve(result); }, reject).catch(reject)
          .finally(() => signal?.removeEventListener('abort', abort));
      });
    }
    if (!state.bridge || state.win.isDestroyed()) return Promise.reject(Error('原生对话连接尚未就绪'));
    if (signal?.aborted) return Promise.reject(signal.reason || Error('请求已取消'));
    const id = 'fast-history-' + crypto.randomUUID(), contentsId = state.win.webContents.id;
    const sample = method === 'thread/sample';
    if (sample || prediction) { sampleOwners.set(id, contentsId); while (sampleOwners.size > 512) sampleOwners.delete(sampleOwners.keys().next().value); }
    return new Promise((resolve, reject) => {
      let timer, finished = false, dispatched = false;
      const settle = (error, result) => {
        if (finished) return; finished = true;
        clearTimeout(timer); signal?.removeEventListener('abort', abort); internalRequests.delete(id);
        error ? reject(error) : resolve(result);
      };
      const abort = () => {
        if (finished) return;
        settle(signal?.reason || Object.assign(Error('原生请求超时'), { code: 'TIMEOUT' }));
        if (sample && dispatched && !state.win.isDestroyed()) nativeCall(state, 'thread/sample/cancel', { requestId: id }, { timeoutMs: 5000 }).catch(report);
      };
      timer = setTimeout(abort, Math.min(120000, Math.max(1, timeoutMs)));
      internalRequests.set(id, { contentsId, timer, resolve: result => settle(null, result), reject: error => settle(error) });
      signal?.addEventListener('abort', abort, { once: true });
      if (signal?.aborted) { abort(); return; }
      Promise.resolve().then(() => { if (finished) return; dispatched = true; return state.bridge.handler(state.bridge.event, { type: 'mcp-request', hostId: 'local', request: { id, method, params }, priority: 'interactive', source: 'thread', timeoutMs }); }).catch(error => settle(error));
    });
  }
  function threadContext(event, state) {
    const route = new URL(event.sender.getURL()).pathname.match(/^\/(?:local|hotkey-window\/thread)\/([A-Za-z0-9_-]+)(?:\/|$)/);
    const threadId = state?.threadId ?? route?.[1] ?? null;
    return { threadId, cwd: contexts.binding(threadId).cwd, source: 'host', trusted: true };
  }
  function rememberInformation(thread, result = {}, selected = {}) {
    if (!thread?.id) return;
    const previous = informationContexts.get(thread.id) || {};
    const value = { ...previous, at:Date.now(),
      model:selected.model || result.model || thread.model || previous.model || '',
      provider:selected.provider || result.modelProvider || thread.modelProvider || previous.provider || '',
      effort:selected.effort ?? result.reasoningEffort ?? thread.reasoningEffort ?? previous.effort ?? '',
      cwd:thread.cwd || previous.cwd || contexts.binding(thread.id).cwd || '',
      sessionPath:thread.path || previous.sessionPath,
      nativeIdle: thread.status?.type === 'active' ? false : thread.status?.type === 'idle' ? true : previous.nativeIdle,
    };
    if (value.provider !== previous.provider || value.model !== previous.model) { value.providerKey = ''; value.identityAt = 0; }
    const job = statistics.jobs.get(thread.id);
    if (job?.automatic && (job.context.model !== value.model || job.context.provider !== value.provider || job.context.effort !== value.effort)) statistics.cancelAutomatic(thread.id);
    informationContexts.set(thread.id,value);
    while (informationContexts.size > 64) informationContexts.delete(informationContexts.keys().next().value);
  }
  async function informationSettings(context, call) {
    const cached = informationContexts.get(context.threadId);
    const web = context.source === 'web';
    if (context.threadId && (web || !cached || Date.now()-cached.at > 30000)) {
      try { const result = await call('thread/read',{threadId:context.threadId,includeTurns:false}); rememberInformation(result.thread,result); }
      catch (error) { if (web) throw error; /* The desktop can read its logs before the native bridge is ready. */ }
    }
    let saved=informationContexts.get(context.threadId);
    if (context.threadId && (!saved?.model || !saved.provider || !saved.effort)) {
      const speed = await statistics.exclusive(`log:${context.threadId}`, () => statistics.readMetrics(context));
      if (speed.found) {
        const latest=informationContexts.get(context.threadId);
        rememberInformation({id:context.threadId}, {}, {model:latest?.model || speed.model, provider:latest?.provider || speed.provider, effort:latest?.effort || speed.effort});
        saved=informationContexts.get(context.threadId);
      }
    }
    if (isRoutedModel(saved?.model)) {
      try { saved.providerKey = providerIdentity(null, saved.provider, null, process.env, saved.model); }
      catch { saved.providerKey = ''; }
    } else if (saved?.provider && (!saved.identityAt || Date.now() - saved.identityAt > 30_000)) {
      saved.identityAt = Date.now();
      try {
        const result = await call('config/read', { includeLayers: false });
        const account = requiresAccount(result.config, saved.provider, saved.model) ? await call('account/read', { refreshToken: false }) : null;
        saved.providerKey = providerIdentity(result.config, saved.provider, account, process.env, saved.model);
      } catch { saved.providerKey = ''; }
    }
    return { ...context, ...saved, cwd:saved?.cwd || context.cwd };
  }
  async function informationContext(event, state) {
    const context = threadContext(event,state);
    const value = await informationSettings(context, (method, params) => nativeCall(state, method, params, { hostConnection: true }));
    if (threadContext(event,state).threadId !== context.threadId) throw Error('当前对话已变化，请刷新信息统计');
    return value;
  }
  let informationTickRunning = false;
  const informationTimer = setInterval(() => {
    if (informationTickRunning || !statistics.settings()?.autoDetect) return;
    informationTickRunning = true;
    (async () => {
      const seen = new Set();
      for (const state of states.values()) {
        if (!(state.bridge || nativeHostConnection.connection) || state.win.isDestroyed() || !state.threadId || seen.has(state.threadId)) continue;
        seen.add(state.threadId);
        const context = await informationContext({ sender: state.win.webContents }, state);
        await statistics.automatic(context, () => !state.win.isDestroyed() && state.threadId === context.threadId
          && informationContexts.get(context.threadId)?.model === context.model
          && informationContexts.get(context.threadId)?.effort === context.effort
          && informationContexts.get(context.threadId)?.providerKey === context.providerKey);
      }
    })().catch(report).finally(() => { informationTickRunning = false; });
  }, 10_000);
  informationTimer.unref?.();
  function composerTarget(state, threadId = state.threadId) { return threadId ? state.composerTargets.get(threadId) || defaultTarget() : state.draftTarget; }
  function updateActiveThread(state, id) {
    const nextThreadId = typeof id === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null;
    if (state.threadId === nextThreadId) return;
    if (state.threadId) statistics.cancelAutomatic(state.threadId);
    if (state.threadId && !nextThreadId) {
      state.draftTarget = defaultTarget();
      for (const id of state.pendingDraftThreads) state.composerTargets.set(id, defaultTarget());
    }
    forge?.api5.invalidateWindow(state);
    state.api5Thread = state.threadId = nextThreadId;
    canvasSessions.changed(state);
    predictions.context(state);
    notify(state, { type: 'refresh' });
  }
  // 26.1209 sends the route to the native service bound to this WebContents.
  onActiveThread = (sender, id) => {
    if (sender.isDestroyed?.() || !sender.getURL().startsWith('app://-/')) return;
    try { updateActiveThread(host({sender, senderFrame:sender.mainFrame}), id); }
    catch (error) { report(error); }
  };
  // The app's original request handler is registered after early-bootstrap.
  // Preserve its behavior and only add per-thread MCP environment configuration.
  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, handler) => registerHandler(channel, channel !== 'codex_desktop:message-from-view' ? handler : async (event, message, ...rest) => {
    if (event.senderFrame?.routingId === event.sender.mainFrame?.routingId && event.senderFrame?.processId === event.sender.mainFrame?.processId && event.sender.getURL().startsWith('app://-/')) {
      if (humanApprovals.respond(event, message)) return;
      const localRequest = message?.type === 'mcp-request' && (!message.hostId || message.hostId === 'local');
      if (localRequest) {
        const state = host(event), method = message.request?.method, params = message.request?.params || {};
        state.bridge = { handler, event };
        if(['threadId','parentThreadId','ancestorThreadId','attachedToThreadId'].some(key=>forge?.api5.agentSessions?.hidden(params[key]))){
          event.sender.send('codex_desktop:message-for-view',{type:'mcp-response',hostId:'local',message:{id:message.request.id,error:{code:-32000,message:'此会话由插件工作区管理'}}});return;
        }
        if(forge&&['turn/start','turn/steer','turn/addUserMessage'].includes(method)){
          try{await forge.api5.prepareNativeSend(state,message.request,{...threadContext(event,state),cwd:params.cwd||contexts.binding(params.threadId).cwd});}
          catch(error){event.sender.send('codex_desktop:message-for-view',{type:'mcp-response',hostId:'local',message:{id:message.request.id,error:{code:-32000,message:error.message}}});return;}
        }
        if (method === 'thread/list') await directHistory.verify((name, args) => nativeCall(state, name, args));
        if (method === 'thread/items/list' && params.turnId?.startsWith('fast-') && directHistory.turns(params.threadId).some(turn => turn.id === params.turnId)) {
          const result = await directHistory.response(method, params, { data: [], nextCursor: null, backwardsCursor: null });
          event.sender.send('codex_desktop:message-for-view', { type: 'mcp-response', hostId: 'local', message: { id: message.request.id, result } }); return;
        }
        if (['thread/start', 'thread/resume', 'thread/read', 'thread/list', 'thread/turns/list', 'thread/items/list', 'thread/archive', 'thread/unarchive', 'thread/delete', 'thread/name/set'].includes(method)) nativeRequests.set(message.request.id, { method, args: params, state });
      }
      // The desktop uses a memory router: webContents.getURL() stays index.html.
      // Its own route notification is sent by the trusted original renderer.
      if (message?.type === 'remote-hosted-pip-active-thread-changed') {
        updateActiveThread(host(event), message.conversationId);
      }
      if (contexts.prepare(message)) contextRequests.set(message.request.id, { state: host(event), method: message.request.method });
      const submission = userSubmission(message);
      if (submission) {
        statistics.userSubmitted();
        const state = host(event); contexts.bind(submission.threadId, submission.cwd);
        predictions.invalidate(state);
        const target = active('forge.collaboration') ? composerTarget(state, submission.threadId) : defaultTarget();
        if (state.pendingDraftThreads.delete(submission.threadId)) { state.draftTarget = defaultTarget(); for (const id of state.pendingDraftThreads) state.composerTargets.set(id, defaultTarget()); }
        if (target.agent !== 'codex') {
          const reply = value => event.sender.send('codex_desktop:message-for-view', { type: 'mcp-response', hostId: 'local', requestMethod: message.request.method, message: { id: message.request.id, ...value } });
          try {
            if (message.request.method !== 'turn/start') throw Error('外部智能体消息请等待当前原生回合完成后发送');
            if (message.request.params.input.some(item => item.type !== 'text')) throw Error('外部智能体直发目前接受文本，请先移除附件或切换 Codex');
            const job = await collaboration.dispatch('direct', { ...target, task: submission.text, requestId: submission.eventId }, { threadId: submission.threadId, cwd: contexts.binding(submission.threadId).cwd, source: 'host', trusted: true });
            if (job.status === 'failed') throw Error(job.error || '外部智能体启动失败');
            directHistory.retain(submission.threadId);
            // This durable mirror supplies the native list/history UI; raw
            // injected reference items supply actual future Codex context.
            directHistory.sync(submission.threadId, (name, args) => nativeCall(state, name, args)).catch(report);
            // The original request was accepted by the selected external agent.
            // No Codex turn is sent; its optimistic composer turn can now finish.
            reply({ result: { turn: { id: 'fast-' + job.id, status: 'completed', items: [], error: null, startedAt: Date.now() / 1000, completedAt: Date.now() / 1000 } } });
            notify(state, { type: 'refresh' });
          } catch (error) { reply({ error: { code: -32000, message: error.message } }); }
          return;
        }
        const params = message.request.params, selected = params.collaborationMode?.settings;
        rememberInformation({ id:submission.threadId }, {}, { model:params.model || selected?.model,
          provider:params.modelProvider, effort:params.effort ?? params.reasoningEffort ?? selected?.reasoning_effort });
        if (active('forge.collaboration')) {
          const captured = await collaboration.captureUserPrompt(submission.threadId, submission.text, { ...submission, cwd: contexts.binding(submission.threadId).cwd, source: 'user', trusted: true });
          if (captured.authorizationPending) { notify(state, { type: 'refresh' }); requestPromptAuthorization(state, { ...captured, lastUserPrompt: submission.text }); }
        }
        try { await directHistory.sync(submission.threadId, (name, args) => nativeCall(state, name, args)); }
        catch (error) { event.sender.send('codex_desktop:message-for-view', { type: 'mcp-response', hostId: 'local', message: { id: message.request.id, error: { code: -32000, message: error.message } } }); return; }
      }
    }
    return handler(event, message, ...rest);
  });
  const observeContents = (_event, contents) => {
    const original = contents.send.bind(contents);
    contents.send = (channel, ...args) => {
      if (channel === 'codex_desktop:message-for-view') { try {
        const incoming = args[0], internal = incoming?.type === 'mcp-response' && incoming.hostId === 'local' ? internalRequests.get(incoming.message?.id) : null;
        if (internal && internal.contentsId === contents.id) {
          incoming.message.error ? internal.reject(Object.assign(Error(incoming.message.error.message || '原生操作失败'), { code: incoming.message.error.code })) : internal.resolve(incoming.message.result); return;
        }
        if (incoming?.type === 'mcp-response' && incoming.hostId === 'local' && sampleOwners.get(incoming.message?.id) === contents.id) return;
        if(incoming?.type==='mcp-response'&&(!incoming.hostId||incoming.hostId==='local')){const state=[...states.values()].find(item=>item.win.webContents.id===contents.id);if(state)forge?.api5.completeNativeSend(state,incoming.message);}
        if (incoming?.type === 'mcp-notification' && incoming.hostId === 'local') {
          const state = [...states.values()].find(state => state.win.webContents.id === contents.id);
          if (!nativeHostConnection.connection || nativeHostConnection.legacyApprovals) {
            statistics.observeNotification(incoming.method, incoming.params);
            if (state) {predictions.observe(state, incoming.method, incoming.params);forge?.api5.observe(state,incoming.method,incoming.params);}
          }
          const action = { 'thread/archived': 'thread/archive', 'thread/unarchived': 'thread/unarchive', 'thread/deleted': 'thread/delete' }[incoming.method];
          if (action) directHistory.mutation(action, incoming.params);
        }
        const response = args[0], request = response?.type === 'mcp-response' ? contextRequests.get(response.message?.id) : null;
        if (response?.type === 'mcp-response' && response.hostId === 'local' && response.message?.result?.thread) { directHistory.remember(response.message.result.thread); rememberInformation(response.message.result.thread, response.message.result); }
        const binding = contexts.response(response);
        if (request) {
          contextRequests.delete(response.message.id);
          if (binding && request.method === 'thread/start') { request.state.composerTargets.set(binding.threadId, { ...request.state.draftTarget }); request.state.pendingDraftThreads.add(binding.threadId); }
          if (binding) notify(request.state, { type: 'refresh' });
        }
        const native = response?.type === 'mcp-response' && response.hostId === 'local' ? nativeRequests.get(response.message?.id) : null;
        if (native) {
          nativeRequests.delete(response.message.id);
          if (response.message.result) {
            const call = (method, params) => nativeCall(native.state, method, params);
            const visible=native.method==='thread/list'?forge?.api5.agentSessions?.filterList(response.message.result)??response.message.result:response.message.result;
            directHistory.response(native.method, native.args, visible, call, contents.id).then(async result => {
              if (native.method === 'thread/resume') await directHistory.sync(result.thread.id, call).catch(report);
              original(channel, { ...response, message: { ...response.message, result } }, ...args.slice(1));
            }).catch(error => { report(error); original(channel,{...response,message:{...response.message,result:visible}},...args.slice(1)); });
            return;
          }
        }
      } catch (error) { report(error); } }
      return original(channel, ...args);
    };
  };
  app.on('web-contents-created', observeContents);
  function host(event) {
    const frame = event.senderFrame, main = event.sender.mainFrame;
    if (!frame || !main || frame.routingId !== main.routingId || frame.processId !== main.processId || !event.sender.getURL().startsWith('app://-/')) throw new Error('Untrusted host');
    const win = BrowserWindow.fromWebContents(event.sender) || BrowserWindow.getAllWindows().find(value => value.webContents?.id === event.sender.id);
    if (!win) throw new Error('Host window not found');
    if (!states.has(win.id)) {
      states.set(win.id, { win, visible: false, mode: 'right', page: 'canvas', canvasId: null, composerTargets: new Map(), draftTarget: defaultTarget(), pendingDraftThreads: new Set() });
      win.once('closed', () => { const state = states.get(win.id); if (state) {predictions.close(state);forge?.api5.invalidateWindow(state);} states.delete(win.id); });
    }
    return states.get(win.id);
  }
  ipcMain.handle('forge:prediction', (event, request) => predictions.request(host(event), request));
  function notify(state, payload) { if (!state.win.isDestroyed()) state.win.webContents.send('fast-ext:changed', payload);if(payload.type==='refresh'||payload.type==='forge-refresh')forge?.api5?.web?.changed(payload.type); }
  function panelState(state) { return state?.visible ? { mode: state.mode, page: state.page, ...canvasSessions.current(state) } : null; }
  function choose() {
    const focused = BrowserWindow.getFocusedWindow();
    return states.get(focused?.id) || [...states.values()].find(state => !state.win.isDestroyed());
  }
  function open(state, { mode = 'right', page = 'canvas', canvasId, nodeIds = [] } = {}) {
    if (!state) return;
    state.mode = mode === 'expanded' ? 'expanded' : 'right'; state.page = pages.has(page) || forge?.page(page) ? page : 'canvas';
    const owner={canvas:'forge.canvas',todos:'forge.todos',collaboration:'forge.collaboration','information-stats':'forge.information-stats','codex-memory':'forge.codex-memory'}[state.page];
    if(owner && !active(owner)) throw Error('此插件已停用');
    if (canvasId) canvasSessions.remember(state, canvasSessions.check(state), canvasId);
    state.visible = true; state.win.webContents.send('fast-ext:panel', panelState(state));
    notify(state, { type: 'open', ...panelState(state), nodeIds });
  }
  function addMenu(menu) {
    if (!menu || menu.getMenuItemById('forge-updates')) return;
    const index = menu.items.findIndex(item => item.role === 'help' || /help|帮助/i.test(item.label));
    const at = index < 0 ? menu.items.length : index + 1;
    menu.insert(at, new MenuItem({ id:'forge-updates', label:'升级', submenu:[{label:'检查 Codex 与 Forge 更新',click:()=>open(choose(),{page:'forge-updates'})},{label:'功能介绍',click:()=>open(choose(),{page:'forge-features'})},{label:'升级日志',click:()=>open(choose(),{page:'forge-changelog'})}] }));
    menu.insert(at+1, new MenuItem({ id:'forge-plugin-manager', label:'插件管理', submenu:[{label:'安装和管理插件',click:()=>open(choose(),{page:'forge-plugins'})}] }));
  }
  const setMenu = Menu.setApplicationMenu.bind(Menu);
  Menu.setApplicationMenu = menu => { addMenu(menu); return setMenu(menu); };
  ipcMain.handle('fast-ext:host-ready', event => panelState(host(event)));
  ipcMain.handle('fast-ext:host-open', (event, args) => { open(host(event), { mode: args?.mode, page: args?.page }); return true; });
  ipcMain.handle('fast-ext:overview', async event => {
    const state = host(event), context = threadContext(event, state);
    const data = await collaboration.dispatch('bootstrap', {}, context);
    return { forgePlugins: forge?.registry.list().plugins.map(p=>({id:p.id,enabled:p.enabled})), threadId: context.threadId, thread: data.thread, threads: data.threads, jobs: data.jobs, composerTarget: composerTarget(state, context.threadId), todo: context.threadId ? todos.read(context.threadId) : null };
  });
  ipcMain.handle('fast-ext:statistics', async (event, { method = 'snapshot', args = {}, threadId } = {}) => {
    const state = host(event);
    if (!active('forge.information-stats')) throw Error('信息统计插件已停用');
    if (!['snapshot','analyze','import','probe','cancel','auto','updateBank'].includes(method)) throw Error('不支持的统计操作');
    if (threadId !== undefined && threadId !== threadContext(event,state).threadId) throw Error('当前对话已变化，请刷新信息统计');
    const context = await informationContext(event,state);
    if (method === 'auto') {
      if (typeof args.enabled !== 'boolean') throw Error('自动检测开关无效');
      forge.registry.settings('forge.information-stats', { ...forge.registry.settings('forge.information-stats'), autoDetect: args.enabled });
      statistics.settingsChanged();
      return statistics.snapshot(context);
    }
    // Paths and model settings come only from the native bridge, never iframe arguments.
    return statistics.dispatch(method, { outputs:args.outputs, threadId:context.threadId }, context);
  });
  ipcMain.handle('fast-ext:memory', (event, { method, args = {} } = {}) => {
    const state = host(event);
    if (state.page !== 'codex-memory') throw Error('记忆管理操作仅在记忆管理页面可用');
    if (!active('forge.codex-memory')) throw Error('记忆管理插件已停用');
    return codexMemory.dispatch(method, args);
  });
  ipcMain.handle('fast-ext:collaboration-native', async (event, { method, args = {}, threadId } = {}) => {
    const state = host(event), context = threadContext(event, state);
    if (threadId !== undefined && threadId !== context.threadId) throw Error('当前对话已变化，请重新选择智能体');
    if (!active('forge.collaboration')) throw Error('智能体协作插件已停用');
    if (!['capabilities', 'set_thread', 'direct', 'composer_target', 'access_snapshot', 'access_enabled', 'access_grant', 'access_revoke'].includes(method)) throw Error('不支持的原生协作操作');
    if (method === 'composer_target') {
      if (!['codex', 'claude', 'grok', 'dsh'].includes(args.agent)) throw Error('不支持的智能体');
      for (const field of ['model', 'reasoningEffort']) if (args[field] !== undefined && (typeof args[field] !== 'string' || args[field].length > 200 || /[\r\n\0]/.test(args[field]))) throw Error('模型或思考强度无效');
      const target = { agent: args.agent, model: args.agent === 'codex' ? '' : args.model || '', reasoningEffort: args.agent === 'codex' ? '' : args.reasoningEffort || '' };
      if (context.threadId) state.composerTargets.set(context.threadId, target);
      else { state.draftTarget = target; for (const id of state.pendingDraftThreads) state.composerTargets.set(id, { ...target }); }
      notify(state, { type: 'refresh' }); return target;
    }
    const result = await collaboration.dispatch(method, args, context); notify(state, { type: 'refresh' }); return result;
  });
  ipcMain.handle('fast-ext:canvas', async (event, { method, args = {} } = {}) => {
    const state = host(event);
    const owner = method?.startsWith('todo_') ? 'forge.todos' : method === 'collaboration' ? 'forge.collaboration' : ['selection','list','read','create','apply','delete','restore','asset','attach','reveal'].includes(method) ? 'forge.canvas' : null;
    if(owner && !active(owner)) throw Error('插件已停用：'+owner);
    switch (method) {
      case 'forge': return forge.management(event,args.method,args.args);
      case 'bootstrap': return { canvases: store.list(), panel: panelState(state), ...canvasSessions.current(state), notes: JSON.parse(fs.readFileSync(path.join(__dirname, 'release-notes.json'), 'utf8')) };
      case 'selection': canvasSessions.check(state, args.threadId); return canvasSessions.current(state);
      case 'todo_read': case 'todo_apply': {
        const context = threadContext(event, state), threadId = args.threadId === 'personal' ? 'personal' : context.threadId;
        if (!threadId || (args.threadId && args.threadId !== threadId)) throw Error('待办不属于当前对话');
        return method === 'todo_read' ? todos.read(threadId) : todos.apply(threadId, args.expectedRevision, args.operations);
      }
      case 'collaboration': {
        const context = threadContext(event, state);
        if (args.threadId && args.threadId !== context.threadId) throw Error('协作面板已切换到其他对话，请刷新');
        if (['set_thread', 'direct', 'capabilities'].includes(args.method) || args.method?.startsWith('access_')) throw Error('此操作需通过原生客户端协作入口执行');
        return collaboration.dispatch(args.method, args.args || {}, context);
      }
      case 'list': return store.list();
      case 'read': { const doc = store.read(args.canvasId); if (args.select === true) canvasSessions.remember(state, canvasSessions.check(state, args.threadId), doc.id); return doc; }
      case 'create': { const threadId = canvasSessions.check(state, args.threadId), doc = await store.create(args.title); canvasSessions.remember(state, threadId, doc.id); return doc; }
      case 'apply': return store.apply(args.canvasId, args.expectedRevision, args.operations, 'user', args.message);
      case 'delete': {
        const result = await store.delete(args.canvasId, args.expectedRevision);
        for (const value of states.values()) { if (value.canvasId === args.canvasId) value.canvasId = null; notify(value, { type: 'refresh', canvasId: value.canvasId }); }
        return result;
      }
      case 'restore': { const result = await store.restore(args.restoreToken); for (const value of states.values()) notify(value, { type: 'refresh', canvasId: value.canvasId }); return result; }
      case 'asset': return store.imageData(args.asset);
      case 'attach': {
        const image = args.kind === 'image';
        const result = await dialog.showOpenDialog(state.win, { title: image ? '添加图片' : '添加文件卡片', properties: ['openFile'], ...(image ? { filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif'] }] } : {}) });
        if (result.canceled || !result.filePaths[0]) return null;
        const file = result.filePaths[0];
        return image ? { asset: store.importImage(file), title: path.basename(file) } : { filePath: file, title: path.basename(file) };
      }
      case 'reveal': {
        const node = store.read(args.canvasId).nodes.find(item => item.id === args.nodeId && item.type === 'file');
        if (!node?.data.filePath || !fs.existsSync(node.data.filePath)) throw new Error('文件不存在或路径无效');
        shell.showItemInFolder(node.data.filePath); return true;
      }
      case 'mode': open(state, { mode: args.mode, page: state.page, canvasId: state.canvasId }); return panelState(state);
      case 'close': state.visible = false; state.win.webContents.send('fast-ext:panel', null); return true;
      case 'data-folder': shell.openPath(store.root); return true;
      default: throw new Error('Unknown canvas method');
    }
  });
  let refreshTimer;
  const watcher = fs.watch(store.root, { recursive: true }, (_event, file) => {
    if (!file || (!file.endsWith('.json') && !file.endsWith('.jsonl'))) return;
    clearTimeout(refreshTimer); refreshTimer = setTimeout(() => {
      try {
        try {
          canvasSessions.signal();
        } catch (error) { report(error); }
        for (const state of states.values()) {
          notify(state, { type: 'refresh', canvasId: state.canvasId });
          if (state.bridge && state.threadId && directHistory.syncJobs(state.threadId).length) directHistory.sync(state.threadId, (method, args) => nativeCall(state, method, args)).catch(report);
        }
      } catch (error) { report(error); }
    }, 90);
  });
  app.once('will-quit', () => { nativePredictionPolicy.dispose(); nativeHostConnection.dispose(); predictions.stop(); clearInterval(approvalTimer); clearInterval(informationTimer); statistics.stop(); approvalProcessor.stop(); humanApprovals.stop(); watcher.close(); clearTimeout(refreshTimer); for (const value of internalRequests.values()) { clearTimeout(value.timer); value.reject(Error('客户端已关闭，历史引用会在下次打开时同步')); } internalRequests.clear(); });
  if (process.env.CODEX_FAST_EXTENSION_TEST === '1') setTimeout(() => {
    fs.writeFileSync(path.join(store.root, '.diagnostics.json'), JSON.stringify({ menu: Menu.getApplicationMenu()?.items.map(item => ({ label: item.label, id: item.id })) }, null, 2));
  }, 10000);
  forge = require('./forge-host.cjs').installForge({ipcMain,dialog,host,threadContext,nativeCall,nativeMessage:(state,message)=>{if(!state.bridge) throw Error('原生连接尚未就绪'); return state.bridge.handler(state.bridge.event,message);},open,notify,states,collaboration,nexus,predictions,
    nodePath:path.join(process.resourcesPath||__dirname,'cua_node/bin/node.exe'),executable:path.join(process.resourcesPath||__dirname,'codex.exe'),safeStorage:require('./forge-secrets.cjs').systemCredentials(()=>require('electron').safeStorage),
    services:{canvas:store,todos,skills,memory:codexMemory,statistics,collaboration,remoteChat,confirmApi8,modelCatalog:(params,options)=>remoteChat.call('model/list',params,options),
      agentCall:require('./collaboration-bridge.cjs').createConversationCall({states,contexts,directHistory,nativeCall:(state,method,params,options)=>nativeCall(state,method,params,{...options,hostConnection:true}),available:state=>!!state.bridge||typeof nativeHostConnection.connection?.sendAppServerRequest==='function'}),
      toolContext:value=>{if(!value.threadId)throw Error('插件工具缺少原生对话绑定');const binding=contexts.binding(value.threadId);if(!binding.cwd)throw Error('插件工具对话未绑定工作目录');const state=[...states.values()].find(item=>item.threadId===value.threadId);return {threadId:value.threadId,cwd:binding.cwd,...(state?{windowId:state.win.webContents.id,generation:state.api5Generation||0}:{})};},
      statisticsContext:async context=>{if(context.state)return informationContext({sender:context.state.win.webContents},context.state);if(context.source==='web')return informationSettings(context,(method,params)=>method==='thread/read'?remoteChat.request({method,params}):remoteChat.call(method,params));return context;},
      modelContext:async context=>{const value=await informationContext({sender:context.state.win.webContents},context.state);return {...context,model:value.model,provider:value.provider,effort:value.effort};}},
    onRegistryChange:() => { refreshPredictionSettings(); statistics.settingsChanged(); }});
  remoteChat.agentSessions=forge.api5.agentSessions;
  let forgeQuitReady=false,forgeQuitting=false;
  app.on('before-quit',event=>{if(forgeQuitReady)return;event.preventDefault();if(forgeQuitting)return;forgeQuitting=true;forge.dispose().catch(report).finally(()=>{forgeQuitReady=true;app.quit();});});
  app.on('will-quit',()=>{forge.dispose().catch(report);});
  refreshPredictionSettings();
  if (process.versions.electron) {
    try { require('./native-features.cjs').applyNativeFeatures(forge.registry); }
    catch (error) { console.error('[Forge native features]', error.message); }
    try { const result = applyFastModelSettings({ registry: forge.registry, sources: forge.modelSources.list() }); if (result.visibilityFallback) console.warn('[Forge models] 模型目录已变化，已恢复默认模型显示；请检查 Fast 与模型配置设置。'); }
    catch (error) { console.error('[Forge models]', error.message); }
  }
  return { forge, states, store, todos, collaboration, contexts, skills, directHistory, predictions, nativeHostConnection, nativePredictionPolicy, addMenu };
}
module.exports = { install, attachNativeConnection, attachNativePredictionPolicy, attachNativeRemoteTitles, attachNativeRemoteApprovals, setActiveThread };
