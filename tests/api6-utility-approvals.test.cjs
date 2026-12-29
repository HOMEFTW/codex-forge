'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const {RemoteChat} = require('../runtime/remote-chat.cjs');
const {open} = require('../runtime/remote-approvals-native.cjs');
const tick = () => new Promise(resolve => setImmediate(resolve));

function nativeFixture(modern,context={}) {
  const callbacks = new Map();
  const listen = key => fn => { callbacks.set(key, fn); return () => callbacks.delete(key); };
  const events = {addConversationRemovedListener:listen('removed'),addNotificationCallback:(key, fn)=>listen(key)(fn)};
  for (const name of ['approvalRequest','mcpElicitationRequest','userInputRequest','approvalResolved','turnCompleted']) {
    if (modern) events[name] = {subscribe:listen(name)};
    else events['add'+name[0].toUpperCase()+name.slice(1)+'Listener'] = listen(name);
  }
  const requests = [];
  const manager = {events,getApprovalActionContext:()=>({getConversationRequests:()=>requests,...context})};
  const router = {cleanup:[],requests:new Map()};
  class Lease {
    static subscribe(fn, subscribe) { return subscribe(fn); }
    constructor(dispose) { this[Symbol.dispose] = dispose; }
  }
  return {events,callbacks,requests,router,bridge:open({manager,router,assertCurrent(){},lease:Lease})};
}

for (const modern of [true,false]) test('native approval updates and turn retirement with '+(modern?'named events':'legacy listeners'),async()=>{
  const {callbacks,requests,router,bridge} = nativeFixture(modern), snapshots = [];
  const lease = bridge.subscribe(value=>snapshots.push(value));
  await tick();
  assert.deepEqual(snapshots,[[]]);
  const request = {id:5,method:'item/fileChange/requestApproval',params:{threadId:'A',turnId:'T'}};
  router.requests.set(request.id,{threadId:'A',method:request.method,admission:{}});
  requests.push(request);
  for (const name of ['approvalRequest','mcpElicitationRequest','userInputRequest','approvalResolved','removed','serverRequest/resolved']) {
    const count = snapshots.length;
    callbacks.get(name)();
    await tick();
    assert.equal(snapshots.length,count+1);
    assert.equal(snapshots.at(-1)[0].method,request.method);
  }
  callbacks.get('turnCompleted')({conversationId:'A',turnId:'T'});
  await tick();
  assert.deepEqual(snapshots.at(-1),[]);
  lease[Symbol.dispose]();
  assert.equal(callbacks.size,0);
});

test('native approval setup rolls back partial subscriptions before retry',async()=>{
  const {events,callbacks,bridge} = nativeFixture(true);
  const subscribe = events.turnCompleted.subscribe;
  events.turnCompleted.subscribe = () => { throw Error('connection retired'); };
  let stale = 0;
  assert.throws(()=>bridge.subscribe(()=>stale++),/connection retired/);
  assert.equal(callbacks.size,0);
  events.turnCompleted.subscribe = subscribe;
  const lease = bridge.subscribe(()=>{});
  await tick();
  assert.equal(stale,0);
  lease[Symbol.dispose]();
});

