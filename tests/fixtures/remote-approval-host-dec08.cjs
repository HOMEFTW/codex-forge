'use strict';
// Opt-in, SHA-pinned native integration with the process entrypoint disabled.
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const ts = require('typescript');
const {createNativeConnection} = require('./remote-chat-host.cjs');
async function createDec08ApprovalHost(sourcePath) {
  const source = fs.readFileSync(sourcePath, 'utf8');
  if (crypto.createHash('sha256').update(source).digest('hex') !== '456e424cd9fd66a37ba1501be80f8e3134d5485d6dec706ec4aaf411b1f6de54') throw Error('Dec08 native module hash mismatch');
  const {patchDec08RemoteHost} = await import('../../scripts/native-dec08-main.mjs');
  const patched = patchDec08RemoteHost(source), entry = 'var a=s(s.s=22132);module.exports=a';
  if (source.split(entry).length !== 2) throw Error('Dec08 native entry changed');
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
  const declaration = name => {
    const node=declarations[name]?.declarationList.declarations.find(d=>d.name.getText(ast)===name);
    if (!node) throw Error('Missing native declaration: '+name);
    return 'let '+node.getText(ast)+';';
  };
  const methods = (name,keys) => keys.map(key => {
    const node=classes[name]?.members.find(m=>m.name?.getText(ast)===key);
    if (!node) throw Error('Missing native method: '+name+'.'+key);
    return node.getText(ast);
  });
  const scope = {
    console,URL,queueMicrotask,Promise,Map,Set,Symbol,Error,DOMException,TextEncoder,TextDecoder,Buffer,ReadableStream,WritableStream,AbortController,setTimeout,clearTimeout,
    r8:bundled(10931),rI:bundled(57411),O9:bundled(3035),bU:{Pp:()=>undefined},bL:{ZJ:()=>false},
    require:name=>name.endsWith('remote-approvals-native.cjs')?require('../../runtime/remote-approvals-native.cjs'):require(name),
    process:{resourcesPath:path.resolve(__dirname,'../../output/approval-fixture-resources')},
    // Transcript rendering and Immer drafts are outside this fixture. Native
    // admission, binding schemas, public actions and final send run unchanged.
    MT(){},Mw(){},Mb(){},O6(){},lM:value=>value,lR:value=>value,
    fg:(conversation,id)=>conversation?.turns?.find(turn=>turn.id===id),
  };
  const actionNames=['getApprovalActionContext','replyWithCommandExecutionApprovalDecision','replyWithFileChangeApprovalDecision','replyWithPermissionsRequestApprovalResponse','replyWithUserInputResponse','replyWithMcpServerElicitationResponse'];
  const connectionNames=['registerHostEventHandler','dispatchServerRequest','handleClientResponse','sendThreadResponse'];
  const body=[
    ...['RR','O7','Ox','OC'].map(name=>get(declarations,name)),
    ...['fO','nn','P6'].map(declaration),
    ...['Mg','Mv','My','MA','M_','ME','O8','OI','OE','OR','oS','ov','oA','js','bz'].map(name=>get(functions,name)),
    ...['Of','Op','o_','ji','PX','ja','Sm'].map(name=>get(classes,name)),
    'class Manager {#tv=async()=>({status:"ready"});'+methods('F2',['onRequest']).join('')+'}',
    'return {Manager,Control:Sm,Replies:PX,Router:ja,Events:Op,rpc:rI,methods:{'+methods('F2',actionNames).join(',')+'},connectionMethods:{'+methods('xB',connectionNames).join(',')+'}};'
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
  const bridge=control.openForgeRemoteApprovals();
  return {...transport,manager,router,control,bridge,events,native,rpc:native.rpc,retire:()=>{identityCurrent=false;},dispose(){router.dispose();replies.dispose();}};
}
module.exports={createDec08ApprovalHost};
