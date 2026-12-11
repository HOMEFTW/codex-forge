'use strict';
const fs = require('node:fs'), path = require('node:path');
const { ForgeError } = require('./forge-errors.cjs');
function need(value, message, code = 'INVALID_ARGUMENT') { if (!value) throw new ForgeError(code, message); }
function fields(args, allowed) { need(args && typeof args==='object' && !Array.isArray(args) && Object.keys(args).every(key=>allowed.includes(key)), '参数包含不支持的字段'); }
function identifier(value) { need(typeof value==='string' && /^[a-zA-Z0-9_-]{1,100}$/.test(value), '标识无效'); return value; }
function text(value, limit) { need(typeof value==='string' && value.trim() && value.length<=limit && !value.includes('\0'), '文本为空或超出长度限制'); return value; }
function directory(value) {
  const absolute = value => path.isAbsolute(value) && (process.platform!=='win32' || /^[a-z]:[\\/]/i.test(value));
  need(typeof value==='string' && value.length<=32767 && !/[\r\n\0]/.test(value) && absolute(value), '工作目录必须是本机绝对路径');
  let resolved;
  try { resolved=fs.realpathSync.native(value); if (!fs.statSync(resolved).isDirectory()) resolved=null; } catch { /* A missing path is invalid input. */ }
  need(resolved && absolute(resolved), '工作目录必须是现有的本机目录');
  return resolved;
}
const efforts = ['none','minimal','low','medium','high','xhigh','max','ultra'];
module.exports = {need,fields,identifier,text,directory,efforts};
