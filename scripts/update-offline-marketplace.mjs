// Freeze a built, optional plugin package into the installer's offline catalog.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url),root=path.resolve(import.meta.dirname,'..');
const {validate,compatibility}=require('../runtime/forge-manifest.cjs');
const config=JSON.parse(fs.readFileSync(path.join(root,'forge.config.json'),'utf8'));
const catalogFile=path.join(root,'marketplace/catalog.json'),catalog=JSON.parse(fs.readFileSync(catalogFile,'utf8'));
if(process.argv.length<3)throw Error('Usage: node scripts/update-offline-marketplace.mjs <built-plugin.zip|.forge-plugin.json> [...]');
for(const arg of process.argv.slice(2)){
  const file=path.resolve(arg),name=path.basename(file);
  if(!/^[\w.-]+\.(zip|7z|forge-plugin\.json)$/.test(name))throw Error('Unsupported package filename');
  const bytes=fs.readFileSync(file);if(bytes.length>30*1024*1024)throw Error('Package exceeds 30MiB');
  const temporary=fs.mkdtempSync(path.join(os.tmpdir(),'forge-offline-package-'));
  try{
    require('../runtime/forge-package.cjs').unpack(file,temporary);
    const manifest=validate(JSON.parse(fs.readFileSync(path.join(temporary,'plugin.json'),'utf8')),temporary);
    const match=compatibility(manifest,{forge:config.version,apiVersion:config.apiVersion,codex:config.codexVersion});if(!match.compatible)throw Error(match.reasons.join('; '));
    const entry=catalog.plugins.find(item=>item.id===manifest.id);if(!entry)throw Error('Plugin is not in the curated catalog: '+manifest.id);
    const destination=path.join(root,'marketplace/packages',name);fs.mkdirSync(path.dirname(destination),{recursive:true});fs.copyFileSync(file,destination);
    Object.assign(entry,{version:manifest.version,apiVersion:manifest.apiVersion,compatibility:manifest.compatibility,dependencies:manifest.dependencies||{},offlinePackage:{file:'packages/'+name,bytes:bytes.length,sha256:crypto.createHash('sha256').update(bytes).digest('hex')}});
    if(manifest.update)entry.update=manifest.update;else delete entry.update;
    console.log(JSON.stringify({id:entry.id,version:entry.version,...entry.offlinePackage}));
  }finally{fs.rmSync(temporary,{recursive:true,force:true});}
}
fs.writeFileSync(catalogFile,JSON.stringify(catalog,null,2)+'\n');
