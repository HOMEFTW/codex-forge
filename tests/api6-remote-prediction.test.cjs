'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const {fixture,workerFixture,until,tick}=require('./fixtures/remote-prediction-host.cjs');

test('remote prediction only offers newly observed completions and projects minimal state',async t=>{
  const f=fixture(t);f.observe('old');assert.equal((await f.context('one')).phase,'idle');
  const boot=await f.service.bootstrap();assert.deepEqual(boot.promptPrediction,{version:1,state:'ready',reason:null,maxChars:320,timeoutMs:5000});
  f.observe('fresh');const offer=await f.status('one');assert.equal(offer.phase,'offer');assert.equal(offer.sourceTurnId,'fresh');
  const ready=f.send(f.action(offer));await until(()=>f.samples.length===1);f.samples[0].resolve('{"suggestion":"Run the checks"}');
  const result=await ready;assert.equal(result.text,'Run the checks');assert.equal(f.outputs.length,1);
  const events=(await f.service.events({after:boot.cursor})).events.filter(x=>x.method==='promptPrediction/update');
  assert(events.some(x=>x.params.phase==='suggestion'&&x.params.clientId==='one'));
  assert(!JSON.stringify(events).includes('private'));assert(!JSON.stringify(events).includes('rawOutput'));assert(!JSON.stringify(events).includes('diagnostics'));
  await f.send({action:'close',clientId:'one'});assert.equal((await f.context('one')).phase,'idle');f.observe('fresh');assert.equal((await f.status('one')).phase,'idle');
  await f.context('one','B');await f.context('one','A');assert.equal((await f.status('one')).phase,'idle');assert.equal(f.samples.length,1);
});

test('desktop and browser share one actual sampler and only fill a draft on accept',async t=>{
  const f=fixture(t);await f.context('one');f.observe('turn');const offer=await f.status('one');
  const desktopOffer=f.host.snapshot(f.desktop),desktop=f.host.request(f.desktop,{...desktopOffer,action:'ready',expectedText:''});
  const browser=f.send(f.action(offer));await until(()=>f.samples.length===1);assert.equal((await f.status('one')).phase,'pending');
  f.samples[0].resolve('{"suggestion":"Continue testing"}');const [d,b]=await Promise.all([desktop,browser]);assert.equal(d.text,b.text);
  assert.equal(f.samples.length,1);assert.equal(f.samples[0].model,'gpt-6.2-astra');assert.equal(f.samples[0].serviceTier,'priority');assert(f.samples[0].prompt.includes(f.settings.prompt));
  const accepted=await f.send(f.action(b,'accept'));assert.equal(accepted.text,'Continue testing');assert.equal(accepted.sourceTurnId,'turn');
  assert(f.native.calls.every(x=>x.method==='thread/resume'));assert.equal(f.outputs.length,1);
});

test('independent browsers join the sample; closing one does not cancel others and closing all aborts',async t=>{
  const f=fixture(t);await f.context('one');await f.context('two');f.observe('turn');
  const first=assert.rejects(f.send(f.action(await f.status('one'))),{code:'PREDICTION_STALE'}),second=f.send(f.action(await f.status('two')));
  await until(()=>f.samples.length===1);await f.send({action:'close',clientId:'one'});await first;assert.equal(f.samples[0].signal.aborted,false);
  f.samples[0].resolve('{"suggestion":"Shared"}');assert.equal((await second).text,'Shared');assert.equal(f.host.views.size,2);
  f.observe('next');const pending=f.send(f.action(await f.status('two')));await until(()=>f.samples.length===2);
  await f.send(f.action(await f.status('two'),'dismiss'));await pending;assert.equal(f.samples[1].signal.aborted,true);
  await f.context('two','B');await f.context('two','A');assert.equal((await f.status('two')).phase,'idle');assert.equal(f.samples.length,2);
});

