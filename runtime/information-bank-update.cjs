'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { zstdDecompress } = require('node:zlib');
const { sourceFetch } = require('./model-source-fetch.cjs');
const { decodeDetector, rankSharedNumbers } = require('./information-detector.cjs');
const { bundled, createModeltrace, challenges } = require('./information-modeltrace.cjs');

const ORIGIN = 'https://lm.ikale.io/data/';
const REFERENCE_URL = 'https://api.github.com/repos/Ikaleio/dubias/contents/data/unified_reference.jsonl';
const MAX_REFERENCE = 48 * 1024 * 1024;
const LEVELS = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'];
const DETECTOR = 'shared_detector.bin';
const MAX_MANIFEST = 128 * 1024;
const MAX_DETECTOR = 16 * 1024 * 1024;
const PART_SIZE = 4 * 1024 * 1024;
const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const verified = (condition, message) => { if (!condition) throw new Error(message); };
const decompress = zstdDecompress && promisify(zstdDecompress);

function readBundle(bytes) {
  const bundle = JSON.parse(bytes.toString('utf8'));
  const file = bundle?.files?.[DETECTOR];
  const partPattern = /^shared_detector\.bin\.([a-f0-9]{16})\.\d+\.zst$/;
  const models = bundle?.models;
  const builtAt = Date.parse(bundle?.built_at);
  verified(bundle?.schema === 'lmfpd-data-v1' && bundle.detector_schema === 'shared-detector-v2', '指纹库格式不兼容，请更新 Forge 客户端');
  verified(Number.isFinite(builtAt) && new Date(builtAt).toISOString() === bundle.built_at
    && Array.isArray(models) && models.length > 0 && models.length <= 512
    && models.every(model => /^[A-Za-z0-9._-]{1,160}$/.test(model?.id || '')
      && ['display_name', 'family', 'family_name'].every(k => typeof model[k] === 'string' && model[k].length > 0 && model[k].length <= 160)
      && Number.isSafeInteger(model.response_count) && model.response_count > 0)
    && new Set(models.map(model => model.id)).size === models.length, '指纹库模型清单无效');
  verified(/^[a-f0-9]{64}$/.test(file?.sha256 || '') && Number.isSafeInteger(file.bytes) && file.bytes > 0
    && file.bytes <= MAX_DETECTOR && Array.isArray(file.parts) && file.parts.length === Math.ceil(file.bytes / PART_SIZE)
    && file.parts.every((part, index) => partPattern.test(part) && part === `${DETECTOR}.${file.parts[0].split('.')[2]}.${index}.zst`), '指纹下载清单无效');
  return { bank: { built_at: bundle.built_at, models }, file };
}

// The public site ships the ranker, while its exact reference corpus lives in
// Dubias. Never derive an effort from the model name or the number of answers.
function extractProfile(bytes, bank, reference) {
  verified(sha256(bytes) === reference, '上游评分器和参考样本版本不同，已保留原库，请稍后重试');
  const counts = new Map(bank.models.map(m => [m.id, 0]));
  const levels = new Map(bank.models.map(m => [m.id, new Set()]));
  for (const line of bytes.toString('utf8').split('\n')) {
    if (!line.trim()) continue;
    const row = JSON.parse(line), id = row.model?.id;
    verified(counts.has(id) && Array.isArray(row.samples), '参考样本与指纹库模型不匹配');
    counts.set(id, counts.get(id) + row.samples.length);
    const effort = row.request?.reasoning_effort;
    if (!LEVELS.includes(effort)) continue;
    const matched = challenges.every(c => row.samples.some(s => s.condition === c.condition &&
      s.challenge_id === c.challenge_id && s.expected_count === c.expected_count &&
      s.prompt === c.prompt && (s.system_prompt || '') === c.system));
    if (matched) levels.get(id).add(effort);
  }
  verified(bank.models.every(m => counts.get(m.id) === m.response_count), '参考样本数量与指纹库不匹配');
  const efforts = Object.fromEntries([...levels].map(([id, values]) => [id, LEVELS.filter(e => values.has(e))]));
  return { reference, efforts, digest: profileDigest(reference, efforts) };
}

