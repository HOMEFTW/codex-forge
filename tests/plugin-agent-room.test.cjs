'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { spawn } = require('node:child_process');
const { setTimeout: delay } = require('node:timers/promises');
const { ForgeRegistry } = require('../runtime/forge-registry.cjs');
const { ForgeAPI5 } = require('../runtime/forge-api5.cjs');
const { ForgeBackendManager } = require('../runtime/forge-backends.cjs');
const { ForgeAgentSessions } = require('../runtime/forge-agent-sessions.cjs');
const { ForgeRoomCollaboration } = require('../runtime/forge-room-collaboration.cjs');
const { pluginResponse } = require('../runtime/forge-content.cjs');
const { CollaborationService } = require('../runtime/collaboration.cjs');
const { ApprovalProcessor } = require('../runtime/approval-broker.cjs');
const { terminal } = require('../runtime/collaboration-store.cjs');
const { ModelSources, encodeModel } = require('../runtime/model-sources.cjs');
const { sourceCall } = require('../runtime/native-model-sources.cjs');
const { RemoteChat } = require('../runtime/remote-chat.cjs');
const { appFixture, config } = require('./fixtures/agent-room-app.cjs');

const id = 'forge.agent-room', repo = path.resolve(__dirname, '..');
const roles = {
  lead: { name: 'Lead', title: 'Coordinator', roleInstructions: 'Leader fixture rules', leader: true, engine: 'codex', model: 'native-stub', effort: 'low', serviceTier: 'priority' },
  a: { name: 'Native-A', title: 'Implementer', roleInstructions: 'Implementation fixture rules', leader: false, engine: 'codex', model: 'native-stub' },
  b: { name: 'Native-B', title: 'Verifier', roleInstructions: 'Verification fixture rules', leader: false, engine: 'codex', model: 'native-stub' },
  x: { name: 'CLI-A', title: 'Reviewer', roleInstructions: 'CLI-A fixture rules', leader: false, engine: 'claude', model: 'sonnet', effort: 'high' },
  y: { name: 'CLI-B', title: 'Writer', roleInstructions: 'CLI-B fixture rules', leader: false, engine: 'claude', model: 'sonnet', effort: 'high' },
};
async function until(fn, label, timeout = 14000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const result = await fn();
    if (result) return result;
    await delay(55);
  }
  assert.fail('Timed out: ' + label);
}

