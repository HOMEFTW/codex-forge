import type { API5Extensions, ForgeStream, JsonObject, JsonValue, LlmChunk, LlmRequest, LlmResult, RequestOptions, StreamOptions } from './api5.js';

export type API8Permission = 'llm.models'|'agent-sessions.manage'|'collaboration.room'|'backend.data';
export type API8Capability = 'model-catalog'|'agent-catalog'|'agent-sessions'|'room-collaboration'|'backend-data';
export type ReasoningEffort = NonNullable<LlmRequest['effort']>;
export type ServiceTier = 'default'|'flex'|'priority'|'ultrafast';
export interface SampleMessage {role:'user'|'assistant'|'system';name?:string;content:string}
export type LlmRequest8 = {
  system?:string;provider?:string;model?:string;effort?:ReasoningEffort;timeoutMs?:number;outputSchema?:JsonObject;
} & ({prompt:string;messages?:never}|{prompt?:never;messages:SampleMessage[]});
export interface ForgeModel {
  model:string;id:string;displayName:string;reasoningEfforts:ReasoningEffort[];serviceTiers:ServiceTier[];
  source:{kind:'native'}|{kind:'api-key';id:string;name:string};
}
export interface ModelDirectory {models:ForgeModel[];cursor:string|null}
export type AgentKind = 'claude'|'grok'|'dsh';
export interface ExternalAgent {
  id:AgentKind;name:string;enabled:boolean;available:boolean;supportsResume:boolean;
  models:{id:string;name:string;reasoningEfforts:string[]}[];reasoningEfforts:string[];
  defaultModel:string|null;defaultReasoningEffort:string|null;
}
export interface AgentDirectory {agents:ExternalAgent[]}
export interface ScopedToolContribution {name:string;method:string;description:string;inputSchema:JsonObject & {type:'object'}}
export interface RoomSelector {roomId:string}
export interface SessionSelector extends RoomSelector {sessionId:string}
export interface AgentSessionCreate extends RoomSelector {
  cwd:string;model?:string;effort?:ReasoningEffort;serviceTier?:ServiceTier;roleInstructions?:string;tools?:string[];
}
export interface AgentSession extends Omit<AgentSessionCreate,'roleInstructions'|'tools'> {
  sessionId:string;threadId:string;archived:boolean;createdAt:number;tools:string[];
}
export interface AgentSessionHistory {session:AgentSession;activeTurnId:string|null;turns:JsonObject[];cursor:string|null}
export interface SessionEvents {epoch:string;cursor:number;reset:boolean;events:{sequence:number;method:string;params:JsonObject}[]}
export interface SessionApproval {
  id:string;method:'item/commandExecution/requestApproval'|'item/fileChange/requestApproval'|'item/permissions/requestApproval';params:JsonObject;createdAt:number;
}
export interface RoomAuthorization extends RoomSelector {cwd:string;agents:AgentKind[]}
export interface RoomRun extends RoomSelector {
  memberId:string;cwd:string;agent:AgentKind;task:string;model?:string;reasoningEffort?:string;resumeSessionId?:string;timeoutMs?:number;
}
export interface RoomJob {
  id:string;roomId:string;memberId:string;threadId:string;agent:AgentKind;name:string;cwd:string;model:string;reasoningEffort:string;
  status:'queued'|'running'|'awaiting_approval'|'completed'|'failed'|'cancelled'|'interrupted';
  createdAt:string;startedAt?:string;finishedAt?:string;sessionId:string;resumedFrom:string|null;direct:boolean;
  error:string;task:string;finalText:string;finalTruncated:boolean;truncated:boolean;sequence:number;outputChars:number;
  approval:{id:string;state:string;toolName:string;reason:string;approvedBy?:string|null}|null;
}
export interface RoomJobSelector extends RoomSelector {jobId:string}
export interface RoomEvents {job:RoomJob;events:{seq:number;type:string;text:string;at:string}[];nextSeq:number;hasMore:boolean}

export interface API8Calls {
  'llm.models':{args:{cursor?:string};result:ModelDirectory};
  'llm.sample':{args:LlmRequest8;result:LlmResult};
  'collaboration.agents':{args:{cwd?:string};result:AgentDirectory};
  'backend.dataDir':{args:Record<string,never>;result:string};
  'agentSessions.create':{args:AgentSessionCreate;result:AgentSession};
  'agentSessions.resume':{args:SessionSelector;result:AgentSession};
  'agentSessions.read':{args:SessionSelector & {cursor?:string;limit?:number};result:AgentSessionHistory};
  'agentSessions.send':{args:SessionSelector & {text:string};result:{turnId:string}};
  'agentSessions.steer':{args:SessionSelector & {turnId:string;text:string};result:{turnId:string}};
  'agentSessions.interrupt':{args:SessionSelector & {turnId:string};result:{turnId:string}};
  'agentSessions.events':{args:SessionSelector & {after?:number;epoch?:string;waitMs?:number};result:SessionEvents};
  'agentSessions.list':{args:RoomSelector & {includeArchived?:boolean};result:{sessions:AgentSession[]}};
  'agentSessions.archive':{args:RoomSelector & {sessionId?:string};result:{archived:string[]}};
  'agentSessions.approvals':{args:SessionSelector;result:{requests:SessionApproval[]}};
  'agentSessions.reviewApproval':{args:SessionSelector & {approvalId:string};result:{accepted:boolean}};
  'collaboration.room.authorize':{args:RoomAuthorization;result:{enabled:boolean;agents:AgentKind[];cwd:string}};
  'collaboration.room.run':{args:RoomRun;result:RoomJob};
  'collaboration.room.list':{args:RoomSelector & {memberId?:string};result:{jobs:Omit<RoomJob,'task'|'finalText'>[]}};
  'collaboration.room.read':{args:RoomJobSelector & {afterSeq?:number};result:RoomEvents};
  'collaboration.room.cancel':{args:RoomJobSelector;result:{cancellationRequested:boolean}};
  'collaboration.room.approvals':{args:RoomJobSelector;result:{requests:{id:string;state:string;createdAt:number;toolName:string;input:JsonValue}[]}};
}
export interface ForgeBackend8 {
  /** Available during activate() for a reviewed backend with backend-data. */
  readonly dataDir?:string;
  request<M extends keyof API8Calls>(method:M,args:API8Calls[M]['args'],options?:RequestOptions):Promise<API8Calls[M]['result']>;
  handle(name:string,fn:(args:JsonObject,context:{signal:AbortSignal;context:{threadId?:string|null;cwd?:string|null;roomId?:string;sessionId?:string;pluginId?:string;source?:string}})=>JsonValue|Promise<JsonValue>):()=>void;
}
export interface LlmAPI8 {
  providers:API5Extensions['llm']['providers'];
  models(args?:{cursor?:string},options?:RequestOptions):Promise<ModelDirectory>;
  sample(args:LlmRequest8,options?:RequestOptions):Promise<LlmResult>;
  stream(args:LlmRequest8,options?:StreamOptions):ForgeStream<LlmChunk>;
}
export type CollaborationAPI8 = API5Extensions['collaboration'] & {agents(args?:{cwd?:string},options?:RequestOptions):Promise<AgentDirectory>};