test('browser cancellation preserves a desktop subscriber and desktop navigation preserves a browser',async t=>{
  const f=fixture(t);await f.context('one');f.observe('first');
  let offer=await f.status('one'),browser=f.send(f.action(offer)),desktop=f.host.request(f.desktop,{...f.host.snapshot(f.desktop),action:'ready',expectedText:''});
  await until(()=>f.samples.length===1);await f.send(f.action(offer,'dismiss'));await browser;assert.equal(f.samples[0].signal.aborted,false);
  f.samples[0].resolve('{"suggestion":"Desktop"}');assert.equal((await desktop).text,'Desktop');
  f.observe('second');offer=await f.status('one');desktop=f.host.request(f.desktop,{...f.host.snapshot(f.desktop),action:'ready',expectedText:''});browser=f.send(f.action(offer));
  await until(()=>f.samples.length===2);f.desktop.threadId='B';f.host.context(f.desktop);await desktop;assert.equal(f.samples[1].signal.aborted,false);
  f.samples[1].resolve('{"suggestion":"Browser"}');assert.equal((await browser).text,'Browser');
});

test('new turns, settings and native precedence invalidate remote work without historical retries',async t=>{
  const f=fixture(t);await f.context('one');
  for(const change of ['turn','settings','native']){
    f.observe(change,'turn/started');f.observe(change);const promise=f.send(f.action(await f.status('one')));await until(()=>f.samples.length===['turn','settings','native'].indexOf(change)+1);
    if(change==='turn')f.observe('new-running','turn/started');
    if(change==='settings'){f.settings.maxChars=80;f.host.refresh();}
    if(change==='native'){f.nativeStatus.paused=true;f.nativeStatus.reason='Native wins';f.host.nativeChanged();}
    await promise;assert.equal(f.samples.at(-1).signal.aborted,true);assert.equal((await f.status('one')).text,null);
  }
  assert.equal((await f.service.bootstrap()).promptPrediction.state,'paused');f.nativeStatus.paused=false;f.host.nativeChanged();
  assert.equal((await f.status('one')).phase,'idle');f.settings.enabled=false;f.host.refresh();assert.equal((await f.service.bootstrap()).promptPrediction.state,'disabled');
  assert((await f.service.events()).events.some(x=>x.method==='promptPrediction/status'&&x.params.state==='disabled'));
});

test('remote prediction rejects arbitrary inference parameters, forged tickets and nonempty drafts',async t=>{
  const f=fixture(t);await f.context('one');f.observe('turn');const offer=await f.status('one');
  for(const extra of [{model:'other'},{prompt:'arbitrary'},{sourceTurnId:'old'}])await assert.rejects(f.send({...f.action(offer),...extra}),{code:'INVALID_ARGUMENT'});
  for(const extra of [{ticket:'forged'},{threadId:'B'},{generation:99}])await assert.rejects(f.send({...f.action(offer),...extra}),{code:'PREDICTION_STALE'});
  await assert.rejects(f.send({...f.action(offer),expectedText:'typed'}),{code:'PREDICTION_DRAFT_CHANGED'});assert.equal(f.samples.length,0);assert.equal(f.native.calls.length,0);
});

test('real backend worker authorizes only builtin web-chat, aborts on disable and prunes old worker views',async t=>{
  const f=await workerFixture(t);await assert.rejects(f.api.dispatch(f.id,'remoteChat.prediction',{action:'context',clientId:'forged',threadId:'A'}),{code:'PERMISSION_DENIED'});
  await f.context('one');f.observe('turn');const pending=assert.rejects(f.send(f.action(await f.status('one'))));await until(()=>f.samples.length===1);
  const pid=f.api.backends.workers.get(f.id).child.pid;f.registry.setEnabled(f.id,false);await f.api.sync();await pending;assert.equal(f.samples[0].signal.aborted,true);
  f.registry.setEnabled(f.id,true);await f.api.sync();assert.notEqual(f.api.backends.workers.get(f.id).child.pid,pid);
  assert.equal((await f.context('fresh')).phase,'idle');assert.equal(f.service.predictions.clients.has('one'),false);
  f.observe('next');const result=f.send(f.action(await f.status('fresh')));await until(()=>f.samples.length===2);f.samples[1].resolve('{"suggestion":"Through worker"}');assert.equal((await result).text,'Through worker');
  assert.equal((await f.rpc('remoteChat.bootstrap',{})).promptPrediction.state,'ready');
});

