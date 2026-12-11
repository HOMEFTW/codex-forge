import type {JsonObject, JsonValue, RequestOptions} from './api5.js';
import type {RemoteChatCalls, RemoteChatBootstrap} from './api6.js';
/** Optional display metadata on remoteChat.request model/list entries (Forge 0.9.1+).
 * Send the entry's unchanged model alias when selecting; this model is display-only. */
export interface RemoteModelSource {id:string;name:string;model:string}
export interface RemotePromptPredictionCapability {version:1;state:'ready'|'disabled'|'paused'|'unavailable';reason:string|null;maxChars:number|null;timeoutMs:number|null}
export interface RemotePromptPredictionState {
  clientId:string;threadId:string|null;generation:number;phase:'idle'|'offer'|'pending'|'suggestion'|'accepted'|'error';
  ticket:string|null;sourceTurnId:string|null;text:string|null;error:{code:string;message:string}|null;
}
export type RemotePromptPredictionArgs =
  | {action:'context';clientId:string;threadId:string|null}
  | {action:'status'|'close';clientId:string}
  | {action:'ready'|'accept';clientId:string;threadId:string;ticket:string;generation:number;expectedText:string}
  | {action:'dismiss';clientId:string;threadId:string;ticket:string;generation:number};
export type RemotePromptPredictionResult = RemotePromptPredictionState | {closed:true} |
  {clientId:string;threadId:string;sourceTurnId:string;ticket:string;generation:number;text:string;expectedText:string};
export interface WebPluginPanel {id:string;title:string;bridge:'fastCanvas'|'sdk';limitations:string[]}
export interface WebPluginDescriptor {id:string;name:string;version:string;enabled:boolean;reviewed:boolean;sidebar:boolean;reasons:string[];panels:WebPluginPanel[];methods:string[]}
export interface WebPanelResource {name:'index.html';size:number;sha256:string;mime:'text/html'}
export interface WebPanelSession {handle:string;pluginId:string;panelId:string;threadId:string|null;bridge:'fastCanvas'|'sdk';context:{threadId:string|null;generation:0;apiVersion:7|8;hostApiVersion:7|8};resource:WebPanelResource;methods:string[];limitations:string[];cancellable?:true;events?:string[];roomApprovals?:1;nativeRoom?:true}
export type WebRoomApprovalDecision = 'accept'|'decline';
export interface WebRoomApprovalReview {
  ticket:string;roomName:string;memberName:string|null;
  approval:{id:string;method:string;params:JsonObject;createdAt:number;cwd:string;decisions:WebRoomApprovalDecision[];changes?:JsonObject[];reason:string|null};
}
export type WebPluginArgs = {clientId:string}&(
  {action:'list'} | {action:'open';pluginId:string;panelId:string;threadId:string|null} |
  {action:'resource';handle:string;offset?:number} | {action:'call';handle:string;method:string;args:JsonObject;requestId?:number} | {action:'close';handle?:string} |
  {action:'room.open'} | {action:'room.call';handle:string;method:'rooms'|'catalog'|'configure'|'read'|'events'|'post'|'control'|'addGoal'|'rpc.cancel';args:JsonObject;requestId?:number} |
  {action:'approval.read';handle:string;roomId:string;approvalId:string} |
  {action:'approval.respond';handle:string;roomId:string;approvalId:string;ticket:string;decision:WebRoomApprovalDecision;userConfirmed:true});
export type WebPluginResult = {version:1;plugins:WebPluginDescriptor[]} | WebPanelSession | (WebPanelResource & {offset:number;nextOffset:number;data:string}) | WebRoomApprovalReview | JsonValue;
export interface DesktopScreenshotCapability {version:1;state:'ready'|'unavailable';reason:string|null}
export interface DesktopScreenshot {mime:'image/jpeg';data:string;width:number;height:number;capturedAt:string;displayName:string}
export interface RemoteWebBootstrap extends Omit<RemoteChatBootstrap,'apiVersion'> {apiVersion:7;webPlugins:{version:1;state:'ready'|'unavailable'};promptPrediction:RemotePromptPredictionCapability;desktopScreenshot:DesktopScreenshotCapability}
export interface RemoteWebCalls extends Omit<RemoteChatCalls,'remoteChat.bootstrap'> {
  'remoteChat.bootstrap':{args:Record<string,never>;result:RemoteWebBootstrap};
  'remoteChat.prediction':{args:RemotePromptPredictionArgs;result:RemotePromptPredictionResult};
  'remoteChat.plugins':{args:WebPluginArgs;result:WebPluginResult};
  'remoteChat.screenshot':{args:{userConfirmed:true};result:DesktopScreenshot};
}
/** Only the reviewed builtin forge.web-chat global backend receives this bridge. */
export interface ForgeRemoteWebBackend {
  request<M extends keyof RemoteWebCalls>(method:M,args:RemoteWebCalls[M]['args'],options?:RequestOptions):Promise<RemoteWebCalls[M]['result']>;
}
/** Opt-in target backend; names must also be declared in contributes.web.events. */
export interface ForgeWebPublisher {request(method:'web.publish',args:{name:string;value?:JsonValue},options?:RequestOptions):Promise<{accepted:true;name:string}>}
export interface WebContribution {panels:string[];methods?:string[];events?:string[]}
