'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),os=require('node:os'),vm=require('node:vm');
const {ThreadContexts}=require('../runtime/context.cjs');
const native=require('./fixtures/native-thread-context-dec08.json');
const {attach}=require('../runtime/native-thread-contexts.cjs');
const methods=vm.runInNewContext('({'+native.sendInternalRequest+','+native.dispatch+'})',{Date,Promise,bI:{l3:class extends Error{}},Error});
function fixture(t,hostId='local'){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-desktop-context-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const contexts=new ThreadContexts(root),sent=[],delivered=[];let retired=false;
  const connection={options:{hostId,prepareDesktopRequest:async request=>({...request,params:{...request.params,config:{...request.params?.config,fixture:true}}})},captureRequestLifetime:()=>()=>{if(retired)throw Error('account changed');},sendInternalRequest:methods.sendInternalRequest,dispatchInternalRequest:request=>{sent.push(request);return Promise.resolve(request);},deliverResponse:response=>{delivered.push({response,pending:contexts.pending.get(response.id)});return response;}};
  attach(connection,contexts);return {root,contexts,connection,sent,delivered,retire:()=>{retired=true;}};
}
test('actual Dec08 internal desktop request binds its MCP token before the native response is released',async t=>{
  const h=fixture(t),request={id:'desktop-start',method:'thread/start',params:{cwd:h.root}};
  await h.connection.sendInternalRequest(request);
  const prepared=h.sent[0],token=prepared.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'];
  assert.match(token,/^[a-f0-9]{64}$/);assert(prepared.params.config.fixture);assert.equal(request.params.config,undefined);
  assert.throws(()=>h.contexts.resolve(token),/still starting/);
  h.connection.deliverResponse({id:request.id,result:{thread:{id:'desktop-A',cwd:h.root}}});
  assert.equal(h.delivered[0].pending,undefined,'binding must finish before native callers receive the response');
  assert.deepEqual(h.contexts.resolve(token),{threadId:'desktop-A',cwd:h.root});
});
test('actual Dec08 queued desktop path uses the same native preparation and preserves prewarming',async t=>{
  const h=fixture(t),record={id:'queued',request:{id:'queued',method:'thread/start',params:{cwd:h.root}},prewarmThread:true,destination:{type:'host'},queuedAtMs:Date.now(),scheduling:{}};
  const queue={options:{prepareDesktopRequest:h.connection.options.prepareDesktopRequest,ensureReady:async()=>{},logger:{debug(){}},getPendingRequestCount:()=>1,getReconnectAttemptAtEnqueue:()=>0,sendRequest:request=>{h.sent.push(request);}},pendingRequests:new Map([[record.id,record]]),waitersByLeader:new Map(),firstReceiver:()=>record,pendingGroup:()=>[record],rejectStaleDestination:()=>false,requestScheduler:{getQueueState:()=>({}),markSentToTransport(){}},tracing:{dispatch:(_record,_kind,fn)=>fn()},retainUnknownOutcome:()=>false,fail:(_id,error)=>{throw error;}};
  await methods.dispatch.call(queue,record,record.id);
  const token=h.sent[0].params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'];assert.match(token,/^[a-f0-9]{64}$/);
  h.connection.deliverResponse({id:record.id,result:{thread:{id:'prewarmed',cwd:h.root}}});assert.equal(h.contexts.resolve(token).threadId,'prewarmed');
});
test('native hook reuses renderer/web tokens and keeps concurrent forks separate',async t=>{
  const h=fixture(t),web={type:'mcp-request',hostId:'local',request:{id:'web',method:'thread/start',params:{cwd:h.root}}};
  h.contexts.prepare(web);const webToken=web.request.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'];
  await Promise.all([h.connection.sendInternalRequest(web.request),h.connection.sendInternalRequest({id:'fork',method:'thread/fork',params:{threadId:'parent',cwd:h.root}})]);
  assert.equal(h.sent.find(x=>x.id==='web').params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'],webToken);
  h.connection.deliverResponse({id:'fork',result:{thread:{id:'forked-B',cwd:h.root}}});h.connection.deliverResponse({id:'web',result:{thread:{id:'web-A',cwd:h.root}}});
  assert.equal(h.contexts.pending.get('web'),webToken,'the existing web/renderer owner still completes its token');h.contexts.response({type:'mcp-response',message:h.delivered.at(-1).response});
  assert.equal(h.contexts.resolve(webToken).threadId,'web-A');assert.equal(h.contexts.resolve(h.sent.find(x=>x.id==='fork').params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN']).threadId,'forked-B');
});
test('failed and retired native requests cannot create live bindings, and remote hosts are unchanged',async t=>{
  const h=fixture(t);await h.connection.sendInternalRequest({id:'failed',method:'thread/start',params:{cwd:h.root}});const failed=h.sent[0].params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'];
  h.connection.deliverResponse({id:'failed',error:{message:'failed'}});assert(!fs.existsSync(h.contexts.file(failed)));
  await h.connection.sendInternalRequest({id:'retired',method:'thread/start',params:{cwd:h.root}});const retired=h.sent[1].params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'];h.retire();
  h.connection.deliverResponse({id:'retired',result:{thread:{id:'stale',cwd:h.root}}});assert(!fs.existsSync(h.contexts.file(retired)));assert.deepEqual(h.contexts.binding('stale'),{});
  const remote=fixture(t,'ssh-host');await remote.connection.sendInternalRequest({id:'remote',method:'thread/start',params:{cwd:remote.root}});assert.equal(remote.sent[0].params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'],undefined);
});

test('separate native host process persists bindings and preserves tokens prepared by the UI process',t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-host-context-'));t.after(()=>fs.rmSync(root,{recursive:true,force:true}));
  const contexts=new ThreadContexts(root),request={id:'ui-prepared',method:'thread/start',params:{cwd:root}};contexts.prepare({type:'mcp-request',hostId:'local',request});
  const script=`const {attach}=require(process.argv[1]);const ui=JSON.parse(process.argv[2]);let sent;const connection={options:{hostId:'local'},captureRequestLifetime:()=>()=>{},deliverResponse:r=>r};attach(connection);(async()=>{const external=await connection.options.prepareDesktopRequest(ui);if(external.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN']!==ui.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN'])throw Error('UI token replaced');sent=await connection.options.prepareDesktopRequest({id:'native',method:'thread/start',params:{cwd:process.env.CODEX_FAST_CANVAS_DIR}});connection.deliverResponse({id:'native',result:{thread:{id:'separate-host',cwd:process.env.CODEX_FAST_CANVAS_DIR}}});process.stdout.write(sent.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN']);})().catch(e=>{console.error(e);process.exit(1)});`;
  const child=require('node:child_process').spawnSync(process.execPath,['-e',script,path.resolve(__dirname,'../runtime/native-thread-contexts.cjs'),JSON.stringify(request)],{env:{...process.env,CODEX_FAST_CANVAS_DIR:root},encoding:'utf8',windowsHide:true});
  assert.equal(child.status,0,child.stderr);assert.deepEqual(contexts.resolve(child.stdout),{threadId:'separate-host',cwd:root});assert.equal(contexts.pending.get(request.id),request.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN']);
});
