import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {patchRspackIndex,patchRspackMember} from './native-rspack-patch.mjs';

const hash = data => crypto.createHash('sha256').update(data).digest('hex');

// Newer official builds pin the renderer archive separately from app.asar.
export function patchWebviewAsar(base, adapter, extension, uiFiles) {
  const label = (member, reason) => `[Codex ${adapter.codexVersion || adapter.patchSet || 'unknown'}] [core.webview] [${member}] ${reason}`;
  assert.equal(hash(base), adapter.baseWebviewASARSHA256, label(adapter.webviewArchive || 'webview.asar', 'Webview ASAR digest changed'));
  const oldJSON = base.subarray(16, 16 + base.readUInt32LE(12));
  const header = JSON.parse(oldJSON), bodyOffset = 8 + base.readUInt32LE(4);
  const entries = [], buffers = [], modifications = [];
  const members = new Set(adapter.rspackModules.map(item => item.member));
  function walk(directory, prefix = '') {
    for (const [name, entry] of Object.entries(directory.files || {})) {
      const member = prefix + name;
      if (entry.files) walk(entry, member + '/');
      else if (!entry.unpacked && !entry.link) entries.push({member,entry,offset:Number(entry.offset)});
    }
  }
  walk(header);entries.sort((a,b)=>a.offset-b.offset);
  let position = 0;
  function append(member, entry, bytes) {
    const blockSize = entry.integrity?.blockSize || 4194304;
    entry.integrity = {algorithm:'SHA256',hash:hash(bytes),blockSize,blocks:[]};
    for (let at=0;at<bytes.length;at+=blockSize) entry.integrity.blocks.push(hash(bytes.subarray(at,at+blockSize)));
    entry.offset=String(position);entry.size=bytes.length;position+=bytes.length;buffers.push(bytes);
  }
  for (const {member,entry,offset} of entries) {
    const original = base.subarray(bodyOffset+offset,bodyOffset+offset+entry.size);
    let changed = original;
    try {
      if (member === 'webview/index.html') changed=Buffer.from(patchRspackIndex(original.toString()));
      else if (members.has(member)) changed=Buffer.from(patchRspackMember(original.toString(),member,adapter.rspackModules,extension,adapter.patchSet));
    } catch (error) {
      throw new Error(label(member, error.message || String(error)), { cause: error });
    }
    if (!changed.equals(original)) modifications.push({archive:'webview.asar',member,beforeSHA256:hash(original),afterSHA256:hash(changed),sizeBefore:original.length,sizeAfter:changed.length});
    append(member,entry,changed);
  }
  const modified = new Set(modifications.map(item=>item.member));
  for (const member of new Set(['webview/index.html', ...members])) {
    assert(modified.has(member), label(member, 'Webview patch member set changed (missing patch)'));
  }
  assert.equal(modifications.length, new Set(['webview/index.html', ...members]).size,
    label(adapter.webviewArchive || 'webview.asar', 'Webview patch member set changed'));
  assert(header.files.webview?.files && !header.files.webview.files['fast-canvas'], label('webview/fast-canvas', 'Unexpected Forge renderer directory'));
  const ui={files:{}};header.files.webview.files['fast-canvas']=ui;
  for (const {name,bytes} of uiFiles) {
    assert(name && !/[\\/]/.test(name) && name!=='.' && name!=='..','Invalid UI filename');
    assert(!Object.hasOwn(ui.files,name),'Duplicate UI filename');
    const member='webview/fast-canvas/'+name,entry={};ui.files[name]=entry;
    append(member,entry,bytes);
    modifications.push({archive:'webview.asar',member,added:true,afterSHA256:hash(bytes),sizeAfter:bytes.length});
  }
  const json=Buffer.from(JSON.stringify(header)),padded=Math.ceil(json.length/4)*4,prefix=Buffer.alloc(16+padded);
  prefix.writeUInt32LE(4,0);prefix.writeUInt32LE(8+padded,4);prefix.writeUInt32LE(4+padded,8);prefix.writeUInt32LE(json.length,12);json.copy(prefix,16);
  const archive=Buffer.concat([prefix,...buffers]);
  return {archive,modifications,asarSHA256:hash(archive),oldHeaderSHA256:hash(oldJSON),headerSHA256:hash(json)};
}
