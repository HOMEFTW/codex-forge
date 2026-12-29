'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {RemoteChat}=require('../runtime/remote-chat.cjs');
const {open}=require('../runtime/remote-approvals-native.cjs');
const {createNativeConnection}=require('./fixtures/remote-chat-host.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture(t){
  const unread=new Set(['legacy','heartbeat']), listeners=new Set(), marks=[];
  const ids=['legacy','heartbeat','normal','seen'];
  const primary={firstUnread:{type:'threadStart'},revision:'server'};
  const states={normal:primary,heartbeat:{revision:'old',firstUnread:null}};
  let turn={id:'latest',status:'completed'};
  const native=createNativeConnection({request:async(method,params)=>{
    if(method==='thread/list')return {data:ids.map(id=>({id})),readStates:states};
    if(method==='thread/read')return {thread:{id:params.threadId},readState:states[params.threadId]??null};
    if(method==='thread/turns/list')return {data:[turn]};
    if(method==='thread/readState/update'){assert.equal(params.expectedRevision,'server');return {readState:{revision:'new',firstUnread:null}};}
    throw Error(method);
  }});
  function update(id,value){
    if(value)unread.add(id);else unread.delete(id);
    for(const fn of listeners)fn({threadId:id,hasUnreadTurn:value});
  }
  const event={subscribe:()=>()=>{}};
  const manager={
    events:{approvalRequest:event,mcpElicitationRequest:event,userInputRequest:event,approvalResolved:event,turnCompleted:event,
      addConversationRemovedListener:()=>()=>{},addNotificationCallback:()=>()=>{}},
    getApprovalActionContext:()=>({}),getThreadHasUnreadTurn:id=>unread.has(id),
    readState:{isReady:()=>true,subscribe:fn=>{listeners.add(fn);return ()=>listeners.delete(fn);}},
    markConversationAsRead(id,fresh,turnId){marks.push([id,fresh,turnId]);update(id,false);}
  };
  class Lease{static subscribe(fn,bind){return bind(fn);}constructor(stop){this[Symbol.dispose]=stop;}}
  const bridge=open({manager,assertCurrent(){},router:{requests:new Map(),cleanup:[],isCurrent:()=>true},lease:Lease});
  const instance={resource:{control:{openForgeRemoteApprovals:async()=>bridge}}};
  const service=new RemoteChat();service.bind(native.connection);
  let current=instance;
  const attached=service.attachManagers({getCurrent:()=>current,subscribe:(_,fn)=>{fn(instance);return ()=>{};}});
  t.after(()=>{attached.dispose();service.dispose();});
  await tick();
  const call=(method,params={})=>service.request({method,params});
  const read=async(threadId='legacy')=>(await call('thread/read',{threadId,includeTurns:false})).readState;
  const ack=(revision,threadId='legacy')=>call('thread/readState/update',{threadId,expectedRevision:revision,operation:{type:'read'}});
  return {service,native,marks,listeners,update,read,ack,call,changeTurn:t=>{turn=t;},retire:()=>{current=null;native.changeAccount();}};
}
test('desktop-only unread survives listing, web receipt clears the visible turn and publishes read state',async t=>{
  const f=await fixture(t);
  const {readStates}=await f.call('thread/list',{limit:50});
  assert(readStates.legacy?.firstUnread);
  assert(readStates.heartbeat?.firstUnread);
  assert.equal(readStates.normal.revision,'server');
  assert(!readStates.seen?.firstUnread);
  const state=await f.read();
  assert(state.firstUnread);
  assert.equal(f.marks.length,0);
  assert(!(await f.ack(state.revision)).readState.firstUnread);
  assert.deepEqual(f.marks,[['legacy',true,'latest']]);
  assert(!(await f.read())?.firstUnread);
  assert(!f.native.calls.some(c=>c.method==='thread/readState/update'));
  const events=()=>f.service.queue.filter(x=>x.event.method==='thread/readState/changed').map(x=>x.event.params);
  assert.equal(events().at(-1).readState.firstUnread,null);
  f.update('legacy',true);
  assert(events().at(-1).readState.firstUnread);
  assert.equal((await f.ack('server','normal')).readState.revision,'new');
});
test('desktop receipts cannot clear a newer turn, an active turn, another thread or a retired account',async t=>{
  const f=await fixture(t);
  const {revision}=await f.read();
  await assert.rejects(f.ack(revision,'heartbeat'));
  f.changeTurn({id:'another',status:'completed'});
  await assert.rejects(f.ack(revision));
  const later=await f.read();
  f.changeTurn({id:'another',status:'inProgress'});
  await assert.rejects(f.ack(later.revision));
  f.changeTurn({id:'another',status:'completed'});
  const old=await f.read();
  f.update('legacy',false);f.update('legacy',true);
  await assert.rejects(f.ack(old.revision));
  const last=await f.read();f.retire();
  assert.equal(f.listeners.size,0);
  await assert.rejects(f.ack(last.revision));
  assert.deepEqual(f.marks,[]);
});
