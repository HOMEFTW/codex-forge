'use strict';
const http=require('node:http'),crypto=require('node:crypto'),zlib=require('node:zlib');
const {decodeModel}=require('./model-sources.cjs');
// One opaque route per native provider. Native auth stays on the default route;
// selecting an additional source replaces all native authentication headers.
class ModelSourceRouter{
  constructor({sources,fetchImpl=require('./model-source-fetch.cjs').sourceFetch}={}){this.sources=sources;this.fetch=fetchImpl;this.routes=new Map();this.controllers=new Set();this.history=new (require('./model-source-history.cjs').SourceHistory)(sources.file);}
  async start(){if(this.ready)return this.ready;this.ready=new Promise((resolve,reject)=>{this.server=http.createServer((req,res)=>this.handle(req,res));this.server.on('error',reject);this.server.listen(0,'127.0.0.1',()=>{this.server.unref();resolve();});});return this.ready;}
  async route(baseUrl){await this.start();for(const [key,value]of this.routes)if(value===baseUrl)return `http://127.0.0.1:${this.server.address().port}/${key}`;const key=crypto.randomBytes(24).toString('hex');this.routes.set(key,baseUrl.replace(/\/+$/,''));return `http://127.0.0.1:${this.server.address().port}/${key}`;}
  async handle(req,res){
    const controller=new AbortController();this.controllers.add(controller);res.on('close',()=>controller.abort());
    try{
      const requestUrl=new URL(req.url,'http://127.0.0.1'),match=/^\/([a-f0-9]{48})\/(responses(?:\/compact)?)$/.exec(requestUrl.pathname);
      if(req.method!=='POST'||!match||!this.routes.has(match[1])||req.headers.origin)throw Error('无效的本机模型请求');
      const chunks=[];let size=0;for await(const chunk of req){size+=chunk.length;if(size>64*1024*1024)throw Error('模型请求超过 64 MiB');chunks.push(chunk);}
      let bytes=Buffer.concat(chunks);const encoding=req.headers['content-encoding'];if(encoding==='gzip')bytes=zlib.gunzipSync(bytes,{maxOutputLength:64*1024*1024});else if(encoding==='zstd')bytes=zlib.zstdDecompressSync(bytes,{maxOutputLength:64*1024*1024});else if(encoding&&encoding!=='identity')throw Error('不支持的请求压缩');
      const body=JSON.parse(bytes),selection=decodeModel(body.model);let base=this.routes.get(match[1]),headers;
      if(selection){const source=this.sources.resolve(selection.id,selection.model);base=source.baseUrl;body.model=selection.model;headers={authorization:'Bearer '+source.key,'content-type':'application/json',accept:'text/event-stream','user-agent':'Codex-Forge'};}
      else{headers={...req.headers};for(const key of ['host','connection','content-length','content-encoding','transfer-encoding','upgrade','proxy-authorization','cookie'])delete headers[key];}
      const owner=this.history.owner(base,headers);this.history.prepare(body,owner,!!selection);
      const response=await this.fetch(base+'/'+match[2]+(selection?'':requestUrl.search),{method:'POST',headers,body:JSON.stringify(body),redirect:'error',signal:controller.signal});
      if(!response.ok){await response.body?.cancel();res.writeHead(response.status,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:'模型服务返回 HTTP '+response.status,type:'upstream_error'}}));return;}
      const contentType=response.headers.get('content-type')||'text/event-stream',observer=this.history.observe(owner,contentType);
      res.writeHead(response.status,{'content-type':contentType,'cache-control':'no-store'});
      if(response.body)for await(const chunk of response.body){if(res.destroyed)break;observer.push(chunk);if(!res.write(chunk))await new Promise(resolve=>{const done=()=>{res.off('drain',done);res.off('close',done);resolve();};res.once('drain',done);res.once('close',done);});}observer.end();res.end();
    }catch(error){if(!res.destroyed&&!res.headersSent){res.writeHead(error.sourceHistory?409:502,{'content-type':'application/json'});res.end(JSON.stringify({error:{message:error.sourceHistory?error.message:controller.signal.aborted?'请求已取消':'API 来源请求失败，请检查来源配置、网络及模型权限',type:'forge_source_error'}}));}else res.destroy();}
    finally{this.controllers.delete(controller);}
  }
  async close(){for(const controller of this.controllers)controller.abort();this.server?.closeAllConnections();if(this.server)await new Promise(r=>this.server.close(r));this.ready=null;}
}
module.exports={ModelSourceRouter};
