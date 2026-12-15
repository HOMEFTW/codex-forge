'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const {ModelSourceRouter}=require('../runtime/model-source-router.cjs');
const attachments=require('../runtime/video-attachment.cjs');
const {requested}=require('../runtime/video-read.cjs');
const message=text=>({role:'user',type:'message',content:[{type:'input_text',text}]});
const sse=output=>new Response('event: response.completed\ndata: '+JSON.stringify({type:'response.completed',response:{id:'reply',output}})+'\n\n',{headers:{'content-type':'text/event-stream'}});
function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'forge-media-'));
  const file=path.join(root,'sample.mp4');fs.writeFileSync(file,'synthetic');
  t.after(()=>fs.rmSync(root,{recursive:true,force:true}));return {file,root};
}
async function send(t,mode,file,fetchImpl,text='#视频 describe'){
  const router=new ModelSourceRouter({sources:{file},videoMode:mode,fetchImpl,selectVideo:async()=>file});
  t.after(()=>router.close());
  const url=await router.route('https://fixture.invalid/v1');
  return fetch(url+'/responses',{method:'POST',body:JSON.stringify({model:'gpt-6.3-astra',input:[message(text)],stream:true}),headers:{'content-type':'application/json',authorization:'Bearer example'}});
}
test('video attachments use single-use local IDs and do not replay historical input',t=>{
  const {root,file}=fixture(t),marker=attachments.stage(file,root),id=attachments.marker.exec(marker)[1];
  assert(!marker.includes(root));
  assert(requested({input:[message('describe '+marker)]}));
  assert(!requested({input:[message(marker),message('normal question')]}));
  assert(!requested({input:[message('#视频'),{type:'function_call_output',output:'ok'}]}));
  assert.equal(attachments.take(id,root),file);assert.equal(attachments.take(id,root),null);
  const changed=attachments.marker.exec(attachments.stage(file,root))[1];fs.appendFileSync(file,'update');
  assert.equal(attachments.take(changed,root),null);
});
test('server video uses file_id and deletes its file even if the provider rejects video_read',async t=>{
  const {file}=fixture(t),steps=[];
  const result=await send(t,'server',file,async(url,o)=>{
    steps.push(o.method+' '+new URL(url).pathname);
    if(url.endsWith('/files')){
      assert.equal(o.headers.authorization,'Bearer example');
      assert.equal(await o.body.get('file').text(),'synthetic');return Response.json({id:'file-123'});
    }
    if(o.method==='DELETE')return Response.json({deleted:true});
    const body=JSON.parse(o.body);
    assert.deepEqual(body.input.at(-1).content.at(-1),{type:'input_video_reference',file_id:'file-123',execution:'server'});
    assert.deepEqual(body.tools,[{type:'video_read',execution:'server'}]);
    return Response.json({error:{message:'Unsupported tool type: video_read'}},{status:400});
  });
  assert.equal(result.status,400);assert.match(await result.text(),/video_read/);
  assert.deepEqual(steps,['POST /v1/files','POST /v1/responses','DELETE /v1/files/file-123']);
});
test('client video round trips metadata, cropped frames and audio through the selected route',{skip:!process.env.CODEX_FORGE_FFMPEG},async t=>{
  const {file,root}=fixture(t);
  execFileSync(process.env.CODEX_FORGE_FFMPEG,['-loglevel','error','-y','-f','lavfi','-i','testsrc=size=192x128:rate=12','-f','lavfi','-i','sine=frequency=440','-t','3','-c:v','mpeg4','-c:a','aac',file],{windowsHide:true});
  const home=process.env.CODEX_FORGE_HOME;process.env.CODEX_FORGE_HOME=root;
  t.after(()=>{if(home==null)delete process.env.CODEX_FORGE_HOME;else process.env.CODEX_FORGE_HOME=home;});
  let step=0;
  const result=await send(t,'client',file,async(url,options)=>{
    const body=JSON.parse(options.body),ref=body.input[0].content.at(-1);
    assert.equal(ref.execution,'client');assert.equal(ref.type,'input_video_reference');
    assert.equal(body.tools.at(-1).type,'video_read');assert(!options.body.includes('sample.mp4'));
    const call={execution:'client',video_id:ref.video_id};
    step++;
    if(step===1)return sse([{...call,type:'video_metadata_call',call_id:'metadata'}]);
    const last=body.input.at(-1);
    if(step===2){
      assert.equal(last.type,'video_metadata_call_output');assert.equal(last.output.width,192);
      assert(last.output.has_audio);assert.equal(last.output.duration_seconds,3);
      return sse([{...call,type:'video_read_call',call_id:'read',start_seconds:1,end_seconds:2,modalities:['frames','audio'],frames:{fps:2,crop:{x:0,y:0,width:120,height:120},size:{width:64,height:64}}}]);
    }
    assert.equal(last.type,'video_read_call_output');assert.equal(last.call_id,'read');
    assert.deepEqual(last.output.frames.map(f=>f.timestamp_seconds),[1,1.5]);
    assert.match(last.output.frames[0].image_url,/^data:image\/jpeg;base64,\/9j/);
    assert.match(last.output.audio.audio_url,/^data:audio\/wav;base64,UklG/);
    return sse([{type:'message',role:'assistant',content:[{type:'output_text',text:'synthetic response'}]}]);
  },attachments.stage(file)+' describe');
  const body=await result.text();assert.equal(result.status,200,body);assert.match(body,/synthetic response/);assert.equal(step,3);
});
