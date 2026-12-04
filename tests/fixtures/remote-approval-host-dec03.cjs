'use strict';
// Opt-in, SHA-pinned native integration. The official process entrypoint is
// disabled; only its RPC library, approval ingestion/actions and routing run.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ts = require('typescript');
const {createNativeConnection} = require('./remote-chat-host.cjs');
async function createDec03ApprovalHost(sourcePath) {
  const source = fs.readFileSync(sourcePath, 'utf8');
  if (crypto.createHash('sha256').update(source).digest('hex') !== '36cd8585dca2c9c1f21f925dc737c2250ed6f8ef29e3a1a30352331cb98dd540') throw Error('Dec03 native module hash mismatch');
  const {patchDec03RemoteHost} = await import('../../scripts/native-dec03-main.mjs');
  const patched = patchDec03RemoteHost(source), entry = 'var a=s(s.s=26376);module.exports=a';
  if (source.split(entry).length !== 2) throw Error('Dec03 native entry changed');
  const loader = {module:{exports:{}},require,console,URL,TextEncoder,TextDecoder,Buffer,process,AbortController,ReadableStream,WritableStream,setTimeout,clearTimeout,queueMicrotask};
  Function(...Object.keys(loader), source.replace(entry,'module.exports=s'))(...Object.values(loader));
  const bundled = loader.module.exports;
  const ast = ts.createSourceFile(sourcePath,patched,ts.ScriptTarget.Latest,true), classes={}, functions={}, declarations={};
  function visit(node) {
    if (ts.isClassDeclaration(node)) classes[node.name?.text] = node;
    if (ts.isFunctionDeclaration(node)) functions[node.name?.text] = node;
    if (ts.isVariableStatement(node)) for (const d of node.declarationList.declarations) declarations[d.name.getText(ast)] = node;
    ts.forEachChild(node,visit);
  }
  visit(ast);
  const get = (collection,name) => { if (!collection[name]) throw Error('Missing native symbol: '+name); return collection[name].getText(ast); };
  const methods = (name,keys) => keys.map(key => {
    const node=classes[name]?.members.find(m=>m.name?.getText(ast)===key);
    if (!node) throw Error('Missing native method: '+name+'.'+key);
    return node.getText(ast);
  });
  const rpcSource = patched.slice(declarations.rC.getStart(ast),declarations.nf.end);
  const scope = {
    console,URL,queueMicrotask,Promise,Map,Set,Symbol,Error,DOMException,TextEncoder,TextDecoder,Buffer,ReadableStream,WritableStream,AbortController,setTimeout,clearTimeout,
    nG:bundled(10931),Dv:bundled(89356),OG:'item/plan/requestImplementation',
    b8:{Pp:()=>undefined},b6:{ZJ:()=>false},
    require:name=>name.endsWith('remote-approvals-native.cjs')?require('../../runtime/remote-approvals-native.cjs'):require(name),
    process:{resourcesPath:path.resolve(__dirname,'../../output/approval-fixture-resources')},
    // Transcript rendering/Immer drafts are outside this fixture. Native
    // admission, binding schemas, public actions and final send are unmodified.
    MY(){},Mz(){},MV(){},MS(){},M_(){},up:value=>value,ul:value=>value,
    fX:(conversation,id)=>conversation?.turns?.find(turn=>turn.id===id),
  };
  const actionNames=['getApprovalActionContext','replyWithCommandExecutionApprovalDecision','replyWithFileChangeApprovalDecision','replyWithPermissionsRequestApprovalResponse','replyWithUserInputResponse','replyWithMcpServerElicitationResponse'];
  const connectionNames=['registerHostEventHandler','dispatchServerRequest','handleClientResponse','sendThreadResponse'];
  const body=[rpcSource,
    ...['R1','Mb','OZ','RJ'].map(name=>get(declarations,name)),
    ...['OY','Oz','OK','Mq','Mj','MH','M$','MF','MG','F7','To','ls','lr','ln','RD'].map(name=>get(functions,name)),
    ...['li','OD','Op','F9','$e','SF'].map(name=>get(classes,name)),
    'class Manager {#to=async()=>({status:"ready"});'+methods('FH',['onRequest']).join('')+'}',
    'return {Manager,Control:SF,Replies:Op,Router:$e,Events:OD,rpc:{TF:rk,oB:na},methods:{'+methods('FH',actionNames).join(',')+'},connectionMethods:{'+methods('Pe',connectionNames).join(',')+'}};'
  ].join('\n');
  const native=Function(...Object.keys(scope),body)(...Object.values(scope));
  const transport=createNativeConnection(),{connection}=transport;
  Object.assign(connection,native.connectionMethods,{hostEventHandler:null});
  let identityCurrent=true;
  const assertCurrent=()=>{if(!identityCurrent)throw Error('Native account/manager retired');};
  const replies=new native.Replies(connection,assertCurrent,assertCurrent),router=new native.Router(replies,assertCurrent),events=new native.Events();
  const manager=Object.assign(new native.Manager(),native.methods,{
    hostId:'local',conversations:new Map(),events,logger:{error(){},info(){},warning(){},debug(){}},runtime:{parseUrl:value=>new URL(value)},assertActive:assertCurrent,
    updateConversationState(id,fn){fn(this.conversations.get(id));},addThreadDeletedListener:fn=>events.addThreadDeletedListener(fn),replyWithDynamicToolResponse:()=>false,
    sendAppServerResponse:(method,message)=>{router.sendResponse(method,message).catch(()=>{});},sendApprovalResponse:(method,message)=>router.sendApprovalResponse(method,message),
    onNotification(){},getConversation(id){return this.conversations.get(id);},threadExecution:{},runtimeSettings:{},history:{turnMergePolicy:{}},streamState:{shouldHandleDynamicToolCall:()=>false},
    resumeNotificationBuffer:{bufferRequest:()=>false},threadStartedNotificationDeferral:{bufferRequest:()=>false},
    threadDiscovery:{bufferRequest(request){if(!manager.conversations.has(request.params.threadId))manager.conversations.set(request.params.threadId,{requests:[],turns:[]});return false;}},
  });
  router.bind(manager);
  replies.bind({deliverRequest:(...args)=>router.deliverRequest(...args),deliverNotification:(...args)=>router.deliverNotification(...args),connectionDisconnected:()=>router.connectionDisconnected(),connectionInitialized:()=>router.connectionInitialized()});
  const control=new native.Control(manager,router,()=>{},assertCurrent,()=>{},assertCurrent,{});
  // Crucially enter through the generated native control, including its lease
  // binding, rather than directly calling runtime.open with a test-supplied one.
  const bridge=control.openForgeRemoteApprovals();
  return {...transport,manager,router,control,bridge,events,native,rpc:native.rpc,retire:()=>{identityCurrent=false;},dispose(){router.dispose();replies.dispose();}};
}
module.exports={createDec03ApprovalHost};
