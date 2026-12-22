// Generate the bounded API 6 surface from `codex app-server generate-json-schema --experimental`.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
const source = process.argv[2];
if (!source) throw Error('Usage: node scripts/generate-remote-chat-protocol.mjs <protocol-directory>');
const definitions = {
  'model/list': ['ModelListParams', 'cursor limit includeHidden'],
  'project/list': ['ProjectListParams', 'cursor limit sortDirection sortKey'],
  'project/create': ['ProjectCreateParams', 'idempotencyKey name roots'],
  'project/delete': ['ProjectDeleteParams', 'projectId'],
  'thread/metadata/update': ['ThreadMetadataUpdateParams', 'threadId projectId'],
  'thread/list': ['ThreadListParams', 'cursor limit archived cwd projectId searchTerm sortDirection sortKey modelProviders sourceKinds currentAccountOnly ancestorThreadId parentThreadId'],
  'thread/read': ['ThreadReadParams', 'threadId includeTurns'],
  'thread/turns/list': ['ThreadTurnsListParams', 'threadId cursor limit sortDirection itemsView'],
  'thread/items/list': ['ThreadItemsListParams', 'threadId turnId cursor limit sortDirection deferOutput'],
  'thread/items/read': ['ThreadItemsReadParams', 'threadId turnId itemIds'],
  'thread/start': ['ThreadStartParams', 'model modelProvider cwd projectId serviceTier'],
  'thread/readState/update': ['ThreadReadStateUpdateParams', 'threadId expectedRevision operation'],
  'thread/settings/update': ['ThreadSettingsUpdateParams', 'threadId approvalsReviewer'],
  'thread/resume': ['ThreadResumeParams', 'threadId excludeTurns initialTurnsPage'],
  'thread/fork': ['ThreadForkParams', 'threadId beforeTurnId lastTurnId excludeTurns'],
  'thread/compact/start': ['ThreadCompactStartParams', 'threadId'],
  'thread/goal/set': ['ThreadGoalSetParams', 'threadId objective origin'],
  'review/start': ['ReviewStartParams', 'threadId target'],
  'skills/list': ['SkillsListParams', 'cwds'],
  'mcpServerStatus/list': ['ListMcpServerStatusParams', 'threadId cursor limit detail'],
  'account/rateLimits/read': ['NullableGetAccountRateLimitsParams', 'threadId excludeResetCreditDetails'],
  'thread/name/set': ['ThreadSetNameParams', 'threadId name'],
  'thread/archive': ['ThreadArchiveParams', 'threadId'],
  'thread/unarchive': ['ThreadUnarchiveParams', 'threadId'],
  'turn/start': ['TurnStartParams', 'threadId input model effort serviceTier serviceTierForTurn collaborationMode clientUserMessageId'],
  'turn/steer': ['TurnSteerParams', 'threadId expectedTurnId input clientUserMessageId'],
  'turn/interrupt': ['TurnInterruptParams', 'threadId turnId'],
};
const approvals = {
  'item/commandExecution/requestApproval': 'CommandExecutionRequestApprovalResponse',
  'item/fileChange/requestApproval': 'FileChangeRequestApprovalResponse',
  'item/permissions/requestApproval': 'PermissionsRequestApprovalResponse',
  'item/tool/requestUserInput': 'ToolRequestUserInputResponse',
  'mcpServer/elicitation/request': 'McpServerElicitationRequestResponse',
};
function load(name, fields, folder = 'v2') {
  const raw = JSON.parse(fs.readFileSync(path.join(source, folder, name + '.json'), 'utf8'));
  const document = name === 'NullableGetAccountRateLimitsParams' ? raw.definitions.GetAccountRateLimitsParams : raw;
  const picked = {};
  function clean(value) {
    if (Array.isArray(value)) return value.map(clean);
    if (!value || typeof value !== 'object') return value;
    const result = Object.fromEntries(Object.entries(value).filter(([key]) => !['description', 'title', '$schema', 'definitions', 'default', 'format'].includes(key)).map(([key, item]) => [key, clean(item)]));
    if (result.$ref) {
      const key = result.$ref.slice('#/definitions/'.length);
      if (!Object.hasOwn(picked, key)) { picked[key] = {}; picked[key] = clean(document.definitions[key]); }
    }
    return result;
  }
  const selected = fields ? {...document, properties: Object.fromEntries(fields.split(' ').map(key => {
    if (!document.properties[key]) throw Error(name + ' missing ' + key);
    return [key, document.properties[key]];
  }))} : document;
  // The web bridge exposes only an explicit switch of approval reviewer.
  if (name === 'ThreadSettingsUpdateParams') {
    const choices = ['user', 'auto_review'];
    if (!choices.every(value => document.definitions.ApprovalsReviewer.enum.includes(value))) throw Error('Reviewers changed');
    selected.properties.approvalsReviewer = {type:'string', enum:choices};
    selected.required = ['threadId','approvalsReviewer'];
  }
  const schema = clean(selected); schema.additionalProperties = false;
  return {schema, definitions: picked};
}
const result = {source: 'Codex 26.1215.8310.0 app-server JSON schema', requests: Object.fromEntries(Object.entries(definitions).map(([method, [name, fields]]) => [method, load(name, fields)])), responses: Object.fromEntries(Object.entries(approvals).map(([method, name]) => [method, load(name, null, '')]))};
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
fs.writeFileSync(path.join(root, 'runtime/remote-chat-protocol.json'), JSON.stringify(result, null, 2) + '\n');