async function fixture(t, { web = false } = {}) {
  const tmp = fs.realpathSync(os.tmpdir()), root = fs.mkdtempSync(path.join(tmp, 'forge-agent-room-'));
  const { version: forge, codexVersion: codex, apiVersion } = require('../forge.config.json');
  const bundledRoot = web ? path.join(root, 'bundled') : path.join(repo, 'plugins');
  const remoteChat = web ? new RemoteChat() : undefined;
  if (web) {
    fs.cpSync(path.join(repo, 'plugins', id), path.join(bundledRoot, id), { recursive: true });
    const connector = path.join(bundledRoot, 'forge.web-chat');
    fs.mkdirSync(connector, { recursive: true });
    fs.writeFileSync(path.join(connector, 'plugin.json'), JSON.stringify({ schemaVersion: 1, apiVersion: 7, id: 'forge.web-chat', name: 'Web bridge fixture', version: forge, compatibility: { forge: [forge] }, permissions: ['backend.node', 'remote.control'], backend: { entry: 'backend.cjs', scope: 'global', methods: ['rpc'] } }));
    fs.writeFileSync(path.join(connector, 'backend.cjs'), "module.exports=forge=>forge.handle('rpc',({args})=>forge.request('remoteChat.plugins',args));");
  }
  const registry = new ForgeRegistry({ root, bundledRoot, versions: { forge, codex, apiVersion } });
  if (web) { registry.recordReview('forge.web-chat'); registry.setEnabled('forge.web-chat', true); }
  const app = appFixture(), workers = new Set(), launched = [], confirmations = [];
  const collaboration = new CollaborationService({ root: path.join(root, 'collaboration'), nodePath: process.execPath, launchWorker: async (_root, _node, job) => {
    launched.push(job);
    const child = spawn(process.execPath, [path.join(repo, 'runtime/collaboration-worker.cjs'), _root, job.id], { windowsHide: true, stdio: 'ignore' });
    const exit = new Promise(resolve => child.once('close', resolve)); workers.add(exit); void exit.then(() => workers.delete(exit));
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
  } });
  collaboration.store.configure({ concurrency: 3, agents: {
    claude: { command: path.join(__dirname, 'fixtures/agent-room-cli.cjs') }, grok: { command: path.join(root, 'unused-grok.cjs') }, dsh: { command: path.join(root, 'unused-dsh.cjs') },
  } });
  // Leave the real worker and approval protocol in place; avoid depending on machine-level CLI metadata.
  collaboration.capabilities = async agent => ({ available: agent === 'claude', supportsResume: agent === 'claude', supportsReasoning: true, reasoningEfforts: ['low', 'high'], models: [{ id: 'sonnet', label: 'Sonnet fixture', reasoningEfforts: ['high'] }] });
  const credentials = { isEncryptionAvailable: () => true, encryptString: text => Buffer.from(text), decryptString: input => input.toString() };
  const sources = new ModelSources({ root, credentials });
  const [source] = sources.save({ name: 'Second Key fixture', baseUrl: 'http://127.0.0.1:14226/v1', apiKey: 'private-fixture-key', models: ['native-stub'], reasoningLevels: { 'native-stub': ['high'] } });
  const alias = encodeModel(source.id, 'native-stub');
  const state = { win: { webContents: { id: 1 }, isDestroyed: () => false } };
  const event = { sender: { id: 1 } }, frameToken = 'agent-room-fixture-12345';
  let api, requestId = 0, allowRoom = false, allowNative = true;
  function makeHost() {
    api = new ForgeAPI5({ registry, executable: 'fixture', nodePath: process.execPath, states: new Map([[1, state]]), contextFor: () => ({ threadId: null, cwd: root }), services: {
      collaboration, remoteChat, modelSources: () => sources.list(), modelCatalog: async () => ({ data: [{ id: 'native-stub', displayName: 'Native fixture', supportedReasoningEfforts: ['low'], serviceTiers: ['priority'] }] }),
      confirmApi8: async request => { confirmations.push(request); return request.kind === 'room-authorization' ? allowRoom : allowNative; },
    } });
    Object.assign(api.agentSessions, { adaptCatalog: false, serverFactory: app.serverFactory, env: { ...process.env, CODEX_FORGE_HOME: root, CODEX_FORGE_FAST: '1' } });
    api.agentSessions.sourceFactory = (raw, opts) => sourceCall(raw, { ...opts, credentials });
    api.models.spawnImpl = app.spawnSampling;
    api.models.env = api.agentSessions.env;
    api.models.sourceFactory = api.agentSessions.sourceFactory;
  }
  const callHost = (method, args = {}) => api.handle(event, state, { id, frameToken, requestId: ++requestId, generation: state.api5Generation || 0, method, args });
  const call = (method, args = {}) => callHost('backend.call', { method, args });
  const activate = async () => {
    registry.recordReview(id); registry.setEnabled(id, true);
    await api.sync(); api.registerFrame(event, { id, frameToken, fingerprint: registry.get(id).fingerprint });
  };
  const read = roomId => call('read', { roomId });
  const waitRoom = (roomId, check, label) => until(async () => { const snapshot = await read(roomId); return check(snapshot) && snapshot; }, label);
  const saved = roomId => JSON.parse(fs.readFileSync(path.join(root, 'plugin-data', id, roomId + '.json'), 'utf8'));
  const create = (mode, members, options = {}) => call('configure', { name: 'Fixture room', cwd: root, mode, members, ...options });
  const settings = roomId => call('read', { roomId, view: 'settings' });
  const currentSession = role => app.sessions.findLast(server => server.turn?.status === 'inProgress' && server.thread.params.developerInstructions === role.roleInstructions);
  function stopWorkers() {
    for (const job of launched) if (!terminal.has(collaboration.store.job(job.id).status)) collaboration.store.cancel(job.id);
    return Promise.all([...workers]);
  }
  t.after(async () => {
    await api.dispose(); remoteChat?.dispose(); await stopWorkers();
    assert.equal(path.dirname(fs.realpathSync(root)), tmp);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 4, retryDelay: 80 });
  });
  makeHost();
  return { app, registry, get api() { return api; }, root, alias, confirmations, collaboration, launched, activate, callHost, call, read, saved, waitRoom, create, settings, currentSession, remoteChat,
    allowRoom: () => { allowRoom = true; }, denyNative: () => { allowNative = false; },
    restart: async () => { await api.dispose(); makeHost(); await activate(); },
  };
}

