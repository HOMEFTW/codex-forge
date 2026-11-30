'use strict';
const {ForgeError}=require('./forge-errors.cjs');
const MAX_BYTES=512*1024,MAX_EDGE=1920;
const need=(value,message,code='CAPABILITY_UNAVAILABLE')=>{if(!value)throw new ForgeError(code,message);};
class DesktopScreenshot {
  constructor(electron){this.electron=electron;this.busy=false;}
  status(){
    const {app,screen,desktopCapturer}=this.electron;
    const ready=app?.isReady?.()&&typeof screen?.getPrimaryDisplay==='function'&&typeof desktopCapturer?.getSources==='function';
    return {version:1,state:ready?'ready':'unavailable',reason:ready?null:'桌面截图服务尚未就绪'};
  }
  async capture({check=()=>{},signal}={}){
    const guard=()=>{check();signal?.throwIfAborted();};guard();
    need(this.status().state==='ready','桌面截图服务尚未就绪');need(!this.busy,'已有截图正在处理，请稍后再次点击','RESOURCE_EXHAUSTED');
    this.busy=true;
    try {
      const display=this.electron.screen.getPrimaryDisplay(),size=display.size;
      need(size?.width>0&&size?.height>0,'无法读取主屏幕尺寸');
      const ratio=Math.min(1,MAX_EDGE/Math.max(size.width,size.height));
      const sources=await this.electron.desktopCapturer.getSources({types:['screen'],thumbnailSize:{width:Math.max(1,Math.round(size.width*ratio)),height:Math.max(1,Math.round(size.height*ratio))},fetchWindowIcons:false});
      guard();
      const source=sources.find(item=>item.display_id===String(display.id));
      need(source&&!source.thumbnail.isEmpty(),'无法截取主屏幕，请检查本机屏幕访问权限');
      let image=source.thumbnail,{width,height}=image.getSize();need(width>0&&height>0,'主屏幕截图为空');
      if(Math.max(width,height)>MAX_EDGE){const scale=MAX_EDGE/Math.max(width,height);image=image.resize({width:Math.max(1,Math.round(width*scale)),height:Math.max(1,Math.round(height*scale)),quality:'best'});}
      for(let step=0;step<8;step++){
        guard();
        for(const quality of [85,70,50,30]){
          const bytes=image.toJPEG(quality);need(bytes.length>0,'主屏幕截图编码失败');
          if(bytes.length<=MAX_BYTES){guard();return {mime:'image/jpeg',data:bytes.toString('base64'),...image.getSize(),capturedAt:new Date().toISOString(),displayName:String(display.label||source.name||'主屏幕').slice(0,200)};}
        }
        const size=image.getSize();image=image.resize({width:Math.max(1,Math.floor(size.width*.75)),height:Math.max(1,Math.floor(size.height*.75)),quality:'best'});
      }
      throw new ForgeError('RESOURCE_EXHAUSTED','截图压缩后仍超过512KiB，请调整屏幕后再次点击');
    } finally {this.busy=false;}
  }
}
module.exports={DesktopScreenshot,MAX_BYTES,MAX_EDGE};
