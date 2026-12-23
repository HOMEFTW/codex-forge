'use strict';

// Local session metrics and model fingerprint history. Session logs are read only;
// this service writes only its own bounded result records.
const fs = require('node:fs');
const fsp = fs.promises;
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { StringDecoder } = require('node:string_decoder');
const { bundled, provenance, parseNumbers, challenges } = require('./information-modeltrace.cjs');
const { InformationBank } = require('./information-bank-update.cjs');
const { SessionObservation } = require('./information-observation.cjs');
const { decodeModel } = require('./model-sources.cjs');

const MAX_LINE = 32 * 1024 * 1024;
const MAX_READ_PER_REFRESH = 64 * 1024 * 1024;
const MAX_HISTORY_BYTES = 4 * 1024 * 1024;
const MAX_LEDGER_BYTES = 1024 * 1024;
const MAX_PROBE_BYTES = 1024 * 1024;
const MAX_HISTORY = 20;
const MAX_OPEN_READERS = 8;
const MAX_THREAD_CACHES = 32;
const FINGERPRINT_TTL = 24 * 60 * 60 * 1000;
const SOURCES = new Set(['probe', 'auto', 'manual', 'is-gpt-nerfed']);

const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(value);
const count = value => typeof value === 'number' && !Number.isNaN(value)
  ? Math.max(0, Math.min(1e12, Math.trunc(value)))
  : 0;

function normalizeModel(value) {
  try { value = decodeModel(value)?.model || value; } catch { /* Invalid historical labels remain plain labels. */ }
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/^.*\//, '')
    .replace(/[_ ]/g, '-')
    .replace(/^gpt(\d)/, 'gpt-$1');
}

const isRoutedModel = model => typeof model === 'string' && model.startsWith('forge-source/');
const modelKey = model => isRoutedModel(model) ? model : normalizeModel(model);
const sameModel = (left, right) => modelKey(left) === modelKey(right);

function modelDisplay(model, sourceNames) {
  if (!isRoutedModel(model)) return { modelName: model || '', sourceName: '' };
  try {
    const source = decodeModel(model);
    return { modelName: source.model, sourceName: sourceNames.get(source.id) || '额外 API Key' };
  } catch { return { modelName: '额外来源模型', sourceName: '额外 API Key' }; }
}

function displayDetail(detail, sourceNames) {
  return detail.replace(/forge-source\/[A-Za-z0-9/_-]+/g, model => {
    const { modelName, sourceName } = modelDisplay(model, sourceNames);
    return `${modelName} · ${sourceName}`;
  });
}