test('the reviewed built-in loads its real panel, catalogs, and durable room data', { timeout: 25000 }, async t => {
  const f = await fixture(t);
  assert.deepEqual(f.registry.list().errors, []);
  assert.equal(f.registry.status(id).enabled, false);
  await assert.rejects(f.api.backends.call(id, 'rooms'), { code: 'PLUGIN_DISABLED' });
  f.registry.setEnabled(id, true);
  await assert.rejects(f.api.backends.call(id, 'rooms'), { code: 'PERMISSION_DENIED' });
  await f.activate();
  assert(f.api.backends instanceof ForgeBackendManager);
  assert(f.api.agentSessions instanceof ForgeAgentSessions);
  assert(f.api.rooms instanceof ForgeRoomCollaboration);
  const manifest = f.registry.get(id).manifest;
  assert.equal(manifest.apiVersion, 8);
  assert.equal(manifest.contributes.panels[0].placement, 'expanded');
  assert.deepEqual(manifest.contributes.web.panels, ['main']);
  const response = pluginResponse(f.registry, 'codex-forge://plugin/forge.agent-room/main');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /api\.backend\.channel\('events'/);
  assert.equal((await f.call('rooms')).presets.length, 3);
  const catalog = await f.call('catalog', { cwd: f.root });
  assert.deepEqual(catalog.models.map(model => model.model), ['native-stub', f.alias]);
  assert.deepEqual(catalog.models[1].reasoningEfforts, ['high']);
  assert.equal(catalog.agents.find(agent => agent.id === 'claude').models[0].id, 'sonnet');
  assert(!JSON.stringify(catalog).includes('private-fixture'));
  assert(!JSON.stringify(catalog).includes('127.0.0.1'));
  await assert.rejects(f.create('discussion', [roles.lead], { cwd: '.' }), { code: 'INVALID_ARGUMENT' });
  const { id: roomId } = await f.create('discussion', [roles.lead, roles.a, roles.b]);
  const snapshot = await f.settings(roomId);
  const { goalId } = await f.call('addGoal', { roomId, title: 'Persistent goal', description: 'Durable fixture' });
  const { streamId } = await f.callHost('rpc.stream.open', { method: 'backend.channel', args: { method: 'events', args: { roomId, since: 0 } } });
  const initial = (await f.callHost('rpc.stream.next', { streamId })).value;
  assert.equal(initial.room.goals[0].id, goalId);
  const waiting = f.callHost('rpc.stream.send', { streamId, value: { roomId, after: initial.room.revision, since: 0 } });
  await f.call('addGoal', { roomId, title: 'Another goal' });
  await waiting;
  assert.equal((await f.callHost('rpc.stream.next', { streamId })).value.room.goals.length, 2);
  await f.callHost('rpc.stream.cancel', { streamId });
  await f.restart();
  assert.deepEqual(await f.settings(roomId), snapshot);
  assert.equal((await f.read(roomId)).room.goals[0].title, 'Persistent goal');
  assert.equal(f.saved(roomId).goals[0].description, 'Durable fixture');
  assert.equal(new Set(snapshot.members.map(member => member.memberId)).size, 3);
  assert.deepEqual(fs.readdirSync(path.join(f.root, 'plugin-data', id)), [roomId + '.json']);
});

test('the API8 room crosses the reviewed web bridge without exposing privileged backend methods', { timeout: 25000 }, async t => {
  const f = await fixture(t, { web: true });
  const request = (action, args = {}, clientId = 'room-browser') => f.api.backends.call('forge.web-chat', 'rpc', { args: { action, clientId, ...args } });
  const open = () => request('open', { pluginId: id, panelId: 'main', threadId: null });
  assert.equal((await request('list')).plugins.find(item => item.id === id).reviewed, false);
  await assert.rejects(open(), { code: 'PLUGIN_DISABLED' });
  await assert.rejects(request('room.open'), { code: 'PLUGIN_DISABLED' });
  f.registry.setEnabled(id, true);
  await assert.rejects(open(), { code: 'PERMISSION_DENIED' });
  await assert.rejects(request('room.open'), { code: 'PERMISSION_DENIED' });
  await f.activate();
  const descriptor = (await request('list')).plugins.find(item => item.id === id), view = await open();
  assert(descriptor.enabled && descriptor.reviewed); assert.equal(view.bridge, 'sdk');
  assert.equal(view.context.apiVersion, 8); assert.equal(view.context.hostApiVersion, 8);
  const native = await request('room.open');
  assert.equal(native.nativeRoom, true); assert.equal(native.roomApprovals, 1);
  assert.deepEqual(native.resource, view.resource, 'the dedicated view uses the same verified panel as the desktop plugin');
  assert.equal((await request('resource', { handle: native.handle })).sha256, view.resource.sha256);
  await assert.rejects(request('call', { handle: native.handle, method: 'capabilities.get', args: {} }), { code: 'PERMISSION_DENIED' });
  await assert.rejects(request('room.call', { handle: view.handle, method: 'rooms', args: {} }), { code: 'PERMISSION_DENIED' });
  await assert.rejects(request('room.call', { handle: native.handle, method: 'rooms', args: {} }, 'other-browser'), { code: 'STALE_CONTEXT' });
  await assert.rejects(request('room.call', { handle: native.handle, method: 'authorize', args: {} }), { code: 'PERMISSION_DENIED' });
  assert.deepEqual((await request('room.call', { handle: native.handle, method: 'rooms', args: {} })).rooms, []);
  let offset = 0; const chunks = [];
  do {
    const chunk = await request('resource', { handle: view.handle, offset });
    assert.equal(chunk.offset, offset); assert.equal(chunk.sha256, view.resource.sha256);
    chunks.push(Buffer.from(chunk.data, 'base64')); offset = chunk.nextOffset;
  } while (offset < view.resource.size);
  const html = Buffer.concat(chunks); assert.equal(html.length, view.resource.size);
  assert.equal(createHash('sha256').update(html).digest('hex'), view.resource.sha256);
  assert.match(html.toString(), /多智能体聊天室/);
  const panel = (method, args = {}) => request('call', { handle: view.handle, method, args });
  const web = (method, args = {}) => panel('backend.call', { method, args });
  const capabilities = await panel('capabilities.get');
  assert.equal(capabilities.hostApiVersion, 8); assert.equal(capabilities.apiVersion, 8);
  assert.deepEqual(capabilities.web.backendMethods, ['rooms', 'catalog', 'configure', 'read', 'events', 'post', 'control', 'addGoal']);
  assert.equal((await web('rooms')).defaultCwd, '');
  assert.deepEqual((await web('catalog', {})).models.map(model => model.model), ['native-stub', f.alias]);
  const { id: roomId } = await web('configure', { name: 'Browser room', cwd: f.root, mode: 'discussion', members: [roles.lead, roles.x] });
  assert.equal((await web('read', { roomId, view: 'settings' })).name, 'Browser room');
  for (const method of ['authorize', 'reviewApproval', 'list_members', 'assign_task', 'ask_member', 'update_goal', 'finish_goal']) {
    await assert.rejects(web(method, { roomId, context: { source: 'desktop' } }), { code: 'PERMISSION_DENIED' });
  }
  for (const method of ['authorize', 'reviewApproval']) {
    await assert.rejects(f.api.dispatch(id, 'backend.call', { method, args: { roomId } }, { source: 'web', threadId: null, cwd: null }), { code: 'DESKTOP_ONLY' });
  }
  assert.deepEqual(f.confirmations, []);
  assert.equal((await web('read', { roomId })).room.external.authorized, false);
  f.allowRoom(); await f.call('authorize', { roomId });
  const start = await web('read', { roomId }); assert.equal(start.room.external.authorized, true);
  const pendingPoll = web('events', { roomId, after: start.room.revision, since: start.messageCursor });
  await until(() => f.api.backends.workers.get(id)?.calls.size, 'web long poll registered');
  f.app.samples.push({ done: true, summary: 'Browser discussion summary', speakers: [] });
  await web('post', { roomId, text: 'Browser discussion topic' });
  const update = await pendingPoll;
  assert(update.messages.some(message => message.kind === 'user' && message.text === 'Browser discussion topic'));
  const completed = await f.waitRoom(roomId, value => value.room.status === 'completed', 'browser discussion completes');
  assert(completed.messages.some(message => message.text === 'Browser discussion summary'));
  const pushed = await until(() => f.remoteChat.queue.find(({ event }) => event.method === 'webPlugins/event' && event.params.handle === view.handle && event.params.event.name === 'plugin.forge.agent-room.changed' && event.params.event.value.revision === completed.room.revision)?.event.params, 'throttled web publication');
  assert.equal(pushed.clientId, 'room-browser');
  assert.deepEqual(pushed.event.value, { roomId, revision: completed.room.revision });
  assert(Buffer.byteLength(JSON.stringify(pushed.event.value)) < 256);
  await request('close', { handle: view.handle });
  await assert.rejects(web('read', { roomId }), { code: 'STALE_CONTEXT' });
});

