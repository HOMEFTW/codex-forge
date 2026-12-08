'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os');
const {ThreadContexts} = require('../runtime/context.cjs');
const {RemoteChat} = require('../runtime/remote-chat.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));
const tokenKey = 'mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN';
function fixture(t, handler) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-web-context-')), contexts = new ThreadContexts(root), calls = [];
  const connection = {getConnectionState: () => 'connected', registerInternalNotificationHandler: () => () => {}, registerInternalConnectionStateHandler: () => () => {}, registerInternalAuthenticatedPrincipalChangeHandler: () => () => {}, sendAppServerRequest: async (method, params, before) => {
    before(); calls.push({method, params}); return handler ? handler(method, params) : {thread: {id: method === 'thread/resume' ? params.threadId : 'native-' + calls.length, cwd: root}};
  }};
  const service = new RemoteChat({contexts, defaultCwd: () => root}); service.bind(connection);
  t.after(() => {service.dispose(); fs.rmSync(root, {recursive:true, force:true});});
  return {root, contexts, calls, connection, service, request: (method, params = {}, options) => service.request({method, params}, options)};
}
test('web start, resume and fork inject private tokens and bind the native response before returning', async t => {
  const f = fixture(t), tokens = new Set();
  for (const [method, params] of [['thread/start', {}], ['thread/resume', {threadId:'existing'}], ['thread/fork', {threadId:'existing'}]]) {
    const result = await f.request(method, params), token = f.calls.at(-1).params.config?.[tokenKey];
    assert.match(token || '', /^[a-f0-9]{64}$/); tokens.add(token);
    assert.deepEqual(f.contexts.resolve(token), {threadId:result.thread.id, cwd:f.root});
    assert(!JSON.stringify(result).includes(token)); assert.equal(params.config, undefined);
  }
  assert.equal(tokens.size, 3); assert.equal(f.contexts.pending.size, 0);
});
test('legacy idle threads reload with an MCP token, while active desktop threads open without reloading', async t => {
  let status='idle';const f=fixture(t,(method,params)=>method==='thread/read'?{thread:{id:params.threadId,status:{type:status}}}:method==='thread/resume'?{thread:{id:params.threadId,cwd:f.root}}:{});
  await f.request('thread/resume',{threadId:'legacy'});
  assert.deepEqual(f.calls.map(c=>c.method),['thread/read','thread/unsubscribe','thread/resume']);
  assert.match(f.calls.at(-1).params.config?.[tokenKey] || '', /^[a-f0-9]{64}$/);
  status='active';const before=f.calls.length;
  const active=await f.request('thread/resume',{threadId:'running'});
  assert.equal(active.thread.id,'running');
  assert.deepEqual(f.calls.slice(before).map(c=>c.method),['thread/read','thread/resume']);
  assert.equal(f.calls.at(-1).params.config,undefined);
});
test('a resume that ignored its MCP token can rebind once idle and avoids a reload after MCP confirms', async t => {
  let raced=true;
  const f=fixture(t,(method,params)=>{
    if(method==='thread/read')return {thread:{id:params.threadId,status:{type:'idle'}}};
    if(method==='thread/resume')return {thread:{id:params.threadId,cwd:f.root,status:{type:raced?'active':'idle'}}};
    return {status:'unsubscribed'};
  });
  const open=()=>f.request('thread/resume',{threadId:'race'});
  assert.equal((await open()).thread.status.type,'active');
  assert.deepEqual(f.calls.map(c=>c.method),['thread/read','thread/unsubscribe','thread/resume']);
  raced=false;const afterRace=f.calls.length;
  await open();
  assert.deepEqual(f.calls.slice(afterRace).map(c=>c.method),['thread/read','thread/unsubscribe','thread/resume']);
  f.contexts.markMcpStarted(f.calls.at(-1).params.config[tokenKey]);
  const afterBinding=f.calls.length;
  await open();
  assert.deepEqual(f.calls.slice(afterBinding).map(c=>c.method),['thread/resume']);
});
test('web arguments cannot choose MCP config or trusted context tokens', async t => {
  const f = fixture(t);
  await assert.rejects(f.request('thread/start', {config:{[tokenKey]:'forged'}}));
  assert.equal(f.calls.length, 0); assert.equal(f.contexts.pending.size, 0);
});
test('failed native context requests clean pending tokens', async t => {
  const f = fixture(t, () => {throw Error('native rejected');});
  await assert.rejects(f.request('thread/start'), /native rejected/);
  assert.equal(f.contexts.pending.size, 0); assert.deepEqual(fs.readdirSync(f.contexts.root), []);
});
test('cancellation after dispatch still binds a late native success for its actual MCP process', async t => {
  let finish; const f = fixture(t, () => new Promise(resolve => {finish = resolve;})), controller = new AbortController();
  const pending = f.request('thread/start', {}, {signal:controller.signal}); await tick(); controller.abort();
  await assert.rejects(pending); const token = f.calls[0].params.config?.[tokenKey];
  finish({thread:{id:'accepted-before-cancel', cwd:f.root}}); await tick();
  assert.deepEqual(f.contexts.resolve(token), {threadId:'accepted-before-cancel', cwd:f.root}); assert.equal(f.contexts.pending.size, 0);
});
test('connection replacement retires pending context without binding a stale response', async t => {
  let finish; const f = fixture(t, () => new Promise(resolve => {finish = resolve;}));
  const pending = f.request('thread/start'); await tick(); f.service.bind(null);
  finish({thread:{id:'stale-thread', cwd:f.root}}); await assert.rejects(pending, {code:'STALE_CONNECTION'});
  assert.equal(f.contexts.pending.size, 0); assert.deepEqual(f.contexts.binding('stale-thread'), {});
  assert.deepEqual(fs.readdirSync(f.contexts.root), []);
});
test('account reset on the same connection rejects a late context response', async t => {
  let finish;const f=fixture(t,()=>new Promise(resolve=>{finish=resolve;}));
  const pending=f.request('thread/start');await tick();f.service.reset();finish({thread:{id:'old-account',cwd:f.root}});
  await assert.rejects(pending,{code:'STALE_CONNECTION'});assert.equal(f.contexts.pending.size,0);assert.deepEqual(f.contexts.binding('old-account'),{});
});
test('parallel web A/B responses keep each host-generated token with its own thread', async t => {
  const waiting = []; const f = fixture(t, () => new Promise(resolve => waiting.push(resolve)));
  const a = f.request('thread/start'), b = f.request('thread/start'); await tick();
  waiting[1]({thread:{id:'B', cwd:f.root}}); await b; waiting[0]({thread:{id:'A', cwd:f.root}}); await a;
  assert.equal(f.contexts.resolve(f.calls[0].params.config?.[tokenKey]).threadId, 'A');
  assert.equal(f.contexts.resolve(f.calls[1].params.config?.[tokenKey]).threadId, 'B');
});
