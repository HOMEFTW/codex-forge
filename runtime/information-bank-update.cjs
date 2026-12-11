'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { promisify } = require('node:util');
const { zstdDecompress } = require('node:zlib');
const { sourceFetch } = require('./model-source-fetch.cjs');
const { decodeDetector, rankSharedNumbers } = require('./information-detector.cjs');
const { bundled, createModeltrace } = require('./information-modeltrace.cjs');

const ORIGIN = 'https://lm.ikale.io/data/';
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

function verifiedScorer(bank, file, bytes) {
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
  const scorer = createModeltrace({ ...bank, reference_sha256: detector.source_reference_sha256 }, detector, file.sha256);
  const sample = Array.from({ length: 218 }, (_, i) => ((i * 101) % 355) + 1);
  const scores = rankSharedNumbers([sample], detector);
  verified(scores.length === bank.models.length && scores.every(Number.isFinite), '指纹评分器无法完成评分');
  return scorer;
}

async function download(fetch, name, max, signal) {
  const response = await fetch(ORIGIN + name, { signal, redirect: 'error', credentials: 'omit', cache: 'no-cache' });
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
      const { bank, file } = readBundle(bytes.subarray(4, 4 + size));
      if (bank.built_at < bundled.bank.built_at || file.sha256 === bundled.detectorSHA256) return;
      this.current = verifiedScorer(bank, file, bytes.subarray(4 + size));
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
    const scorer = verifiedScorer(bank, file, detector);
    signal.throwIfAborted();
    await this.persist(manifest, detector, signal);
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

module.exports = { InformationBank };
