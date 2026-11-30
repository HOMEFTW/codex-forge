'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {StringDecoder}=require('node:string_decoder');
const {atomic}=require('./collaboration-store.cjs');
const hash=value=>crypto.createHash('sha256').update(value).digest('hex');
const LIMIT=8192;
// Only hashes are stored. Native history/SSE bytes stay intact, including when
// Forge is disabled. Opaque reasoning/response IDs belong to their original key.
class SourceHistory {
  constructor(file){this.file=path.join(path.dirname(file),'model-source-history.json');}
  read(){try{const v=JSON.parse(fs.readFileSync(this.file,'utf8'));return v.version===1?new Map(v.owners):new Map();}catch{return new Map();}}
  owner(base,headers){return hash(JSON.stringify([base,headers['chatgpt-account-id']||headers.authorization||'',headers['x-api-key']||'']));}
  prepare(body,owner,additional){
    const owners=this.read(),matches=(kind,value)=>owners.get(hash(kind+value))===owner;
    if(Array.isArray(body.input))body.input=body.input.filter(item=>{
      if(!item?.encrypted_content)return true;
      const known=owners.get(hash('encrypted:'+item.encrypted_content));
      if(known===owner||!known&&!additional)return true;
      if(item.type==='reasoning')return false;
      const error=Error('此对话含其他 API 来源的加密压缩记录，请使用原来源继续，或新建对话后切换。');error.sourceHistory=true;throw error;
    });
    if(body.previous_response_id&&!matches('response:',body.previous_response_id)){
      if(!Array.isArray(body.input)||!body.input.length){const error=Error('跨 API 来源续接需要完整对话内容，请重新打开对话后重试。');error.sourceHistory=true;throw error;}
      delete body.previous_response_id;
    }
  }
  observe(owner,contentType){
    const decoder=new StringDecoder('utf8');let pending='',overflow=false;
    const save=value=>{
      const entries=[];
      const item=v=>{if(typeof v?.encrypted_content==='string')entries.push([hash('encrypted:'+v.encrypted_content),owner]);};
      if(value?.item)item(value.item);
      const response=value?.response||value;
      if(Array.isArray(response?.output)){if(response.id)entries.push([hash('response:'+response.id),owner]);for(const v of response.output)item(v);}
      if(!entries.length)return;
      const owners=this.read();for(const [key,value]of entries){owners.delete(key);owners.set(key,value);}while(owners.size>LIMIT)owners.delete(owners.keys().next().value);
      atomic(this.file,{version:1,owners:[...owners]});
    };
    const parse=text=>{let value;try{value=JSON.parse(text);}catch{return;}save(value);};
    const sse=contentType.includes('text/event-stream');
    return {push:chunk=>{
      pending+=decoder.write(chunk);
      if(sse){let index;while((index=pending.indexOf('\n'))>=0){const line=pending.slice(0,index).trimEnd();pending=pending.slice(index+1);if(!overflow&&line.startsWith('data:'))parse(line.slice(5).trimStart());overflow=false;}}
      if(pending.length>16*1024*1024){pending='';overflow=true;}
    },end:()=>{pending+=decoder.end();if(!overflow){if(sse&&pending.startsWith('data:'))parse(pending.slice(5));else if(!sse)parse(pending);}}};
  }
}
module.exports={SourceHistory};