test('discussion routes named roles through structured sampling, includes an authorized CLI, and summarizes at the round cap', { timeout: 35000 }, async t => {
  const f = await fixture(t); await f.activate();
  const { id: roomId } = await f.create('discussion', [roles.lead, roles.a, roles.b, roles.x], { maxRounds: 2, concurrency: 1 });
  const [, a, b, x] = (await f.settings(roomId)).members;
  f.allowRoom(); await f.call('authorize', { roomId });
  f.app.samples.push({ done: false, summary: 'Opening fixture', speakers: [a, b, x].map(item => ({ memberId: item.memberId, question: `Question for ${item.name}` })) },
    'Native-A response', 'Native-B response', { done: true, summary: 'Final discussion result', speakers: [] });
  await f.call('post', { roomId, text: 'Fixture discussion topic' });
  const ended = await f.waitRoom(roomId, value => value.room.status === 'completed', 'discussion summary');
  assert.equal(ended.room.round, 2);
  assert.deepEqual(ended.messages.filter(message => message.kind === 'agent').map(message => message.name), ['Lead', 'Native-A', 'Native-B', 'CLI-A']);
  assert(ended.messages.some(message => message.kind === 'summary' && message.text === 'Final discussion result'));
  assert.deepEqual(f.app.sampleCalls.map(item => item.started.model), Array(4).fill('native-stub'));
  const [plan, first, second, final] = f.app.sampleCalls;
  assert(plan.params.outputSchema && final.params.outputSchema.properties.done.const);
  assert(first.started.developerInstructions.includes(roles.a.roleInstructions));
  assert(second.started.developerInstructions.includes(roles.b.roleInstructions));
  assert.equal(new Set(f.app.sampleCalls.map(item => item.threadId)).size, 4);
  assert(first.history.some(item => JSON.stringify(item).includes('[你] Fixture discussion topic')));
  assert(second.history.some(item => JSON.stringify(item).includes('[Native-A] Native-A response')));
  assert.equal(plan.started.sandbox, 'read-only');
  assert.equal(plan.started.config['mcp_servers.localFixture.enabled'], false);
  assert.equal(f.launched[0].room.memberId, x.memberId);
  assert(f.launched[0].task.includes(roles.x.roleInstructions));
  assert.equal(f.launched[0].agentConfig.approvalMode, 'codex');
  assert.deepEqual(f.app.sessions.filter(server => server.thread), []);
  await delay(400);
  assert.equal(f.app.sampleCalls.length, 4);
});

