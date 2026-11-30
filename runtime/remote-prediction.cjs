'use strict';
const crypto = require('node:crypto');
const {ForgeError} = require('./forge-errors.cjs');
const id = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const need = (value, message, code = 'INVALID_ARGUMENT') => { if (!value) throw new ForgeError(code, message); };

// Browser identities come from the trusted connector. These are private host
// views, never Electron windows or renderer-supplied conversation contexts.
class RemotePredictionViews {
  constructor({host, available, notify}) { Object.assign(this, {host, available, notify}); this.clients = new Map(); }
  status() {
    const settings = this.host.settings(), native = this.host.nativeStatus();
    const state = !settings?.enabled ? 'disabled' : !this.available() ? 'unavailable' : native?.paused ? 'paused' : 'ready';
    return {version: 1, state, reason: state === 'ready' ? null : state === 'disabled' ? '提示词预测插件未启用' : state === 'paused' ? native.reason || '原生预测优先' : '本机预测连接尚未就绪',
      maxChars: settings?.maxChars ?? null, timeoutMs: settings ? Math.round(settings.timeoutSeconds * 1000) : null};
  }
  statusChanged() { this.notify('promptPrediction/status', this.status()); }
  snapshot(clientId) {
    const value = this.host.snapshot(this.clients.get(clientId));
    const {threadId, generation, phase, ticket, sourceTurnId, text, error} = value;
    return {clientId, threadId, generation, phase, ticket, sourceTurnId, text, error};
  }
  close(clientId) {
    const state = this.clients.get(clientId);
    if (state) { this.host.close(state); state.closed = true; this.host.remoteStates.delete(state.win.id); this.clients.delete(clientId); }
    return {closed: true};
  }
  reset() { for (const clientId of this.clients.keys()) this.close(clientId); }
  async request(args, {signal, check = () => {}} = {}) {
    check(); signal?.throwIfAborted();
    const {action, clientId} = args;
    need(id(clientId), '需要可信浏览器连接标识');
    const fields = {context:['threadId'], status:[], close:[], ready:['threadId','ticket','generation','expectedText'], accept:['threadId','ticket','generation','expectedText'], dismiss:['threadId','ticket','generation']};
    need(Object.hasOwn(fields, action), '未知远程预测操作');
    need(Object.keys(args).every(key => ['action','clientId',...fields[action]].includes(key)), '预测不接受模型、提示词或额外参数');
    for (const [key, state] of this.clients) if (state.win.isDestroyed()) this.close(key);
    if (action === 'close') return this.close(clientId);
    if (action === 'context') {
      need(args.threadId === null || id(args.threadId), '预测聊天标识无效');
      if (!this.clients.has(clientId)) {
        need(this.clients.size < 32, '预测浏览器视图数量已达上限', 'RESOURCE_EXHAUSTED');
        const state = {threadId: null, remotePrediction: true, closed: false, check};
        state.win = {id:'remote-prediction:' + crypto.randomUUID(), isDestroyed: () => { try { state.check(); return state.closed; } catch { return true; } }};
        state.predictionNotify = () => this.notify('promptPrediction/update', this.snapshot(clientId));
        this.clients.set(clientId, state); this.host.remoteStates.set(state.win.id, state); this.host.view(state);
      }
      const state = this.clients.get(clientId); state.check = check; state.threadId = args.threadId;
      this.host.context(state, false); // Never restore old history or sample on refresh.
      return this.snapshot(clientId);
    }
    const state = this.clients.get(clientId);
    need(state, '请先同步当前浏览器聊天', 'PREDICTION_CONTEXT_REQUIRED');
    if (action === 'status') return this.snapshot(clientId);
    need(id(args.threadId) && typeof args.ticket === 'string' && args.ticket.length <= 100 && Number.isSafeInteger(args.generation) && args.generation >= 0, '预测票据无效');
    const view = this.host.view(state), sourceTurnId = view.turnId;
    const cancel = () => { if (view.ticket === args.ticket && view.generation === args.generation) this.host.clear(view, true, 'remote-request-cancelled'); };
    if (action === 'ready') signal?.addEventListener('abort', cancel, {once: true});
    try {
      const result = await this.host.request(state, args);
      check(); signal?.throwIfAborted();
      need(this.clients.get(clientId) === state, '浏览器预测视图已关闭', 'PREDICTION_STALE');
      return action === 'accept' ? {clientId, sourceTurnId, ...result} : this.snapshot(clientId);
    } finally { signal?.removeEventListener('abort', cancel); if (this.clients.get(clientId) !== state) this.host.close(state); }
  }
}
module.exports = {RemotePredictionViews};
