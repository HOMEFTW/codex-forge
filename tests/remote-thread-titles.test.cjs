'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {RemoteChat}=require('../runtime/remote-chat.cjs');
const {createNativeConnection}=require('./fixtures/remote-chat-host.cjs');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function fixture(t,{generate,enabled=()=>true}={}) {
  const threads=new Map(),writes=[],generations=[],warnings=[];let seq=0,failTurn=false,current=true;
  const native=createNativeConnection({request:async(method,params)=>{
    if(method==='thread/start'){const thread={id:'thread-'+ ++seq,name:null,cwd:process.cwd(),ephemeral:false};threads.set(thread.id,thread);return {thread};}
    if(method==='turn/start'){if(failTurn)throw Error('synthetic rejected turn');return {turn:{id:'turn',status:'inProgress'}};}
    if(method==='thread/read')return {thread:threads.get(params.threadId)};
    if(method==='thread/name/set'){threads.get(params.threadId).name=params.name;native.notify('thread/name/updated',{threadId:params.threadId,threadName:params.name});return {};}
    return {};
  }});
  const cached=new Map();
  const manager={threadStore:{hydrateActiveThread:async id=>{cached.set(id,{title:threads.get(id).name,cwd:threads.get(id).cwd});}},
    getCachedConversationMetadata:id=>cached.get(id),
    setThreadTitle:async(id,title,options)=>{
      const metadata=cached.get(id);assert(metadata,'native cache was hydrated');
      if(options.onlyIfUntitled&&metadata.title||Object.hasOwn(options,'expectedTitle')&&metadata.title!==options.expectedTitle)return false;
      metadata.title=title;
      if(options.persist!==false){writes.push(title);await native.connection.sendAppServerRequest('thread/name/set',{threadId:id,name:title});}
      return true;
    }};
  const service=new RemoteChat({enabled});service.bind(native.connection);
  native.connection.logger.warning=(...args)=>warnings.push(args);
  service.setTitleService({generateTitle:async args=>{generations.push(args);return generate?generate(args):{title:'修复网页自动命名'};}});
  const bridge=require('../runtime/remote-titles-native.cjs').open({manager,assertCurrent:()=>{if(!current)throw Error('retired manager');}});
  const instance={resource:{control:{openForgeRemoteTitles:async()=>bridge}}};
  // Title tests do not attach the unrelated approval subscription.
  service.managers={getCurrent:()=>current?instance:null};service.managerInstance=instance;
  t.after(()=>service.dispose());
  const call=(method,params={})=>service.request({method,params});
  const start=async()=> (await call('thread/start',{})).thread.id;
  const turn=id=>call('turn/start',{threadId:id,input:[{type:'text',text:'请帮我修复网页新会话自动命名问题'}]});
  const settle=async()=>{for(let i=0;i<30&&service.titleTasks.size;i++)await tick();};
  return{service,native,manager,threads,cached,writes,generations,warnings,call,start,turn,settle,rejectTurn:value=>{failTurn=value;},retire:()=>{current=false;native.changeAccount();}};
}

test('web-created conversation gets one persisted native title and the existing name notification',async t=>{
  const f=fixture(t),id=await f.start();await f.turn(id);await f.settle();
  assert.equal(f.threads.get(id).name,'修复网页自动命名');assert.equal(f.generations.length,1);assert.equal(f.writes.length,1);
  assert.match(f.generations[0].prompt,/user.s locale/i);assert.match(f.generations[0].prompt,/请帮我修复网页/);
  assert.equal(f.generations[0].hostId,'local');assert.equal(f.native.calls.find(x=>x.method==='thread/start').params.threadSource,'user');
  assert(f.service.queue.some(x=>x.event.method==='thread/name/updated'&&x.event.params.threadId===id));
  await f.turn(id);await f.settle();assert.equal(f.generations.length,1);
});

test('first turn rejection can be retried; existing or resumed threads do not acquire title jobs',async t=>{
  const f=fixture(t),id=await f.start();f.rejectTurn(true);await assert.rejects(f.turn(id),/rejected/);assert.equal(f.generations.length,0);
  f.rejectTurn(false);await f.turn(id);await f.settle();assert.equal(f.generations.length,1);
  await f.turn('existing');await f.settle();assert.equal(f.generations.length,1);
});

test('manual title before generation and web rename during generation are preserved',async t=>{
  let release;const f=fixture(t,{generate:()=>new Promise(resolve=>{release=resolve;})});
  const existing=await f.start();await f.call('thread/name/set',{threadId:existing,name:'我的标题'});await f.turn(existing);await f.settle();assert.equal(f.generations.length,0);
  const id=await f.start();await f.turn(id);for(let i=0;i<20&&!release;i++)await tick();assert(release);
  await f.call('thread/name/set',{threadId:id,name:'网页手动改名'});release({title:'自动标题'});await tick();await tick();
  assert.equal(f.threads.get(id).name,'网页手动改名');assert.equal(f.writes.length,0);
});

test('desktop rename during generation uses the native expected-title guard',async t=>{
  let release;const f=fixture(t,{generate:()=>new Promise(resolve=>{release=resolve;})}),id=await f.start();await f.turn(id);
  for(let i=0;i<20&&!release;i++)await tick();assert(release);
  f.cached.get(id).title='桌面手动标题';f.threads.get(id).name='桌面手动标题';
  release({title:'自动标题'});await f.settle();assert.equal(f.threads.get(id).name,'桌面手动标题');assert.equal(f.writes.length,0);
});