test('API6 utility proxy exposes manager approvals without dispatchServerRequest', async t => {
  const service = new RemoteChat(); t.after(() => service.dispose());
  const callbacks = new Set();
  // The real main-process proxy has response RPC and notifications, but no
  // dispatchServerRequest: that method belongs to the utility process.
  service.bind({getConnectionState:()=> 'connected', registerInternalNotificationHandler:()=>()=>{}, registerInternalConnectionStateHandler:()=>()=>{}, registerInternalAuthenticatedPrincipalChangeHandler:()=>()=>{}, sendAppServerRequest:async()=>({config:{}}),handleClientResponse:async()=>{throw Error('raw response must not be used');}});
  let snapshot=[];
  const bridge = {snapshot:async()=>snapshot,subscribe:async listener=>{callbacks.add(listener);listener(snapshot);return {[Symbol.dispose](){callbacks.delete(listener);}};},respond:async()=>true};
  const instance = {resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachManagers({subscribe:(_id,fn)=>{fn(instance);return()=>{};},getCurrent:()=>instance});
  await tick();
  const bootstrap = await service.bootstrap();
  assert(bootstrap.approvalMethods.includes('mcpServer/elicitation/request'));
  assert(bootstrap.approvalMethods.includes('item/permissions/requestApproval'));
  assert.equal(bootstrap.approvalStatus.state,'ready');
  const request={id:'opaque-utility-token',method:'mcpServer/elicitation/request',params:{threadId:'background',turnId:'turn',serverName:'node_repl',mode:'form',requestedSchema:{type:'object',properties:{}},_meta:{codex_approval_kind:'mcp_tool_call',connector_id:'computer-use',tool_name:'click',tool_params:{app:'fixture'}}},remoteApproval:{supported:true,reason:null}};
  snapshot=[request];
  for(const fn of callbacks)fn([request]);
  const [published] = (await service.dispatch('remoteChat.pending',{})).requests;
  assert.notEqual(published.id, request.id);
  assert.equal(published.params.threadId,'background');
  assert.equal((await service.events()).events.at(-1).method,'server/request');
  await assert.rejects(service.respond({requestId:published.id,threadId:'background',result:{action:'accept',content:{}}}),/逐次确认/);
  assert.deepEqual(await service.respond({requestId:published.id,threadId:'background',result:{action:'accept',content:{}},userConfirmed:true}),{accepted:true});
});

test('API6 manager replacement releases subscriptions and ignores late snapshots from the old account',async t=>{
  const service=new RemoteChat();t.after(()=>service.dispose());let listener,current,disposed=0,oldCallback;
  const bridge={snapshot:async()=>[],subscribe:async callback=>{oldCallback=callback;return {[Symbol.dispose](){disposed++;}};}};
  current={resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachManagers({getCurrent:()=>current,subscribe:(_id,callback)=>{listener=callback;callback(current);return()=>{};}});await tick();
  current=null;listener(null);await tick();
  oldCallback([{id:'old',method:'item/fileChange/requestApproval',params:{threadId:'A'},remoteApproval:{supported:true,reason:null}}]);
  assert.equal(service.pending.size,0);assert.equal(disposed,1);assert.equal((await service.bootstrap()).approvalStatus.state,'unavailable');
});

test('API6 approval initialization restores existing requests without resetting the chat epoch',async t=>{
  const service=new RemoteChat();t.after(()=>service.dispose());let finish;
  service.bind({getConnectionState:()=> 'connected',registerInternalNotificationHandler:()=>()=>{},registerInternalConnectionStateHandler:()=>()=>{},registerInternalAuthenticatedPrincipalChangeHandler:()=>()=>{},sendAppServerRequest:async()=>({config:{}})});
  const request={id:'existing',method:'item/fileChange/requestApproval',params:{threadId:'A'},remoteApproval:{supported:true,reason:null}};
  const bridge={snapshot:async()=>[request],subscribe:async fn=>{fn([request]);return {[Symbol.dispose](){}};}};
  const instance={resource:{control:{openForgeRemoteApprovals:()=>new Promise(resolve=>{finish=resolve;})}}};
  service.attachManagers({getCurrent:()=>instance,subscribe:(_id,fn)=>{fn(instance);return()=>{};}});
  const initial=await service.bootstrap();assert.equal(initial.approvalStatus.state,'unavailable');
  const waiting=service.events({after:initial.cursor,connectionEpoch:initial.connectionEpoch,waitMs:1000});
  finish(bridge);await tick();
  const page=await waiting;
  assert.equal(page.reset,false);assert.equal(page.connectionEpoch,initial.connectionEpoch);
  assert(page.events.some(event=>event.method==='approval/status'));
  const pending=await service.dispatch('remoteChat.pending',{});
  assert.equal(pending.approvalStatus.state,'ready');
  assert.equal(pending.requests[0].params.threadId,'A');
});

test('API6 manager ready before the connection proxy retains approval readiness on bind',async t=>{
  const service=new RemoteChat();t.after(()=>service.dispose());
  const request={id:'existing',method:'item/fileChange/requestApproval',params:{threadId:'A'},remoteApproval:{supported:true,reason:null}};
  const bridge={snapshot:async()=>[request],subscribe:async()=>({[Symbol.dispose](){}})};
  const instance={resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachManagers({getCurrent:()=>instance,subscribe:(_id,fn)=>{fn(instance);return()=>{};}});await tick();
  assert.equal((await service.bootstrap()).approvalStatus.state,'unavailable');
  service.bind({getConnectionState:()=> 'connected',registerInternalNotificationHandler:()=>()=>{},registerInternalConnectionStateHandler:()=>()=>{},registerInternalAuthenticatedPrincipalChangeHandler:()=>()=>{},sendAppServerRequest:async()=>({config:{}})});
  assert.equal((await service.bootstrap()).approvalStatus.state,'ready');
  assert.equal((await service.dispatch('remoteChat.pending',{})).requests[0].params.threadId,'A');
});

test('native approval changed() reports snapshot failure instead of clearing to empty list', async () => {
  const {callbacks, requests, router, bridge} = nativeFixture(true);
  const updates = [];
  const lease = bridge.subscribe(value => updates.push(value));
  await tick();
  assert.deepEqual(updates, [[]]);
  const request = {id: 9, method: 'item/commandExecution/requestApproval', params: {threadId: 'A', turnId: 'T'}};
  router.requests.set(request.id, {threadId: 'A', method: request.method, admission: {}});
  requests.push(request);
  callbacks.get('approvalRequest')();
  await tick();
  assert.equal(updates.at(-1).length, 1);
  // Simulate snapshot() failure (e.g., manager context throws)
  const original = router.requests;
  router.requests = null;
  callbacks.get('approvalResolved')();
  await tick();
  const failed = updates.at(-1);
  assert.equal(Array.isArray(failed), false);
  assert.equal(failed.ok, false);
  assert.equal(failed.error.code, 'SNAPSHOT_FAILED');
  router.requests = original;
  lease[Symbol.dispose]();
});

test('snapshot read failure retains pending approvals, never blocks bootstrap or chat, and disables managed respond until recovery', async t => {
  const service = new RemoteChat(); t.after(() => service.dispose());
  const callbacks = new Set();
  service.bind({
    getConnectionState: () => 'connected',
    registerInternalNotificationHandler: () => () => {},
    registerInternalConnectionStateHandler: () => () => {},
    registerInternalAuthenticatedPrincipalChangeHandler: () => () => {},
    sendAppServerRequest: async (method) => method === 'config/read' ? {config: {model: 'gpt-6-astra'}} : {data: [{id: 'thread-1'}]},
  });
  const request = {id: 'opaque-1', method: 'item/commandExecution/requestApproval', params: {threadId: 'A', turnId: 'T', command: 'echo ok'}, remoteApproval: {supported: true, reason: null}};
  let failSnapshot = false;
  let currentList = [request];
  const bridge = {
    snapshot: async () => { if (failSnapshot) throw Error('native manager busy'); return currentList; },
    subscribe: async fn => { callbacks.add(fn); fn(currentList); return {[Symbol.dispose]() { callbacks.delete(fn); }}; },
    respond: async () => true,
  };
  const instance = {resource: {control: {openForgeRemoteApprovals: async () => bridge}}};
  service.attachApprovals({getCurrent: () => instance, subscribe: (_id, fn) => { fn(instance); return () => {}; }});
  await tick();
  assert.equal((await service.dispatch('remoteChat.pending', {})).authoritative, true);
  const [published] = (await service.dispatch('remoteChat.pending', {})).requests;
  assert.equal(published.params.threadId, 'A');

  // Trigger snapshot failure via subscription AND via bootstrap/pending
  failSnapshot = true;
  for (const fn of callbacks) fn({ok: false, error: {code: 'SNAPSHOT_FAILED', message: 'native manager busy'}});
  const boot = await service.bootstrap();
  assert.equal(boot.connected, true);
  assert.equal(boot.defaults.model, 'gpt-6-astra');
  assert.equal(boot.approvalStatus.state, 'degraded');
  assert.match(boot.approvalStatus.reason, /native manager busy/);
  // Chat list request still works while approvals are degraded
  const threads = await service.request({method: 'thread/list', params: {}});
  assert.equal(threads.data[0].id, 'thread-1');
  // Pending retains existing request and marks authoritative: false
  const degradedPending = await service.dispatch('remoteChat.pending', {});
  assert.equal(degradedPending.authoritative, false);
  assert.equal(degradedPending.approvalStatus.state, 'degraded');
  assert.equal(degradedPending.requests.length, 1);
  assert.equal(degradedPending.requests[0].id, published.id);
  // Responding to affected approval is blocked while degraded
  await assert.rejects(
    service.respond({requestId: published.id, threadId: 'A', result: {decision: 'accept'}, userConfirmed: true}),
    err => err.code === 'APPROVAL_SNAPSHOT_UNAVAILABLE',
  );

  // Authoritative empty list recovers state and clears resolved approval
  failSnapshot = false;
  currentList = [];
  const recovered = await service.dispatch('remoteChat.pending', {});
  assert.equal(recovered.authoritative, true);
  assert.equal(recovered.approvalStatus.state, 'ready');
  assert.deepEqual(recovered.requests, []);
});

test('a stalled approval snapshot leaves bootstrap, history and turn submission available', {timeout:1000}, async t => {
  const {createNativeConnection}=require('./fixtures/remote-chat-host.cjs');
  const native=createNativeConnection({request:async method=>({method})});
  const service=new RemoteChat();t.after(()=>service.dispose());service.bind(native.connection);
  const bridge={snapshot:()=>new Promise(()=>{}),subscribe:async()=>({[Symbol.dispose](){}})};
  const instance={resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachApprovals({getCurrent:()=>instance,subscribe:(_,callback)=>{callback(instance);return()=>{};}});
  await tick();
  assert.equal((await service.bootstrap()).approvalStatus.state,'degraded');
  for (const [method,params] of [['thread/list',{}],['thread/read',{threadId:'A'}],
    ['turn/start',{threadId:'A',input:[{type:'text',text:'hello'}]}]]) {
    assert.equal((await service.request({method,params})).method,method);
  }
});

test('principal change retires old IDs, snapshots and in-flight receipts before the manager callback', async t => {
  const {createNativeConnection}=require('./fixtures/remote-chat-host.cjs');
  const native=createNativeConnection();
  const service=new RemoteChat();t.after(()=>service.dispose());service.bind(native.connection);
  const request={id:'utility-id',method:'item/fileChange/requestApproval',params:{threadId:'A'},remoteApproval:{supported:true}};
  let release, notify, submissions=0;
  const bridge={
    snapshot:async()=>[request],
    subscribe:async callback=>{notify=callback;return {[Symbol.dispose](){}};},
    respond:async (args,authorize)=>{
      assert.equal(args.requestId,request.id); assert.equal(authorize(),true); submissions++;
      return new Promise(resolve=>{release=resolve;});
    },
  };
  let callback;
  let instance={connection:native.connection,resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachApprovals({getCurrent:()=>instance,subscribe:(_,fn)=>{callback=fn;fn(instance);return()=>{};}});
  await tick();
  const [old]=(await service.dispatch('remoteChat.pending',{})).requests;
  const args={requestId:old.id,threadId:'A',result:{decision:'decline'},userConfirmed:true};
  const inFlight=service.respond(args);
  await tick();
  await assert.rejects(service.respond(args),{code:'APPROVAL_OUTCOME_UNKNOWN'});
  const staleNotify=notify;
  native.changeAccount();
  staleNotify([request]);
  const fenced=await service.dispatch('remoteChat.pending',{});
  assert.equal(fenced.authoritative,false);assert.equal(fenced.requests.length,0);
  release(true);
  await assert.rejects(inFlight,{code:'APPROVAL_OUTCOME_UNKNOWN'});
  instance={...instance};callback(instance);await tick();
  const [fresh]=(await service.dispatch('remoteChat.pending',{})).requests;
  assert.notEqual(fresh.id,old.id);
  await assert.rejects(service.respond(args),{code:'STALE_REQUEST'});
  assert.equal(submissions,1);
});

test('an approval event queued on the old connection cannot restore its request after reconnect', async t => {
  const {createNativeConnection}=require('./fixtures/remote-chat-host.cjs');
  const native=createNativeConnection();
  const service=new RemoteChat();t.after(()=>service.dispose());service.bind(native.connection);
  const callbacks=[];
  const bridge={snapshot:async()=>[],subscribe:async callback=>{callbacks.push(callback);return {[Symbol.dispose](){}};}};
  const instance={connection:native.connection,resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  service.attachApprovals({getCurrent:()=>instance,subscribe:(_,fn)=>{fn(instance);return()=>{};}});
  await tick();
  const stale=callbacks[0];
  native.setState('disconnected');native.setState('connected');
  await tick();
  assert.equal(callbacks.length,2);
  stale([{id:'old',method:'item/fileChange/requestApproval',params:{threadId:'A'},remoteApproval:{supported:true}}]);
  assert.equal(service.pending.size,0);
  assert.equal(service.approvalStatus().state,'ready');
});

test('MCP approvals use native grouping without blocking unrelated requests',()=>{
  for (const key of ['getEquivalentMcpRequests','getEquivalentConnectorAuthRequests',null]){
    let group='single';
    const context=key?{[key](request,requests){
      if(group==='error')throw Error('unavailable');
      return group==='single'?[request]:group==='different'?[requests[1]]:requests;
    }}:{};
    const {requests,router,bridge}=nativeFixture(true,context);
    const form={id:1,method:'mcpServer/elicitation/request',params:{mode:'form',threadId:'A',turnId:'T',requestedSchema:{type:'object',properties:{}}}};
    const file={id:2,method:'item/fileChange/requestApproval',params:{threadId:'A',turnId:'T'}};
    for(const request of [form,file]){
      requests.push(request);
      router.requests.set(request.id,{threadId:'A',method:request.method,admission:{}});
    }
    for(group of ['single','multiple','different','error']){
      const [a,b]=bridge.snapshot();
      assert.equal(a.remoteApproval.supported,!!key&&group==='single');
      assert.equal(b.remoteApproval.supported,true);
    }
  }
});
