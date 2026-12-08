'use strict';
const {test} = require('node:test'), assert = require('node:assert/strict');
const {PNG} = require('pngjs'), jpeg = require('jpeg-js');
const {mcpResult} = require('../runtime/forge-mcp-results.cjs');
const fs = require('node:fs'), path = require('node:path'), os = require('node:os'), {spawn} = require('node:child_process'), readline = require('node:readline'), {once} = require('node:events');
const report = {type:'object', properties:{ok:{type:'boolean'}}, required:['ok'], additionalProperties:false};
const png = () => PNG.sync.write({width:1,height:1,data:Buffer.from([20,90,160,255])});
const image = (buffer = png(), mimeType = 'image/png') => ({type:'image',mimeType,data:buffer.toString('base64')});
test('MCP report stays structured and gains a JSON text companion alongside genuine PNG/JPEG blocks', () => {
  for (const block of [image(), image(jpeg.encode({width:1,height:1,data:Buffer.from([20,90,160,255])},85).data,'image/jpeg')]) {
    const result=mcpResult({structuredContent:{ok:true},content:[{type:'text',text:'report'},block]},report);
    assert.deepEqual(result.structuredContent,{ok:true}); assert.deepEqual(result.content[1],block);
    assert.equal(result.content.at(-1).text,JSON.stringify({ok:true}));
  }
});
test('MCP report schemas apply to structuredContent and errors may carry text without a success report', () => {
  assert.throws(()=>mcpResult({structuredContent:{ok:'yes'}},report),/schema/);
  assert.throws(()=>mcpResult({content:[{type:'text',text:'missing report'}]},report));
  assert.deepEqual(mcpResult({isError:true,content:[{type:'text',text:'failed'}]},report),{isError:true,content:[{type:'text',text:'failed'}]});
});
test('MCP result rejects unsupported content, spoofed MIME, invalid base64 and corrupt encoded images', () => {
  const broken=png(); broken[broken.length-5]^=1;
  for (const block of [{type:'resource',resource:{uri:'file:///private'}},{type:'image',mimeType:'image/png',path:'private.png'},image(png(),'image/jpeg'),image(Buffer.from('not a PNG')),image(broken),{...image(),data:' '+image().data},{...image(),mimeType:'image/gif'},image(Buffer.from([255,216,255,217]),'image/jpeg')]) {
    assert.throws(()=>mcpResult({structuredContent:{ok:true},content:[block]},report));
  }
});
test('MCP image and complete result bounds include encoded bytes and the report text companion', () => {
  for (const content of [[image(),image()],[image(Buffer.alloc(256*1024+1))]]) assert.throws(()=>mcpResult({structuredContent:{ok:true},content},report));
  const wide=PNG.sync.write({width:1025,height:1,data:Buffer.alloc(1025*4)});
  assert.throws(()=>mcpResult({structuredContent:{ok:true},content:[image(wide)]},report),/1024/);
  const large={text:'x'.repeat(220*1024)};
  assert.throws(()=>mcpResult({structuredContent:large},{type:'object'}),{code:'OUTPUT_LIMIT'});
});
async function host(t, {capability = true, manifestFormat = 'mcp', runtimeFormat = manifestFormat} = {}) {
  const {ForgeRegistry} = require('../runtime/forge-registry.cjs'), {ForgeBackendManager} = require('../runtime/forge-backends.cjs'), {ForgePluginBroker} = require('../runtime/forge-api5-broker.cjs');
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-mcp-result-')), source=path.join(root,'source'); fs.mkdirSync(source);
  const definition={name:'test.result.preview',description:'fixture preview',inputSchema:{type:'object'},outputSchema:report,resultFormat:manifestFormat};
  const manifest={schemaVersion:1,apiVersion:7,id:'test.result',name:'Result fixture',version:'1.0.0',compatibility:{forge:['>=0.9.4 <0.10.0']},permissions:['backend.node','tools.register'],backend:{entry:'backend.cjs',methods:[]},contributes:{tools:[definition]}};
  if(capability)manifest.capabilities=[{name:'mcp-tool-results',version:1}];
  fs.writeFileSync(path.join(source,'plugin.json'),JSON.stringify(manifest));
  fs.writeFileSync(path.join(source,'backend.cjs'),`exports.activate=async forge=>{await forge.tools.register(${JSON.stringify({...definition,resultFormat:runtimeFormat})},(args,context)=>({structuredContent:{ok:true},content:[${JSON.stringify(image())}]}));};`);
  const registry=new ForgeRegistry({root:path.join(root,'forge'),bundledRoot:path.join(root,'empty'),versions:{forge:'0.9.4',codex:'26.1123.13983.0',apiVersion:7}}),manager=new ForgeBackendManager({registry});
  const broker=new ForgePluginBroker({root:registry.root,tools:()=>manager.tools(),callTool:(...args)=>manager.callTool(...args),contextFor:context=>context});
  t.after(async()=>{await broker.dispose();await manager.dispose();fs.rmSync(root,{recursive:true,force:true});});
  return {root,source,registry,manager,broker,manifest,definition,enable:async()=>{registry.install(source);registry.setEnabled(manifest.id,true);await manager.sync();await broker.start();}};
}
test('MCP result mode needs an explicit mandatory capability and matching runtime registration',async t=>{
  const f=await host(t,{capability:false});assert.throws(()=>f.registry.install(f.source),/mcp-tool-results/);
  const mismatch=await host(t,{runtimeFormat:'json'});await mismatch.enable();assert.deepEqual(mismatch.manager.tools(),[]);
});
test('real worker and stdio preserve MCP image/report, old protocol text and revoke disabled tools',async t=>{
  const f=await host(t);await f.enable();
  const {ThreadContexts}=require('../runtime/context.cjs'),contexts=new ThreadContexts(path.join(f.root,'canvas'));
  const message={type:'mcp-request',hostId:'local',request:{id:'bound',method:'thread/start',params:{cwd:f.root}}};contexts.prepare(message);contexts.response({type:'mcp-response',message:{id:'bound',result:{thread:{id:'native-result-thread',cwd:f.root}}}});
  const child=spawn(process.execPath,[path.resolve(__dirname,'../runtime/mcp.cjs')],{windowsHide:true,env:{...process.env,CODEX_HOME:path.join(f.root,'codex'),CODEX_FAST_CANVAS_DIR:path.join(f.root,'canvas'),CODEX_FORGE_HOME:f.registry.root,CODEX_FAST_CONTEXT_TOKEN:message.request.params.config['mcp_servers.fast_canvas.env.CODEX_FAST_CONTEXT_TOKEN']},stdio:['pipe','pipe','pipe']});
  let seq=0,stderr='';const waiting=new Map();child.stderr.on('data',b=>{stderr+=b;});
  readline.createInterface({input:child.stdout}).on('line',line=>{const value=JSON.parse(line);waiting.get(value.id)?.(value);waiting.delete(value.id);});
  const call=(method,params)=>new Promise((resolve,reject)=>{const id=++seq,timer=setTimeout(()=>reject(Error('MCP timeout '+stderr)),10000);waiting.set(id,value=>{clearTimeout(timer);resolve(value.result);});child.stdin.write(JSON.stringify({jsonrpc:'2.0',id,method,params})+'\n');});
  t.after(async()=>{if(child.exitCode===null){const closed=once(child,'close');child.stdin.end();await closed;}});
  await call('initialize',{protocolVersion:'2025-06-18'});const tool=(await call('tools/list')).tools.find(t=>t.name.startsWith('forge_test_result'));
  assert.deepEqual(tool.outputSchema,report);const result=await call('tools/call',{name:tool.name,arguments:{}});
  assert.deepEqual(result.structuredContent,{ok:true});assert.equal(result.content[0].type,'image');assert.deepEqual(JSON.parse(result.content[1].text),{ok:true});
  await call('initialize',{protocolVersion:'2025-03-26'});assert.equal((await call('tools/list')).tools.find(t=>t.name===tool.name).outputSchema,undefined);
  const legacy=await call('tools/call',{name:tool.name,arguments:{}});assert.equal(legacy.structuredContent,undefined);assert.equal(legacy.content[0].type,'image');
  f.registry.setEnabled('test.result',false);await f.manager.sync();assert.equal((await call('tools/call',{name:tool.name,arguments:{}})).isError,true);
});
