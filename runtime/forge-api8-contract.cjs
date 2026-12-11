'use strict';

const permissions = ['llm.models', 'agent-sessions.manage', 'collaboration.room', 'backend.data'];
const capabilities = {
  'model-catalog': {version:1, permission:'llm.models'},
  'agent-catalog': {version:1, permission:'collaboration.read'},
  'agent-sessions': {version:1, permission:'agent-sessions.manage'},
  'room-collaboration': {version:1, permission:'collaboration.room'},
  'backend-data': {version:1, permission:'backend.data'},
};
const sessions = ['create','resume','read','send','steer','interrupt','events','list','archive','approvals','reviewApproval'];
const room = ['authorize','run','list','read','cancel','approvals'];
const methods = {
  'llm.models':'model-catalog', 'collaboration.agents':'agent-catalog', 'backend.dataDir':'backend-data',
  ...Object.fromEntries(sessions.map(name => ['agentSessions.' + name, 'agent-sessions'])),
  ...Object.fromEntries(room.map(name => ['collaboration.room.' + name, 'room-collaboration'])),
};
const backendOnly = new Set(Object.keys(methods).filter(name => !['llm.models','collaboration.agents'].includes(name)));
module.exports = { permissions, capabilities, methods, backendOnly };
