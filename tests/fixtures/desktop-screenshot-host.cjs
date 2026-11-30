'use strict';
const {DesktopScreenshot}=require('../../runtime/desktop-screenshot.cjs');
const {workerFixture}=require('./remote-prediction-host.cjs');
function image(width=3840,height=2160,bytesPerPixel=2){
  return {isEmpty:()=>false,getSize:()=>({width,height}),resize:({width:w,height:h})=>image(w,h,bytesPerPixel),toJPEG:quality=>Buffer.alloc(Math.ceil(width*height*bytesPerPixel*quality/100),0x25)};
}
async function fixture(t,{captureAllowed=true,...options}={}){
  const f=await workerFixture(t,{permissions:captureAllowed?['desktop.capture']:[],...options}),captures=[];
  const electron={app:{isReady:()=>true},screen:{getPrimaryDisplay:()=>({id:42,size:{width:3840,height:2160},label:'Primary fixture'})},desktopCapturer:{getSources:async options=>{captures.push(options);return [{display_id:'other',name:'Other display',thumbnail:image(100,100)},{display_id:'42',name:'Primary fixture',thumbnail:image()}];}}};
  const screenshots=new DesktopScreenshot(electron);f.service.setScreenshotHost(screenshots);
  return {...f,electron,captures,screenshots,capture:(args={userConfirmed:true},options)=>f.rpc('remoteChat.screenshot',args,options)};
}
module.exports={fixture,image};
