'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const zlib = require('node:zlib');
const { InformationStats } = require('../runtime/information-stats.cjs');
const { InformationBank } = require('../runtime/information-bank-update.cjs');
const { bundled } = require('../runtime/information-modeltrace.cjs');
const { outputs } = require('./fixtures/information-lm-detector.json')[0];

const origin = 'https://lm.ikale.io/data/';
const name = 'shared_detector.bin';
const partSize = 4 * 1024 * 1024;
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const context = { threadId: 'A', model: 'gpt-6-astra', provider: 'fixture', effort: 'low', providerKey: 'test' };
const modelList = bundled.bank.models.map(({id, display_name, family, family_name, response_count}) => ({id, display_name, family, family_name, response_count}));
const oldDate = bundled.bank.built_at;
const nextDate = new Date(Date.parse(oldDate) + 86_400_000).toISOString();
const fixtureDetector = fs.readFileSync(path.join(__dirname, '../runtime/information-detector.bin'));
const updateDetector = Buffer.from(fixtureDetector);
const offset = updateDetector.indexOf(oldDate);
assert(offset >= 4 && offset < updateDetector.readUInt32LE(0));
updateDetector.write(nextDate, offset);
const compressed = zlib.zstdCompressSync(updateDetector);
const digest = sha(compressed).slice(0, 16);
const parts = Array.from({ length: Math.ceil(compressed.length / partSize) }, (_, i) => `${name}.${digest}.${i}.zst`);

function fixture(t, reference) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-bank-'));
  const manifest = { schema: 'lmfpd-data-v1', detector_schema: 'shared-detector-v2', built_at: nextDate,
    models: structuredClone(modelList), files: { [name]: { parts: parts.slice(), bytes: compressed.length, sha256: sha(updateDetector) } } };
  let chunks = compressed, names = parts;
  if (reference) {
    const detector = Buffer.from(updateDetector);
    const at = detector.indexOf(bundled.bank.reference_sha256);
    assert(at >= 4 && at < detector.readUInt32LE(0));
    detector.write(sha(reference), at);
    chunks = zlib.zstdCompressSync(detector);
    names = Array.from({ length: Math.ceil(chunks.length / partSize) }, (_, i) => name + '.' + sha(chunks).slice(0, 16) + '.' + i + '.zst');
    manifest.files[name] = { parts: names, bytes: chunks.length, sha256: sha(detector) };
  }
  const requests = [];
  const bankFetch = async (url, options) => {
    assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
    requests.push(url);
    if (url === origin + 'bundle.json') return Response.json(manifest);
    if (reference && url === 'https://api.github.com/repos/Ikaleio/dubias/contents/data/unified_reference.jsonl') {
      assert.deepEqual(options.headers, { Accept: 'application/vnd.github.raw+json' });
      return new Response(reference);
    }
    assert(url.startsWith(origin));
    const index = names.indexOf(url.slice((origin + 'chunks/').length));
    assert(index >= 0, 'only the declared official chunks may be requested');
    return new Response(chunks.subarray(index * partSize, (index + 1) * partSize));
  };
  const stats = new InformationStats({ root, codexHome: root, bankFetch, probeRunner: async () => outputs });
  t.after(() => { stats.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, manifest, requests, stats };
}

test('online update applies one verified bundle to scoring and rescores compatible cached and historical samples offline', async t => {
  const {root, stats, requests, manifest} = fixture(t);
  await stats.dispatch('probe', {}, context);
  await stats.jobs.get(context.threadId).work;
  const previous = await stats.snapshot(context);
  assert.notEqual(previous.fingerprint.verdict, 'LEGACY');
  assert.equal(previous.bank.builtAt, oldDate);
  const started = await stats.dispatch('updateBank');
  assert.equal(started.bank.update.status, 'updating');
  stats.startBankUpdate();
  await stats.detectors.work;
  stats.settings = () => ({autoDetect:true});
  stats.readMetrics = async () => ({found:true, phase:'idle'});
  let probes = 0;
  stats.probeRunner = async () => { probes++; return outputs; };
  await stats.automatic({...context,threadId:'B'});
  await stats.jobs.get('B')?.work;
  assert.equal(probes,0);
  const updated = await stats.snapshot(context);
  assert.equal(updated.bank.update.status, 'updated', updated.bank.update.error);
  assert.equal(updated.bank.builtAt, nextDate);
  assert.equal(updated.fingerprint.verdict, previous.fingerprint.verdict);
  assert.ok(updated.fingerprint.rescoredAt);
  assert.equal(updated.fingerprint.createdAt, previous.fingerprint.createdAt);
  assert.equal(updated.fingerprint.probability, previous.fingerprint.probability);
  assert.equal(updated.fingerprint.warning, false);
  assert.equal(updated.history[0].verdict, previous.history[0].verdict);
  assert.equal((await stats.snapshot({ ...context, threadId: 'B' })).fingerprint.reused, true);
  assert.equal(requests.length, parts.length + 1);

  manifest.files[name].sha256 = '0'.repeat(64);
  stats.startBankUpdate();
  await stats.detectors.work;
  assert.match(stats.detectors.error, /摘要/);
  assert.equal(stats.detectors.current.bank.built_at, nextDate);
  const reopened = new InformationStats({ root, codexHome: root });
  const snapshot = await reopened.snapshot(context);
  assert.equal(snapshot.bank.builtAt, nextDate);
  assert.equal(snapshot.fingerprint.verdict, previous.fingerprint.verdict);
  assert.ok(snapshot.fingerprint.rescoredAt);
  const manual = await reopened.dispatch('analyze', { outputs }, { ...context, threadId: 'B' });
  assert.equal(manual.fingerprint.prediction, previous.fingerprint.prediction);
  assert.notEqual(manual.fingerprint.verdict, 'LEGACY');
});

