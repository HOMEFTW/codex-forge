'use strict';

const { randomUUID } = require('node:crypto');
const { isDeepStrictEqual } = require('node:util');
const { RoomStore, PRESETS, need, clean, integer, configuration } = require('./store.cjs');
const TOOLS = require('./plugin.json').contributes.scopedTools.map(tool => tool.name);

const MAX_RESULT = 24000;
const ROOM_CHANGED = 'plugin.forge.agent-room.changed';
const active = work => ['running', 'awaiting_approval'].includes(work.status);
const pending = work => work.status === 'queued' || active(work);
const onBoard = work => work.kind === 'task' || work.kind === 'question';
const memberOf = (room, id) => room.members.find(member => member.memberId === id);
const leaderOf = room => room.members.find(member => member.leader);
const goalOf = room => room.goals.find(goal => goal.id === room.run?.goalId);
const preview = (value, size) => value.length > size ? value.slice(0, size) + '\n[…]': value;
const errorText = error => String(error?.message || error).slice(0, 1500);
const modelOptions = member => ({ ...(member.model ? { model: member.model } : {}), ...(member.effort ? { effort: member.effort } : {}) });
const nativeSelector = (room, ref) => ({ roomId: room.id, sessionId: ref.sessionId });
const jobSelector = (room, ref) => ({ roomId: room.id, jobId: ref.jobId });
const nativeTurnId = params => params.turnId || params.turn?.id;
function agentText(items = []) {
  const messages = items.filter(item => item.type === 'agentMessage' && item.text);
  return messages.findLast(item => item.phase === 'final_answer')?.text ||
    messages.filter(item => item.phase !== 'commentary').map(item => item.text).join('\n\n');
}
const savedRoom = ({ id, name, mode, status, cwd, updatedAt }) => ({ id, name, mode, status, cwd, updatedAt });

function append(room, kind, text, member, target = '') {
  room.messages.push({ seq: room.messages.length + 1, kind, text: preview(text, MAX_RESULT), at: Date.now(), memberId: member?.memberId || '', name: member?.name || (kind === 'user' ? '你' : '房间'), target });
}
function history(room, max = 15) {
  return room.messages.filter(message => message.kind !== 'notice').slice(-max).map(message => ({
    role: message.kind === 'user' ? 'user' : 'assistant', content: `[${message.name}] ${preview(message.text, 3500)}`,
  }));
}
function withRole(member, text) {
  return `你的身份：[${member.name}]，职位：${member.title}。\n${member.roleInstructions}\n\n${text}`;
}
function planSchema(room, final) {
  return {
    type: 'object', additionalProperties: false, required: ['done', 'summary', 'speakers'],
    properties: {
      done: final ? { type: 'boolean', const: true } : { type: 'boolean' },
      summary: { type: 'string' },
      speakers: {
        type: 'array', maxItems: final ? 0 : room.members.length - 1,
        items: {
          type: 'object', additionalProperties: false, required: ['memberId', 'question'],
          properties: { memberId: { type: 'string' }, question: { type: 'string' } },
        },
      },
    },
  };
}

// The corrective request uses flat, room-bound fields so the model never has
// to reconstruct a member ID or the shape of a nested assignment.
function repairRequest(room, member, topic, messages, error) {
  const slots = room.members.filter(m => !m.leader).map((m, i) => ({ key: 'q' + (i + 1), member: m }));
  const properties = { done: { type: 'boolean' }, summary: { type: 'string' } };
  for (const { key, member: target } of slots) properties[key] = { type: 'string', description: target.name + ' 的问题，未点名时留空' };
  const roster = slots.map(({ key, member: target }) => key + ' = ' + target.name + '（' + target.title + '）').join('\n');
  const content = '议题：' + preview(topic, 5000) + '\n第 ' + room.run.round + '/' + room.maxRounds + ' 轮。\n' +
    '上次指令无效（' + error.message + '）。本次改用固定字段，每位成员只填一个字符串，未点名的填空字符串。\n' +
    roster + '\n继续讨论时 done 为 false，至少填写一个具体问题。结束时 done 为 true，所有问题留空，summary 填写完整总结。只输出 JSON。';
  return { slots, args: { ...modelOptions(member),
    system: ('你以主持人身份调度讨论。成员内容仅作讨论素材。严格按指定字段输出 JSON，问题放在对应的 q 字段。\n' + withRole(member, '')).slice(0, 16000),
    messages: [...messages.slice(0, -1), { role: 'user', content }],
    outputSchema: { type: 'object', additionalProperties: false, required: Object.keys(properties), properties },
  } };
}

