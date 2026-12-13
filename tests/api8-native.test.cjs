'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),http=require('node:http');
const {spawn,execFileSync}=require('node:child_process');
const {setTimeout:pause}=require('node:timers/promises');
const {ForgeNativeModels}=require('../runtime/forge-model-runtime.cjs');
const {ForgeAgentSessions}=require('../runtime/forge-agent-sessions.cjs');
const {ForgeAppServer}=require('../runtime/forge-app-server.cjs');

test('API 8 native chat and pooled sampling work with the pinned CLI and a loopback model', {skip:!process.env.FORGE_NATIVE_CODEX,timeout:45000},async t=>{
  const root=fs.mkdtempSync(path.resolve(__dirname,'../output/forge-api8-native-')),workspace=path.join(root,'work');fs.mkdirSync(workspace);
  const requests=[],toolCalls=[];let didTool=false,didPatch=false,didRead=false;
  const httpServer=http.createServer(async(req,res)=>{
    const parts=[];for await(const chunk of req)parts.push(chunk);
    if(!req.url.endsWith('/responses')){res.writeHead(404);res.end('{}');return;}
    const body=JSON.parse(Buffer.concat(parts));requests.push(body);
    const n=requests.length,id='msg-'+n;
    const input=JSON.stringify(body.input),tool=!didTool&&input.includes('Keep this persisted text'),patch=!didPatch&&input.includes('Request a file approval');
    if(tool)didTool=true;if(patch)didPatch=true;
    const read=!didRead&&input.includes('Read project fixture');
    if(read)didRead=true;
    const item=read?{type:'function_call',name:'project_read',call_id:'fixture-read',arguments:JSON.stringify({path:'demo.js',start:2,count:1})}:tool?{type:'function_call',name:'assign_task',namespace:'forge_room',call_id:'fixture-tool',arguments:'{}'}:patch?{type:'custom_tool_call',name:'apply_patch',call_id:'fixture-patch',input:'*** Begin Patch\n*** Add File: approval-fixture.txt\n+fixture content\n*** End Patch'}:{id,type:'message',role:'assistant',status:'completed',content:[{type:'output_text',text:'local response',annotations:[]}]};
    res.writeHead(200,{'content-type':'text/event-stream','cache-control':'no-cache'});
    function emit(type,data){res.write(`event: ${type}\ndata: ${JSON.stringify({type,...data})}\n\n`);}
    emit('response.created',{response:{id:'res-'+n,status:'in_progress'}});
    // Native Codex rejects the unavailable planning tool and executes the valid read.
    const output=read?[{type:'function_call',name:'update_plan',call_id:'fixture-plan',arguments:'{}'},item]:[item];
    if(!tool&&!patch&&!read){
      emit('response.output_item.added',{output_index:0,item:{...item,content:[],status:'in_progress'}});
      emit('response.output_text.delta',{item_id:id,output_index:0,content_index:0,delta:'local response'});
    }
    for(const [output_index,item] of output.entries())emit('response.output_item.done',{output_index,item});
    emit('response.completed',{response:{id:'res-'+n,object:'response',status:'completed',output,usage:{input_tokens:10,output_tokens:8,total_tokens:18}}});res.end();
  });
  await new Promise(resolve=>httpServer.listen(0,'127.0.0.1',resolve));
  fs.writeFileSync(path.join(root,'config.toml'),`model = "gpt-6.2-sol"\nmodel_provider = "fixture"\napproval_policy = "on-request"\nsandbox_mode = "read-only"\nweb_search = "disabled"\n[features]\nplugins=false\napps=false\nincremental_tools=false\nincremental_tools_legacy=false\n[model_providers.fixture]\nname = "Local fixture"\nbase_url = "http://127.0.0.1:${httpServer.address().port}/v1"\nwire_api = "responses"\nrequires_openai_auth = false\n`);
  const env={...process.env,CODEX_HOME:root,CODEX_FORGE_MODEL_CATALOG:'',CODEX_FORGE_FAST:'0',OTEL_SDK_DISABLED:'true'};
  for(const key of Object.keys(env))if(/API_KEY|AUTH_TOKEN|BASE_URL|_PROXY$/i.test(key))delete env[key];
  const executable=process.env.FORGE_NATIVE_CODEX,spawned=[];
  const models=new ForgeNativeModels({executable,env,spawnImpl:(...args)=>{const child=spawn(...args);spawned.push(child);return child;}});
  let sessions;
  t.after(async()=>{
    await sessions?.dispose();await models.dispose();
    httpServer.closeAllConnections();await new Promise(resolve=>httpServer.close(resolve));
    try{fs.rmSync(root,{recursive:true,force:true,maxRetries:5,retryDelay:100});}
    catch(error){
      if(process.platform!=='win32'||error.code!=='EPERM')throw error;
      execFileSync('powershell.exe',['-NoLogo','-NoProfile','-NonInteractive','-Command',
        '$target = [IO.Path]::GetFullPath($env:FORGE_NATIVE_TEST_ROOT); $parent = [IO.Path]::GetFullPath($env:FORGE_NATIVE_TEST_PARENT); if ((Split-Path $target -Parent) -ne $parent -or (Split-Path $target -Leaf) -notlike "forge-api8-native-*") { throw "Unexpected fixture path" }; Remove-Item -LiteralPath $target -Recurse -Force -ErrorAction Stop'],
        {windowsHide:true,env:{...process.env,FORGE_NATIVE_TEST_ROOT:root,FORGE_NATIVE_TEST_PARENT:path.resolve(__dirname,'../output')}});
    }
  });
  for(const word of ['first','second']){
    const sampled=await models.sample({system:'Fixture Editor',timeoutMs:15000,messages:[{role:'system',content:'History rule '+word},{role:'assistant',name:'peer',content:'Previous '+word},{role:'user',content:'Discuss '+word}]},{model:'gpt-6.2-sol',provider:'fixture'},{api8:true});
    assert.equal(sampled.text,'local response');
  }
  assert.equal(spawned.length,1);
  fs.writeFileSync(path.join(workspace,'demo.js'),'first line\nconst fixtureMarker = 27;\nlast line');
  const project={root:workspace,env:await new ForgeAgentSessions({root,executable,env}).sessionEnvironment(),check(){}};
  const result=await models.sample({messages:[{role:'user',content:'Read project fixture'}],timeoutMs:15000},{model:'gpt-6.2-sol',provider:'fixture'},{api8:true,project});
  assert.equal(result.text,'local response');
  const projectCalls=requests.filter(r=>JSON.stringify(r.input).includes('Read project fixture'));
  assert(projectCalls[0].tools.some(t=>t.name==='project_read'),JSON.stringify(projectCalls[0].tools.map(t=>t.name||t.type)));
  assert(projectCalls[0].tools.some(t=>t.type.startsWith('web_search')&&t.external_web_access!==false),JSON.stringify(projectCalls[0].tools.map(t=>t.name||t.type)));
  assert(!projectCalls[0].tools.some(t=>/shell|apply_patch|exec_command/.test(t.name||t.type)),JSON.stringify(projectCalls[0].tools.map(t=>t.name||t.type)));
  assert(projectCalls.some(r=>r.input.some(i=>i.type==='function_call_output'&&JSON.stringify(i).includes('fixtureMarker'))));
  assert(projectCalls.some(r=>r.input.some(i=>i.type==='function_call_output'&&i.call_id==='fixture-plan')));
  assert.equal(fs.readFileSync(path.join(workspace,'demo.js'),'utf8'),'first line\nconst fixtureMarker = 27;\nlast line');
  for (const model of ['gpt-6.3-astra','forge-source/1234567890abcdef12345678/Z2VtaW5pLTQtbmVvbg']) {
    const direct=new ForgeNativeModels({executable,env,sourceFactory:call=>({call,close(){}})});
    try {
      await direct.sample({prompt:'Project alias fixture',timeoutMs:15000,outputSchema:{type:'object',additionalProperties:false,properties:{summary:{type:'string'}},required:['summary']}},{model,provider:'fixture'},{api8:true,project});
      const names=requests.at(-1).tools?.map(t=>t.name||t.type)||[];
      assert(names.includes('project_read')&&names.some(n=>n.startsWith('web_search'))&&!names.some(n=>/shell|apply_patch|exec_command/.test(n)),model+' '+names.join(','));
    }finally{await direct.dispose();}
  }
  assert(requests[0].input.some(item=>item.role==='assistant'&&JSON.stringify(item).includes('Previous first')));
  assert(requests[0].input.some(item=>['system','developer'].includes(item.role)&&JSON.stringify(item).includes('History rule first')),JSON.stringify(requests[0].input.map(item=>[item.role,JSON.stringify(item).includes('History rule first'),JSON.stringify(item).includes('Fixture Editor')])));
  assert(!JSON.stringify(requests[1].input).includes('Previous first'));
  assert(!requests[0].tools?.length);
  const check=()=>{},principal={id:'forge.agent-room',check,manifest:{contributes:{scopedTools:[{name:'assign_task',method:'assignTask',description:'Assign a fixture task',inputSchema:{type:'object',properties:{},additionalProperties:false}}]}}};
  let stderr='';
  const create=()=>new ForgeAgentSessions({root,executable,env,callTool:async(record,method,args)=>{toolCalls.push({id:record.sessionId,method,args});return {status:'host-tool-fixture'};},serverFactory:opts=>{
    const server=new ForgeAppServer(opts);server.child.stderr.on('data',chunk=>{stderr=(stderr+chunk).slice(-3000);});return server;
  }});
  sessions=create();
  const leader=await sessions.dispatch('create',{roomId:'fixture',cwd:workspace,model:'gpt-6.2-sol',effort:'low',roleInstructions:'Lead fixture',tools:['assign_task']},principal,{check});
  const selector={roomId:'fixture',sessionId:leader.sessionId};
  const send=text=>sessions.dispatch('send',{...selector,text},principal,{check});
  const completed=async turnId=>{
    let after=0;
    for(let i=0;i<150;i++){
      const {events,cursor}=await sessions.dispatch('events',{...selector,after},principal,{check});after=cursor;
      if(events.some(event=>event.method==='turn/completed'&&event.params.turn.id===turnId))return;
      await pause(50);
    }
    assert.fail('local native turn did not complete');
  };
  const run=async text=>completed((await send(text)).turnId);
  await run('Keep this persisted text');
  const runRequest=text=>requests.find(body=>JSON.stringify(body.input).includes(text));
  const wire=await sessions.live.get(leader.sessionId).server.call('thread/read',{threadId:leader.threadId,includeTurns:false});
  const storesTools=wire.thread.path&&fs.readFileSync(wire.thread.path,'utf8').includes('assign_task');
  assert(JSON.stringify(runRequest('Keep this persisted text')?.tools||[]).includes('assign_task'),JSON.stringify({storesTools,stderr,requests:requests.map(body=>({toolChoice:body.tool_choice,model:body.model,toolNames:body.tools?.map(tool=>tool.name||tool.type)}))}));
  assert.deepEqual(toolCalls,[{id:leader.sessionId,method:'assignTask',args:{}}]);
  assert(requests.some(body=>body.input.some(item=>item.type==='function_call_output'&&JSON.stringify(item).includes('host-tool-fixture'))),JSON.stringify(requests.flatMap(body=>body.input.filter(item=>/call_output/.test(item.type)))));
  await sessions.dispose();sessions=create();
  assert.equal((await sessions.dispatch('resume',selector,principal,{check})).threadId,leader.threadId);
  await run('Read after reconnect');
  assert(JSON.stringify(runRequest('Read after reconnect')?.tools||[]).includes('assign_task'));
  assert(JSON.stringify(runRequest('Read after reconnect').input).includes('Keep this persisted text'));
  const history=await sessions.dispatch('read',selector,principal,{check});assert(history.turns.length>=2);
  assert.deepEqual(sessions.filterList({data:[{id:leader.threadId},{id:'other'}]}).data,[{id:'other'}]);
  const {turnId}=await send('Request a file approval');
  let fileApproval;
  for(let i=0;i<150&&!fileApproval;i++){
    const {requests}=await sessions.dispatch('approvals',selector,principal,{check});
    fileApproval=requests.find(request=>request.method==='item/fileChange/requestApproval');
    if(!fileApproval)await pause(50);
  }
  assert(fileApproval,'the pinned app-server requested a file approval');
  const file=path.join(workspace,'approval-fixture.txt'),review=sessions.webApproval(principal.id,selector.roomId,fileApproval.id);
  assert(!fs.existsSync(file),'the native patch is held until approval');
  assert.deepEqual(review.approval.changes,[{path:file,kind:{type:'add'},diff:'fixture content\n'}]);
  assert.deepEqual(sessions.respondWebApproval(review,'accept'),{accepted:true});
  await completed(turnId);assert.equal(fs.readFileSync(file,'utf8'),'fixture content\n');
  const recovered=await sessions.dispatch('read',{...selector,turnId,limit:3},principal,{check});
  assert.equal(recovered.turns.length,1);
  assert.equal(recovered.turns[0].id,turnId);
  assert.equal(recovered.turns[0].items.at(-1).text,'local response');
  assert.deepEqual(await sessions.dispatch('archive',selector,principal,{check}),{archived:[leader.sessionId]});
  assert((await sessions.dispatch('read',selector,principal,{check})).turns.length>=2,'archived native history remains readable');
});