const assign = (server, goalId, member, requirements = 'Do a local fixture check') => server.tool('assign_task', {
  goalId, memberId: member.memberId, title: 'Check ' + member.name, requirements, acceptance: 'Report fixture output',
});

test('paired web review resolves only the matching native room request for default and extra keys', { timeout: 35000 }, async t => {
  const f = await fixture(t, { web: true }); await f.activate();
  const request = (action, args, clientId = 'room-browser') => f.api.backends.call('forge.web-chat', 'rpc', { args: { action, clientId, ...args } });
  const open = clientId => request('open', { pluginId: id, panelId: 'main', threadId: null }, clientId);
  const view = await open(); assert.equal(view.roomApprovals, 1);
  const { handle } = view, keyedRole = { ...roles.b, model: f.alias };
  const { id: roomId } = await f.create('execution', [roles.lead, keyedRole], { concurrency: 2 });
  const { id: otherRoom } = await f.create('execution', [roles.lead]);
  const [leader, keyed] = (await f.settings(roomId)).members;
  const { goalId } = await f.call('addGoal', { roomId, title: 'Web approval fixture' });
  await f.call('post', { roomId, goalId, text: 'Request native approval' });
  const lead = await until(() => f.currentSession(leader), 'default model turn');
  assert((await assign(lead, goalId, keyed)).value.success);
  const member = await until(() => f.currentSession(keyed), 'extra key turn');
  assert.equal(member.thread.model, f.alias);
  const pending = async (server, memberId, method, params) => {
    const nativeId = await server.request(method, params);
    const snapshot = await f.waitRoom(roomId, value => value.room.approvals.some(item => item.memberId === memberId), 'web approval card');
    const approvalId = snapshot.room.approvals.find(item => item.memberId === memberId).id;
    return { nativeId, target: { handle, roomId, approvalId } };
  };
  const read = (target, clientId) => request('approval.read', target, clientId);
  const answer = (target, ticket, decision, extra) => ({ ...target, ticket, decision, userConfirmed: true, ...extra });
  const respond = (target, ticket, decision, extra) => request('approval.respond', answer(target, ticket, decision, extra));
  const command = await pending(lead, leader.memberId, 'item/commandExecution/requestApproval', { itemId: 'command', command: 'fixture approved once', availableDecisions: ['accept', 'decline', 'acceptForSession'] });
  await assert.rejects(read(command.target, 'other-browser'), { code: 'STALE_CONTEXT' });
  await assert.rejects(read({ ...command.target, roomId: otherRoom }), { code: 'STALE_REQUEST' });
  const review = await read(command.target);
  assert.equal(review.approval.params.command, 'fixture approved once');
  assert.deepEqual(review.approval.decisions, ['accept', 'decline']);
  assert.equal(review.memberName, leader.name);
  await assert.rejects(respond(command.target, review.ticket, 'acceptForSession'), { code: 'INVALID_ARGUMENT' });
  await assert.rejects(respond(command.target, review.ticket, 'accept', { userConfirmed: false }), { code: 'PERMISSION_DENIED' });
  await assert.rejects(respond(command.target, 'not-the-ticket', 'accept'), { code: 'STALE_REQUEST' });
  await assert.rejects(request('call', { handle, method: 'approval.respond', args: answer(command.target, review.ticket, 'accept') }), { code: 'DESKTOP_ONLY' });
  assert.deepEqual(lead.replies.filter(item => item.id === command.nativeId), []);
  assert.deepEqual(await respond(command.target, review.ticket, 'accept'), { accepted: true });
  await assert.rejects(respond(command.target, review.ticket, 'accept'), { code: 'STALE_REQUEST' });
  assert.deepEqual(lead.replies.find(item => item.id === command.nativeId)?.value, { decision: 'accept' });
  await f.waitRoom(roomId, value => !value.room.approvals.length, 'approval clears in the shared panel');

  const change = { path: 'fixture.txt', kind: { type: 'add' }, diff: 'first version' };
  member.patch('file', [change]);
  const file = await pending(member, keyed.memberId, 'item/fileChange/requestApproval', { itemId: 'file', reason: 'Fixture patch', availableDecisions: ['accept', 'cancel'] });
  const oldPatch = await read(file.target);
  assert.deepEqual(oldPatch.approval.changes, [change]);
  member.patch('file', [{ ...change, diff: 'updated version' }]);
  await assert.rejects(respond(file.target, oldPatch.ticket, 'accept'), { code: 'STALE_REQUEST' });
  const patch = await read(file.target);
  assert.equal(patch.approval.changes[0].diff, 'updated version');
  assert.deepEqual(await respond(file.target, patch.ticket, 'decline'), { accepted: false });
  assert.deepEqual(member.replies.find(item => item.id === file.nativeId)?.value, { decision: 'cancel' });
  await f.waitRoom(roomId, value => !value.room.approvals.length, 'declined approval clears');

  const permission = await pending(member, keyed.memberId, 'item/permissions/requestApproval', { itemId: 'permission', permissions: { network: { enabled: true } } });
  const grant = await read(permission.target);
  const alternate = await open('second-browser');
  await assert.rejects(request('approval.respond', answer({ ...permission.target, handle: alternate.handle }, grant.ticket, 'accept'), 'second-browser'), { code: 'STALE_REQUEST' });
  assert.deepEqual(await respond(permission.target, grant.ticket, 'accept'), { accepted: true });
  assert.deepEqual(member.replies.find(item => item.id === permission.nativeId)?.value, { permissions: { network: { enabled: true } }, scope: 'turn', strictAutoReview: true });
  await f.waitRoom(roomId, value => !value.room.approvals.length, 'permission clears');

  const stopped = await pending(member, keyed.memberId, 'item/commandExecution/requestApproval', { itemId: 'stopped', command: 'must never run' });
  const last = await read(stopped.target);
  await request('close', { handle });
  await assert.rejects(respond(stopped.target, last.ticket, 'accept'), { code: 'STALE_CONTEXT' });
  const alternateTarget = { ...stopped.target, handle: alternate.handle }, remaining = await read(alternateTarget, 'second-browser');
  await f.call('control', { roomId, action: 'stop' });
  await assert.rejects(request('approval.respond', answer(alternateTarget, remaining.ticket, 'accept'), 'second-browser'), { code: 'STALE_REQUEST' });
  assert(!member.replies.some(item => item.id === stopped.nativeId && item.value?.decision === 'accept'));
  assert.deepEqual(f.confirmations, [], 'the paired browser never prompts the desktop');
});

