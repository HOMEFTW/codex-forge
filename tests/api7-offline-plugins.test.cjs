'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const path=require('node:path');
const {fixture}=require('./fixtures/web-plugins-host.cjs');
const {InstalledSkills}=require('../runtime/skills.cjs');
test('offline Codeg installs without network and runs its original SDK panel through the real web gateway',async t=>{
  const f=await fixture(t),id='homeftw.codeg-skills';
  f.api.market.fetchImpl=async()=>{throw Error('Offline installation must not access network');};
  f.api.services.skills=new InstalledSkills({root:path.join(f.root,'skills'),registry:()=>f.registry});
  assert.equal(f.registry.entries.has(id),false);assert.equal(f.api.services.skills.available(),false);
  const installed=await f.api.market.install({id,source:'bundled'});assert.equal(installed.id,id);assert.equal(f.registry.status(id).enabled,false);assert.equal(f.registry.reviewed(id),false);
  await assert.rejects(f.open(id,'main',null));f.registry.recordReview(id);f.registry.setEnabled(id,true);await f.api.sync();
  const view=await f.open(id,'main',null);assert.equal(view.bridge,'sdk');
  const list=await f.call(view.handle,'skills.request',{method:'list',args:{agent:'codex'}});assert.equal(list.inventory.skills,37);
  const skill=list.skills[0];await f.call(view.handle,'skills.request',{method:'setEnabled',args:{id:skill.id,enabled:true,agent:'codex'}});
  assert.equal((await f.call(view.handle,'skills.request',{method:'list',args:{agent:'codex',enabledOnly:true}})).skills.length,1);
  await f.request('close',{handle:view.handle});f.registry.setEnabled(id,false);await f.api.sync();assert.equal(f.api.services.skills.available(),false);
});

test('offline Nexus installs on the current host and opens its API7 panel through the real worker after review',async t=>{
  const f=await fixture(t),id='homeftw.nexus';
  f.api.market.fetchImpl=async()=>{throw Error('Offline installation must not access network');};
  f.api.services.nexus=new(require('../runtime/nexus.cjs').NexusService)({root:path.join(f.root,'nexus')});
  assert.equal(f.registry.entries.has(id),false);
  const installed=await f.api.market.install({id,source:'bundled'});assert.equal(installed.id,id);
  const manifest=f.registry.get(id,false).manifest;assert.equal(manifest.version,'0.4.1');assert.equal(manifest.apiVersion,7);
  assert.equal(manifest.compatibility.codex,undefined);assert.equal(manifest.update.repository,'HOMEFTW/codex-forge-nexus');
  assert.equal(f.registry.status(id).enabled,false);assert.equal(f.registry.reviewed(id),false);
  await assert.rejects(f.open(id,'main'),{code:'PLUGIN_DISABLED'});
  f.registry.recordReview(id);f.registry.setEnabled(id,true);await f.api.sync();
  const view=await f.open(id,'main');assert.equal(view.bridge,'sdk');assert(view.resource.size>0&&view.resource.size<=8*1024*1024);
  const resource=await f.request('resource',{handle:view.handle,offset:0});assert.equal(resource.sha256,view.resource.sha256);assert.equal(resource.nextOffset,262144);
  assert.deepEqual((await f.call(view.handle,'nexus.request',{method:'vaults',args:{}})).vaults,[]);
  await f.request('close',{handle:view.handle});await assert.rejects(f.call(view.handle,'nexus.request',{method:'vaults',args:{}}),{code:'STALE_CONTEXT'});
});