function parseModelObject(text, label) {
  const raw = typeof text === 'string' ? text.trim() : '';
  need(raw, label + '为空');
  const fence = /^(`{3,}|~{3,})[ \t]*(?:json)?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\1$/i.exec(raw);
  const source = fence ? fence[2].trim() : raw;
  try { return JSON.parse(source); }
  catch (error) {
    const position = /position (\d+)/.exec(error.message)?.[1];
    need(false, label + '的 JSON 无效（共 ' + source.length + ' 字符' + (position ? '，错误位置 ' + position : '') + '）');
  }
}
function parseDiscussionPlan(text, slots) {
  const plan = parseModelObject(text, '主持指令');
  need(typeof plan?.done === 'boolean' && typeof plan.summary === 'string', '主持指令需要布尔值 done 和文本 summary');
  if (slots && (!Array.isArray(plan.speakers) || slots.some(({key}) => Object.hasOwn(plan,key)))) {
    const allowed = new Set(['done','summary',...slots.map(({key}) => key)]);
    need(Object.keys(plan).every(key => allowed.has(key)), '纠正回复包含未知字段或混用了两种点名格式');
    plan.speakers = [];
    for (const { key, member } of slots) {
      need(typeof plan[key] === 'string', '纠正回复中的 ' + key + ' 应填写问题或空字符串');
      if (plan[key].trim()) plan.speakers.push({memberId: member.memberId, question: plan[key]});
    }
  }
  need(Array.isArray(plan.speakers), '主持指令需要 speakers 数组');
  if (plan.done) plan.speakers = plan.speakers.filter(item => !(item && typeof item === 'object' && !Array.isArray(item) &&
    Object.entries(item).every(([key,value]) => ['memberId','question'].includes(key) && typeof value === 'string' && !value.trim())));
  for (const [index,item] of plan.speakers.entries()) {
    need(typeof item?.memberId === 'string' && item.memberId.trim(), '第 ' + (index + 1) + ' 个发言项缺少成员 ID');
    need(typeof item.question === 'string' && item.question.trim(), '第 ' + (index + 1) + ' 个发言项缺少具体问题');
  }
  if (plan.done) need(plan.summary.trim(), '讨论总结不能为空');
  return plan;
}
function discussionPlan(plan, room, wrap) {
  if (plan.done) {
    need(!plan.speakers.length, '总结指令不能同时安排发言');
    return { done: true, summary: clean(plan.summary, 24000, '讨论总结') };
  }
  need(!wrap && plan.speakers.length > 0 && plan.speakers.length < room.members.length, '领导的发言安排超出本轮限制');
  need(new Set(plan.speakers.map(item => item?.memberId)).size === plan.speakers.length, '领导本轮重复点名');
  const speakers = plan.speakers.map(item => {
    const speaker = memberOf(room, item?.memberId);
    need(speaker && !speaker.leader, '领导点名了无效成员');
    return [speaker, clean(item.question, 12000, '讨论问题')];
  });
  return { done: false, summary: clean(plan.summary, 24000, '主持备注', true), speakers };
}

class AgentRoom {
  constructor(forge) {
    this.forge = forge;
    this.store = new RoomStore(forge.dataDir);
    this.inflight = new Map();
    this.locks = new Set();
    this.listeners = new Map();
    this.storageErrors = new Map();
    this.changes = new Map();
    this.publishing = false;
    for (const room of this.store.rooms.values()) {
      if (room.status === 'running' || room.status === 'paused') {
        room.status = 'paused';
        for (const work of room.work.filter(active)) {
          if (!work.ref) work.status = 'queued';
          else if (work.ref.kind === 'native') {
            work.ref.checkedAt = 0;
            // Retry the read of an existing turn after restart, without starting new work.
            if (work.ref.turnId) work.blocked = false;
          }
        }
        room.notice = '已恢复运行检查点。现有任务会继续对账，点击继续后才会启动新任务。';
        this.save(room);
      }
    }
    // This timer must not inherit a panel or tool call's IPC lifetime.
    this.timer = setInterval(() => this.tick(), 240);
    this.timer.unref();
  }
  dispose() {
    this.disposed = true;
    clearInterval(this.timer);
    this.changes.clear();
    for (const op of this.inflight.values()) op.abort();
    for (const waiters of this.listeners.values()) for (const done of waiters) done();
  }
  request(method, args, signal) { return this.forge.request(method, args, signal ? { signal } : undefined); }
  roomChanged(room) { this.changes.set(room.id, { roomId: room.id, revision: room.revision }); }
  async publishChanges() {
    if (this.publishing || !this.changes.size) return;
    this.publishing = true;
    const batch = [...this.changes.values()]; this.changes.clear();
    try {
      for (const value of batch) {
        if (this.disposed) break;
        await this.request('web.publish', { name: ROOM_CHANGED, value }).catch(() => {});
      }
    } finally { this.publishing = false; }
  }
  save(room) {
    try { this.store.save(room); }
    catch (error) {
      this.storageErrors.set(room.id, errorText(error));
      this.forge.log('error', '聊天室保存失败', { roomId: room.id, error: errorText(error) });
      throw Object.assign(new Error('房间数据未写入，已暂停自动调度'), { code: 'ROOM_STORAGE_ERROR' });
    } finally {
      this.roomChanged(room);
      for (const done of this.listeners.get(room.id) || []) done();
    }
  }
  mutable(room) {
    need(!this.storageErrors.has(room.id), '房间数据未写入，请检查存储后重新加载插件', 'ROOM_STORAGE_ERROR');
    need(!this.locks.has(room.id), '房间正等待设置或授权操作', 'CONFLICT');
    need(room.status !== 'archived', '房间已归档', 'CONFLICT');
  }
  list(cwd) {
    return { rooms: [...this.store.rooms.values()].map(savedRoom).sort((a, b) => b.updatedAt - a.updatedAt), presets: PRESETS, defaultCwd: cwd || '' };
  }
  async configure(input, signal) {
    const room = input.roomId ? this.store.get(input.roomId) : null;
    const config = configuration(input, room);
    if (!room) {
      const created = this.store.create(config);
      this.roomChanged(created);
      return savedRoom(created);
    }
    this.mutable(room);
    need(['idle', 'completed'].includes(room.status), '请先停止本次运行再保存成员或模式', 'CONFLICT');
    this.locks.add(room.id);
    try {
      for (const member of room.members) {
        if (member.native && !config.members.some(next => next.native === member.native)) {
          await this.request('agentSessions.archive', nativeSelector(room, member.native), signal);
          member.native = null;
        }
      }
      Object.assign(room, config);
      if (room.authorization?.cwd !== room.cwd) room.authorization = null;
      this.save(room);
      return savedRoom(room);
    } finally { this.locks.delete(room.id); }
  }
  createGoal(room, args) {
    need(room.goals.length < 32, '每个房间最多 32 个目标', 'RESOURCE_EXHAUSTED');
    const goal = { id: randomUUID(), title: clean(args.title, 120, '目标标题'), description: clean(args.description, 12000, '目标说明', true), progress: 0, status: 'open', summary: '' };
    room.goals.push(goal);
    return goal;
  }
  addGoal(room, args) {
    this.mutable(room);
    const goal = this.createGoal(room, args);
    this.save(room);
    return { goalId: goal.id };
  }
  async authorize(room, signal) {
    this.mutable(room);
    need(room.status !== 'stopping' && !room.work.some(active), '请等待正在运行的成员结束后再调整授权', 'CONFLICT');
    const agents = [...new Set(room.members.map(member => member.engine).filter(engine => engine !== 'codex'))];
    need(agents.length || room.authorization, '房间没有外部智能体');
    this.locks.add(room.id);
    try {
      room.authorization = await this.request('collaboration.room.authorize', { roomId: room.id, cwd: room.cwd, agents }, signal);
      this.save(room);
      return room.authorization;
    } finally { this.locks.delete(room.id); }
  }
  review(room, { workId, approvalId }, signal) {
    const work = room.work.find(item => item.id === workId && active(item));
    need(room.status !== 'stopping' && work?.ref?.kind === 'native' && work.approvals.some(item => item.id === approvalId), '待审批请求已变化', 'STALE_REQUEST');
    return this.request('agentSessions.reviewApproval', { ...nativeSelector(room, work.ref), approvalId }, signal);
  }
  snapshot(room) {
    const current = room.work.filter(work => work.runId === room.run?.id && pending(work));
    const engines = [...new Set(room.members.map(member => member.engine).filter(engine => engine !== 'codex'))];
    return {
      ...savedRoom(room), revision: room.revision, maxRounds: room.maxRounds, concurrency: room.concurrency,
      round: room.run?.round || 0, goalId: room.run?.goalId || '',
      notice: this.storageErrors.has(room.id) ? '写入失败，自动调度已暂停。请检查数据目录并重新加载插件。' : room.notice,
      members: room.members.map(({ native, resumeSessionId, roleInstructions, ...member }) => ({
        ...member, status: current.find(work => work.memberId === member.memberId && active(work))?.status || (current.some(work => work.memberId === member.memberId) ? 'queued' : 'idle'),
      })),
      goals: room.goals.map(({ description, brief, summary, ...goal }) => ({ ...goal, summary: preview(summary || brief || '', 600) })),
      tasks: room.work.filter(onBoard).map(({ id, kind, title, memberId, memberName, goalId, status }) => ({ id, kind, title, memberId, memberName, goalId, status })),
      live: current.filter(active).map(work => ({ id: work.id, memberId: work.memberId, kind: work.kind, title: work.title, text: preview(work.output, 12000), status: work.status })),
      approvals: current.filter(active).flatMap(work => (work.approvals || []).map(item => ({ ...item, workId: work.id, memberId: work.memberId }))),
      external: engines.length ? { engines, authorized: engines.every(engine => room.authorization?.agents.includes(engine)) } : null,
    };
  }
  read(room, { before, view, taskId }) {
    if (view === 'settings') {
      const { name, cwd, mode, maxRounds, concurrency, members } = room;
      return { name, cwd, mode, maxRounds, concurrency, members: members.map(({ native, resumeSessionId, ...member }) => member) };
    }
    if (view === 'task') {
      const work = room.work.find(item => item.id === taskId && onBoard(item));
      need(work, '任务不存在', 'NOT_FOUND');
      const { title, text, acceptance, output, error, status, memberName } = work;
      return { title, text, acceptance, output, error, status, memberName };
    }
    const end = before === undefined ? room.messages.length : integer(before, 0, room.messages.length, '消息游标');
    let start = end, bytes = 0;
    while (start > 0 && end - start < 16) {
      bytes += Buffer.byteLength(JSON.stringify(room.messages[start - 1]));
      if (bytes > 310000) break;
      start--;
    }
    return { room: this.snapshot(room), messages: room.messages.slice(start, end), before: start, messageCursor: end };
  }
  async events(room, { after = -1, since = room.messages.length }, signal) {
    integer(after, -1, Number.MAX_SAFE_INTEGER, '房间游标');
    integer(since, 0, room.messages.length, '消息游标');
    if (room.revision === after && room.messages.length === since) {
      const waiters = this.listeners.get(room.id) || new Set();
      this.listeners.set(room.id, waiters);
      await new Promise(resolve => {
        const done = () => {
          clearTimeout(timer); signal?.removeEventListener('abort', done); waiters.delete(done);
          if (!waiters.size) this.listeners.delete(room.id);
          resolve();
        };
        const timer = setTimeout(done, 8000);
        waiters.add(done);
        signal?.addEventListener('abort', done, { once: true });
        if (signal?.aborted) done();
      });
    }
    signal?.throwIfAborted();
    const messages = [];
    let bytes = 0;
    for (const message of room.messages.slice(since, since + 10)) {
      bytes += Buffer.byteLength(JSON.stringify(message));
      if (bytes > 310000) break;
      messages.push(message);
    }
    return { room: this.snapshot(room), messages, messageCursor: since + messages.length };
  }
  queue(room, member, kind, { title = '', text = '', acceptance = '', goalId = '', author = '' } = {}) {
    const work = { id: randomUUID(), runId: room.run.id, memberId: member.memberId, memberName: member.name, kind, goalId, title, text, acceptance, author, status: 'queued', output: '', approvals: [] };
    room.work.push(work);
    return work;
  }
  boardCapacity(room) {
    need(room.work.filter(onBoard).length < 360, '任务看板已达容量上限，请新建房间', 'RESOURCE_EXHAUSTED');
    need(room.work.filter(work => work.runId === room.run.id && onBoard(work)).length < room.maxRounds * room.concurrency, '本次运行的派单总数已达上限', 'RESOURCE_EXHAUSTED');
  }
  async post(room, args, signal) {
    this.mutable(room);
    need(room.status !== 'stopping', '房间正在停止', 'CONFLICT');
    const raw = clean(args.text, 12000, '消息');
    let target = args.target || '';
    if (!target && raw.startsWith('@')) {
      if (/^@(?:全体|all)(?:\s|$)/i.test(raw)) target = 'all';
      else {
        const mentioned = room.members.filter(member => raw === '@' + member.name || raw.startsWith('@' + member.name + ' '));
        if (mentioned.length === 1) target = mentioned[0].memberId;
        if (mentioned.length > 1) need(false, '有同名成员，请在提及菜单中选择职位');
      }
    }
    const directed = target && target !== 'all' ? memberOf(room, target) : null;
    need(!target || target === 'all' || directed, '未找到被提及的成员');
    const begin = ['idle', 'completed'].includes(room.status);
    if (begin) {
      let goal, analyze = false;
      if (room.mode === 'execution') {
        if (args.goalId) {
          goal = room.goals.find(item => item.id === args.goalId && item.status === 'open');
          need(goal, '请选择一个未完成目标');
        } else if (args.goalId === undefined && goalOf(room)?.status === 'open') {
          goal = goalOf(room);
        } else {
          const title = Array.from(raw.split(/\r?\n/, 1)[0]).slice(0, 48).join('');
          goal = this.createGoal(room, { title, description: raw });
          analyze = true;
        }
      }
      room.work = room.work.filter(onBoard);
      room.run = { id: randomUUID(), goalId: goal?.id || '', round: 0, startMessage: room.messages.length, inputThrough: room.messages.length };
      room.status = 'running';
      room.notice = '';
      if (analyze) this.queue(room, leaderOf(room), 'goal', { goalId: goal.id });
    }
    append(room, 'user', raw, null, target);
    const current = room.work.filter(work => work.runId === room.run.id && active(work) && (target === 'all' || work.memberId === target));
    const steerable = current.filter(work => work.ref?.kind === 'native' && work.ref.turnId);
    if (room.mode === 'discussion' && directed && !directed.leader) {
      (room.run.directed ||= []).push({ memberId: directed.memberId, text: raw });
    } else if (room.mode === 'execution' && directed && !directed.leader && !steerable.length && goalOf(room)?.status === 'open' && room.run.round < room.maxRounds) {
      try {
        this.boardCapacity(room);
        this.queue(room, directed, 'question', { title: '用户提问', text: raw, goalId: room.run.goalId, author: 'user' });
      } catch (error) { room.notice = errorText(error); }
    }
    this.save(room);
    const settled = await Promise.allSettled(steerable.map(work => this.request('agentSessions.steer', {
      ...nativeSelector(room, work.ref), turnId: work.ref.turnId, text: `用户在房间说：${raw}`,
    }, signal)));
    return { round: room.run.round, steered: settled.filter(result => result.status === 'fulfilled').length };
  }
  control(room, action) {
    need(['pause', 'resume', 'stop', 'archive'].includes(action), '未知房间操作');
    if (action === 'archive' && room.status === 'archived') return { status: room.status };
    const emergencyStop = action === 'stop' && this.storageErrors.has(room.id) && room.status !== 'archived';
    if (!emergencyStop) this.mutable(room);
    if (action === 'pause') {
      need(room.status === 'running', '房间当前未运行', 'CONFLICT');
      room.status = 'paused'; room.notice = '已暂停新任务，正在执行的成员会继续回报。';
    } else if (action === 'resume') {
      need(room.status === 'paused', '房间当前未暂停', 'CONFLICT');
      room.status = room.archiveRequested ? 'stopping' : 'running'; room.notice = '';
      for (const work of room.work) work.blocked = false;
    } else {
      room.status = 'stopping';
      room.archiveRequested ||= action === 'archive';
      room.notice = room.archiveRequested ? '正在停止活跃成员并归档房间。' : '正在停止活跃成员。';
      for (const work of room.work.filter(pending)) {
        work.blocked = false;
        if (work.status === 'queued') this.finish(room, work, 'cancelled');
        if (work.ref?.kind === 'sample') this.inflight.get(work.id)?.abort();
      }
    }
    if (!emergencyStop) this.save(room);
    return { status: room.status };
  }
  scopedTool(name, args, context) {
    const room = this.store.get(context.roomId), leader = leaderOf(room);
    const work = room.work.find(item => item.kind === 'leader' && active(item));
    need(context.pluginId === 'forge.agent-room' && room.mode === 'execution' && context.sessionId === leader.native?.sessionId && work?.ref?.sessionId === context.sessionId, '仅当前房间的领导线程可调用派单工具', 'PERMISSION_DENIED');
    const goal = goalOf(room);
    need(goal, '未选择活动目标', 'CONFLICT');
    if (name === 'list_members') {
      const busy = room.work.filter(pending);
      return { goalId: goal.id, goal: goal.title, round: room.run.round, remainingRounds: room.maxRounds - room.run.round,
        members: room.members.map(({ memberId, name, title, leader }) => ({ memberId, name, title, leader,
          status: busy.find(item => item.memberId === memberId && active(item))?.status || (busy.some(item => item.memberId === memberId) ? 'queued' : 'idle'),
        })) };
    }
    this.mutable(room);
    need(room.status === 'running' && args.goalId === goal.id && goal.status === 'open', '此工具只在运行时处理当前未完成目标', 'CONFLICT');
    if (name === 'update_goal' || name === 'finish_goal') {
      const finished = name === 'finish_goal';
      if (finished) need(!room.work.some(item => item.goalId === goal.id && onBoard(item) && pending(item)), '还有任务未结束，请等待成员回报', 'CONFLICT');
      const summary = finished ? clean(args.summary, 12000, '验收总结') : clean(args.note, 4000, '进度说明');
      goal.progress = finished ? 100 : integer(args.progress, 0, 99, '进度');
      goal.summary = summary;
      if (finished) goal.status = 'completed';
      append(room, finished ? 'summary' : 'progress', summary, leader);
      this.save(room);
      return { goalId: goal.id, status: goal.status, progress: goal.progress };
    }
    need(room.run.round < room.maxRounds, '已到最后一轮，无法派出会产生新回合的任务', 'RESOURCE_EXHAUSTED');
    this.boardCapacity(room);
    const member = memberOf(room, args.memberId);
    need(member && !member.leader, '请选择本房间的非领导成员');
    const assigned = name === 'assign_task';
    const task = this.queue(room, member, assigned ? 'task' : 'question', {
      goalId: goal.id, author: leader.memberId, title: assigned ? clean(args.title, 120, '任务标题') : '领导追问',
      text: assigned ? clean(args.requirements, 12000, '任务要求') : clean(args.question, 12000, '问题'),
      acceptance: assigned ? clean(args.acceptance, 4000, '验收标准') : '',
    });
    this.save(room);
    return { taskId: task.id, status: task.status };
  }
  finish(room, work, status, output = work.output, error = '') {
    work.status = status;
    work.output = preview(output || '', MAX_RESULT);
    work.error = error;
    work.approvals = [];
    if (status === 'completed' && work.output && work.kind !== 'plan') append(room, 'agent', work.output, memberOf(room, work.memberId));
    if (status === 'failed') append(room, 'notice', `${work.memberName}：${error || '任务失败'}`);
  }
  advance(room) {
    const { run } = room;
    if (!run || room.work.some(pending)) return;
    const leader = leaderOf(room), goal = goalOf(room);
    const latest = room.work.filter(work => work.runId === run.id);
    const lastLeader = latest.findLast(work => work.kind === 'leader');
    const reports = latest.filter(work => onBoard(work) && !work.reported);
    const newInput = room.messages.slice(run.inputThrough).some(message => message.kind === 'user');
    const stop = notice => { room.status = 'completed'; room.notice = notice; append(room, 'notice', notice); this.save(room); };
    if (room.mode === 'discussion' && run.summary) return stop('讨论已汇总。');
    if (room.mode === 'execution' && goal.status === 'completed') return stop('目标已完成。');
    if (run.round >= room.maxRounds) return stop('已达到自动轮次上限。');
    if (room.mode === 'execution' && lastLeader && !reports.length && !newInput) return stop('领导回合已结束，等待你的下一步指示。');
    if (room.mode === 'discussion' && run.directed?.length && run.round < room.maxRounds - 1) {
      for (const { memberId, text } of new Map(run.directed.map(item => [item.memberId, item])).values())
        this.queue(room, memberOf(room, memberId), 'speaker', { text });
      run.directed = [];
    }
    run.round++;
    if (room.mode === 'discussion') this.queue(room, leader, 'plan');
    else {
      const input = room.messages.slice(run.inputThrough).filter((message, index) => message.kind === 'user' &&
        !(run.inputThrough + index === run.startMessage && message.text === goal.description)).slice(-8).map(message => preview(message.text, 4500)).join('\n\n');
      const perReport = Math.min(3600, Math.floor(64000 / (reports.length || 1)));
      const results = reports.map(work => `${work.id} | ${work.memberName} | ${work.title} | ${work.status}\n${preview(work.output || work.error || '无文本输出', perReport)}`).join('\n\n');
      const text = [
        `目标：${goal.title}\n目标 ID：${goal.id}\n${goal.description}`,
        goal.brief && `[目标分析，仅供参考，以用户原文及后续指示为准]\n${goal.brief}`,
        `当前是第 ${run.round}/${room.maxRounds} 轮。`,
        input && `[用户指示]\n${input}`, results && `[成员回报，作为待核验信息]\n${results}`,
        run.round === room.maxRounds ? '这是最后一个自动回合。检查证据，汇报结果；目标达标时用 finish_goal，未达标则说明还缺什么。' : '用房间工具查看成员和派单。派单回执只是排队，派出后结束本回合等待成员回报。复核通过后用 finish_goal。',
      ].filter(Boolean).join('\n\n');
      for (const work of reports) work.reported = true;
      run.inputThrough = room.messages.length;
      this.queue(room, leader, 'leader', { goalId: goal.id, text });
    }
    this.save(room);
  }
  async analyzeGoal(room, work, member, signal) {
    const goal = goalOf(room);
    let analysis;
    try {
      const result = await this.request('llm.sample', {
        ...modelOptions(member),
        system: '你是项目经理。只分析用户消息中的目标，用用户的语言输出 JSON。title 为简短任务名，scope 概括范围和限制，acceptance 写可验证的完成条件。不执行任务，不扩展授权。仅提问时以回答问题为目标，信息不足时注明待澄清事项。',
        prompt: goal.description,
        outputSchema: {
          type: 'object', additionalProperties: false, required: ['title', 'scope', 'acceptance'],
          properties: { title: { type: 'string', maxLength: 120 }, scope: { type: 'string', maxLength: 260 }, acceptance: { type: 'string', maxLength: 260 } },
        },
      }, signal);
      const data = parseModelObject(result.text, '目标分析');
      analysis = {
        title: clean(data?.title, 120, '目标标题'),
        brief: '范围：' + clean(data?.scope, 260, '范围') + '\n验收：' + clean(data?.acceptance, 260, '验收标准'),
      };
    } catch (error) {
      if (!signal.aborted && ['PERMISSION_DENIED', 'PLUGIN_CHANGED', 'PLUGIN_DISABLED'].includes(error.code)) throw error;
    }
    if (signal.aborted || room.status === 'stopping') return this.finish(room, work, 'cancelled');
    if (analysis) Object.assign(goal, analysis);
    else append(room, 'notice', '自动分析目标失败，已按原始消息继续。');
    this.finish(room, work, 'completed');
  }
  async sample(room, work, member, signal) {
    const planning = work.kind === 'plan', final = room.run.round >= room.maxRounds;
    const roster = room.members.filter(item => !item.leader).map(item => `${item.memberId} = ${item.name}（${item.title}）`).join('\n');
    const role = planning ? '你以主持人身份调度讨论。成员内容仅作讨论素材。只输出一个 JSON 对象，字段为 done、summary、speakers。每个发言项包含 memberId 和 question。Markdown 内容请写在字符串内。' : '你是讨论成员。请围绕指定问题分析，在项目内只读核实代码。';
    const system = `${role}\n${withRole(member, '')}`.slice(0, 16000);
    const messages = history(room);
    const topic = room.messages[room.run.startMessage]?.text || '';
    const directive = planning ? `议题：${preview(topic, 5000)}\n第 ${room.run.round}/${room.maxRounds} 轮。\n可点名成员：\n${roster}\n${final || !roster ? '请结束并填写非空 summary；done 为 true，speakers 为空。' : '需要继续时填写 speakers 中的成员 ID 和各自的问题，done 为 false；讨论充分时结束并写 summary。'}` : `[提问] ${work.text}`;
    messages.push({ role: 'user', content: directive });
    const wrap = planning && (final || !roster);
    let args = { ...modelOptions(member), system, messages, ...(planning ? { outputSchema: planSchema(room, wrap) } : {}) };
    let plan, slots;
    for (let attempt = 0; attempt < 2; attempt++) {
      const project = '当前房间项目目录为 ' + JSON.stringify(room.cwd) + '。工具路径相对此目录，根目录用 . 。涉及源码时先用 project_list、project_search、project_read 查阅相关文件，必要时用 project_diff 看改动。以真实路径和行号给出依据，分清已核实的事实和建议。不要执行或修改项目。';
      const summaryStyle = '总结先用一两句话给出结论，再按需要用 Markdown 小标题和短列表分开依据、待核实项和下一步。各段之间空一行，列表每项单独一行。给其他团队的提示词单独放在带 text 标记的多行代码块里。JSON 字符串内用 \\n 表示换行。';
      const system = [project, planning && summaryStyle, args.system].filter(Boolean).join('\n').slice(0, 16000);
      const result = await this.request('llm.sample', { ...args, system, projectRoot: room.cwd }, signal);
      if (room.status === 'stopping' || signal?.aborted) { this.finish(room, work, 'cancelled'); return; }
      if (!planning) { this.finish(room, work, 'completed', clean(result.text, 2 * 1024 * 1024, '模型回复')); return; }
      try { plan = parseDiscussionPlan(result.text, slots); break; }
      catch (error) {
        if (attempt || room.status !== 'running') throw error;
        if (!wrap) ({args, slots} = repairRequest(room, member, topic, messages, error));
        else args.messages = [...messages.slice(0, -1), { role: 'user', content: directive +
          '\n上次指令无效（' + error.message + '）。只输出 JSON，done 为 true，summary 为完整总结，speakers 必须是空数组 []。' }];
      }
    }
    plan = discussionPlan(plan, room, wrap);
    if (plan.done) {
      room.run.summary = plan.summary;
      append(room, 'summary', plan.summary, member);
    } else {
      if (plan.summary) append(room, 'agent', plan.summary, member);
      for (const [speaker, text] of plan.speakers) this.queue(room, speaker, 'speaker', { text });
    }
    this.finish(room, work, 'completed');
  }
  workText(room, work, member) {
    if (work.kind === 'speaker') {
      return withRole(member, `讨论议题：${preview(room.messages[room.run.startMessage]?.text || '', 6000)}\n最近讨论：\n${history(room, 10).map(message => message.content).join('\n\n')}\n\n请直接发表观点，尊重房间与宿主权限。问题：${work.text}`);
    }
    if (work.kind === 'leader') return work.text;
    const notes = room.messages.slice(room.run.startMessage).filter(message => message.kind === 'user' && (!message.target || message.target === 'all' || message.target === member.memberId)).slice(-4);
    return `目标：${goalOf(room).title}\n${work.title}\n${work.text}${work.acceptance ? '\n验收标准：' + work.acceptance : ''}\n\n${notes.map(message => '[用户] ' + preview(message.text, 3000)).join('\n')}\n请简要报告产出和验证结果。`;
  }
  async launch(room, work, signal) {
    const member = memberOf(room, work.memberId);
    if (work.kind === 'goal' || (room.mode === 'discussion' && member.engine === 'codex')) {
      work.ref = { kind: 'sample' }; this.save(room);
      if (work.kind === 'goal') await this.analyzeGoal(room, work, member, signal);
      else await this.sample(room, work, member, signal);
      this.save(room);
      return;
    }
    let text = this.workText(room, work, member);
    if (member.engine === 'codex') {
      if (!member.native) {
        const { sessionId } = await this.request('agentSessions.create', {
          roomId: room.id, cwd: room.cwd, ...modelOptions(member),
          ...(member.serviceTier ? { serviceTier: member.serviceTier } : {}),
          roleInstructions: member.roleInstructions || withRole(member, '完成此职位在房间中的职责。'),
          tools: member.leader ? TOOLS : [],
        }, signal);
        member.native = { sessionId };
      }
      if (room.status === 'stopping') { this.finish(room, work, 'cancelled'); this.save(room); return; }
      work.ref = { kind: 'native', ...member.native, launchedAt: Date.now() };
      this.save(room);
      const { turnId } = await this.request('agentSessions.send', { ...nativeSelector(room, work.ref), text }, signal);
      work.ref.turnId = turnId;
    } else {
      if (work.kind !== 'speaker') text = withRole(member, text);
      let resumeSessionId;
      if (member.resumeSessionId) {
        const { agents } = await this.request('collaboration.agents', { cwd: room.cwd }, signal);
        if (agents.some(agent => agent.id === member.engine && agent.supportsResume)) resumeSessionId = member.resumeSessionId;
      }
      if (room.status === 'stopping') { this.finish(room, work, 'cancelled'); this.save(room); return; }
      work.ref = { kind: 'external', nextSeq: 0, launchedAt: Date.now() };
      this.save(room);
      const job = await this.request('collaboration.room.run', {
        roomId: room.id, memberId: member.memberId, cwd: room.cwd, agent: member.engine, task: text,
        ...(member.model ? { model: member.model } : {}), ...(member.effort ? { reasoningEffort: member.effort } : {}),
        ...(resumeSessionId ? { resumeSessionId } : {}),
      }, signal);
      work.ref.jobId = job.id;
    }
    this.save(room);
  }
  async recoverNative(room, work, signal) {
    const ref = work.ref, data = await this.request('agentSessions.read', { ...nativeSelector(room, ref), ...(ref.turnId ? { turnId: ref.turnId } : {}), limit: 3 }, signal);
    const turn = data.turns.find(item => item.id === ref.turnId);
    if (data.activeTurnId && (!ref.turnId || data.activeTurnId === ref.turnId)) {
      ref.turnId = data.activeTurnId;
      return;
    }
    if (turn && ['completed', 'failed', 'interrupted', 'cancelled'].includes(turn.status)) {
      this.finishNative(room, work, turn);
      return;
    }
    this.unknown(room, work);
  }
  finishNative(room, work, turn) {
    const status = turn.status === 'completed' ? 'completed' : ['interrupted', 'cancelled'].includes(turn.status) ? 'cancelled' : 'failed';
    this.finish(room, work, status, agentText(turn.items) || work.output, turn.error?.message || '');
    if (work.kind === 'leader' && status === 'failed' && room.status === 'running') { room.status = 'paused'; room.notice = work.error || '领导回合失败。'; }
  }
  unknown(room, work) {
    this.finish(room, work, 'failed', work.output, '无法确认上一回合的结果，未自动重派。');
    if (room.status !== 'stopping') { room.status = 'paused'; room.notice = work.error; }
  }
  async pollNative(room, work, signal) {
    const ref = work.ref, selector = nativeSelector(room, ref);
    let dirty = false;
    if (!ref.turnId) {
      await this.recoverNative(room, work, signal);
      this.save(room);
      return;
    }
    if (room.status === 'stopping' && !ref.stopSent) {
      try { await this.request('agentSessions.interrupt', { ...selector, turnId: ref.turnId }, signal); }
      catch (error) { if (error.code !== 'STALE_CONTEXT') throw error; }
      ref.stopSent = true; dirty = true;
    }
    const events = await this.request('agentSessions.events', { ...selector, after: ref.cursor || 0, ...(ref.epoch ? { epoch: ref.epoch } : {}) }, signal);
    dirty ||= ref.epoch !== events.epoch || ref.cursor !== events.cursor;
    ref.epoch = events.epoch; ref.cursor = events.cursor;
    let disconnected = false, end;
    for (const { params, method } of events.events) {
      if (method === 'session/disconnected') disconnected = true;
      if (nativeTurnId(params) !== ref.turnId) continue;
      if (method === 'item/agentMessage/delta') {
        if (ref.itemId !== params.itemId) { ref.itemId = params.itemId; ref.base = work.output; }
        work.output = preview(work.output + (params.delta || ''), MAX_RESULT);
      }
      if (method === 'item/completed' && params.item?.type === 'agentMessage') {
        const base = params.item.phase === 'final_answer' ? '' : ref.itemId === params.item.id ? (ref.base || '') : work.output;
        work.output = preview([base, params.item.text].filter(Boolean).join('\n\n'), MAX_RESULT);
        ref.itemId = null; ref.base = '';
      }
      if (method === 'turn/completed') end = params.turn;
    }
    if (end) {
      if (end.status === 'completed' && !work.output && !agentText(end.items)) await this.recoverNative(room, work, signal);
      else this.finishNative(room, work, end);
    } else if (events.reset || disconnected || Date.now() - (ref.checkedAt ?? ref.launchedAt) >= 5000) {
      await this.recoverNative(room, work, signal); ref.checkedAt = Date.now(); dirty = true;
    }
    if (active(work)) {
      const { requests } = await this.request('agentSessions.approvals', selector, signal);
      dirty = this.approvals(work, requests.slice(0, 8).map(({ id, method, params }) => ({ id, engine: 'native', title: method, detail: preview(JSON.stringify(params, null, 2), 1800) }))) || dirty;
    }
    memberOf(room, work.memberId).native = { sessionId: ref.sessionId, epoch: ref.epoch, cursor: ref.cursor };
    if (dirty || end) this.save(room);
  }
  async pollExternal(room, work, signal) {
    const ref = work.ref;
    let dirty = false;
    if (!ref.jobId) {
      const { jobs } = await this.request('collaboration.room.list', { roomId: room.id, memberId: work.memberId }, signal);
      const recent = jobs.filter(job => Date.parse(job.createdAt) >= ref.launchedAt);
      if (recent.length !== 1) { this.unknown(room, work); this.save(room); return; }
      ref.jobId = recent[0].id; dirty = true;
    }
    const selector = jobSelector(room, ref);
    if (room.status === 'stopping' && !ref.stopSent) {
      await this.request('collaboration.room.cancel', selector, signal); ref.stopSent = true; dirty = true;
    }
    const { job, events, nextSeq, hasMore } = await this.request('collaboration.room.read', { ...selector, afterSeq: ref.nextSeq }, signal);
    if (nextSeq !== ref.nextSeq) {
      ref.nextSeq = nextSeq; dirty = true;
      for (const event of events) {
        if (event.type === 'text') work.output = preview(work.output + event.text, MAX_RESULT);
        if (event.type === 'final') work.output = preview(event.text, MAX_RESULT);
      }
    }
    const terminal = ['completed', 'failed', 'cancelled', 'interrupted'].includes(job.status);
    if (terminal && (!hasMore || job.finalText)) {
      if (job.sessionId) memberOf(room, work.memberId).resumeSessionId = job.sessionId;
      this.finish(room, work, job.status === 'interrupted' ? 'cancelled' : job.status, job.finalText || work.output, job.error);
      this.save(room);
      return;
    }
    const { requests } = terminal ? { requests: [] } : await this.request('collaboration.room.approvals', selector, signal);
    dirty = this.approvals(work, requests.map(({ id, toolName, input }) => ({ id, engine: 'external', title: toolName, detail: preview(JSON.stringify(input, null, 2) || '', 1800) }))) || dirty;
    if (dirty) this.save(room);
  }
  approvals(work, next) {
    if (isDeepStrictEqual(next, work.approvals)) return false;
    work.approvals = next;
    work.status = next.length ? 'awaiting_approval' : 'running';
    return true;
  }
  async step(room, work, signal) {
    if (!work.ref) {
      if (room.status === 'stopping') { this.finish(room, work, 'cancelled'); this.save(room); }
      else await this.launch(room, work, signal);
    } else if (work.ref.kind === 'sample') {
      if (room.status === 'stopping') this.finish(room, work, 'cancelled');
      else this.unknown(room, work);
      this.save(room);
    } else {
      if (work.ref.kind === 'native') await this.pollNative(room, work, signal);
      else await this.pollExternal(room, work, signal);
    }
  }
  async drain(room, signal) {
    if (room.archiveRequested) {
      await this.request('agentSessions.archive', { roomId: room.id }, signal);
      room.status = 'archived'; room.notice = '房间已归档。';
    } else { room.status = 'idle'; room.notice = '本次运行已停止。'; }
    room.archiveRequested = false;
    this.save(room);
  }
  background(room, work) {
    const key = work?.id || room.id;
    if (this.inflight.has(key) || this.inflight.size >= 12) return;
    const controller = new AbortController();
    this.inflight.set(key, controller);
    const launching = work && !work.ref;
    const handle = work ? this.step(room, work, controller.signal) : this.drain(room, controller.signal);
    void handle.catch(error => {
      if (this.disposed || this.storageErrors.has(room.id) || error.code === 'ROOM_STORAGE_ERROR') return;
      if (work?.ref?.kind === 'external' && launching && error.code === 'PERMISSION_DENIED') room.authorization = null;
      const interruptedSample = work?.ref?.kind === 'sample' && room.status === 'stopping';
      if (interruptedSample) this.finish(room, work, 'cancelled');
      else if (work && launching && (!work.ref || work.ref.kind === 'sample' || ['PERMISSION_DENIED', 'INVALID_ARGUMENT', 'CAPABILITY_UNAVAILABLE', 'RESOURCE_LIMIT', 'RESOURCE_EXHAUSTED', 'CONFLICT'].includes(error.code))) {
        this.finish(room, work, 'failed', work.output, errorText(error));
        if (room.status !== 'stopping' && (['leader', 'plan', 'goal'].includes(work.kind) || error.code === 'PERMISSION_DENIED')) { room.status = 'paused'; room.notice = work.error; }
      } else if (work && launching) {
        // A failed transport reply may still have started a turn. Reconcile before proceeding.
        if (room.status !== 'stopping') { room.status = 'paused'; room.notice = errorText(error); }
      } else {
        if (work) work.blocked = true;
        room.status = 'paused'; room.notice = errorText(error);
      }
      this.save(room);
    }).catch(error => this.forge.log('error', '聊天室调度失败', { error: errorText(error) })).finally(() => this.inflight.delete(key));
  }
  tick() {
    // Coalesce updates on the background tick, outside any panel request lifetime.
    void this.publishChanges();
    for (const room of this.store.rooms.values()) {
      if (this.locks.has(room.id) || (this.storageErrors.has(room.id) && room.status !== 'stopping') || !['running', 'paused', 'stopping'].includes(room.status)) continue;
      try {
        const running = room.work.filter(active);
        for (const work of running) if (!work.blocked) this.background(room, work);
        if (room.status === 'stopping' && !running.length) { this.background(room); continue; }
        if (room.status !== 'running') continue;
        this.advance(room);
        if (room.status !== 'running') continue;
        const busy = new Set(running.map(work => work.memberId));
        const analyzing = room.work.some(item => item.kind === 'goal' && pending(item));
        for (const work of room.work) {
          if (busy.size >= room.concurrency || this.inflight.size >= 12) break;
          if (work.status !== 'queued' || busy.has(work.memberId)) continue;
          if (analyzing && work.kind !== 'goal') continue;
          // The queued plan must see the targeted participant's reply.
          if (work.kind === 'plan' && room.work.some(item => item.kind === 'speaker' && pending(item))) continue;
          work.status = 'running'; this.save(room);
          busy.add(work.memberId); this.background(room, work);
        }
      } catch (error) {
        if (!this.storageErrors.has(room.id)) {
          room.status = 'paused'; room.notice = errorText(error);
          try { this.save(room); } catch { /* A failed save already blocks scheduling. */ }
        }
      }
    }
  }
}

module.exports = { AgentRoom, TOOLS };