test('execution isolates same-model roles and returns durable asynchronous work to the leader for acceptance', { timeout: 55000 }, async t => {
  const f = await fixture(t); await f.activate();
  const keyedRole = { ...roles.b, name: 'Keyed', roleInstructions: 'Use the second source fixture', model: f.alias, effort: 'high' };
  const { id: roomId } = await f.create('execution', [roles.lead, roles.a, roles.b, keyedRole, roles.x, roles.y], { maxRounds: 4, concurrency: 4 });
  const [, a, b, keyed, x, y] = (await f.settings(roomId)).members;
  const { goalId } = await f.call('addGoal', { roomId, title: 'Deliver local fixture' });
  const { goalId: otherGoal } = await f.call('addGoal', { roomId, title: 'Keep this goal open' });
  await assert.rejects(f.call('authorize', { roomId, approved: true }), { code: 'PERMISSION_DENIED' });
  assert.equal((await f.read(roomId)).room.external.authorized, false);
  assert.equal(f.confirmations[0].kind, 'room-authorization');
  f.allowRoom(); await f.call('authorize', { roomId });
  await assert.rejects(f.call('list_members', { roomId, sessionId: 'spoof' }), { code: 'PERMISSION_DENIED' });
  await f.call('post', { roomId, goalId, text: 'Start the fixture goal' });
  const lead = await until(() => f.currentSession(roles.lead), 'leader turn');
  const roster = (await lead.tool('list_members', {})).value.structuredContent;
  assert.equal(roster.goalId, goalId);
  assert.equal(roster.members.length, 6);
  assert.equal((await lead.tool('update_goal', { goalId, progress: 50, note: 'Work queued' })).value.success, true);
  assert.equal((await assign(lead, otherGoal, a)).value.success, false);
  for (const member of [a, b, keyed, x, y]) {
    const result = (await assign(lead, goalId, member)).value;
    assert.equal(result.success, true);
    assert.equal(result.structuredContent.status, 'queued');
    assert(f.saved(roomId).work.some(task => task.id === result.structuredContent.taskId), 'queue is durable before the tool returns');
  }
  assert.equal((await lead.tool('finish_goal', { goalId, summary: 'Too soon' })).value.success, false);
  await f.waitRoom(roomId, value => value.room.live.length === 4, 'concurrency ceiling holds while leader still runs');
  assert.equal(f.launched.length, 0, 'external jobs remain queued behind four occupied slots');
  const serverA = await until(() => f.currentSession(a), 'native A'), serverB = await until(() => f.currentSession(b), 'native B');
  const keyServer = await until(() => f.currentSession(keyed), 'extra key native session');
  assert.equal(serverA.thread.model, serverB.thread.model);
  assert.notEqual(serverA.thread.id, serverB.thread.id);
  assert.equal(keyServer.thread.model, f.alias);
  assert.notEqual(keyServer.thread.params.config.openai_base_url, config.openai_base_url);
  assert.equal(serverA.thread.params.dynamicTools.length, 0);
  assert.equal(serverB.thread.params.dynamicTools.length, 0);
  assert.equal(lead.thread.params.dynamicTools[0].tools.length, 5);
  assert.equal(lead.thread.params.approvalPolicy, undefined);
  assert.equal(lead.thread.params.approvalsReviewer, 'user');
  assert.equal(f.api.backends.tools().length, 0, 'room tools did not go global');
  assert.equal((await serverA.tool('list_members', {})).value.success, false);
  const members = f.saved(roomId).members;
  assert.notEqual(members[1].native.sessionId, members[2].native.sessionId);
  assert.equal(f.api.agentSessions.filterList({ data: [{ id: 'ordinary' }, { id: serverA.thread.id }] }).data.length, 1);
  lead.finish('Assignments enqueued'); serverA.finish('Result from Native-A'); serverB.finish('Result from Native-B'); keyServer.finish('Result from keyed member');
  await f.waitRoom(roomId, value => value.room.live.some(item => item.text.includes('CLI-A typing')), 'external delta before final');
  await until(() => lead.turn?.status === 'inProgress' && lead.thread.turns.length === 2, 'leader receives results');
  for (const text of ['Result from Native-A', 'Result from Native-B', 'Result from keyed member', 'CLI-A first result', 'CLI-B first result']) assert(lead.turn.input.includes(text), text);
  assert.equal(f.launched.length, 2);
  for (const member of [x, y]) assert.equal((await lead.tool('ask_member', { goalId, memberId: member.memberId, question: 'Check your prior work' })).value.success, true);
  lead.finish('Waiting for follow-up');
  await until(() => lead.turn?.status === 'inProgress' && lead.thread.turns.length === 3, 'leader receives resumed CLI reports');
  const byMember = id => f.launched.filter(job => job.room.memberId === id);
  const [x1, x2] = byMember(x.memberId), [y1, y2] = byMember(y.memberId);
  const cliId = job => f.collaboration.store.job(job.id).sessionId;
  assert.notEqual(cliId(x1), cliId(y1));
  assert.equal(x2.resumeSessionId, cliId(x1)); assert.equal(y2.resumeSessionId, cliId(y1));
  assert.equal(x2.agentConfig.model, y2.agentConfig.model);
  assert(lead.turn.input.includes('CLI-A resumed result') && lead.turn.input.includes('CLI-B resumed result'));
  assert.equal((await lead.tool('finish_goal', { goalId, summary: 'Verified all fixture results' })).value.success, true);
  lead.finish('Acceptance recorded');
  const ended = await f.waitRoom(roomId, value => value.room.status === 'completed', 'goal completion');
  assert.deepEqual(ended.room.goals.map(goal => goal.status), ['completed', 'open']);
  assert.equal(ended.room.tasks.length, 7);
  assert(ended.room.tasks.every(task => task.status === 'completed'));
});