test('other reviewed global backends cannot use the prediction bridge',async t=>{
  for(const options of [{id:'forge.remote-fixture',builtin:true},{id:'test.remote',builtin:false}]){
    const f=await workerFixture(t,options);await assert.rejects(f.context('one'),{code:'PERMISSION_DENIED'});assert.equal(f.samples.length,0);
  }
});

test('late source reads after close or connection change cannot start inference',async t=>{
  const f=fixture(t),original=f.host.call;let resolve;
  f.host.call=async(...args)=>{const result=await original(...args);return new Promise(done=>{resolve=()=>done(result);});};
  await f.context('one');f.observe('turn');const pending=assert.rejects(f.send(f.action(await f.status('one'))),{code:'PREDICTION_STALE'});
  await until(()=>resolve);await f.send({action:'close',clientId:'one'});await pending;resolve();await tick();assert.equal(f.samples.length,0);
  f.host.call=original;await f.context('two');f.observe('next');const running=assert.rejects(f.send(f.action(await f.status('two'))),{code:'PREDICTION_STALE'});await until(()=>f.samples.length===1);
  f.native.setState('disconnected');await running;assert.equal(f.samples[0].signal.aborted,true);assert.equal(f.service.predictions.clients.size,0);
  assert.equal((await f.service.bootstrap()).promptPrediction.state,'unavailable');assert.equal(f.host.views.size,1);
});

test('finished suggestions share the cache, while empty and invalid outputs never resample',async t=>{
  const f=fixture(t);await f.context('one');await f.context('two');
  for(const [turn,raw,text] of [['value','{"suggestion":"Cached"}','Cached'],['empty','{"suggestion":null}',null],['invalid','PRIVATE_INVALID_OUTPUT',null]]){
    f.observe(turn);const first=f.send(f.action(await f.status('one')));await until(()=>f.samples.length===['value','empty','invalid'].indexOf(turn)+1);
    f.samples.at(-1).resolve(raw);await first;
    const second=await f.send(f.action(await f.status('two')));assert.equal(second.text,text);assert.equal(f.samples.length,['value','empty','invalid'].indexOf(turn)+1);
    if(!text)assert.equal(second.phase,'idle');
  }
  assert(!JSON.stringify((await f.service.events()).events).includes('PRIVATE_INVALID_OUTPUT'));
});

test('real worker request cancellation detaches only that browser and aborts the last subscriber',async t=>{
  const f=await workerFixture(t);await f.context('one');await f.context('two');f.observe('turn');
  const controller=new AbortController(),first=assert.rejects(f.send(f.action(await f.status('one')),{signal:controller.signal}));
  await until(()=>f.samples.length===1);const second=f.send(f.action(await f.status('two')));await until(()=>f.host.samples.get('A:turn').consumers.size===2);
  controller.abort();await first;await until(()=>f.host.samples.get('A:turn').consumers.size===1);assert.equal(f.samples[0].signal.aborted,false);
  await f.send({action:'context',clientId:'two',threadId:null});await second;assert.equal(f.samples[0].signal.aborted,true);
  assert.equal((await f.status('one')).phase,'idle');assert.equal((await f.status('two')).phase,'idle');
});

test('a desktop opened during a browser sample joins it without starting another model request',async t=>{
  const f=fixture(t);f.desktop.threadId='B';f.host.context(f.desktop);await f.context('one');f.observe('turn');
  const browser=f.send(f.action(await f.status('one')));await until(()=>f.samples.length===1);
  f.desktop.threadId='A';f.host.context(f.desktop);const offer=f.host.snapshot(f.desktop);assert.equal(offer.phase,'offer');
  const desktop=f.host.request(f.desktop,{...offer,action:'ready',expectedText:''});
  f.samples[0].resolve('{"suggestion":"Shared later"}');assert.equal((await desktop).text,(await browser).text);assert.equal(f.samples.length,1);
});