function profileDigest(reference, efforts) {
  return sha256(JSON.stringify([reference, challenges, efforts]));
}

function checkProfile(profile, bank, reference) {
  verified(profile?.reference === reference && profile.efforts &&
    profile.digest === profileDigest(reference, profile.efforts) &&
    bank.models.every(m => Array.isArray(profile.efforts[m.id]) && profile.efforts[m.id].every(e => LEVELS.includes(e))) &&
    bank.models.some(m => profile.efforts[m.id].length), '缺少匹配的参考题目或档位，已保留原库');
}

function verifiedDetector(bank, file, bytes) {
  verified(bytes.length > 4 && bytes.length <= MAX_DETECTOR && sha256(bytes) === file.sha256, '指纹评分器摘要不匹配');
  // Preflight the upstream float descriptors before decoding untrusted bytes.
  const headerSize = bytes.readUInt32LE(0), start = Math.ceil((headerSize + 4) / 4) * 4;
  verified(headerSize > 0 && headerSize <= 1024 * 1024 && start < bytes.length && (bytes.length - start) % 4 === 0, '指纹评分器数据无效');
  const count = (bytes.length - start) / 4;
  let offset = 0;
  JSON.parse(bytes.toString('utf8', 4, 4 + headerSize), (_, value) => {
    if (value && typeof value === 'object' && Object.hasOwn(value, '$f32')) {
      verified(value.$f32 === offset && Number.isSafeInteger(value.n) && value.n > 0 && offset + value.n <= count, '指纹评分器数据无效');
      offset += value.n;
    }
    return value;
  });
  verified(offset === count, '指纹评分器数据无效');
  const detector = decodeDetector(bytes);
  verified(/^[a-f0-9]{64}$/.test(detector.source_reference_sha256 || ''), '指纹评分器缺少参考摘要');
  verified(detector.bank_built_at === bank.built_at, '指纹库与评分器时间不匹配');
  const sample = Array.from({ length: 218 }, (_, i) => ((i * 101) % 355) + 1);
  const scores = rankSharedNumbers([sample], detector);
  verified(scores.length === bank.models.length && scores.every(Number.isFinite), '指纹评分器无法完成评分');
  return detector;
}

function scorerFor(bank, file, detector, profile) {
  const reference = detector.source_reference_sha256;
  if (reference !== bundled.bank.reference_sha256) checkProfile(profile, bank, reference);
  return createModeltrace({ ...bank, reference_sha256: reference }, detector, file.sha256, false, profile);
}

function knownProfile(reference) {
  const pinned = require('./information-online-reference.json');
  return pinned.reference === reference ? pinned : undefined;
}