test('approval, human steering, pause, stop and archive keep the desktop confirmation boundary', { timeout: 50000 }, async t => {
  const f = await fixture(t, { web: true }); await f.activate();
  const { id: roomId } = await f.create('execution', [roles.lead, roles.a, roles.x], { concurrency: 2 });
  const [, a, x] = (await f.settings(roomId)).members;
  f.allowRoom(); await f.call('authorize', { roomId });
  const { goalId } = await f.call('addGoal', { roomId, title: 'Approval fixture' });
  await f.call('post', { roomId, goalId, text: 'Review before executing' });
  const lead = await until(() => f.currentSession(roles.lead), 'leader turn');
  assert((await assign(lead, goalId, a)).value.success);
  assert((await assign(lead, goalId, x, 'CLI-APPROVAL HOLD-AFTER-APPROVAL')).value.success);
  const native = await until(() => f.currentSession(a), 'native member');
  native.delta('Native typing');
  await f.waitRoom(roomId, value => value.room.live.some(item => item.text === 'Native typing'), 'native delta');
  const requestId = await native.request('item/commandExecution/requestApproval', { itemId: 'local-command', command: 'fixture command only', availableDecisions: ['accept', 'decline'] });
  const pending = await f.waitRoom(roomId, value => value.room.approvals.length === 1, 'native approval');
  const [approval] = pending.room.approvals;
  assert.equal(approval.memberId, a.memberId);
  assert.match(approval.detail, /fixture command only/);
  assert(!native.replies.some(item => item.id === requestId));
  await f.call('control', { roomId, action: 'pause' });
  lead.finish('Leaving the native member active'); await delay(550);
  assert.equal(f.launched.length, 0, 'pause prevents starting queued work even when a slot frees up');
  const directed = await f.call('post', { roomId, text: '@Native-A narrow to test fixtures' });
  assert.equal(directed.steered, 1);
  const everyone = await f.call('post', { roomId, text: '@全体 preserve the workspace' });
  assert.equal(everyone.steered, 1);
  assert(native.calls.some(item => item.method === 'turn/steer' && item.params.input[0].text.includes('narrow to test fixtures')));
  assert((await f.read(roomId)).messages.some(item => item.kind === 'user' && item.target === 'all'));
  f.denyNative();
  assert.deepEqual(await f.call('reviewApproval', { roomId, workId: approval.workId, approvalId: approval.id, accepted: true }), { accepted: false });
  assert.equal(f.confirmations.at(-1).kind, 'session-approval');
  assert.deepEqual(native.replies.find(item => item.id === requestId).value, { decision: 'decline' });
  await f.call('control', { roomId, action: 'resume' });
  const external = await f.waitRoom(roomId, value => value.room.approvals.some(item => item.engine === 'external'), 'external pending approval');
  const card = external.room.approvals.find(item => item.engine === 'external');
  assert.match(card.detail, /local-fixture.txt/);
  const request = args => f.api.backends.call('forge.web-chat', 'rpc', { args: { clientId: 'room-browser', ...args } });
  const { handle } = await request({ action: 'open', pluginId: id, panelId: 'main', threadId: null });
  await assert.rejects(request({ action: 'approval.read', handle, roomId, approvalId: card.id }), { code: 'STALE_REQUEST' });
  await assert.rejects(f.call('reviewApproval', { roomId, workId: card.workId, approvalId: card.id }), { code: 'STALE_REQUEST' });
  let human = 0;
  const processor = new ApprovalProcessor({ queue: f.api.rooms.approvals, review: () => assert.fail('the model cannot approve a room job'), human: async ({ job }) => {
    f.api.rooms.guardApproval(job); human++; return { approved: true };
  } });
  await processor.process(card.id); assert.equal(human, 1);
  await f.waitRoom(roomId, value => !value.room.approvals.length && value.room.live.some(item => item.text.includes('approval received')), 'approval clears and CLI resumes');
  assert.equal((await f.call('control', { roomId, action: 'stop' })).status, 'stopping');
  const stopped = await f.waitRoom(roomId, value => value.room.status === 'idle', 'both engines stop');
  assert(stopped.room.tasks.every(task => task.status === 'cancelled'));
  assert(native.calls.some(item => item.method === 'turn/interrupt'));
  assert(f.collaboration.store.cancelled(f.launched[0].id));
  await f.call('post', { roomId, goalId, text: 'Start one more leader turn' });
  const revived = await until(() => f.currentSession(roles.lead), 'new leader turn');
  await f.call('control', { roomId, action: 'archive' });
  const archived = await f.waitRoom(roomId, value => value.room.status === 'archived', 'archive after turn interruption');
  assert.equal(archived.room.live.length, 0);
  assert(revived.calls.some(item => item.method === 'turn/interrupt'));
  assert(revived.thread.archived && native.thread.archived);
  await assert.rejects(f.call('post', { roomId, text: 'Archived rooms cannot run' }), { code: 'CONFLICT' });
});

