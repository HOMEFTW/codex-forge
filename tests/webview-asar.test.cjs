const {test}=require('node:test'),assert=require('node:assert/strict'),crypto=require('node:crypto');
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function archive(files){
 const header={files:{}},buffers=[];let position=0;
 for(const [name,text]of Object.entries(files)){const bytes=Buffer.from(text),parts=name.split('/');let parent=header;for(const part of parts.slice(0,-1))parent=(parent.files[part]||={files:{}});parent.files[parts.at(-1)]={offset:String(position),size:bytes.length,integrity:{algorithm:'SHA256',hash:hash(bytes),blockSize:16,blocks:Array.from({length:Math.ceil(bytes.length/16)},(_,i)=>hash(bytes.subarray(i*16,i*16+16)))}};position+=bytes.length;buffers.push(bytes);}
 const json=Buffer.from(JSON.stringify(header)),padded=Math.ceil(json.length/4)*4,prefix=Buffer.alloc(16+padded);prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(8+padded,4);prefix.writeUInt32LE(4+padded,8);prefix.writeUInt32LE(json.length,12);json.copy(prefix,16);return Buffer.concat([prefix,...buffers]);
}
function fixture(){const factory='PAzX(e,t,n){function f(a){if("chatgpt"!==a&&"personalAccessToken"!==a&&"amazonBedrock"!==a)return null;return a}}',base=archive({'webview/index.html':"<meta content=\"frame-src 'self' blob:\">",'webview/assets/test.js':'({'+factory+'})','webview/assets/unchanged.css':'body{color:black}'});return{base,adapter:{baseWebviewASARSHA256:hash(base),patchSet:'dec03',rspackModules:[{id:'PAzX',member:'webview/assets/test.js',start:2,end:2+factory.length,sha256:hash(factory)}]}};}
test('separate renderer archive preserves assets, injects UI and verifies every integrity block',async()=>{
 const {patchWebviewAsar}=await import('../scripts/native-webview-asar.mjs');const {base,adapter}=fixture(),result=patchWebviewAsar(base,adapter,'',[{name:'app.js',bytes:Buffer.from('window.forge=true')}]);
 assert.equal(hash(result.archive),result.asarSHA256);assert.notEqual(result.headerSHA256,result.oldHeaderSHA256);assert.equal(result.modifications.length,3);
 const b=result.archive,h=JSON.parse(b.subarray(16,16+b.readUInt32LE(12))),offset=8+b.readUInt32LE(4),values={};
 function walk(d,p=''){for(const[n,e]of Object.entries(d.files)){if(e.files){walk(e,p+n+'/');continue;}const bytes=b.subarray(offset+Number(e.offset),offset+Number(e.offset)+e.size);assert.equal(hash(bytes),e.integrity.hash);for(let at=0,i=0;at<bytes.length;at+=e.integrity.blockSize,i++)assert.equal(hash(bytes.subarray(at,at+e.integrity.blockSize)),e.integrity.blocks[i]);values[p+n]=bytes.toString();}}walk(h);
 assert.equal(values['webview/assets/unchanged.css'],'body{color:black}');assert.match(values['webview/index.html'],/codex-forge:/);assert.match(values['webview/assets/test.js'],/__codexForgeStartup/);assert.equal(values['webview/fast-canvas/app.js'],'window.forge=true');
});
test('renderer archive rejects changed source, missing target modules and unsafe UI names',async()=>{
 const {patchWebviewAsar}=await import('../scripts/native-webview-asar.mjs');const {base,adapter}=fixture();
 assert.throws(()=>patchWebviewAsar(Buffer.concat([base,Buffer.from('changed')]),adapter,'',[]),/digest changed/);
 assert.throws(()=>patchWebviewAsar(base,{...adapter,rspackModules:[{...adapter.rspackModules[0],member:'webview/missing.js'}]},'',[]),/member set changed/);
 assert.throws(()=>patchWebviewAsar(base,adapter,'',[{name:'../app.js',bytes:Buffer.from('')}]),/Invalid UI filename/);
});
