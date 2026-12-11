'use strict';

const { randomUUID } = require('node:crypto');
const { PassThrough } = require('node:stream');
const { EventEmitter } = require('node:events');
const { createInterface } = require('node:readline');

const config = { model: 'native-stub', model_provider: 'openai', openai_base_url: 'http://127.0.0.1:14225/v1', mcp_servers: { localFixture: {} } };

function appFixture() {
  const sessions = [], threads = new Map(), samples = [], sampleCalls = [];
  const serverFactory = callbacks => {
    const calls = [], replies = [];
    let thread, turn, requestId = 100;
    const event = (method, params) => callbacks.onEvent({ method, params: { threadId: thread.id, ...params } });
    const server = {
      calls, replies, get thread() { return thread; }, get turn() { return turn; },
      async initialize(_signal, flags) { calls.push({ method: 'initialize', params: flags }); },
      async call(method, params) {
        calls.push({ method, params });
        if (method === 'config/read') return { config };
        if (method === 'thread/read') return { thread: { id: params.threadId, modelProvider: 'openai' } };
        if (method === 'thread/start') {
          thread = { id: randomUUID(), model: params.model, params, turns: [], archived: false };
          threads.set(thread.id, thread);
          return { model: thread.model, thread: { id: thread.id } };
        }
        if (method === 'thread/resume') {
          thread = threads.get(params.threadId);
          return { model: thread.model, thread: { id: thread.id } };
        }
        if (method === 'thread/turns/list') return { data: threads.get(params.threadId).turns.toReversed() };
        if (method === 'thread/archive') { threads.get(params.threadId).archived = true; return {}; }
        if (method === 'turn/start') {
          turn = { id: randomUUID(), status: 'inProgress', items: [], input: params.input[0].text };
          thread.turns.push(turn); event('turn/started', { turn });
          return { turn };
        }
        if (method === 'turn/interrupt') server.finish('', 'interrupted');
        return {};
      },
      reply(id, value) { replies.push({ id, value }); },
      reject(id) { replies.push({ id, rejected: true }); },
      async request(method, params) {
        const id = requestId++;
        await callbacks.onRequest({ id, method, params: { threadId: thread.id, turnId: turn.id, ...params } });
        return id;
      },
      async tool(name, args) {
        const id = await server.request('item/tool/call', { namespace: 'forge_room', tool: name, arguments: args, supportedResultFormat: 'structuredContent' });
        return replies.find(item => item.id === id);
      },
      delta(text) { event('item/agentMessage/delta', { turnId: turn.id, itemId: 'answer', delta: text }); },
      patch(itemId, changes) { event('item/fileChange/patchUpdated', { turnId: turn.id, itemId, changes }); },
      finish(text, status = 'completed') {
        if (text) {
          const item = { id: 'answer', type: 'agentMessage', text };
          turn.items.push(item); event('item/completed', { turnId: turn.id, item });
        }
        turn.status = status; event('turn/completed', { turn });
      },
      async close() { if (!server.error) { server.error = Error('closed'); callbacks.onClose?.(); } },
    };
    sessions.push(server);
    return server;
  };
  function spawnSampling() {
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough() });
    const lines = createInterface({ input: child.stdin });
    const state = {};
    child.kill = () => { lines.close(); queueMicrotask(() => child.emit('close')); return true; };
    const send = message => child.stdout.write(JSON.stringify(message) + '\n');
    lines.on('line', line => {
      const { id, method, params } = JSON.parse(line);
      if (id == null) return;
      const reply = result => send({ id, result });
      if (method === 'config/read') return reply({ config });
      if (method === 'thread/start') {
        state.started = params; state.threadId = randomUUID(); state.history = [];
        return reply({ model: params.model, modelProvider: params.modelProvider, thread: { id: state.threadId, ephemeral: true } });
      }
      if (method === 'thread/inject_items') state.history = params.items;
      if (method === 'thread/unsubscribe') return reply({ status: 'unsubscribed' });
      if (method === 'turn/start') {
        const turnId = randomUUID(), threadId = state.threadId;
        sampleCalls.push({ ...state, params });
        const text = samples.shift();
        reply({ turn: { id: turnId } });
        if (text === undefined) return;
        send({ method: 'item/agentMessage/delta', params: { threadId, turnId, delta: typeof text === 'string' ? text : JSON.stringify(text) } });
        send({ method: 'turn/completed', params: { threadId, turn: { id: turnId, status: 'completed' } } });
        return;
      }
      reply({});
    });
    return child;
  }
  return { sessions, threads, samples, sampleCalls, serverFactory, spawnSampling };
}

module.exports = { appFixture, config };