test('account change and disabled plugin discard a title still being generated',async t=>{
  for(const kind of ['account','disabled'])await t.test(kind,async t=>{
    let release,enabled=true;const f=fixture(t,{enabled:()=>enabled,generate:()=>new Promise(resolve=>{release=resolve;})}),id=await f.start();await f.turn(id);
    for(let i=0;i<20&&!release;i++)await tick();assert(release);
    if(kind==='account')f.retire();else enabled=false;
    release({title:'旧任务标题'});await tick();await tick();assert.equal(f.threads.get(id).name,null);assert.equal(f.writes.length,0);
  });
});

test('empty title generation persists the provisional fallback while a turn stays usable',async t=>{
  const f=fixture(t,{generate:async()=>null}),id=await f.start();await f.turn(id);await f.settle();
  assert.equal(f.threads.get(id).name,'请帮我修复网页新会话自动命名问题');assert.equal(f.writes.length,1);
});

test('approval subscription resync preserves naming of a first web turn already accepted',async t=>{
  let release;const f=fixture(t,{generate:()=>new Promise(resolve=>{release=resolve;})}),id=await f.start();await f.turn(id);
  for(let i=0;i<20&&!release;i++)await tick();assert(release);
  f.service.reset({preserveTitles:true});release({title:'启动期间生成的标题'});await f.settle();
  assert.equal(f.threads.get(id).name,'启动期间生成的标题');assert.equal(f.writes.length,1);
});

test('title service initializes independently and keeps working when approval bridge fails', async t => {
  const threads = new Map(), cached = new Map(); let seq = 0;
  const native = createNativeConnection({
    request: async (method, params) => {
      if (method === 'thread/start') { const thread = {id: 'thread-' + ++seq, name: null, cwd: process.cwd(), ephemeral: false}; threads.set(thread.id, thread); return {thread}; }
      if (method === 'turn/start') return {turn: {id: 'turn', status: 'inProgress'}};
      if (method === 'thread/name/set') { threads.get(params.threadId).name = params.name; return {}; }
      if (method === 'config/read') return {config: {}};
      return {};
    },
  });
  const manager = {
    threadStore: {hydrateActiveThread: async id => { cached.set(id, {title: threads.get(id).name, cwd: threads.get(id).cwd}); }},
    getCachedConversationMetadata: id => cached.get(id),
    setThreadTitle: async (id, title, options) => {
      const metadata = cached.get(id);
      if (options.onlyIfUntitled && metadata.title || Object.hasOwn(options, 'expectedTitle') && metadata.title !== options.expectedTitle) return false;
      metadata.title = title;
      if (options.persist !== false) await native.connection.sendAppServerRequest('thread/name/set', {threadId: id, name: title});
      return true;
    },
  };
  const titleBridge = require('../runtime/remote-titles-native.cjs').open({manager, assertCurrent() {}});
  const instance = {
    resource: {
      control: {
        openForgeRemoteTitles: async () => titleBridge,
        openForgeRemoteApprovals: async () => { throw Error('approval bridge unavailable'); },
      },
    },
  };
  const managers = {getCurrent: () => instance, subscribe: (_id, fn) => { fn(instance); return () => {}; }};
  const service = new RemoteChat(); t.after(() => service.dispose());
  service.bind(native.connection);
  service.attachTitleService(managers, {generateTitle: async () => ({title: '独立标题服务测试'})});
  service.attachApprovals(managers);
  await tick(); await tick();
  const boot = await service.bootstrap();
  assert.equal(boot.approvalStatus.state, 'unavailable');
  assert.equal(boot.titleStatus.state, 'ready');
  const id = (await service.request({method: 'thread/start', params: {}})).thread.id;
  await service.request({method: 'turn/start', params: {threadId: id, input: [{type: 'text', text: '测试自动命名'}]}} );
  for (let i = 0; i < 30 && service.titleTasks.size; i++) await tick();
  assert.equal(threads.get(id).name, '独立标题服务测试');
});
test('web can explicitly retry a provisional title once and leaves manual names untouched',async t=>{
  const f=fixture(t),threadId=await f.start(),thread=f.threads.get(threadId);
  f.service.titleTasks.clear();
  thread.preview='Year in review\n'+'x'.repeat(100);
  thread.name=thread.preview.replace(/\s+/g,' ').slice(0,60);
  const retry=()=>f.service.dispatch('remoteChat.regenerateTitle',{threadId},{});
  assert.deepEqual(await retry(),{title:'修复网页自动命名'});
  assert.equal(f.writes.length,1);
  await assert.rejects(retry(),/当前标题/);
  assert.equal(f.generations.length,1);
  assert.equal(f.service.titleTasks.size,0);
});

test('retry preserves a fallback on failure or if the title is changed while generating',async t=>{
  for(const race of [false,true]){
    let release;
    const f=fixture(t,{generate:()=>new Promise(resolve=>{release=resolve;})});
    const threadId=await f.start(),thread=f.threads.get(threadId);
    f.service.titleTasks.clear();
    thread.name=thread.preview='First question';
    const retry=f.service.regenerateTitle({threadId});
    for(let i=0;i<20&&!release;i++)await tick();
    assert(release);
    if(race)f.cached.get(threadId).title='User edit';
    release(race?{title:'Generated'}:null);
    await assert.rejects(retry,/标题/);
    assert.equal(f.writes.length,0);
  }
});
