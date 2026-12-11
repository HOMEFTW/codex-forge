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

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'forge-bank-'));
  const manifest = { schema: 'lmfpd-data-v1', detector_schema: 'shared-detector-v2', built_at: nextDate,
    models: structuredClone(modelList), files: { [name]: { parts: parts.slice(), bytes: compressed.length, sha256: sha(updateDetector) } } };
  const requests = [];
  const bankFetch = async (url, options) => {
    assert(url.startsWith(origin)); assert.equal(options.credentials, 'omit'); assert.equal(options.redirect, 'error');
    requests.push(url);
    if (url === origin + 'bundle.json') return Response.json(manifest);
    const index = parts.indexOf(url.slice((origin + 'chunks/').length));
    assert(index >= 0, 'only the declared official chunks may be requested');
    return new Response(compressed.subarray(index * partSize, (index + 1) * partSize));
  };
  const stats = new InformationStats({ root, codexHome: root, bankFetch, probeRunner: async () => outputs });
  t.after(() => { stats.stop(); fs.rmSync(root, { recursive: true, force: true }); });
  return { root, manifest, requests, stats };
}

test('online update applies one verified bundle to scoring and invalidates cached and historical results', async t => {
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
  const updated = await stats.snapshot(context);
  assert.equal(updated.bank.update.status, 'updated', updated.bank.update.error);
  assert.equal(updated.bank.builtAt, nextDate);
  assert.equal(updated.fingerprint.verdict, 'LEGACY');
  assert.equal(updated.fingerprint.probability, null);
  assert.equal(updated.fingerprint.warning, false);
  assert.equal(updated.history[0].verdict, 'LEGACY');
  assert.equal((await stats.snapshot({ ...context, threadId: 'B' })).fingerprint.reused, false);
  assert.equal(requests.length, parts.length + 1);

  manifest.files[name].sha256 = '0'.repeat(64);
  stats.startBankUpdate();
  await stats.detectors.work;
  assert.match(stats.detectors.error, /摘要/);
  assert.equal(stats.detectors.current.bank.built_at, nextDate);
  const reopened = new InformationStats({ root, codexHome: root });
  const snapshot = await reopened.snapshot(context);
  assert.equal(snapshot.bank.builtAt, nextDate);
  assert.equal(snapshot.fingerprint.verdict, 'LEGACY');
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