function timestamp(value) {
  if (typeof value !== 'string' || value.length > 64) return null;
  const match = value.match(/^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?([Zz]|[+-]\d{2}:?\d{2})$/);
  if (!match) return null;

  const [, yearText, monthText, dayText, hourText, minuteText, secondText, fraction = '', zoneText] = match;
  const year = Number(yearText);
  const month = Number(monthText);
  const day = Number(dayText);
  const hour = Number(hourText);
  const minute = Number(minuteText);
  const second = Number(secondText);
  const daysInMonth = [31, year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 29 : 28,
    31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  const zone = zoneText.replace(':', '');
  const zoneHour = zone.length > 1 ? Number(zone.slice(1, 3)) : 0;
  const zoneMinute = zone.length > 1 ? Number(zone.slice(3)) : 0;

  if (month < 1 || month > 12 || day < 1 || day > daysInMonth[month - 1]
    || hour > 23 || minute > 59 || second > 59 || zoneHour > 23 || zoneMinute > 59) return null;

  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  date.setUTCHours(hour, minute, second, Number(fraction.slice(0, 3).padEnd(3, '0')));
  const offsetMinutes = (zone[0] === '-' ? -1 : 1) * (zoneHour * 60 + zoneMinute);
  return date.getTime() - offsetMinutes * 60_000;
}

function usage(value) {
  return Object.fromEntries([
    'input_tokens', 'cached_input_tokens', 'output_tokens', 'reasoning_output_tokens', 'total_tokens',
  ].map(key => [key, count(value?.[key])]));
}

class CodexMetrics {
  constructor(seen = new Set()) {
    this.seen = seen;
    this.threadId = '';
    this.model = '';
    this.provider = '';
    this.effort = '';
    this.agentPath = '/root';
    this.createdAt = null;
    this.lastAt = 0;
    this.pendingAt = null;
    this.streaming = false;
    this.modernUsage = false;
    this.previousUsage = null;
    this.phase = 'idle';
    this.records = [];
    this.totals = new Map();
    this.malformed = 0;
    this.observation = new SessionObservation();
  }

  line(line) {
    if (typeof line !== 'string' || !line || line.length > MAX_LINE) return;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      this.malformed += 1;
      return;
    }
    if (!record || typeof record !== 'object' || Array.isArray(record)) {
      this.malformed += 1;
      return;
    }

    const at = timestamp(record.timestamp);
    const payload = record.payload;
    if (at === null || !payload || typeof payload !== 'object' || Array.isArray(payload)) return;

    if (record.type === 'session_meta') {
      if (this.createdAt !== null) return;
      this.createdAt = at;
      this.lastAt = at;
      this.threadId = typeof payload.id === 'string' ? payload.id : '';
      this.provider = typeof payload.model_provider === 'string' ? payload.model_provider : '';
      this.agentPath = typeof payload.agent_path === 'string' ? payload.agent_path : '/root';
      return;
    }
    if (this.createdAt !== null && at < this.createdAt - 2_000) return;
    this.lastAt = Math.max(this.lastAt, at);
    this.observation.observe(record, at);

    if (record.type === 'turn_context') {
      if (typeof payload.model === 'string' && payload.model) this.model = payload.model;
      if (typeof payload.collaboration_mode?.settings?.reasoning_effort === 'string') this.effort = payload.collaboration_mode.settings.reasoning_effort;
      else if (typeof payload.effort === 'string' && payload.effort) this.effort = payload.effort;
      else if (typeof payload.reasoning_effort === 'string' && payload.reasoning_effort) this.effort = payload.reasoning_effort;
      return;
    }

    if (record.type === 'event_msg' && ['task_complete', 'turn_aborted'].includes(payload.type)) {
      this.phase = 'idle';
      this.pendingAt = null;
      this.streaming = false;
      return;
    }

    const isResponseItem = record.type === 'response_item';
    const isEvent = record.type === 'event_msg';
    const isInput = (isEvent && ['task_started', 'user_message'].includes(payload.type))
      || (isResponseItem && (
        typeof payload.type === 'string' && payload.type.endsWith('_output')
        || payload.type === 'message' && ['user', 'developer', 'system'].includes(payload.role)
      ));
    const isMailboxMessage = isResponseItem && payload.type === 'agent_message' && payload.recipient === this.agentPath;

    if (isInput || isMailboxMessage) {
      if (!this.streaming) this.pendingAt = at;
      if (isInput) this.phase = 'generating';
      return;
    }

    const isAssistantWork = isResponseItem && (
      payload.type === 'reasoning'
      || typeof payload.type === 'string' && payload.type.endsWith('_call')
      || payload.type === 'message' && payload.role === 'assistant'
    );
    if (isAssistantWork) {
      this.streaming = true;
      this.phase = 'generating';
      return;
    }

    let key;
    let tokens;
    if (record.type === 'token_usage_record') {
      this.modernUsage = true;
      key = payload.response_id || `codex:${payload.thread_id || this.threadId}:${at}`;
      tokens = usage(payload.usage);
    } else if (isEvent && payload.type === 'token_count') {
      if (this.modernUsage) {
        if (this.streaming) {
          this.streaming = false;
          this.pendingAt = at;
          this.phase = 'tools';
        }
        return;
      }
      if (!payload.info) return;

      const total = usage(payload.info.total_token_usage);
      const last = usage(payload.info.last_token_usage || payload.info.total_token_usage);
      const delta = this.previousUsage && Object.fromEntries(
        Object.keys(total).map(name => [name, total[name] - this.previousUsage[name]]),
      );
      if (delta?.total_tokens === 0) return;
      tokens = !delta || Object.values(delta).some(value => value < 0) ? last : delta;
      this.previousUsage = total;
      key = `codex-legacy:${this.threadId}:${total.total_tokens}`;
    } else {
      return;
    }

    key = String(key);
    if (this.seen.has(key)) return;

    const duration = this.pendingAt !== null && at >= this.pendingAt && at - this.pendingAt <= 900_000
      ? Math.max(500, at - this.pendingAt)
      : null;
    const response = {
      id: key,
      model: this.model,
      endMs: at,
      durationMs: duration,
      output: tokens.output_tokens,
      input: tokens.input_tokens,
      cachedInput: tokens.cached_input_tokens,
      reasoning: tokens.reasoning_output_tokens,
      tps: duration ? tokens.output_tokens * 1_000 / duration : null,
    };
    this.addResponse(response);
    this.pendingAt = at;
    this.streaming = false;
    this.phase = 'tools';
  }

  addResponse(response) {
    if (this.seen.has(response.id)) return;
    this.seen.add(response.id);
    // Keep usage identities for merging overlapping files; reader eviction
    // releases these together, while snapshots expose only the last 30 samples.
    this.records.push(response);
    const model = modelKey(response.model);
    const total = this.totals.get(model) || {
      input: 0, cachedInput: 0, output: 0, reasoning: 0, responses: 0, measuredOutput: 0, measuredMs: 0,
    };
    total.input += response.input;
    total.cachedInput += response.cachedInput;
    total.output += response.output;
    total.reasoning += response.reasoning;
    total.responses += 1;
    if (response.durationMs) {
      total.measuredOutput += response.output;
      total.measuredMs += response.durationMs;
    }
    this.totals.set(model, total);
  }

  snapshot(modelName) {
    const model = modelName || this.model;
    const normalized = modelKey(model);
    const matching = this.records.filter(record => sameModel(record.model, model));
    const measured = matching.filter(record => record.tps !== null);
    const total = this.totals.get(normalized);
    const average = total?.measuredMs ? total.measuredOutput * 1_000 / total.measuredMs : null;
    return {
      model,
      phase: sameModel(model, this.model) ? this.phase : 'idle',
      latest: measured.at(-1) || null,
      average,
      inputTokens: total?.input || 0,
      cachedInputTokens: total?.cachedInput || 0,
      outputTokens: total?.output || 0,
      reasoningTokens: total?.reasoning || 0,
      responses: total?.responses || 0,
      samples: measured.slice(-30),
      malformed: this.malformed,
      observation: this.observation.snapshot(),
      timing: 'end-to-end',
    };
  }
}

function mergeMetrics(candidates, model) {
  candidates.sort((a,b)=>a.reader.metrics.lastAt-b.reader.metrics.lastAt);
  const latest=candidates.at(-1).reader.metrics;
  const merged=new CodexMetrics();
  const turnModels=new Map(),turns=new Set(),events=new Map();
  for(const {reader} of candidates) {
    const metrics=reader.metrics;
    for(const response of metrics.records)merged.addResponse(response);
    merged.malformed+=metrics.malformed;
    for(const id of metrics.observation.turns)turns.add(id);
    for(const [id,value] of metrics.observation.turnModels)turnModels.set(id,value);
    for(const event of metrics.observation.events)events.set(JSON.stringify(event),event);
  }
  merged.records.sort((a,b)=>a.endMs-b.endMs);
  merged.model=latest.model;merged.phase=latest.phase;
  const observation=latest.observation.snapshot(),models=new Map();
  for(const model of turnModels.values())models.set(model,(models.get(model)||0)+1);
  const history=[...events.values()].sort((a,b)=>b.at-a.at).slice(0,80);
  return {...merged.snapshot(model),provider:latest.provider,effort:latest.effort,
    observation:{...observation,turns:turns.size,models:[...models].map(([model,turns])=>({model,turns})),events:history,warnings:history.filter(e=>e.severity==='warning').length},
    reading:candidates.some(({reader,stat})=>reader.offset<stat.size),found:true};
}

