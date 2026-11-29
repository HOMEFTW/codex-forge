'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os'),http=require('node:http'),crypto=require('node:crypto');
const {ForgeRegistry}=require('../runtime/forge-registry.cjs');
const {ForgeBackendManager}=require('../runtime/forge-backends.cjs');
const config=require('../forge.config.json');

test('real web-chat worker transfers chunks, cleans unfinished uploads and preserves completed files across reload',{timeout:20000},async t=>{
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-web-transfers-')),id='forge.web-chat';
  const bundledRoot=path.join(root,'bundled'),pluginRoot=path.join(bundledRoot,id),connectionFile=path.join(root,'connection.json');
  fs.cpSync(path.join(__dirname,'../plugins',id),pluginRoot,{recursive:true});
  fs.writeFileSync(path.join(pluginRoot,'isolated-entry.cjs'),
    "exports.activate=forge=>{const connector=require('./backend.cjs').createConnector(forge,{allowLocal:true,connectionFile:"+JSON.stringify(connectionFile)+"});"+
    "for(const name of ['status','configure','reconnect','disconnect'])forge.handle(name,args=>connector[name](args));forge.onDispose(()=>connector.stop());void connector.start();};");
  const manifestFile=path.join(pluginRoot,'plugin.json'),manifest=JSON.parse(fs.readFileSync(manifestFile,'utf8'));
  manifest.backend.entry='isolated-entry.cjs';fs.writeFileSync(manifestFile,JSON.stringify(manifest));
  const server=http.createServer(),sockets=new Set(),pending=new Map();let connected,current,manager;
  const nextConnection=()=>new Promise(resolve=>{connected=resolve;});
  // Minimal uncompressed RFC 6455 loopback peer, so this host test does not
  // depend on the web repository or a second connector running in-process.
  server.on('upgrade',(req,socket)=>{
    assert.equal(req.url,'/ws/device');assert.equal(req.headers.authorization,'Bearer isolated-transfer-token-000000000000');
    const accept=crypto.createHash('sha1').update(req.headers['sec-websocket-key']+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: '+accept+'\r\n\r\n');
    sockets.add(socket);socket.on('error',()=>{});socket.on('close',()=>sockets.delete(socket));let buffered=Buffer.alloc(0);
    socket.on('data',bytes=>{
      buffered=Buffer.concat([buffered,bytes]);
      while(buffered.length>=2){
        const opcode=buffered[0]&15,masked=!!(buffered[1]&128);let length=buffered[1]&127,at=2;
        if(length===126){if(buffered.length<4)return;length=buffered.readUInt16BE(2);at=4;}
        else if(length===127){if(buffered.length<10)return;length=Number(buffered.readBigUInt64BE(2));at=10;}
        assert(masked);if(buffered.length<at+4+length)return;
        const mask=buffered.subarray(at,at+4),body=Buffer.from(buffered.subarray(at+4,at+4+length));
        for(let i=0;i<body.length;i++)body[i]^=mask[i%4];buffered=buffered.subarray(at+4+length);
        if(opcode===8){socket.end(Buffer.from([0x88,0]));continue;}
        assert.equal(opcode,1);const message=JSON.parse(body),call=pending.get(message.id);
        if(call){pending.delete(message.id);clearTimeout(call.timer);message.error?call.reject(Error(message.error.message)):call.resolve(message.result);}
      }
    });
    current=socket;connected(socket);
  });
  t.after(async()=>{for(const call of pending.values())clearTimeout(call.timer);await manager?.dispose();for(const socket of sockets)socket.destroy();await new Promise(resolve=>server.close(resolve));fs.rmSync(root,{recursive:true,force:true});});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  const call=(method,params={})=>new Promise((resolve,reject)=>{
    const requestId=crypto.randomUUID(),body=Buffer.from(JSON.stringify({type:'call',id:requestId,requestId,method,params}));
    let header;if(body.length<126)header=Buffer.from([0x81,body.length]);
    else if(body.length<=65535){header=Buffer.alloc(4);header[0]=0x81;header[1]=126;header.writeUInt16BE(body.length,2);}
    else{header=Buffer.alloc(10);header[0]=0x81;header[1]=127;header.writeBigUInt64BE(BigInt(body.length),2);}
    const timer=setTimeout(()=>{pending.delete(requestId);reject(Error('Timed out: '+method));},3000);
    pending.set(requestId,{resolve,reject,timer});current.write(Buffer.concat([header,body]));
  });
  const registry=new ForgeRegistry({root:path.join(root,'data'),bundledRoot,versions:{forge:config.version,apiVersion:config.apiVersion,codex:config.codexVersion}}),requests=[];
  manager=new ForgeBackendManager({registry,nodePath:process.execPath,request:async(_id,method,args,context,{signal})=>{
    requests.push(method);assert.equal(context.source,'backend');assert.equal(context.threadId,null);
    if(method==='remoteChat.bootstrap')return {connected:true,cursor:0,connectionEpoch:'isolated-transfer'};
    assert.equal(method,'remoteChat.events','file transfers never invoke a model');
    return new Promise((_,reject)=>{if(signal.aborted)reject(Error('stopped'));else signal.addEventListener('abort',()=>reject(Error('stopped')),{once:true});});
  }});
  registry.recordReview(id);registry.setEnabled(id,true);await manager.sync();
  const opening=nextConnection();await manager.call(id,'configure',{url:'http://127.0.0.1:'+server.address().port,token:'isolated-transfer-token-000000000000'},{});await opening;
  const pairing=fs.readFileSync(connectionFile),capability=(await call('bootstrap')).fileTransfer;
  assert.deepEqual(capability,{version:1,maxBytes:67108864,chunkBytes:262144});
  const bytes=crypto.randomBytes(1048583),upload=await call('transfer/create',{name:'双向文件.bin',size:bytes.length});
  assert.equal(upload.chunkBytes,capability.chunkBytes);
  for(let offset=0;offset<bytes.length;offset+=upload.chunkBytes){const chunk=bytes.subarray(offset,offset+upload.chunkBytes);assert.equal((await call('transfer/write',{id:upload.id,offset,data:chunk.toString('base64')})).nextOffset,offset+chunk.length);}
  const completed=await call('transfer/finish',{id:upload.id});
  assert.equal(completed.path,path.join(root,'transfers',upload.id,'files','双向文件.bin'));
  assert.equal(completed.sha256,crypto.createHash('sha256').update(bytes).digest('hex'));assert.deepEqual(fs.readFileSync(completed.path),bytes);
  const download=async()=>{const chunks=[];for(let offset=0;offset<bytes.length;){const result=await call('transfer/read',{id:upload.id,offset});assert(result.nextOffset>offset);chunks.push(Buffer.from(result.data,'base64'));offset=result.nextOffset;}assert.deepEqual(Buffer.concat(chunks),bytes);};
  await download();assert.deepEqual((await call('transfer/list')).files,[completed]);
  const cancelled=await call('transfer/create',{name:'取消.bin',size:3});
  await call('transfer/write',{id:cancelled.id,offset:0,data:Buffer.from('abc').toString('base64')});
  assert.equal((await call('transfer/cancel',{id:cancelled.id})).cancelled,true);assert(!fs.existsSync(path.join(root,'transfers',cancelled.id)));
  assert.equal((await call('transfer/cancel',{id:upload.id})).cancelled,false);assert(fs.existsSync(completed.path));
  const stopped=await call('transfer/create',{name:'重连取消.bin',size:10}),reconnected=nextConnection();
  await manager.call(id,'reconnect',{},{});await reconnected;
  assert(!fs.existsSync(path.join(root,'transfers',stopped.id)),'connector.stop clears unfinished uploads');
  const unfinished=await call('transfer/create',{name:'未完成.bin',size:10}),oldPID=manager.workers.get(id).child.pid;
  fs.appendFileSync(path.join(pluginRoot,'backend.cjs'),'\n// Isolated content revision.\n');registry.reload();await manager.sync();
  assert.equal(registry.reviewed(id),false);assert.equal(manager.workers.has(id),false);
  const reopened=nextConnection();registry.recordReview(id);registry.setEnabled(id,true);await manager.sync();await reopened;
  assert(!fs.existsSync(path.join(root,'transfers',unfinished.id)),'new worker recovers unfinished uploads left by forced termination');
  assert.notEqual(manager.workers.get(id).child.pid,oldPID);assert.deepEqual(fs.readFileSync(connectionFile),pairing);
  assert.deepEqual((await call('transfer/list')).files,[completed]);await download();
  assert(requests.every(method=>['remoteChat.bootstrap','remoteChat.events'].includes(method)));
});
