'use strict';

const { AgentRoom, TOOLS } = require('./room.cjs');
const { need, directory } = require('./store.cjs');

module.exports = forge => {
  const service = new AgentRoom(forge);
  const room = args => service.store.get(args.roomId);
  const panel = (name, fn, desktopOnly = false) => forge.handle(name, (args, { context, signal }) => {
    if (desktopOnly) need(context.source !== 'web', '请在桌面端 Codex Forge 完成授权或审批', 'DESKTOP_ONLY');
    need(!context.sessionId && !context.roomId, '仅聊天室面板可调用此操作', 'PERMISSION_DENIED');
    return fn(args, signal, context);
  });
  panel('rooms', (_args, _signal, context) => service.list(context.cwd));
  panel('catalog', async ({ cwd, cursor }, signal) => {
    const resolved = cwd ? directory(cwd) : undefined;
    // A failed external probe must not hide native models.
    const outcomes = await Promise.allSettled([
      service.request('llm.models', cursor ? { cursor } : {}, signal),
      ...(cursor ? [] : [service.request('collaboration.agents', resolved ? { cwd: resolved } : {}, signal)]),
    ]);
    signal?.throwIfAborted();
    const page = outcomes[0].value;
    return { models: page?.models || [], cursor: page?.cursor ?? null, agents: outcomes[1]?.value?.agents || [],
      errors: outcomes.filter(item => item.status === 'rejected').map(item => String(item.reason.message).slice(0, 400)) };
  });
  panel('configure', (args, signal) => service.configure(args, signal));
  panel('read', args => service.read(room(args), args));
  panel('events', (args, signal) => service.events(room(args), args, signal));
  panel('post', (args, signal) => service.post(room(args), args, signal));
  panel('control', args => service.control(room(args), args.action));
  panel('addGoal', args => service.addGoal(room(args), args));
  panel('authorize', (args, signal) => service.authorize(room(args), signal), true);
  panel('reviewApproval', (args, signal) => service.review(room(args), args, signal), true);
  for (const name of TOOLS) forge.handle(name, (args, { context, signal }) => {
    signal.throwIfAborted();
    need(context.source !== 'web' && context.sessionId && context.roomId, '仅领导线程可调用房间工具', 'PERMISSION_DENIED');
    return service.scopedTool(name, args, context);
  });
  return () => service.dispose();
};
