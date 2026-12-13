'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),path=require('node:path');
const {createDec08ApprovalHost}=require('./fixtures/remote-approval-host-dec08.cjs');
const sourcePath=path.join(__dirname,'../output/native-1201/app-server-host.js');
const tick=()=>new Promise(resolve=>setImmediate(resolve));

test('26.1201 native control subscribes and only sends advertised session or always persistence',async t=>{
 const h=await createDec08ApprovalHost(sourcePath),snapshots=[];
 t.after(()=>h.dispose());
 const subscription=h.bridge.subscribe(value=>snapshots.push(value));
 t.after(()=>subscription[Symbol.dispose]());
 async function add(id,persist){
  const params={threadId:'conversation',turnId:'turn',serverName:'node_repl',mode:'form',requestedSchema:{type:'object',properties:{approved:{type:'boolean'}},required:['approved'],additionalProperties:false},_meta:{codex_approval_kind:'mcp_tool_call',connector_id:'computer-use',tool_name:'click',tool_params:{app:'fixture'},...(persist===undefined?{}:{persist})}};
  h.humanRequest({id,method:'mcpServer/elicitation/request',params});
  await tick();
  const pending=h.bridge.snapshot()[0];
  assert(pending);assert(snapshots.at(-1).some(item=>item.id===pending.id));
  return pending;
 }
 let request=await add('no-persist');assert.equal(request.remoteApproval.supported,true);
 assert.equal(request.remoteApproval.persist,undefined);
 await assert.rejects(h.bridge.respond({requestId:request.id,threadId:'conversation',result:{action:'accept',content:{approved:true},_meta:{persist:'always'}},userConfirmed:true},async()=>true),/原生请求未允许/);
 assert.equal(h.replies.length,0);
 await h.bridge.respond({requestId:request.id,threadId:'conversation',result:{action:'accept',content:{approved:true}},userConfirmed:true},async()=>true);
 assert.equal(h.replies.at(-1).result.content.approved,true);
 request=await add('both',['session','always']);
 assert.deepEqual(request.remoteApproval.persist,['session','always']);
 await h.bridge.respond({requestId:request.id,threadId:'conversation',result:{action:'accept',content:{approved:true},_meta:{persist:'always'}},userConfirmed:true},async()=>true);
 assert.equal(h.replies.at(-1).result._meta.persist,'always');
 request=await add('session-only','session');
 assert.deepEqual(request.remoteApproval.persist,['session']);
 await assert.rejects(h.bridge.respond({requestId:request.id,threadId:'conversation',result:{action:'accept',content:{approved:true},_meta:{persist:'always'}},userConfirmed:true},async()=>true),/原生请求未允许/);
 await h.bridge.respond({requestId:request.id,threadId:'conversation',result:{action:'accept',content:{approved:true},_meta:{persist:'session'}},userConfirmed:true},async()=>true);
 assert.equal(h.replies.at(-1).result._meta.persist,'session');
 await tick();assert.deepEqual(snapshots.at(-1),[]);
});

test('native approval snapshots advertise session decisions only for eligible requests',async t=>{
 const h=await createDec08ApprovalHost(sourcePath);t.after(()=>h.dispose());
 const params={threadId:'conversation',turnId:'turn',itemId:'command',command:'node --version'};
 h.humanRequest({id:101,method:'item/commandExecution/requestApproval',params:{...params,availableDecisions:['accept','decline']}});
 assert.equal(h.bridge.snapshot()[0].remoteApproval.acceptForSession,undefined);
 h.humanRequest({id:102,method:'item/commandExecution/requestApproval',params:{...params,itemId:'other-command',availableDecisions:['accept','acceptForSession','decline']}});
 const request=h.bridge.snapshot().find(item=>item.params.itemId==='other-command');
 assert.equal(request?.remoteApproval.acceptForSession,true);
});

test('native send authorization is rechecked and a possibly delivered response cannot be resent',async t=>{
 const h=await createDec08ApprovalHost(sourcePath);t.after(()=>h.dispose());
 h.humanRequest({id:103,method:'item/commandExecution/requestApproval',
  params:{threadId:'conversation',turnId:'turn',itemId:'command',command:'node --version'}});
 const [request]=h.bridge.snapshot();
 const args={requestId:request.id,threadId:'conversation',result:{decision:'decline'},userConfirmed:true};
 let authorizations=0,sends=0;
 h.connection.messageDelivery.sendMessage=()=>{sends++;throw Error('connection interrupted during send');};
 await assert.rejects(h.bridge.respond(args,async()=>++authorizations===1),{code:'PERMISSION_DENIED'});
 assert.equal(sends,0);
 await assert.rejects(h.bridge.respond(args,async()=>true),{code:'APPROVAL_OUTCOME_UNKNOWN'});
 assert.equal(sends,1);
 assert.equal(h.bridge.snapshot()[0]?.outcome?.state,'uncertain');
 await assert.rejects(h.bridge.respond(args,async()=>true),{code:'APPROVAL_OUTCOME_UNKNOWN'});
 assert.equal(sends,1);
});
