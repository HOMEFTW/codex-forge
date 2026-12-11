import type {ForgeRemoteWebBackend,ForgeWebPublisher,WebContribution} from '../../sdk/index.js';
declare const backend:ForgeRemoteWebBackend;
backend.request('remoteChat.prediction',{action:'context',clientId:'browser',threadId:'A'});
backend.request('remoteChat.prediction',{action:'ready',clientId:'browser',threadId:'A',ticket:'host-token',generation:1,expectedText:''});
// @ts-expect-error predictions cannot choose models or prompts
backend.request('remoteChat.prediction',{action:'context',clientId:'browser',threadId:'A',model:'arbitrary'});
backend.request('remoteChat.plugins',{action:'list',clientId:'x'});
backend.request('remoteChat.screenshot',{userConfirmed:true}).then(image=>{const mime:'image/jpeg'=image.mime;void mime;});
// @ts-expect-error a screenshot needs explicit per-request confirmation
backend.request('remoteChat.screenshot',{userConfirmed:false});
// @ts-expect-error callers cannot select an arbitrary display or path
backend.request('remoteChat.screenshot',{userConfirmed:true,displayId:'other'});
backend.request('remoteChat.plugins',{action:'open',clientId:'x',pluginId:'test.web',panelId:'main',threadId:null});
backend.request('remoteChat.plugins',{action:'room.open',clientId:'x'});
backend.request('remoteChat.plugins',{action:'room.call',clientId:'x',handle:'room-view',method:'read',args:{roomId:'room'}});
// @ts-expect-error native room calls are limited to read and room operations, not decisions
backend.request('remoteChat.plugins',{action:'room.call',clientId:'x',handle:'room-view',method:'reviewApproval',args:{roomId:'room'}});
const target={clientId:'x',handle:'host-view',roomId:'room',approvalId:'pending'};
backend.request('remoteChat.plugins',{...target,action:'approval.read'});
backend.request('remoteChat.plugins',{...target,action:'approval.respond',ticket:'host-ticket',decision:'accept',userConfirmed:true});
// @ts-expect-error room approvals cannot persist for the session
backend.request('remoteChat.plugins',{...target,action:'approval.respond',ticket:'host-ticket',decision:'acceptForSession',userConfirmed:true});
// @ts-expect-error opaque handle required
backend.request('remoteChat.plugins',{action:'resource',clientId:'x',path:'secrets'});
const web:WebContribution={panels:['main'],methods:['echo']};
declare const publisher:ForgeWebPublisher;
publisher.request('web.publish',{name:'plugin.test.web.updated',value:{ok:true}});