function assess(expected, analysis, scorer = bundled) {
  const results = Array.isArray(analysis?.results) ? analysis.results : [];
  const declaredClass = scorer.modelClass(expected);
  const best = results[0];
  if (analysis && analysis.engineVersion !== scorer.ENGINE_VERSION) return { verdict: 'LEGACY', warning: false };
  if (analysis?.decision === 'not_model') return { verdict: 'INVALID_SAMPLE', warning: false };
  if (!best) return { verdict: !expected || declaredClass ? 'NO_SAMPLE' : 'UNLISTED', warning: false };
  if (!declaredClass) return { verdict: expected ? 'UNLISTED' : 'UNKNOWN', warning: false };
  const declared = results.find(item => item.model === declaredClass.id);
  if (!declared) return { verdict: 'UNKNOWN', warning: false };
  if (!analysis.sampling?.compatible) return { verdict: 'REFERENCE_ONLY', warning: false };
  if (best.model === 'gpt-6-astra' && declaredClass.id === best.model) return { verdict: 'SHARED', warning: false };
  if (analysis.used_outputs !== 3 || !Number.isFinite(best.probability) || !Number.isFinite(declared.probability)) return { verdict: 'SUSPICIOUS', warning: false };
  const strong = best.probability >= 0.8 && (best.model === declaredClass.id || declared.probability <= 0.2);
  let verdict = !strong ? 'SUSPICIOUS' : best.model === declaredClass.id ? 'MATCH' : 'PENDING_REVIEW';
  const review = analysis.review;
  if (review) {
    if (!strong || !review.strong) verdict = 'SUSPICIOUS';
    else if (review.model !== best.model) verdict = 'UNSTABLE';
    else if (verdict === 'PENDING_REVIEW') verdict = 'MISMATCH';
  }
  return { verdict, warning: verdict === 'MISMATCH', confidence: ['MISMATCH','MATCH'].includes(verdict) ? 'high' : 'low',
    pExpected: declared.probability, margin: best.score - declared.score };
}

function analyze(outputs, scorer = bundled) {
  if (!Array.isArray(outputs) || outputs.length < 1 || outputs.length > 3) {
    throw new Error('请提供 1 至 3 组数字回答');
  }
  for (const output of outputs) {
    if (typeof output?.text !== 'string' || output.text.length > 50_000
      || !Number.isInteger(output.expected_count) || output.expected_count < 80 || output.expected_count > 500) {
      throw new Error('数字样本格式无效');
    }
  }
  return scorer.analyzeGlobalOutputs(outputs);
}

// Retain only the parsed integer series for known, isolated prompts. Raw
// provider messages and manual/imported text never enter the replay data.
function captureSamples(rounds) {
  const series = rounds.map(outputs => outputs.map((output, i) => {
    if (output.expected_count !== challenges[i]?.expected_count) return null;
    const numbers = parseNumbers(output.text);
    return numbers.length <= 500 ? numbers : null;
  }));
  if (series.some(round => round.length !== challenges.length || round.includes(null))) return;
  return { challenge: provenance.challengeSHA256, series };
}

function scoreRound(scorer, context, effort, outputs) {
  return scorer.samplingContext(analyze(outputs, scorer), context.model, effort, true);
}

function withReview(first, second, model, scorer) {
  if (!second) return first;
  const judgment = assess(model, second, scorer);
  return { ...first, review: { model: second.results[0]?.model || '', probability: second.results[0]?.probability ?? null,
    strong: ['MATCH', 'PENDING_REVIEW'].includes(judgment.verdict) } };
}

function sameConfiguration(record, context) {
  return sameModel(record.model, context.model) && (record.provider || '') === context.provider
    && (record.effort || '') === context.effort
    && (!isRoutedModel(context.model) && !record.providerKey || (record.providerKey || '') === (context.providerKey || ''));
}

function boundedHistory(rows) {
  while (rows.length && Buffer.byteLength(JSON.stringify(rows)) > MAX_HISTORY_BYTES) rows.pop();
  return JSON.stringify(rows);
}

