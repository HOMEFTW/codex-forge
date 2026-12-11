'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const ENGINES = ['codex', 'claude', 'grok', 'dsh'];
const MODES = ['discussion', 'execution'];
const PRESETS = [
  { id: 'engineering', name: '研发小组', roles: [
    ['项目经理', '澄清范围和验收标准，分派任务，检查证据后汇总。'],
    ['架构师', '设计最小可行方案，明确依赖、兼容性与风险。'],
    ['开发工程师', '实现任务范围内的改动，并报告实际变更和验证。'],
    ['测试工程师', '检查关键路径与回归风险，报告可复现证据。'],
  ] },
  { id: 'review', name: '技术评审团', roles: [
    ['主持人', '定义评审标准，分配不同视角，归纳共识和分歧。'],
    ['方案评审', '审查方案的可行性，给出支撑证据。'],
    ['风险审校', '找出反例、边界条件和落地风险。'],
    ['总结员', '整理结论、未决事项和建议的下一步。'],
  ] },
  { id: 'triage', name: '故障排查组', roles: [
    ['排查负责人', '确定影响范围，按证据分配排查方向，复核修复。'],
    ['复现工程师', '整理最小复现和有用日志，区分事实与推测。'],
    ['修复工程师', '提出最小修复，验证行为和回归风险。'],
  ] },
];

function need(value, message, code = 'INVALID_ARGUMENT') {
  if (!value) throw Object.assign(new Error(message), { code });
}
function clean(value, limit, label, optional = false) {
  if (optional && (value == null || value === '')) return '';
  need(typeof value === 'string' && value.length <= limit && !value.includes('\0'), `${label}无效或超过 ${limit} 字符`);
  const trimmed = value.trim();
  need(optional || trimmed, `${label}不能为空`);
  return trimmed;
}
function integer(value, min, max, label) {
  need(Number.isInteger(value) && value >= min && value <= max, `${label}必须在 ${min} 到 ${max} 之间`);
  return value;
}
function directory(value) {
  const text = clean(value, 4096, '工作目录');
  const local = name => path.isAbsolute(name) && (process.platform !== 'win32' || /^[a-z]:[\\/]/i.test(name));
  need(local(text) && !/[\r\n]/.test(text), '工作目录必须是本机绝对路径');
  let resolved;
  try { resolved = fs.realpathSync.native(text); } catch { /* Report a missing work directory below. */ }
  need(resolved && local(resolved) && fs.statSync(resolved, { throwIfNoEntry: false })?.isDirectory(), '工作目录必须是现有的本机目录');
  return resolved;
}

function configuration(input, existing) {
  const { mode = 'discussion', maxRounds = 12, concurrency = 2 } = input;
  need(MODES.includes(mode), '房间模式无效');
  need(Array.isArray(input.members) && input.members.length >= 1 && input.members.length <= 12, '房间需要 1 至 12 名成员');
  const known = new Map((existing?.members || []).map(member => [member.memberId, member]));
  const cwd = directory(input.cwd);
  const ids = new Set();
  const members = input.members.map(item => {
    need(item && ENGINES.includes(item.engine) && typeof item.leader === 'boolean', '成员引擎或领导标记无效');
    const previous = item.memberId ? known.get(item.memberId) : null;
    need(!item.memberId || previous && !ids.has(item.memberId), '成员 ID 不存在或重复');
    const leader = item.leader, engine = item.engine;
    const next = {
      memberId: previous?.memberId || randomUUID(), leader, engine,
      name: clean(item.name, 60, '显示名'), title: clean(item.title, 80, '职位'),
      roleInstructions: clean(item.roleInstructions, 16000, '职位说明书', true),
      model: clean(item.model, 256, '模型', true), effort: clean(item.effort, 64, '思考档位', true),
      serviceTier: clean(item.serviceTier, 32, '速度档位', true),
    };
    need(!/[\r\n]/.test(next.model) && !/[\r\n@]/.test(next.name), '模型或显示名含无效字符');
    if (engine === 'codex') {
      need(!next.effort || ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'].includes(next.effort), '不支持此思考档位');
      need(!next.serviceTier || ['default', 'flex', 'priority', 'ultrafast'].includes(next.serviceTier), '不支持此速度档位');
    } else need(!next.serviceTier, '外部智能体不提供速度档位');
    ids.add(next.memberId);

    const sameProfile = previous && existing.cwd === cwd && ['engine', 'model', 'effort', 'roleInstructions', 'title', 'name', 'leader', 'serviceTier'].every(key => previous[key] === next[key]);
    return { ...next, native: sameProfile ? previous.native : null, resumeSessionId: sameProfile ? previous.resumeSessionId : '' };
  });
  const leaders = members.filter(member => member.leader);
  need(leaders.length === 1 && leaders[0].engine === 'codex', '请选择一名 Codex 成员担任领导');
  return { name: clean(input.name, 100, '房间名称'), cwd, mode, maxRounds: integer(maxRounds, 1, 30, '轮次'), concurrency: integer(concurrency, 1, 4, '并发'), members };
}

class RoomStore {
  constructor(dataDir) {
    need(dataDir, '多智能体聊天室需要 backend-data', 'CAPABILITY_UNAVAILABLE');
    this.dir = dataDir;
    this.rooms = new Map();
    for (const file of fs.readdirSync(dataDir, { withFileTypes: true })) {
      if (!file.isFile() || !/^[a-f0-9-]{36}\.json$/.test(file.name)) continue;
      const room = JSON.parse(fs.readFileSync(path.join(dataDir, file.name), 'utf8'));
      need(room.version === 1 && room.id + '.json' === file.name, '房间数据格式无效', 'ROOM_DATA_INVALID');
      this.rooms.set(room.id, room);
    }
  }
  get(id) {
    const room = this.rooms.get(id);
    need(room, '房间不存在', 'NOT_FOUND');
    return room;
  }
  create(config) {
    const room = { ...config, version: 1, id: randomUUID(), revision: 0, status: 'idle', notice: '', authorization: null, messages: [], goals: [], work: [], run: null };
    this.save(room);
    this.rooms.set(room.id, room);
    return room;
  }
  save(room) {
    const target = path.join(this.dir, room.id + '.json');
    const temp = target + '.' + randomUUID() + '.tmp';
    const previous = room.revision;
    room.revision++;
    room.updatedAt = Date.now();
    try {
      fs.writeFileSync(temp, JSON.stringify(room), { flag: 'wx', mode: 0o600, flush: true });
      fs.renameSync(temp, target);
    } catch (error) {
      room.revision = previous;
      try { fs.unlinkSync(temp); } catch { /* The temporary file may not have been created. */ }
      throw error;
    }
  }
}

module.exports = { RoomStore, PRESETS, need, clean, integer, directory, configuration };
