import type { ForgeAPI, ForgeBackend8, ScopedToolContribution } from '../../sdk/index.js';

declare const api: ForgeAPI<8>, legacy: ForgeAPI<7>, backend: ForgeBackend8;
const host: 8 = api.hostApiVersion;
void host;
void api.llm.sample({prompt:'Discuss',system:'Editor'});
void api.llm.stream({messages:[{role:'user',name:'writer',content:'Check the plan'}]});
void api.llm.models().then(({models}) => models.map(model => model.reasoningEfforts));
void api.collaboration.agents().then(({agents}) => agents.map(agent => agent.available));
// @ts-expect-error User data and history are alternative inputs.
void api.llm.sample({prompt:'test',messages:[{role:'user',content:'test'}]});
// @ts-expect-error API 7 exposes no model directory.
void legacy.llm.models();
const tool: ScopedToolContribution = {name:'assign_task',method:'assignTask',description:'Assign task',inputSchema:{type:'object'}};
const roomId='room-a';
backend.handle(tool.method, (_args,{context}) => ({roomId:context.roomId ?? null}));
void backend.request('agentSessions.create',{roomId,cwd:'D:/Code',model:'fixture',effort:'ultra',serviceTier:'priority',tools:[tool.name]});
void backend.request('collaboration.room.authorize',{roomId,cwd:'D:/Code',agents:['claude']});
void backend.request('collaboration.room.run',{roomId,cwd:'D:/Code',memberId:'a',agent:'grok',task:'review docs'});
// @ts-expect-error A plugin cannot provide an approval answer.
void backend.request('agentSessions.reviewApproval',{roomId,sessionId:'s',approvalId:'a',accepted:true});
// @ts-expect-error A plugin cannot select a lower approval policy.
void backend.request('agentSessions.create',{roomId,cwd:'D:/Code',approvalPolicy:'never'});
