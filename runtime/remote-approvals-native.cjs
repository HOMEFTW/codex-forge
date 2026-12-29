'use strict';
// Runs in the native manager utility, behind its existing account-bound control.
const crypto = require('node:crypto');
const {ForgeError} = require('./forge-errors.cjs');
const {jsonValue, schemaDefinition} = require('./forge-backend-values.cjs');
const {APPROVAL_METHODS, validateResponse, nativeApprovalScopes} = require('./remote-chat.cjs');
const bridges = new WeakMap();
const need = (ok, message, code = 'STALE_REQUEST') => { if (!ok) throw new ForgeError(code, message); };

function open({manager, router, assertCurrent, lease}) {
  assertCurrent();
  if (bridges.has(router)) return bridges.get(router);
  const records = new Map(), listeners = new Set(), retired = new WeakSet();
  let invocation, scheduled = false;
  const current = record => { assertCurrent(); return !retired.has(record.request) && router.isCurrent() && router.requests.get(record.nativeId) === record.admission; };
  function support(request, context) {
    if (request.method === 'mcpServer/elicitation/request') {
      const p = request.params;
      if (p.mode !== 'form') return {supported:false,reason:'此验证或专用表单需要在桌面完成'};
      if (['browser_auth','browser_email_otp','tool_suggestion'].includes(p._meta?.codex_approval_kind)) return {supported:false,reason:'账户验证与安装操作需要在桌面完成'};
      // Use the same grouping as the native sender. A single web confirmation
      // must never approve a linked request or disable the rest of the queue.
      const equivalent = context.getEquivalentMcpRequests ?? context.getEquivalentConnectorAuthRequests;
      try {
        const linked = equivalent?.call(context,request,context.getConversationRequests(p.threadId));
        if (!Array.isArray(linked) || linked.length !== 1 || linked[0] !== request)
          return {supported:false,reason:'关联的授权请求需要在桌面逐项处理'};
      } catch { return {supported:false,reason:'此请求的授权范围需要在桌面确认'}; }
      try { schemaDefinition(p.requestedSchema); } catch { return {supported:false,reason:'此表单格式需要在桌面完成'}; }
    }
    return {supported:true,reason:null,...nativeApprovalScopes(request)};
  }
  function snapshot() {
    assertCurrent();
    const context = manager.getApprovalActionContext(), requests = [];
    for (const [nativeId, admission] of router.requests) {
      if (!APPROVAL_METHODS.includes(admission.method) || !admission.threadId || admission.admission == null) continue;
      const request = context.getConversationRequests(admission.threadId).find(item => item.id === nativeId && item.method === admission.method);
      if (!request || retired.has(request)) continue;
      let record = records.get(nativeId);
      if (!record || record.admission !== admission || record.request !== request) {
        record = {id:crypto.randomUUID(),nativeId,admission,request}; records.set(nativeId,record);
      }
      const remoteApproval = support(request, context);
      try {
        requests.push(jsonValue({id:record.id,method:request.method,params:request.params,remoteApproval,
          ...(record.outcome && {outcome:{state:record.outcome}})}, 128 * 1024));
      } catch { /* Oversized or non-serializable forms remain on the desktop. */ }
      if (requests.length >= 256) break;
    }
    for (const [id, record] of records) {
      if (!record.sending && (router.requests.get(id) !== record.admission || retired.has(record.request))) records.delete(id);
    }
    return requests;
  }
  const snapshotError = error => ({ok:false,error:{code:'SNAPSHOT_FAILED',message:String(error?.message || '审批快照读取失败').slice(0, 500)}});
  function publish(value) {
    for (const listener of listeners) Promise.resolve().then(() => listener(value)).catch(() => {});
  }
  function changed() {
    if (scheduled || !listeners.size) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      try { publish(snapshot()); } catch (error) { publish(snapshotError(error)); }
    });
  }
  const originalSend = router.sendResponse;
  router.sendResponse = function(method, response, ...rest) {
    const call = invocation;
    if (call) need(method === call.record.request.method && response.id === call.record.nativeId && !call.delivery, '原生审批试图回复其他请求');
    const promise = Promise.resolve(originalSend.call(this, method, response, rest[0], call?.authorize)).finally(changed);
    if (call) call.delivery = promise;
    return promise;
  };
  router.cleanup.push(() => { router.sendResponse = originalSend; records.clear(); });
  const bridge = {
    snapshot,
    // Older threads and heartbeat runs can have a desktop badge without a
    // durable app-server receipt. Use the active account's manager for both.
    desktopUnread(ids) {
      assertCurrent();
      if (!manager.readState?.isReady?.() || typeof manager.getThreadHasUnreadTurn !== 'function') return [];
      return ids.filter(id => manager.getThreadHasUnreadTurn(id));
    },
    subscribeDesktopReads(listener) {
      assertCurrent();
      // Listen to the persisted feed directly. The manager's own subscriber
      // already handles reconciliation of server writes.
      const saved = manager.readState?.saved ?? manager.readState;
      if (!saved?.subscribe) return null;
      const subscription = lease.subscribe(listener, notify => saved.subscribe(event => {
        if (event.threadId) notify({threadId:event.threadId, unread:event.hasUnreadTurn});
      }));
      return typeof subscription === 'function' ? new lease(subscription) : subscription;
    },
    async markDesktopRead(threadId, turnId, authorize) {
      assertCurrent();
      need(await authorize() === true, '会话状态已变化');
      assertCurrent();
      need(manager.readState.isReady() && manager.getThreadHasUnreadTurn(threadId), '未读状态已变化');
      manager.markConversationAsRead(threadId, true, turnId);
    },
    subscribe(listener) {
      assertCurrent();
      const subscription = lease.subscribe(listener, notify => {
        const events = manager.events, cleanups = [];
        // 26.1209 moved approval and turn listeners to named events.
        const listen = (name, callback) => {
          const event = events[name];
          cleanups.push(typeof event?.subscribe === 'function' ? event.subscribe(callback)
            : events['add'+name[0].toUpperCase()+name.slice(1)+'Listener'](callback));
        };
        const dispose = () => { listeners.delete(notify); for (const unsubscribe of cleanups) unsubscribe(); };
        try {
          for (const name of ['approvalRequest','mcpElicitationRequest','userInputRequest','approvalResolved']) listen(name, changed);
          cleanups.push(events.addConversationRemovedListener(changed));
          listen('turnCompleted', ({conversationId,turnId}) => {
            try {
              for (const request of manager.getApprovalActionContext().getConversationRequests(conversationId)) if (request.params.turnId === turnId) retired.add(request);
            } catch (error) { publish(snapshotError(error)); return; }
            changed();
          });
          cleanups.push(events.addNotificationCallback('serverRequest/resolved',changed));
        } catch (error) { dispose(); throw error; }
        listeners.add(notify);
        changed();
        return dispose;
      });
      return typeof subscription === 'function' ? new lease(subscription) : subscription;
    },
    async respond({requestId,threadId,result,userConfirmed}, authorize) {
      assertCurrent();
      need(userConfirmed === true, '需要用户逐次确认', 'PERMISSION_DENIED');
      need(typeof authorize === 'function', '缺少调用方授权检查', 'PERMISSION_DENIED');
      snapshot();
      const record = [...records.values()].find(item => item.id === requestId);
      need(record && record.request.params.threadId === threadId && current(record) && !record.sending && !record.admission.sending, '人工请求已过期或与聊天不匹配');
      need(!record.outcome, '审批已有提交，请在桌面端核对', 'APPROVAL_OUTCOME_UNKNOWN');
      const context = manager.getApprovalActionContext();
      need(context.getConversationRequests(threadId).includes(record.request), '原生审批已被处理');
      const supported = support(record.request,context);
      need(supported.supported,supported.reason,'PERMISSION_DENIED');
      validateResponse(record.request,result,{nativeManager:true});
      record.sending = true;
      const check = async () => {
        need(current(record), '原生审批已过期');
        need(await authorize() === true, '调用方授权已撤销', 'PERMISSION_DENIED');
        need(current(record), '原生审批已过期');
        return true;
      };
      let sendAuthorized = false;
      const call = {record, authorize:async () => { await check(); sendAuthorized = true; return true; }};
      const effects = [], originalContext = manager.getApprovalActionContext;
      const deferredContext = {...context};
      for (const name of ['approvalResolved','removeConversationRequest','applyUserInputResponse','applyMcpServerElicitationResponse','discardMcpServerElicitation','applyPermissionsRequestApprovalResponse']) {
        deferredContext[name] = (...args) => effects.push(() => context[name](...args));
      }
      try {
        await check();
        // Public actions synchronously dispatch through router.sendResponse.
        // The native admission guard and authorizer still run at actual send.
        invocation = call;
        // Native form actions optimistically remove their UI request. Defer
        // only those effects until the real guarded send succeeds; retain all
        // native lookup and execution-bound validation functions verbatim.
        manager.getApprovalActionContext = () => deferredContext;
        let action;
        try {
          switch (record.request.method) {
            case 'item/commandExecution/requestApproval': action = manager.replyWithCommandExecutionApprovalDecision(threadId,record.nativeId,result.decision); break;
            case 'item/fileChange/requestApproval': action = manager.replyWithFileChangeApprovalDecision(threadId,record.nativeId,result.decision); break;
            case 'item/permissions/requestApproval': action = manager.replyWithPermissionsRequestApprovalResponse(threadId,record.nativeId,result); break;
            case 'item/tool/requestUserInput': action = manager.replyWithUserInputResponse(threadId,record.nativeId,result); break;
            case 'mcpServer/elicitation/request': action = manager.replyWithMcpServerElicitationResponse(threadId,record.nativeId,result); break;
          }
        } finally { invocation = undefined; manager.getApprovalActionContext = originalContext; }
        // Command actions return a promise; MCP actions dispatch and return void.
        await Promise.all([action, call.delivery]);
        need(call.delivery && await call.delivery === true,'原生连接未接收该回复');
        assertCurrent();
        for (const effect of effects) effect();
        record.outcome = 'accepted';
        return true;
      } catch (error) {
        if (!sendAuthorized) throw error;
        record.outcome = 'uncertain';
        throw new ForgeError('APPROVAL_OUTCOME_UNKNOWN', '审批结果待确认，请在桌面端核对');
      } finally { record.sending = false; changed(); }
    },
  };
  bridges.set(router,bridge);
  return bridge;
}
module.exports = {open};