test('online update rejects wrong model pairs and untrusted chunk paths without replacing the bundled bank', async t => {
  const {manifest, stats, requests} = fixture(t);
  manifest.models[0].response_count++;
  stats.startBankUpdate(); await stats.detectors.work;
  assert.match(stats.detectors.error, /不匹配/);
  assert.strictEqual(stats.detectors.current, bundled);
  assert(!fs.existsSync(stats.detectors.file));

  requests.length = 0;
  manifest.files[name].parts[0] = '../private-data';
  stats.startBankUpdate(); await stats.detectors.work;
  assert.match(stats.detectors.error, /清单无效/);
  assert.deepEqual(requests, [origin + 'bundle.json']);
});

test('current data skips downloads; a damaged saved file is ignored on startup', async t => {
  const {manifest, stats, root, requests} = fixture(t);
  manifest.built_at = oldDate;
  manifest.files[name].sha256 = bundled.detectorSHA256;
  stats.startBankUpdate(); await stats.detectors.work;
  assert.equal(stats.detectors.status, 'current');
  assert.deepEqual(requests, [origin + 'bundle.json']);
  fs.writeFileSync(stats.detectors.file, 'broken');
  assert.strictEqual(await new InformationBank(root).load(), bundled);
});

function referenceFile(effort, changed = false) {
  const questions = require('../runtime/information-challenges.json');
  return Buffer.from(modelList.map(({id, response_count}) => JSON.stringify({
    model: {id}, request: {reasoning_effort: effort},
    samples: Array.from({length:response_count}, (_, i) => i < 3 ? {
      ...questions[i], system_prompt: '', prompt: changed ? 'unrelated' : questions[i].prompt
    } : {})
  })).join('\n'));
}

test('new reference digest loads matching levels, keeps conversation effort, and survives an offline restart',async t=>{
  const {root,stats,requests}=fixture(t,referenceFile('medium'));
  const model='gpt-6.3-astra';
  const previous=stats.detectors.current;
  await stats.detectors.update(new AbortController().signal);
  const current=stats.detectors.current;
  assert.notEqual(current.ENGINE_VERSION,previous.ENGINE_VERSION);
  assert.equal(current.probeEffort(model,'xhigh'),'medium');
  assert.equal(current.samplingContext({results:[]},model,'medium',true).sampling.compatible,true);
  assert.equal(current.samplingContext({results:[]},model,'xhigh',true).sampling.compatible,false);
  const contextNow={...context,model,effort:'xhigh'};
  let sampled;
  stats.probeRunner=async p=>{sampled=p.effort;return outputs;};
  await stats.dispatch('probe',{},contextNow);
  await stats.jobs.get(context.threadId).work;
  assert.equal(sampled,'medium');
  assert.equal((await stats.snapshot(contextNow)).effort,'xhigh');
  const restored=await new InformationBank(root,()=>assert.fail('offline')).load();
  assert.equal(restored.ENGINE_VERSION,current.ENGINE_VERSION);
  assert.equal(restored.probeEffort(model,'xhigh'),'medium');
  assert.equal(requests.filter(s=>s.includes('github.com')).length,1);
  const saved=fs.readFileSync(stats.detectors.file);
  const pos=saved.indexOf('"medium"');
  assert(pos>0);saved.write('"xhigh "',pos);
  fs.writeFileSync(stats.detectors.file,saved);
  assert.strictEqual(await new InformationBank(root).load(),bundled);
});

test('a changed reference or incompatible challenges leave the previous detector intact',async t=>{
  for(const changed of [false,true]){
    const bytes=referenceFile('low',changed);
    const {stats}=fixture(t,bytes);
    if(!changed)bytes[0]^=1;
    await assert.rejects(stats.detectors.update(new AbortController().signal),changed?/题目或档位/:/版本不同/);
    assert.strictEqual(stats.detectors.current,bundled);
    assert(!fs.existsSync(stats.detectors.file));
  }
});

test('December 14 profile restores Sol, Astra and Neon low sampling without guessing unknown levels',()=>{
  const p=require('../runtime/information-online-reference.json');
  assert.equal(Object.keys(p.efforts).length,83);
  for(const id of ['gpt-6.2-sol','gpt-6.3-astra','gemini-4-neon','deepseek-v4.1-flash-1214'])assert.deepEqual(p.efforts[id],['low']);
  assert.deepEqual(p.efforts['gpt-4o'],[]);
});