test('restart reconciles existing turn history and does not launch or replay until the human resumes', { timeout: 40000 }, async t => {
  const f = await fixture(t); await f.activate();
  const { id: roomId } = await f.create('execution', [roles.lead, roles.a], { concurrency: 1 });
  const [, a] = (await f.settings(roomId)).members;
  const { goalId } = await f.call('addGoal', { roomId, title: 'Recover the real checkpoint' });
  await f.call('post', { roomId, goalId, text: 'Start a run with a queued follow-up' });
  const lead = await until(() => f.currentSession(roles.lead), 'leader');
  assert((await assign(lead, goalId, a)).value.success);
  await f.waitRoom(roomId, value => value.room.tasks[0]?.status === 'queued', 'queued before restart');
  // Persist the native turn but discard the original worker and its event epoch before it polls.
  const before = f.saved(roomId);
  assert(before.work[0].ref.turnId);
  await f.api.backends.disposePlugin(id);
  lead.finish('Recovered leader output');
  await f.restart();
  const paused = await f.waitRoom(roomId, value => value.room.status === 'paused' && value.messages.some(message => message.text === 'Recovered leader output'), 'history recovered after restart');
  assert.equal(paused.room.tasks[0].status, 'queued');
  assert.equal(f.currentSession(a), undefined);
  await f.call('control', { roomId, action: 'resume' });
  const resumed = await until(() => f.currentSession(a), 'member after explicit resume');
  resumed.finish('Only runs once');
  const next = await until(() => f.currentSession(roles.lead), 'leader resumes its own native session');
  assert.equal(next.thread.id, lead.thread.id);
  assert.equal(f.saved(roomId).members[0].native.sessionId, before.members[0].native.sessionId);
  assert.match(next.turn.input, /Only runs once/);
  assert.equal(next.thread.turns.length, 2);
  next.finish('Run reconciled');
  await f.waitRoom(roomId, value => value.room.status === 'completed', 'checkpoint run finishes');
});

test('a leader cannot start an unauthorized CLI or schedule more speakers at the final round', { timeout: 24000 }, async t => {
  const f = await fixture(t); await f.activate();
  const { id: roomId } = await f.create('discussion', [roles.lead, roles.x], { maxRounds: 2 });
  const [, x] = (await f.settings(roomId)).members;
  const schedule = { done: false, summary: '', speakers: [{ memberId: x.memberId, question: 'Give a fixture opinion' }] };
  f.app.samples.push(schedule, schedule);
  await f.call('post', { roomId, text: 'Only use approved engines' });
  await f.waitRoom(roomId, value => value.room.status === 'paused' && value.room.round === 1, 'host denies CLI without desktop approval');
  assert.equal(f.launched.length, 0);
  assert.equal(f.confirmations.length, 0, 'a model cannot open its own authorization dialog');
  await f.call('control', { roomId, action: 'resume' });
  await f.waitRoom(roomId, value => value.room.status === 'paused' && value.room.round === 2, 'final-round guard rejects extra speakers');
  await f.call('control', { roomId, action: 'resume' });
  const ended = await f.waitRoom(roomId, value => value.room.status === 'completed', 'guard ends automatic discussion');
  assert.match(ended.room.notice, /轮次上限/);
  assert.equal(f.app.sampleCalls.length, 2);
  assert.equal(f.launched.length, 0);
});