async function safePath(root, file) {
  const resolvedRoot = path.resolve(root);
  const resolvedFile = path.resolve(file);
  const relative = path.relative(resolvedRoot, resolvedFile);
  if (!relative || relative === '..' || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) return false;

  let current = resolvedRoot;
  try {
    const rootStat = await fsp.lstat(current);
    if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) return false;
  } catch {
    return false;
  }

  for (const [index, part] of relative.split(path.sep).entries()) {
    current = path.join(current, part);
    try {
      const stat = await fsp.lstat(current);
      if (stat.isSymbolicLink()) return false;
      if (index < relative.split(path.sep).length - 1 && !stat.isDirectory()) return false;
      if (index === relative.split(path.sep).length - 1 && !stat.isFile()) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function discover(root, threadId) {
  const files = [];
  const visited = { count: 0 };
  const maximumEntries = 20_000;

  async function walk(directory, depth) {
    if (depth > 6 || visited.count >= maximumEntries) return;
    let entries;
    try { entries = await fsp.readdir(directory, { withFileTypes: true }); }
    catch { return; }
    for (const entry of entries) {
      visited.count += 1;
      if (visited.count > maximumEntries) break;
      if (entry.isSymbolicLink()) continue;
      const filename = path.join(directory, entry.name);
      if (entry.isDirectory()) await walk(filename, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl') && entry.name.includes(threadId)) files.push(filename);
    }
  }

  try {
    const stat = await fsp.lstat(root);
    if (stat.isSymbolicLink() || !stat.isDirectory()) return [];
  } catch {
    return [];
  }
  await walk(root, 0);
  return files.sort();
}

function appendSessionText(reader, text) {
  const chunks = (reader.text + text).split('\n');
  reader.text = chunks.pop() || '';
  for (const line of chunks) {
    if (reader.dropping) {
      reader.dropping = false;
      continue;
    }
    reader.metrics.line(line);
  }
  if (reader.text.length > MAX_LINE) {
    reader.text = '';
    reader.dropping = true;
  }
}

async function readTail(file, limit) {
  const safe = await safePath(path.dirname(file), file);
  if (!safe) return null;
  const noFollow = fs.constants.O_NOFOLLOW || 0;
  const handle = await fsp.open(file, fs.constants.O_RDONLY | noFollow);
  try {
    const stat = await handle.stat();
    if (!stat.isFile()) return null;
    const size = Math.min(stat.size, limit);
    const start = Math.max(0, stat.size - size);
    const buffer = Buffer.alloc(size);
    await handle.read(buffer, 0, size, start);
    return buffer.toString('utf8');
  } finally {
    await handle.close();
  }
}

function isStoredRecord(record, threadId) {
  return record && typeof record === 'object' && !Array.isArray(record)
    && validId(record.id) && record.threadId === threadId
    && typeof record.model === 'string' && SOURCES.has(record.source)
    && Number.isFinite(record.createdAt) && record.analysis && typeof record.analysis === 'object'
    && Array.isArray(record.analysis.results);
}

class InformationStats {
  constructor({ root, codexHome = process.env.CODEX_HOME || path.join(os.homedir(), '.codex'), nerfedHome, now = Date.now,
    probeRunner, bankFetch, modelSources = () => [], settings = () => ({ autoDetect: false }) } = {}) {
    const home = path.resolve(codexHome);
    this.root = path.resolve(root || path.join(home, 'forge', 'information-stats'));
    this.sessions = path.join(home, 'sessions');
    this.nerfedHome = path.resolve(nerfedHome || process.env.NERFED_HOME || path.join(home, 'is-gpt-nerfed'));
    this.now = now;
    this.probeRunner = probeRunner;
    this.settings = settings;
    this.modelSources = modelSources;
    this.detectors = new InformationBank(this.root, bankFetch);
    this.rescored = new Map();
    this.autoStates = new Map();
    this.runningThreads = new Map();
    this.completedTurns = new Set();
    this.readers = new Map();
    this.fileCache = new Map();
    this.locks = new Map();
    this.jobs = new Map();
  }

  async readMetrics(context) {
    const threadId = context?.threadId;
    if (!validId(threadId)) {
      return { model: context?.model || '', phase: 'idle', latest: null, samples: [], responses: 0, found: false };
    }

    let cached = this.fileCache.get(threadId);
    if (!cached || this.now() - cached.checkedAt > 30_000) {
      cached = { checkedAt: this.now(), paths: await discover(this.sessions, threadId) };
      this.fileCache.set(threadId, cached);
    }
    if (context.sessionPath && !cached.paths.includes(context.sessionPath)
      && await safePath(this.sessions, context.sessionPath)) {
      cached.paths.unshift(context.sessionPath);
    }

    const candidates = [];
    for (const file of cached.paths) {
      if (!await safePath(this.sessions, file)) continue;
      let stat;
      try { stat = await fsp.lstat(file); }
      catch { continue; }
      if (!stat.isFile() || stat.isSymbolicLink()) continue;

      let reader = this.readers.get(file);
      const replaced = reader && (stat.size < reader.offset
        || stat.ino && reader.ino && stat.ino !== reader.ino
        || stat.mtimeMs !== reader.mtimeMs && stat.size === reader.offset);
      if (!reader || replaced) {
        reader = {
          offset: 0,
          ino: stat.ino,
          mtimeMs: stat.mtimeMs,
          text: '',
          dropping: false,
          decoder: new StringDecoder('utf8'),
          metrics: new CodexMetrics(),
        };
        this.readers.set(file, reader);
      }

      const end = Math.min(stat.size, reader.offset + MAX_READ_PER_REFRESH);
      const noFollow = fs.constants.O_NOFOLLOW || 0;
      let handle;
      try {
        handle = await fsp.open(file, fs.constants.O_RDONLY | noFollow);
        const opened = await handle.stat();
        if (!opened.isFile() || stat.ino && opened.ino && stat.ino !== opened.ino) continue;
        const buffer = Buffer.alloc(256 * 1024);
        while (reader.offset < end) {
          const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, end - reader.offset), reader.offset);
          if (!bytesRead) break;
          reader.offset += bytesRead;
          appendSessionText(reader, reader.decoder.write(buffer.subarray(0, bytesRead)));
        }
      } catch {
        continue;
      } finally {
        await handle?.close().catch(() => {});
        reader.mtimeMs = stat.mtimeMs;
      }

      if (reader.metrics.threadId === threadId) candidates.push({ reader, stat });
    }

    while (this.readers.size > MAX_OPEN_READERS) this.readers.delete(this.readers.keys().next().value);
    while (this.fileCache.size > MAX_THREAD_CACHES) this.fileCache.delete(this.fileCache.keys().next().value);
    if (!candidates.length) {
      return { model: context.model || '', phase: 'idle', latest: null, samples: [], responses: 0, found: false };
    }
    return mergeMetrics(candidates,context.model);
  }

  exclusive(key, work) {
    const previous = this.locks.get(key) || Promise.resolve();
    const current = previous.catch(() => {}).then(work);
    this.locks.set(key, current);
    current.finally(() => {
      if (this.locks.get(key) === current) this.locks.delete(key);
    }).catch(() => {});
    return current;
  }

  async records(threadId) {
    if (!validId(threadId)) return [];
    const file = path.join(this.root, `${threadId}.json`);
    if (!await safePath(this.root, file)) return [];
    try {
      const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      let value;
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > MAX_HISTORY_BYTES) return [];
        value = JSON.parse(await handle.readFile('utf8'));
      } finally {
        await handle.close();
      }
      return Array.isArray(value) ? value.filter(record => isStoredRecord(record, threadId)).slice(0, MAX_HISTORY) : [];
    } catch {
      return [];
    }
  }

  async save(context, analysis, source, createdAt = this.now(), samples) {
    if (!validId(context.threadId) || !SOURCES.has(source)) throw new Error('统计记录参数无效');
    const record = {
      id: crypto.randomUUID(),
      threadId: context.threadId,
      model: context.model,
      provider: context.provider || '',
      effort: context.effort || '',
      providerKey: context.providerKey || '',
      createdAt,
      source,
      analysis, samples,
    };

    await this.exclusive(context.threadId, async () => {
      await fsp.mkdir(this.root, { recursive: true, mode: 0o700 });
      const rootStat = await fsp.lstat(this.root);
      if (rootStat.isSymbolicLink() || !rootStat.isDirectory()) throw new Error('统计记录目录无效');
      const file = path.join(this.root, `${context.threadId}.json`);
      try {
        const existing = await fsp.lstat(file);
        if (existing.isSymbolicLink() || !existing.isFile()) throw new Error('统计记录文件无效');
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      const data = [record, ...await this.records(context.threadId)].slice(0, MAX_HISTORY);
      const temporary = `${file}.${crypto.randomUUID()}.tmp`;
      const handle = await fsp.open(temporary, 'wx', 0o600);
      try {
        try {
          await handle.writeFile(boundedHistory(data), 'utf8');
          await handle.sync();
        } finally {
          await handle.close();
        }
        await fsp.rename(temporary, file);
      } finally {
        await fsp.rm(temporary, { force: true }).catch(() => {});
      }
    });
    if (source === 'probe' || source === 'auto') await this.updateCache(context, { result: record, status: 'completed', error: '' }, analysis.engineVersion);
    return record;
  }

  cacheKey(context, engineVersion = this.detectors.current.ENGINE_VERSION) {
    if (!context.providerKey || !context.model || !context.provider || !context.effort) return '';
    return crypto.createHash('sha256').update(JSON.stringify([context.providerKey,
      modelKey(context.model), context.provider, context.effort, engineVersion])).digest('hex');
  }

  async cacheRecords() {
    const file = path.join(this.root, 'configuration-cache.json');
    if (!await safePath(this.root, file)) return [];
    try {
      const handle = await fsp.open(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW || 0));
      try {
        if ((await handle.stat()).size > MAX_HISTORY_BYTES) return [];
        const rows = JSON.parse(await handle.readFile('utf8'));
        return Array.isArray(rows) ? rows.filter(row => /^[a-f0-9]{64}$/.test(row?.key) && Number.isFinite(row.attemptedAt)).slice(0, 64).map(row => ({
          key: row.key, attemptedAt: row.attemptedAt,
          status: row.status === 'completed' && !isStoredRecord(row.result, row.result?.threadId) ? 'failed' : ['running', 'completed', 'cancelled', 'failed'].includes(row.status) ? row.status : 'failed',
          error: typeof row.error === 'string' ? row.error.slice(0, 500) : '',
          result: isStoredRecord(row.result, row.result?.threadId) ? row.result : null,
        })) : [];
      } finally { await handle.close(); }
    } catch { return []; }
  }

  async updateCache(context, patch, engineVersion) {
    const key = this.cacheKey(context, engineVersion);
    if (!key) return;
    await this.exclusive('configuration-cache', async () => {
      await fsp.mkdir(this.root, { recursive: true, mode: 0o700 });
      if ((await fsp.lstat(this.root)).isSymbolicLink()) throw new Error('统计记录目录无效');
      const file = path.join(this.root, 'configuration-cache.json');
      try { const stat = await fsp.lstat(file); if (!stat.isFile() || stat.isSymbolicLink()) throw new Error('统计缓存文件无效'); }
      catch (error) { if (error.code !== 'ENOENT') throw error; }
      const rows = await this.cacheRecords();
      const record = { key, attemptedAt: this.now(), ...rows.find(row => row.key === key), ...patch };
      const temporary = file + '.' + crypto.randomUUID() + '.tmp';
      try {
        const handle = await fsp.open(temporary, 'wx', 0o600);
        try { await handle.writeFile(boundedHistory([record, ...rows.filter(row => row.key !== key)].slice(0, 64))); await handle.sync(); }
        finally { await handle.close(); }
        await fsp.rename(temporary, file);
      } finally { await fsp.rm(temporary, { force: true }).catch(() => {}); }
    });
  }

  rescore(record, scorer) {
    const { samples, analysis } = record;
    if (analysis.engineVersion === scorer.ENGINE_VERSION || samples?.challenge !== provenance.challengeSHA256 ||
        !['probe','auto'].includes(record.source) || !analysis.sampling?.standardChallenge) return record;
    const effort = analysis.sampling.effort;
    if (effort !== scorer.probeEffort(record.model, record.effort)) return record;
    const key = record.id + ':' + scorer.ENGINE_VERSION;
    if (this.rescored.has(key)) return this.rescored.get(key);
    const series = samples.series;
    if (!Array.isArray(series) || ![1,2].includes(series.length) || series.some(round =>
      !Array.isArray(round) || round.length !== challenges.length || round.some(numbers =>
        !Array.isArray(numbers) || numbers.length > 500 || numbers.some(n => !Number.isInteger(n) || n < 1 || n > 355)))) return record;
    try {
      const rounds = series.map(round => scoreRound(scorer, record, effort, round.map((numbers, i) =>
        ({ text: JSON.stringify(numbers), expected_count: challenges[i].expected_count }))));
      const updated = { ...record, rescoredAt: this.now(), analysis: {
        ...withReview(rounds[0], rounds[1], record.model, scorer), reportedModels: analysis.reportedModels } };
      this.rescored.set(key, updated);
      if (this.rescored.size > 64) this.rescored.delete(this.rescored.keys().next().value);
      return updated;
    } catch { return record; }
  }

  async cachedEntry(context, scorer) {
    const key = this.cacheKey(context, scorer.ENGINE_VERSION);
    if (!key) return;
    const rows = await this.cacheRecords();
    const current = rows.find(row => row.key === key);
    if (current) return current;
    // Re-use the original timestamp, including for automatic detection after a
    // bank update. Offline rescoring may flag a review but never schedules one.
    for (const row of rows) {
      if (!row.result || !sameConfiguration(row.result, context) || row.result.providerKey !== context.providerKey) continue;
      const result = this.rescore(row.result, scorer);
      if (result.analysis.engineVersion === scorer.ENGINE_VERSION) return { ...row, key, result };
    }
  }

  cancelAutomatic(threadId) {
    for (const [id, job] of this.jobs) if (job.automatic && (!threadId || id === threadId)) job.controller.abort();
  }

  settingsChanged() { if (!this.settings()?.autoDetect) this.cancelAutomatic(); }

  userSubmitted() { this.notBefore = this.now() + 5_000; this.cancelAutomatic(); }

  observeNotification(method, params = {}) {
    const threadId = params.threadId, turnId = params.turn?.id || params.turnId;
    if (!validId(threadId)) return;
    const key = threadId + ':' + turnId;
    if (method === 'turn/started') {
      if (turnId && this.completedTurns.has(key)) return;
      this.runningThreads.set(threadId, turnId || 'pending');
      this.cancelAutomatic();
    } else if (method === 'turn/completed') {
      if (turnId) this.completedTurns.add(key);
      if (!this.runningThreads.has(threadId) || this.runningThreads.get(threadId) === turnId) this.runningThreads.delete(threadId);
    }
    while (this.completedTurns.size > 512) this.completedTurns.delete(this.completedTurns.values().next().value);
    while (this.runningThreads.size > 256) this.runningThreads.delete(this.runningThreads.keys().next().value);
  }

  async automatic(context, isCurrent = () => true) {
    if (!this.settings()?.autoDetect || !validId(context.threadId)) return;
    await this.detectors.load();
    const state = { phase: 'waiting', reason: '等待当前聊天空闲' };
    this.autoStates.set(context.threadId, state);
    while (this.autoStates.size > MAX_THREAD_CACHES) this.autoStates.delete(this.autoStates.keys().next().value);
    if (!this.probeRunner || !this.cacheKey(context)) { state.reason = '等待确认模型、渠道身份与思考强度'; return; }
    if ([...this.jobs.values()].some(job => job.status === 'running')) { state.reason = '已有指纹检测在运行'; return; }
    const entry = await this.cachedEntry(context, this.detectors.current);
    const nextCheckAt = entry ? Math.max(entry.attemptedAt, entry.result?.createdAt || 0) + FINGERPRINT_TTL : null;
    if (entry && entry.attemptedAt <= this.now() + 60_000 && this.now() < nextCheckAt) {
      Object.assign(state, { phase: 'cooldown', nextCheckAt, reason: entry.status === 'completed' ? '复用同配置的近期检测结果' : '上次检测未完成，冷却期间可手动重试', error: entry.error || '' });
      return;
    }
    const snapshot = await this.snapshot(context);
    if (this.now() < (this.notBefore || 0) || this.runningThreads.size || context.nativeIdle === false || !snapshot.speed.found || snapshot.speed.reading || snapshot.speed.phase !== 'idle') return;
    if (!this.settings()?.autoDetect || !isCurrent()) return;
    state.phase = 'running'; state.reason = '自动采集三组数字回答';
    await this.startProbe(context, 'auto', () => !!this.settings()?.autoDetect && isCurrent() && !this.runningThreads.size);
  }

  async startProbe(context, source = 'probe', allowed = () => true) {
    if (!this.probeRunner) throw new Error('当前客户端没有可用的检测运行时，可粘贴数字样本分析');
    const scorer = await this.detectors.load();
    if ([...this.jobs.values()].some(job => job.status === 'running')) throw new Error('已有模型检测在运行，请稍候');
    const pinned = { ...context }, controller = new AbortController();
    const probeEffort = scorer.probeEffort(pinned.model, pinned.effort);
    const job = { status: 'running', completed: 0, controller, error: '', automatic: source === 'auto', context: pinned };
    this.jobs.set(pinned.threadId, job); this.pruneJobs();
    job.work = Promise.resolve().then(async () => {
      await this.updateCache(pinned, { attemptedAt: this.now(), status: 'running', error: '' }, scorer.ENGINE_VERSION);
      if (!allowed() || controller.signal.aborted) throw new Error('检测已取消');
      const rounds = [];
      const sample = async () => {
        const outputs = await this.probeRunner({ ...pinned, effort:probeEffort, referenceProbe:!!probeEffort, signal: controller.signal,
          onProgress: completed => { job.completed = Math.max(0, Math.min(3, Math.trunc(completed || 0))); } });
        if (!allowed() || controller.signal.aborted) throw new Error('检测已取消');
        const score = scoreRound(scorer, pinned, probeEffort, outputs);
        rounds.push(outputs);
        return score;
      };
      const first = await sample();
      let second, failure;
      if (assess(pinned.model, first, scorer).verdict === 'PENDING_REVIEW') {
        job.reviewing = true;
        job.completed = 0;
        job.candidate = first.results[0].model;
        try { second = await sample(); }
        catch (error) { failure = error; }
      }
      const reportedModels = [...new Set(rounds.flat().map(o => o.reportedModel)
        .filter(name => typeof name === 'string' && /^[a-zA-Z0-9_.:/-]{1,128}$/.test(name)))];
      const analysis = { ...withReview(first, second, pinned.model, scorer), reportedModels };
      await this.save(pinned, analysis, source, this.now(), captureSamples(rounds));
      if (failure) throw failure;
      job.status = 'completed';
    }).catch(async error => {
      job.status = controller.signal.aborted || !allowed() ? 'cancelled' : 'failed';
      job.error = String(error?.message || error).slice(0, 500);
      await this.updateCache(pinned, { status: job.status, error: job.error }, scorer.ENGINE_VERSION).catch(() => {});
    });
  }

  async snapshot(context = {}) {
    const threadId = validId(context.threadId) ? context.threadId : '';
    const speed = await this.exclusive(`log:${threadId}`, () => this.readMetrics({ ...context, threadId }));
    const model = context.model || speed.model || '';
    const provider = context.provider || speed.provider || '';
    const effort = context.effort || speed.effort || '';
    const scorer = await this.detectors.load();
    const version = scorer.ENGINE_VERSION;
    const configuration = { ...context, model, provider, effort };
    const records = (await this.records(threadId)).map(row => this.rescore(row, scorer));
    const matching = records.filter(row => sameConfiguration(row, configuration));
    let current = matching[0];
    const cache = await this.cachedEntry(configuration, scorer);
    const cached = cache?.result;
    const reusable = cached && cached.analysis?.decision !== 'not_model' && cached.providerKey === context.providerKey && cached.provider === provider
      && sameModel(cached.model, model) && cached.effort === effort
      && cached.analysis?.engineVersion === version && Number.isFinite(cached.createdAt)
      && cached.createdAt <= this.now() + 60_000 && this.now() - cached.createdAt <= FINGERPRINT_TTL;
    const reused = Boolean(reusable && (!current || current.createdAt < cached.createdAt));
    if (reused) current = cached;
    const legacy = current && current.analysis?.engineVersion !== version;
    const createdAt = current?.createdAt || null;
    const stale = Boolean(current && (legacy || this.now() - createdAt > FINGERPRINT_TTL || createdAt > this.now() + 60_000));
    const judgment = assess(model, current?.analysis, scorer);
    const recent = matching.filter(row => row.analysis.engineVersion === version && row.analysis.sampling?.compatible
      && row.analysis.used_outputs === 3 && row.analysis.decision !== 'not_model');
    const fingerprint = {
      reportedModels: current?.analysis?.reportedModels || [],
      review: legacy ? null : current?.analysis?.review || null,
      rescoredAt: current?.rescoredAt || null,
      stability: { count: recent.length, same: recent.filter(row => row.analysis.prediction === current?.analysis?.prediction).length },
      ...judgment,
      stale,
      warning: !stale && judgment.warning,
      expected: model,
      prediction: current?.analysis?.prediction || null,
      predictionName: current?.analysis?.prediction_name || current?.analysis?.prediction || null,
      expectedClass: scorer.modelClass(model)?.id || '',
      sharedClass: !legacy && current?.analysis?.prediction === 'gpt-6-astra',
      sampling: current?.analysis?.sampling || null,
      reused,
      probability: legacy ? null : current?.analysis?.probability ?? null,
      usedOutputs: current?.analysis?.used_outputs || 0,
      results: legacy ? current.analysis.results.map(item => ({ ...item, probability: null })) : current?.analysis?.results || [],
      diagnostics: current?.analysis?.diagnostics || [],
      families: legacy ? [] : current?.analysis?.family_probabilities || [],
      calibration: legacy ? null : current?.analysis?.calibration || null,
      createdAt,
      source: current?.source || '',
      pExpected: judgment.pExpected ?? null,
      margin: judgment.margin ?? null,
    };
    const sourceNames = new Map();
    try { for (const { id, name } of this.modelSources()) sourceNames.set(id, name); } catch { /* Config may be unreadable. */ }
    const { modelName, sourceName } = modelDisplay(model, sourceNames);
    const history = records.map(record => ({
      id: record.id,
      model: record.model,
      ...modelDisplay(record.model, sourceNames),
      createdAt: record.createdAt,
      source: record.source,
      prediction: record.analysis?.prediction,
      predictionName: record.analysis?.prediction_name,
      verdict: assess(record.model, record.analysis, scorer).verdict,
    }));
    if (speed.observation?.events) speed.observation.events = speed.observation.events.map(event => ({ ...event,
      detail: displayDetail(event.detail, sourceNames),
    }));

    return {
      threadId: threadId || null,
      model,
      modelName,
      provider,
      providerName: sourceName || provider,
      effort,
      speed,
      fingerprint,
      history,
      job: this.publicJob(threadId, sourceNames),
      automatic: { enabled: !!this.settings()?.autoDetect, ...(this.autoStates.get(threadId) || {}),
        ...(cache && cache.status !== 'running' ? { phase: 'cooldown', reason: cached?.analysis?.decision === 'not_model' ? '上次样本无效，可手动重新检测' : cache.status === 'completed' ? '复用同配置的近期检测结果' : '上次检测未完成，冷却期间可手动重试' } : {}),
        error: displayDetail(cache?.error || '', sourceNames),
        nextCheckAt: cache ? Math.max(cache.attemptedAt, cache.result?.createdAt || 0) + FINGERPRINT_TTL : null },
      bank: { builtAt: scorer.bank.built_at, models: scorer.bank.models.map(item => item.id), ttlHours: 24,
        source: scorer === bundled ? 'lm-detector' : 'dubias', commit: scorer === bundled ? provenance.commit : null,
        update: { status: scorer === this.detectors.current ? this.detectors.status : 'updating', error: this.detectors.error } },
    };
  }

  publicJob(threadId, sourceNames = new Map()) {
    const job = this.jobs.get(threadId);
    if (!job) return null;
    return {
      status: job.status,
      completed: job.completed,
      reviewing: !!job.reviewing, candidate: job.candidate || '',
      total: 3,
      error: displayDetail(job.error || '', sourceNames),
      automatic: job.automatic,
    };
  }

  async importLatest(context) {
    const index = path.join(this.nerfedHome, 'probes.jsonl');
    const text = await readTail(index, MAX_LEDGER_BYTES);
    if (text === null) throw new Error('未找到 is-gpt-nerfed 本地检测记录');
    const rows = text.split('\n').flatMap(line => {
      try {
        const row = JSON.parse(line);
        return row && typeof row === 'object' && !Array.isArray(row) ? [row] : [];
      } catch {
        return [];
      }
    }).reverse();

    for (const row of rows) {
      if ((row.thread_id || row.threadId) !== context.threadId
        || !sameModel(row.expected, context.model)
        || !validId(row.id)) continue;
      const finished = timestamp(row.finished);
      if (finished === null || this.now() - finished > FINGERPRINT_TTL || finished > this.now() + 60_000) continue;

      const filename = path.join(this.nerfedHome, 'probes', `${row.id}.json`);
      if (!await safePath(this.nerfedHome, filename)) continue;
      try {
        const stat = await fsp.stat(filename);
        if (stat.size > MAX_PROBE_BYTES) continue;
        const full = JSON.parse(await fsp.readFile(filename, 'utf8'));
        if (!full || typeof full !== 'object' || Array.isArray(full)
          || (full.thread_id || full.threadId) !== context.threadId
          || !sameModel(full.expected, context.model)) continue;

        const thread = full.thread || {};
        const provider = thread.modelProvider || thread.model_provider || thread.provider;
        const effort = thread.reasoningEffort || thread.reasoning_effort || thread.effort || '';
        const outputs = full.outputs || full.answers;
        if (!provider || provider !== context.provider || (effort || '') !== (context.effort || '')
          || !Array.isArray(outputs)) continue;

        const scorer = await this.detectors.load();
        const result = scorer.samplingContext(analyze(outputs.slice(0, 3).map(item => ({
          text: item?.text,
          expected_count: item?.expected_count,
        })), scorer), context.model, context.effort, false);
        await this.save(context, result, 'is-gpt-nerfed', finished);
        return true;
      } catch {
        continue;
      }
    }
    return false;
  }

  pruneJobs() {
    while (this.jobs.size > MAX_THREAD_CACHES) {
      const finished = [...this.jobs].find(([, job]) => job.status !== 'running');
      if (!finished) return;
      this.jobs.delete(finished[0]);
    }
  }

  startBankUpdate() { this.detectors.start(); }

  async dispatch(method, args = {}, context = {}) {
    if (method === 'updateBank') {
      this.startBankUpdate();
      return this.snapshot(context);
    }
    if (!validId(context.threadId)) {
      if (method === 'snapshot') return this.snapshot(context);
      throw new Error('请先打开一个已保存的对话');
    }
    if (args.threadId !== undefined && args.threadId !== context.threadId) {
      throw new Error('当前对话已变化，请刷新统计面板');
    }
    if (method === 'snapshot') return this.snapshot(context);
    if (!['analyze', 'import', 'probe', 'cancel'].includes(method)) throw new Error('不支持的统计操作');

    const current = await this.snapshot(context);
    const pinnedContext = {
      ...context,
      model: current.model,
      provider: current.provider,
      effort: current.effort,
    };
    if (method === 'analyze') {
      if (!pinnedContext.model) throw new Error('尚未确认当前模型，请先发送一条消息');
      const scorer = await this.detectors.load();
      await this.save(pinnedContext, scorer.samplingContext(analyze(args.outputs, scorer), pinnedContext.model, pinnedContext.effort, false), 'manual');
      return this.snapshot(pinnedContext);
    }
    if (method === 'import') {
      if (!pinnedContext.model || !pinnedContext.provider) throw new Error('尚未确认当前模型及提供商');
      if (!await this.importLatest(pinnedContext)) {
        throw new Error('没有可用于当前模型、提供商和思考强度的近期数字样本');
      }
      return this.snapshot(pinnedContext);
    }
    if (method === 'cancel') {
      this.jobs.get(pinnedContext.threadId)?.controller.abort();
      return this.snapshot(pinnedContext);
    }

    if (!pinnedContext.model || !pinnedContext.provider) throw new Error('尚未确认当前模型及提供商');
    await this.startProbe(pinnedContext);
    return this.snapshot(pinnedContext);
  }

  stop() {
    this.detectors.stop();
    for (const job of this.jobs.values()) job.controller.abort();
  }
}

module.exports = { InformationStats, CodexMetrics, normalizeModel, isRoutedModel, sameModel, timestamp, assess, analyze, safePath };
