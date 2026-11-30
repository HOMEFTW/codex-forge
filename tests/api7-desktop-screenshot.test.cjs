'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {fixture,image}=require('./fixtures/desktop-screenshot-host.cjs');
const {until}=require('./fixtures/remote-prediction-host.cjs');
test('screenshot requires each explicit confirmation and exposes no arbitrary capture options',async t=>{
  const f=await fixture(t);
  for(const args of [{},{userConfirmed:false},{userConfirmed:'true'},{userConfirmed:true,displayId:'other'},{userConfirmed:true,path:'out.jpg'}])await assert.rejects(f.capture(args));
  assert.equal(f.captures.length,0);
  assert.equal((await f.rpc('remoteChat.bootstrap',{})).desktopScreenshot.state,'ready');
  const result=await f.capture();assert.equal(f.captures.length,1);assert.deepEqual(f.captures[0].types,['screen']);
  assert.equal(result.mime,'image/jpeg');assert.equal(result.displayName,'Primary fixture');
  assert.ok(result.width<=1920&&result.height<=1920);assert.ok(Buffer.from(result.data,'base64').length<=512*1024);
  assert.ok(Buffer.byteLength(JSON.stringify(result))<800*1024);assert.ok(Number.isFinite(Date.parse(result.capturedAt)));
  assert.equal(f.service.queue.some(x=>JSON.stringify(x.event).includes(result.data)),false);
});
test('missing capture permission and direct renderer calls cannot capture the screen',async t=>{
  const f=await fixture(t,{captureAllowed:false});assert.equal((await f.rpc('remoteChat.bootstrap',{})).desktopScreenshot.state,'unavailable');
  await assert.rejects(f.capture());assert.equal(f.captures.length,0);
  const allowed=await fixture(t);await assert.rejects(allowed.api.dispatch(allowed.id,'remoteChat.screenshot',{userConfirmed:true}),{code:'PERMISSION_DENIED'});assert.equal(allowed.captures.length,0);
});
test('capture permission is exclusive to the reviewed builtin API7 global gateway',async t=>{
  const f=await fixture(t),{validate}=require('../runtime/forge-manifest.cjs'),dir=path.join(f.root,'bundled',f.id),m=JSON.parse(fs.readFileSync(path.join(dir,'plugin.json')));
  for(const change of [{apiVersion:6},{id:'forge.other'},{permissions:['backend.node','desktop.capture']},{backend:{...m.backend,scope:'session'}}])assert.throws(()=>validate({...m,...change},dir,{builtin:true}),/desktop.capture|remote.control/);
  assert.throws(()=>validate({...m,id:'test.capture'},dir),/desktop.capture/);
});
test('primary display lookup fails closed instead of returning another monitor or an empty thumbnail',async t=>{
  const f=await fixture(t);
  for(const sources of [[],[{display_id:'other',thumbnail:image()}],[{display_id:'42',thumbnail:{isEmpty:()=>true}}]]){f.electron.desktopCapturer.getSources=async()=>sources;await assert.rejects(f.capture(),{code:'CAPABILITY_UNAVAILABLE'});}
  f.electron.desktopCapturer.getSources=async()=>{throw Error('OS denied screen capture');};await assert.rejects(f.capture(),/OS denied/);
});
test('concurrent captures are rejected and cancellation discards late native bytes',async t=>{
  const f=await fixture(t);let resolve,entered=false;f.electron.desktopCapturer.getSources=()=>{entered=true;return new Promise(r=>resolve=r);};
  const controller=new AbortController(),pending=f.capture({userConfirmed:true},{signal:controller.signal});pending.catch(()=>{});await until(()=>entered);
  await assert.rejects(f.capture(),{code:'RESOURCE_EXHAUSTED'});controller.abort();await assert.rejects(pending);
  resolve([{display_id:'42',thumbnail:image()}]);await until(()=>!f.screenshots.busy);
  f.electron.desktopCapturer.getSources=async()=>[{display_id:'42',thumbnail:image(320,180)}];assert.equal((await f.capture()).width,320);
});
test('plugin disable and connection replacement reject a captured result before delivery',async t=>{
  for(const change of ['disable','connection']){
    const f=await fixture(t);let resolve,entered=false;f.electron.desktopCapturer.getSources=()=>{entered=true;return new Promise(r=>resolve=r);};
    const pending=f.capture();pending.catch(()=>{});await until(()=>entered);
    if(change==='disable'){f.registry.setEnabled(f.id,false);await f.api.sync();}else f.service.bind(null);
    resolve([{display_id:'42',thumbnail:image(320,180)}]);await assert.rejects(pending);await until(()=>!f.screenshots.busy);
  }
});
