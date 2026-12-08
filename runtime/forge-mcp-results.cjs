'use strict';
const {jsonValue, validateValue, fail} = require('./forge-backend-values.cjs');
const object = value => value && typeof value === 'object' && !Array.isArray(value);
const MAX_RESULT = 400 * 1024, MAX_IMAGE = 256 * 1024;
function imageSize(image) {
  if (!['image/png','image/jpeg'].includes(image.mimeType) || typeof image.data !== 'string' || image.data.length % 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(image.data)) fail('图片需要内嵌 PNG/JPEG base64 数据');
  const bytes = Buffer.from(image.data, 'base64');
  if (!bytes.length || bytes.length > MAX_IMAGE) fail('单张图片上限为 256 KiB', 'OUTPUT_LIMIT');
  if (bytes.toString('base64') !== image.data) fail('图片 base64 编码无效');
  let decoded;
  try {
    if (image.mimeType === 'image/png') {
      if (bytes.length < 33 || bytes.subarray(0,8).toString('hex') !== '89504e470d0a1a0a' || bytes.toString('ascii',12,16) !== 'IHDR') throw Error('PNG header');
      if (!bytes.readUInt32BE(16) || !bytes.readUInt32BE(20) || bytes.readUInt32BE(16) > 1024 || bytes.readUInt32BE(20) > 1024) fail('图片尺寸上限为 1024×1024');
      if (bytes[28] === 1) {
        // pngjs bounds ordinary PNG inflation; cap interlaced inflation too.
        const chunks = [];
        for (let at = 8; at + 12 <= bytes.length;) {
          const size = bytes.readUInt32BE(at); if (at + size + 12 > bytes.length) throw Error('PNG chunk');
          if (bytes.toString('ascii',at+4,at+8) === 'IDAT') chunks.push(bytes.subarray(at+8,at+8+size));
          at += size + 12;
        }
        require('node:zlib').inflateSync(Buffer.concat(chunks), {maxOutputLength:16 * 1024 * 1024});
      }
      decoded = require('pngjs').PNG.sync.read(bytes, {checkCRC:true});
    } else {
      if (bytes.readUInt16BE(0) !== 0xffd8 || bytes.readUInt16BE(bytes.length-2) !== 0xffd9) throw Error('JPEG header');
      decoded = require('jpeg-js').decode(bytes, {useTArray:true, tolerantDecoding:false, maxResolutionInMP:1.048576, maxMemoryUsageInMB:32});
    }
  } catch (error) {
    if (error.code === 'INVALID_ARGUMENT') throw error;
    fail('图片编码损坏或与 MIME 不符');
  }
  if (!decoded.width || !decoded.height || decoded.width > 1024 || decoded.height > 1024) fail('图片尺寸上限为 1024×1024');
}
function mcpResult(input, outputSchema) {
  const value = jsonValue(input, MAX_RESULT);
  if (!object(value) || Object.keys(value).some(key => !['structuredContent','content','isError'].includes(key)) || value.isError !== undefined && typeof value.isError !== 'boolean') fail('MCP 工具结果格式无效');
  if (value.structuredContent !== undefined) {
    if (!object(value.structuredContent)) fail('structuredContent 必须为对象');
    if (value.isError !== true && outputSchema) validateValue(outputSchema, value.structuredContent, 'structuredContent');
  } else if (outputSchema && value.isError !== true) fail('MCP 工具结果缺少 structuredContent');
  const content = value.content === undefined ? [] : value.content;
  if (!Array.isArray(content)) fail('MCP content 必须为数组');
  let images = 0;
  for (const block of content) {
    if (!object(block)) fail('MCP 内容块无效');
    if (block.type === 'text') {
      if (Object.keys(block).some(key => !['type','text'].includes(key)) || typeof block.text !== 'string') fail('MCP 文本内容无效');
    } else if (block.type === 'image') {
      if (Object.keys(block).some(key => !['type','mimeType','data'].includes(key))) fail('MCP 图片仅接受内嵌数据');
      if (++images > 1) fail('每次工具结果最多一张图片', 'OUTPUT_LIMIT');
      imageSize(block);
    } else fail('MCP 工具结果仅支持 text/image 内容');
  }
  if (value.structuredContent !== undefined) content.push({type:'text', text:JSON.stringify(value.structuredContent)});
  return jsonValue({...value, content}, MAX_RESULT);
}
module.exports = {mcpResult};
