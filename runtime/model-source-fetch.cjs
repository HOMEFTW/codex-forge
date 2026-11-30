'use strict';
// Electron's network stack follows the desktop/system proxy. Explicit headers
// carry only the selected auth; never add browser-session cookies.
function sourceFetch(url, options) {
  let net;
  try { net = require('electron').net; } catch {}
  return net?.fetch ? net.fetch(url, { ...options, credentials: 'omit' }) : globalThis.fetch(url, options);
}
module.exports = { sourceFetch };