async function download(fetch, name, max, signal) {
  const url = name === REFERENCE_URL ? REFERENCE_URL : ORIGIN + name;
  const headers = url === REFERENCE_URL ? { Accept: 'application/vnd.github.raw+json' } : {};
  const response = await fetch(url, { headers, signal, redirect: 'error', credentials: 'omit', cache: 'no-cache' });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('指纹下载服务返回 HTTP ' + response.status);
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    verified(size <= max, '指纹下载文件过大');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

class InformationBank {
  constructor(root, fetch = sourceFetch) {
    this.root = root;
    this.file = path.join(root, 'fingerprint-bank.bin');
    this.fetch = fetch;
    this.current = bundled;
    this.status = 'idle';
    this.error = '';
  }

  load() {
    this.ready ||= this.restore();
    return this.ready.then(() => this.current);
  }

  async restore() {
    try {
      if (!(await fs.lstat(this.root)).isDirectory()) return;
      const stat = await fs.lstat(this.file);
      if (!stat.isFile() || stat.size < 5 || stat.size > 4 + MAX_MANIFEST + MAX_DETECTOR) return;
      const bytes = await fs.readFile(this.file);
      const size = bytes.readUInt32LE(0);
      if (size < 1 || size > MAX_MANIFEST || 4 + size >= bytes.length) return;
      const manifest = bytes.subarray(4, 4 + size);
      const { bank, file } = readBundle(manifest);
      if (bank.built_at < bundled.bank.built_at || file.sha256 === bundled.detectorSHA256) return;
      const detector = verifiedDetector(bank, file, bytes.subarray(4 + size));
      const profile = knownProfile(detector.source_reference_sha256) || JSON.parse(manifest).forgeProfile;
      this.current = scorerFor(bank, file, detector, profile);
    } catch { /* A missing, outdated or damaged cache leaves the bundled library in use. */ }
  }

  start() {
    if (this.status === 'updating') return;
    this.status = 'updating';
    this.error = '';
    const controller = new AbortController();
    this.controller = controller;
    const timeout = AbortSignal.timeout(90_000);
    this.work = this.update(AbortSignal.any([controller.signal, timeout])).then(status => {
      this.status = status;
    }).catch(error => {
      this.status = 'failed';
      this.error = timeout.aborted ? '下载超时，请重试' : error instanceof TypeError ? '无法连接到指纹下载服务' : String(error?.message || error).slice(0, 160);
    }).finally(() => { this.controller = null; });
  }

  async update(signal) {
    const current = await this.load();
    const manifest = await download(this.fetch, 'bundle.json', MAX_MANIFEST, signal);
    const { bank, file } = readBundle(manifest);
    if (file.sha256 === current.detectorSHA256 || bank.built_at < current.bank.built_at) return 'current';
    verified(decompress, '当前客户端不支持指纹库解压，请更新 Forge 客户端');
    const parts = await Promise.all(file.parts.map(async (part, index) => {
      const size = Math.min(PART_SIZE, file.bytes - index * PART_SIZE);
      const bytes = await download(this.fetch, 'chunks/' + part, size, signal);
      verified(bytes.length === size, '指纹下载文件不完整');
      return bytes;
    }));
    const compressed = Buffer.concat(parts);
    verified(sha256(compressed).slice(0, 16) === file.parts[0].split('.')[2], '指纹压缩包摘要不匹配');
    const detector = await decompress(compressed, { maxOutputLength: MAX_DETECTOR });
    const decoded = verifiedDetector(bank, file, detector);
    const reference = decoded.source_reference_sha256;
    let profile = knownProfile(reference);
    if (reference !== bundled.bank.reference_sha256 && !profile) {
      const samples = await download(this.fetch, REFERENCE_URL, MAX_REFERENCE, signal);
      profile = extractProfile(samples, bank, reference);
    }
    const scorer = scorerFor(bank, file, decoded, profile);
    // Bind the reduced profile to this detector in the same atomic cache write.
    const saved = Buffer.from(JSON.stringify({ ...JSON.parse(manifest), forgeProfile: profile }));
    verified(saved.length <= MAX_MANIFEST, '指纹库清单及档位数据过大');
    signal.throwIfAborted();
    await this.persist(saved, detector, signal);
    this.current = scorer;
    return 'updated';
  }

  async persist(manifest, detector, signal) {
    await fs.mkdir(this.root, { recursive: true, mode: 0o700 });
    verified((await fs.lstat(this.root)).isDirectory(), '指纹库目录无效');
    // Store the manifest and detector together. A single rename publishes both.
    const size = Buffer.alloc(4);
    size.writeUInt32LE(manifest.length);
    const staged = `${this.file}.${crypto.randomUUID()}.tmp`;
    const handle = await fs.open(staged, 'wx', 0o600);
    try {
      try {
        await handle.writeFile(Buffer.concat([size, manifest, detector]));
        await handle.sync();
      } finally { await handle.close(); }
      signal.throwIfAborted();
      await fs.rename(staged, this.file);
    } finally { await fs.rm(staged, { force: true }).catch(() => {}); }
  }

  stop() { this.controller?.abort(); }
}

module.exports = { InformationBank, extractProfile };
