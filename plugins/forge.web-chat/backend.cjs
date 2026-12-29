"use strict";
var __getOwnPropNames = Object.getOwnPropertyNames;
var __commonJS = (cb, mod) => function __require() {
  try {
    return mod || (0, cb[__getOwnPropNames(cb)[0]])((mod = { exports: {} }).exports, mod), mod.exports;
  } catch (e) {
    throw mod = 0, e;
  }
};

// node_modules/ws/lib/constants.js
var require_constants = __commonJS({
  "node_modules/ws/lib/constants.js"(exports2, module2) {
    "use strict";
    var BINARY_TYPES = ["nodebuffer", "arraybuffer", "fragments"];
    var hasBlob = typeof Blob !== "undefined";
    if (hasBlob) BINARY_TYPES.push("blob");
    module2.exports = {
      BINARY_TYPES,
      EMPTY_BUFFER: Buffer.alloc(0),
      GUID: "258EAFA5-E914-47DA-95CA-C5AB0DC85B11",
      hasBlob,
      kForOnEventAttribute: /* @__PURE__ */ Symbol("kIsForOnEventAttribute"),
      kListener: /* @__PURE__ */ Symbol("kListener"),
      kStatusCode: /* @__PURE__ */ Symbol("status-code"),
      kWebSocket: /* @__PURE__ */ Symbol("websocket"),
      NOOP: () => {
      }
    };
  }
});

// node_modules/ws/lib/buffer-util.js
var require_buffer_util = __commonJS({
  "node_modules/ws/lib/buffer-util.js"(exports2, module2) {
    "use strict";
    var { EMPTY_BUFFER } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    function concat(list, totalLength) {
      if (list.length === 0) return EMPTY_BUFFER;
      if (list.length === 1) return list[0];
      const target = Buffer.allocUnsafe(totalLength);
      let offset = 0;
      for (let i = 0; i < list.length; i++) {
        const buf = list[i];
        target.set(buf, offset);
        offset += buf.length;
      }
      if (offset < totalLength) {
        return new FastBuffer(target.buffer, target.byteOffset, offset);
      }
      return target;
    }
    function _mask(source, mask, output, offset, length) {
      for (let i = 0; i < length; i++) {
        output[offset + i] = source[i] ^ mask[i & 3];
      }
    }
    function _unmask(buffer, mask) {
      for (let i = 0; i < buffer.length; i++) {
        buffer[i] ^= mask[i & 3];
      }
    }
    function toArrayBuffer(buf) {
      if (buf.length === buf.buffer.byteLength) {
        return buf.buffer;
      }
      return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.length);
    }
    function toBuffer(data) {
      toBuffer.readOnly = true;
      if (Buffer.isBuffer(data)) return data;
      let buf;
      if (data instanceof ArrayBuffer) {
        buf = new FastBuffer(data);
      } else if (ArrayBuffer.isView(data)) {
        buf = new FastBuffer(data.buffer, data.byteOffset, data.byteLength);
      } else {
        buf = Buffer.from(data);
        toBuffer.readOnly = false;
      }
      return buf;
    }
    module2.exports = {
      concat,
      mask: _mask,
      toArrayBuffer,
      toBuffer,
      unmask: _unmask
    };
    if (!process.env.WS_NO_BUFFER_UTIL) {
      try {
        const bufferUtil = require("bufferutil");
        module2.exports.mask = function(source, mask, output, offset, length) {
          if (length < 48) _mask(source, mask, output, offset, length);
          else bufferUtil.mask(source, mask, output, offset, length);
        };
        module2.exports.unmask = function(buffer, mask) {
          if (buffer.length < 32) _unmask(buffer, mask);
          else bufferUtil.unmask(buffer, mask);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/limiter.js
var require_limiter = __commonJS({
  "node_modules/ws/lib/limiter.js"(exports2, module2) {
    "use strict";
    var kDone = /* @__PURE__ */ Symbol("kDone");
    var kRun = /* @__PURE__ */ Symbol("kRun");
    var Limiter = class {
      /**
       * Creates a new `Limiter`.
       *
       * @param {Number} [concurrency=Infinity] The maximum number of jobs allowed
       *     to run concurrently
       */
      constructor(concurrency) {
        this[kDone] = () => {
          this.pending--;
          this[kRun]();
        };
        this.concurrency = concurrency || Infinity;
        this.jobs = [];
        this.pending = 0;
      }
      /**
       * Adds a job to the queue.
       *
       * @param {Function} job The job to run
       * @public
       */
      add(job) {
        this.jobs.push(job);
        this[kRun]();
      }
      /**
       * Removes a job from the queue and runs it if possible.
       *
       * @private
       */
      [kRun]() {
        if (this.pending === this.concurrency) return;
        if (this.jobs.length) {
          const job = this.jobs.shift();
          this.pending++;
          job(this[kDone]);
        }
      }
    };
    module2.exports = Limiter;
  }
});

// node_modules/ws/lib/permessage-deflate.js
var require_permessage_deflate = __commonJS({
  "node_modules/ws/lib/permessage-deflate.js"(exports2, module2) {
    "use strict";
    var zlib = require("zlib");
    var bufferUtil = require_buffer_util();
    var Limiter = require_limiter();
    var { kStatusCode } = require_constants();
    var FastBuffer = Buffer[Symbol.species];
    var TRAILER = Buffer.from([0, 0, 255, 255]);
    var kPerMessageDeflate = /* @__PURE__ */ Symbol("permessage-deflate");
    var kTotalLength = /* @__PURE__ */ Symbol("total-length");
    var kCallback = /* @__PURE__ */ Symbol("callback");
    var kBuffers = /* @__PURE__ */ Symbol("buffers");
    var kError = /* @__PURE__ */ Symbol("error");
    var zlibLimiter;
    var PerMessageDeflate = class {
      /**
       * Creates a PerMessageDeflate instance.
       *
       * @param {Object} [options] Configuration options
       * @param {(Boolean|Number)} [options.clientMaxWindowBits] Advertise support
       *     for, or request, a custom client window size
       * @param {Boolean} [options.clientNoContextTakeover=false] Advertise/
       *     acknowledge disabling of client context takeover
       * @param {Number} [options.concurrencyLimit=10] The number of concurrent
       *     calls to zlib
       * @param {(Boolean|Number)} [options.serverMaxWindowBits] Request/confirm the
       *     use of a custom server window size
       * @param {Boolean} [options.serverNoContextTakeover=false] Request/accept
       *     disabling of server context takeover
       * @param {Number} [options.threshold=1024] Size (in bytes) below which
       *     messages should not be compressed if context takeover is disabled
       * @param {Object} [options.zlibDeflateOptions] Options to pass to zlib on
       *     deflate
       * @param {Object} [options.zlibInflateOptions] Options to pass to zlib on
       *     inflate
       * @param {Boolean} [isServer=false] Create the instance in either server or
       *     client mode
       * @param {Number} [maxPayload=0] The maximum allowed message length
       */
      constructor(options, isServer, maxPayload) {
        this._maxPayload = maxPayload | 0;
        this._options = options || {};
        this._threshold = this._options.threshold !== void 0 ? this._options.threshold : 1024;
        this._isServer = !!isServer;
        this._deflate = null;
        this._inflate = null;
        this.params = null;
        if (!zlibLimiter) {
          const concurrency = this._options.concurrencyLimit !== void 0 ? this._options.concurrencyLimit : 10;
          zlibLimiter = new Limiter(concurrency);
        }
      }
      /**
       * @type {String}
       */
      static get extensionName() {
        return "permessage-deflate";
      }
      /**
       * Create an extension negotiation offer.
       *
       * @return {Object} Extension parameters
       * @public
       */
      offer() {
        const params = {};
        if (this._options.serverNoContextTakeover) {
          params.server_no_context_takeover = true;
        }
        if (this._options.clientNoContextTakeover) {
          params.client_no_context_takeover = true;
        }
        if (this._options.serverMaxWindowBits) {
          params.server_max_window_bits = this._options.serverMaxWindowBits;
        }
        if (this._options.clientMaxWindowBits) {
          params.client_max_window_bits = this._options.clientMaxWindowBits;
        } else if (this._options.clientMaxWindowBits == null) {
          params.client_max_window_bits = true;
        }
        return params;
      }
      /**
       * Accept an extension negotiation offer/response.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Object} Accepted configuration
       * @public
       */
      accept(configurations) {
        configurations = this.normalizeParams(configurations);
        this.params = this._isServer ? this.acceptAsServer(configurations) : this.acceptAsClient(configurations);
        return this.params;
      }
      /**
       * Releases all resources used by the extension.
       *
       * @public
       */
      cleanup() {
        if (this._inflate) {
          this._inflate.close();
          this._inflate = null;
        }
        if (this._deflate) {
          const callback = this._deflate[kCallback];
          this._deflate.close();
          this._deflate = null;
          if (callback) {
            callback(
              new Error(
                "The deflate stream was closed while data was being processed"
              )
            );
          }
        }
      }
      /**
       *  Accept an extension negotiation offer.
       *
       * @param {Array} offers The extension negotiation offers
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsServer(offers) {
        const opts = this._options;
        const accepted = offers.find((params) => {
          if (opts.serverNoContextTakeover === false && params.server_no_context_takeover || params.server_max_window_bits && (opts.serverMaxWindowBits === false || typeof opts.serverMaxWindowBits === "number" && opts.serverMaxWindowBits > params.server_max_window_bits) || typeof opts.clientMaxWindowBits === "number" && !params.client_max_window_bits) {
            return false;
          }
          return true;
        });
        if (!accepted) {
          throw new Error("None of the extension offers can be accepted");
        }
        if (opts.serverNoContextTakeover) {
          accepted.server_no_context_takeover = true;
        }
        if (opts.clientNoContextTakeover) {
          accepted.client_no_context_takeover = true;
        }
        if (typeof opts.serverMaxWindowBits === "number") {
          accepted.server_max_window_bits = opts.serverMaxWindowBits;
        }
        if (typeof opts.clientMaxWindowBits === "number") {
          accepted.client_max_window_bits = opts.clientMaxWindowBits;
        } else if (accepted.client_max_window_bits === true || opts.clientMaxWindowBits === false) {
          delete accepted.client_max_window_bits;
        }
        return accepted;
      }
      /**
       * Accept the extension negotiation response.
       *
       * @param {Array} response The extension negotiation response
       * @return {Object} Accepted configuration
       * @private
       */
      acceptAsClient(response) {
        const params = response[0];
        if (this._options.clientNoContextTakeover === false && params.client_no_context_takeover) {
          throw new Error('Unexpected parameter "client_no_context_takeover"');
        }
        if (!params.client_max_window_bits) {
          if (typeof this._options.clientMaxWindowBits === "number") {
            params.client_max_window_bits = this._options.clientMaxWindowBits;
          }
        } else if (this._options.clientMaxWindowBits === false || typeof this._options.clientMaxWindowBits === "number" && params.client_max_window_bits > this._options.clientMaxWindowBits) {
          throw new Error(
            'Unexpected or invalid parameter "client_max_window_bits"'
          );
        }
        return params;
      }
      /**
       * Normalize parameters.
       *
       * @param {Array} configurations The extension negotiation offers/reponse
       * @return {Array} The offers/response with normalized parameters
       * @private
       */
      normalizeParams(configurations) {
        configurations.forEach((params) => {
          Object.keys(params).forEach((key) => {
            let value = params[key];
            if (value.length > 1) {
              throw new Error(`Parameter "${key}" must have only a single value`);
            }
            value = value[0];
            if (key === "client_max_window_bits") {
              if (value !== true) {
                const num = +value;
                if (!Number.isInteger(num) || num < 8 || num > 15) {
                  throw new TypeError(
                    `Invalid value for parameter "${key}": ${value}`
                  );
                }
                value = num;
              } else if (!this._isServer) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else if (key === "server_max_window_bits") {
              const num = +value;
              if (!Number.isInteger(num) || num < 8 || num > 15) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
              value = num;
            } else if (key === "client_no_context_takeover" || key === "server_no_context_takeover") {
              if (value !== true) {
                throw new TypeError(
                  `Invalid value for parameter "${key}": ${value}`
                );
              }
            } else {
              throw new Error(`Unknown parameter "${key}"`);
            }
            params[key] = value;
          });
        });
        return configurations;
      }
      /**
       * Decompress data. Concurrency limited.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      decompress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._decompress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Compress data. Concurrency limited.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @public
       */
      compress(data, fin, callback) {
        zlibLimiter.add((done) => {
          this._compress(data, fin, (err, result) => {
            done();
            callback(err, result);
          });
        });
      }
      /**
       * Decompress data.
       *
       * @param {Buffer} data Compressed data
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _decompress(data, fin, callback) {
        const endpoint = this._isServer ? "client" : "server";
        if (!this._inflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._inflate = zlib.createInflateRaw({
            ...this._options.zlibInflateOptions,
            windowBits
          });
          this._inflate[kPerMessageDeflate] = this;
          this._inflate[kTotalLength] = 0;
          this._inflate[kBuffers] = [];
          this._inflate.on("error", inflateOnError);
          this._inflate.on("data", inflateOnData);
        }
        this._inflate[kCallback] = callback;
        this._inflate.write(data);
        if (fin) this._inflate.write(TRAILER);
        this._inflate.flush(() => {
          const err = this._inflate[kError];
          if (err) {
            this._inflate.close();
            this._inflate = null;
            callback(err);
            return;
          }
          const data2 = bufferUtil.concat(
            this._inflate[kBuffers],
            this._inflate[kTotalLength]
          );
          if (this._inflate._readableState.endEmitted) {
            this._inflate.close();
            this._inflate = null;
          } else {
            this._inflate[kTotalLength] = 0;
            this._inflate[kBuffers] = [];
            if (fin && this.params[`${endpoint}_no_context_takeover`]) {
              this._inflate.reset();
            }
          }
          callback(null, data2);
        });
      }
      /**
       * Compress data.
       *
       * @param {(Buffer|String)} data Data to compress
       * @param {Boolean} fin Specifies whether or not this is the last fragment
       * @param {Function} callback Callback
       * @private
       */
      _compress(data, fin, callback) {
        const endpoint = this._isServer ? "server" : "client";
        if (!this._deflate) {
          const key = `${endpoint}_max_window_bits`;
          const windowBits = typeof this.params[key] !== "number" ? zlib.Z_DEFAULT_WINDOWBITS : this.params[key];
          this._deflate = zlib.createDeflateRaw({
            ...this._options.zlibDeflateOptions,
            windowBits
          });
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          this._deflate.on("data", deflateOnData);
        }
        this._deflate[kCallback] = callback;
        this._deflate.write(data);
        this._deflate.flush(zlib.Z_SYNC_FLUSH, () => {
          if (!this._deflate) {
            return;
          }
          let data2 = bufferUtil.concat(
            this._deflate[kBuffers],
            this._deflate[kTotalLength]
          );
          if (fin) {
            data2 = new FastBuffer(data2.buffer, data2.byteOffset, data2.length - 4);
          }
          this._deflate[kCallback] = null;
          this._deflate[kTotalLength] = 0;
          this._deflate[kBuffers] = [];
          if (fin && this.params[`${endpoint}_no_context_takeover`]) {
            this._deflate.reset();
          }
          callback(null, data2);
        });
      }
    };
    module2.exports = PerMessageDeflate;
    function deflateOnData(chunk) {
      this[kBuffers].push(chunk);
      this[kTotalLength] += chunk.length;
    }
    function inflateOnData(chunk) {
      this[kTotalLength] += chunk.length;
      if (this[kPerMessageDeflate]._maxPayload < 1 || this[kTotalLength] <= this[kPerMessageDeflate]._maxPayload) {
        this[kBuffers].push(chunk);
        return;
      }
      this[kError] = new RangeError("Max payload size exceeded");
      this[kError].code = "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH";
      this[kError][kStatusCode] = 1009;
      this.removeListener("data", inflateOnData);
      this.reset();
    }
    function inflateOnError(err) {
      this[kPerMessageDeflate]._inflate = null;
      if (this[kError]) {
        this[kCallback](this[kError]);
        return;
      }
      err[kStatusCode] = 1007;
      this[kCallback](err);
    }
  }
});

// node_modules/ws/lib/validation.js
var require_validation = __commonJS({
  "node_modules/ws/lib/validation.js"(exports2, module2) {
    "use strict";
    var { isUtf8 } = require("buffer");
    var { hasBlob } = require_constants();
    var tokenChars = [
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 0 - 15
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      0,
      // 16 - 31
      0,
      1,
      0,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      1,
      1,
      0,
      1,
      1,
      0,
      // 32 - 47
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      0,
      0,
      0,
      // 48 - 63
      0,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 64 - 79
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      0,
      0,
      1,
      1,
      // 80 - 95
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      // 96 - 111
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      1,
      0,
      1,
      0,
      1,
      0
      // 112 - 127
    ];
    function isValidStatusCode(code) {
      return code >= 1e3 && code <= 1014 && code !== 1004 && code !== 1005 && code !== 1006 || code >= 3e3 && code <= 4999;
    }
    function _isValidUTF8(buf) {
      const len = buf.length;
      let i = 0;
      while (i < len) {
        if ((buf[i] & 128) === 0) {
          i++;
        } else if ((buf[i] & 224) === 192) {
          if (i + 1 === len || (buf[i + 1] & 192) !== 128 || (buf[i] & 254) === 192) {
            return false;
          }
          i += 2;
        } else if ((buf[i] & 240) === 224) {
          if (i + 2 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || buf[i] === 224 && (buf[i + 1] & 224) === 128 || // Overlong
          buf[i] === 237 && (buf[i + 1] & 224) === 160) {
            return false;
          }
          i += 3;
        } else if ((buf[i] & 248) === 240) {
          if (i + 3 >= len || (buf[i + 1] & 192) !== 128 || (buf[i + 2] & 192) !== 128 || (buf[i + 3] & 192) !== 128 || buf[i] === 240 && (buf[i + 1] & 240) === 128 || // Overlong
          buf[i] === 244 && buf[i + 1] > 143 || buf[i] > 244) {
            return false;
          }
          i += 4;
        } else {
          return false;
        }
      }
      return true;
    }
    function isBlob(value) {
      return hasBlob && typeof value === "object" && typeof value.arrayBuffer === "function" && typeof value.type === "string" && typeof value.stream === "function" && (value[Symbol.toStringTag] === "Blob" || value[Symbol.toStringTag] === "File");
    }
    module2.exports = {
      isBlob,
      isValidStatusCode,
      isValidUTF8: _isValidUTF8,
      tokenChars
    };
    if (isUtf8) {
      module2.exports.isValidUTF8 = function(buf) {
        return buf.length < 24 ? _isValidUTF8(buf) : isUtf8(buf);
      };
    } else if (!process.env.WS_NO_UTF_8_VALIDATE) {
      try {
        const isValidUTF8 = require("utf-8-validate");
        module2.exports.isValidUTF8 = function(buf) {
          return buf.length < 32 ? _isValidUTF8(buf) : isValidUTF8(buf);
        };
      } catch (e) {
      }
    }
  }
});

// node_modules/ws/lib/receiver.js
var require_receiver = __commonJS({
  "node_modules/ws/lib/receiver.js"(exports2, module2) {
    "use strict";
    var { Writable } = require("stream");
    var PerMessageDeflate = require_permessage_deflate();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      kStatusCode,
      kWebSocket
    } = require_constants();
    var { concat, toArrayBuffer, unmask } = require_buffer_util();
    var { isValidStatusCode, isValidUTF8 } = require_validation();
    var FastBuffer = Buffer[Symbol.species];
    var GET_INFO = 0;
    var GET_PAYLOAD_LENGTH_16 = 1;
    var GET_PAYLOAD_LENGTH_64 = 2;
    var GET_MASK = 3;
    var GET_DATA = 4;
    var INFLATING = 5;
    var DEFER_EVENT = 6;
    var Receiver = class extends Writable {
      /**
       * Creates a Receiver instance.
       *
       * @param {Object} [options] Options object
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {String} [options.binaryType=nodebuffer] The type for binary data
       * @param {Object} [options.extensions] An object containing the negotiated
       *     extensions
       * @param {Boolean} [options.isServer=false] Specifies whether to operate in
       *     client or server mode
       * @param {Number} [options.maxPayload=0] The maximum allowed message length
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       */
      constructor(options = {}) {
        super();
        this._allowSynchronousEvents = options.allowSynchronousEvents !== void 0 ? options.allowSynchronousEvents : true;
        this._binaryType = options.binaryType || BINARY_TYPES[0];
        this._extensions = options.extensions || {};
        this._isServer = !!options.isServer;
        this._maxPayload = options.maxPayload | 0;
        this._skipUTF8Validation = !!options.skipUTF8Validation;
        this[kWebSocket] = void 0;
        this._bufferedBytes = 0;
        this._buffers = [];
        this._compressed = false;
        this._payloadLength = 0;
        this._mask = void 0;
        this._fragmented = 0;
        this._masked = false;
        this._fin = false;
        this._opcode = 0;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragments = [];
        this._errored = false;
        this._loop = false;
        this._state = GET_INFO;
      }
      /**
       * Implements `Writable.prototype._write()`.
       *
       * @param {Buffer} chunk The chunk of data to write
       * @param {String} encoding The character encoding of `chunk`
       * @param {Function} cb Callback
       * @private
       */
      _write(chunk, encoding, cb) {
        if (this._opcode === 8 && this._state == GET_INFO) return cb();
        this._bufferedBytes += chunk.length;
        this._buffers.push(chunk);
        this.startLoop(cb);
      }
      /**
       * Consumes `n` bytes from the buffered data.
       *
       * @param {Number} n The number of bytes to consume
       * @return {Buffer} The consumed bytes
       * @private
       */
      consume(n) {
        this._bufferedBytes -= n;
        if (n === this._buffers[0].length) return this._buffers.shift();
        if (n < this._buffers[0].length) {
          const buf = this._buffers[0];
          this._buffers[0] = new FastBuffer(
            buf.buffer,
            buf.byteOffset + n,
            buf.length - n
          );
          return new FastBuffer(buf.buffer, buf.byteOffset, n);
        }
        const dst = Buffer.allocUnsafe(n);
        do {
          const buf = this._buffers[0];
          const offset = dst.length - n;
          if (n >= buf.length) {
            dst.set(this._buffers.shift(), offset);
          } else {
            dst.set(new Uint8Array(buf.buffer, buf.byteOffset, n), offset);
            this._buffers[0] = new FastBuffer(
              buf.buffer,
              buf.byteOffset + n,
              buf.length - n
            );
          }
          n -= buf.length;
        } while (n > 0);
        return dst;
      }
      /**
       * Starts the parsing loop.
       *
       * @param {Function} cb Callback
       * @private
       */
      startLoop(cb) {
        this._loop = true;
        do {
          switch (this._state) {
            case GET_INFO:
              this.getInfo(cb);
              break;
            case GET_PAYLOAD_LENGTH_16:
              this.getPayloadLength16(cb);
              break;
            case GET_PAYLOAD_LENGTH_64:
              this.getPayloadLength64(cb);
              break;
            case GET_MASK:
              this.getMask();
              break;
            case GET_DATA:
              this.getData(cb);
              break;
            case INFLATING:
            case DEFER_EVENT:
              this._loop = false;
              return;
          }
        } while (this._loop);
        if (!this._errored) cb();
      }
      /**
       * Reads the first two bytes of a frame.
       *
       * @param {Function} cb Callback
       * @private
       */
      getInfo(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        const buf = this.consume(2);
        if ((buf[0] & 48) !== 0) {
          const error = this.createError(
            RangeError,
            "RSV2 and RSV3 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_2_3"
          );
          cb(error);
          return;
        }
        const compressed = (buf[0] & 64) === 64;
        if (compressed && !this._extensions[PerMessageDeflate.extensionName]) {
          const error = this.createError(
            RangeError,
            "RSV1 must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_RSV_1"
          );
          cb(error);
          return;
        }
        this._fin = (buf[0] & 128) === 128;
        this._opcode = buf[0] & 15;
        this._payloadLength = buf[1] & 127;
        if (this._opcode === 0) {
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (!this._fragmented) {
            const error = this.createError(
              RangeError,
              "invalid opcode 0",
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._opcode = this._fragmented;
        } else if (this._opcode === 1 || this._opcode === 2) {
          if (this._fragmented) {
            const error = this.createError(
              RangeError,
              `invalid opcode ${this._opcode}`,
              true,
              1002,
              "WS_ERR_INVALID_OPCODE"
            );
            cb(error);
            return;
          }
          this._compressed = compressed;
        } else if (this._opcode > 7 && this._opcode < 11) {
          if (!this._fin) {
            const error = this.createError(
              RangeError,
              "FIN must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_FIN"
            );
            cb(error);
            return;
          }
          if (compressed) {
            const error = this.createError(
              RangeError,
              "RSV1 must be clear",
              true,
              1002,
              "WS_ERR_UNEXPECTED_RSV_1"
            );
            cb(error);
            return;
          }
          if (this._payloadLength > 125 || this._opcode === 8 && this._payloadLength === 1) {
            const error = this.createError(
              RangeError,
              `invalid payload length ${this._payloadLength}`,
              true,
              1002,
              "WS_ERR_INVALID_CONTROL_PAYLOAD_LENGTH"
            );
            cb(error);
            return;
          }
        } else {
          const error = this.createError(
            RangeError,
            `invalid opcode ${this._opcode}`,
            true,
            1002,
            "WS_ERR_INVALID_OPCODE"
          );
          cb(error);
          return;
        }
        if (!this._fin && !this._fragmented) this._fragmented = this._opcode;
        this._masked = (buf[1] & 128) === 128;
        if (this._isServer) {
          if (!this._masked) {
            const error = this.createError(
              RangeError,
              "MASK must be set",
              true,
              1002,
              "WS_ERR_EXPECTED_MASK"
            );
            cb(error);
            return;
          }
        } else if (this._masked) {
          const error = this.createError(
            RangeError,
            "MASK must be clear",
            true,
            1002,
            "WS_ERR_UNEXPECTED_MASK"
          );
          cb(error);
          return;
        }
        if (this._payloadLength === 126) this._state = GET_PAYLOAD_LENGTH_16;
        else if (this._payloadLength === 127) this._state = GET_PAYLOAD_LENGTH_64;
        else this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+16).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength16(cb) {
        if (this._bufferedBytes < 2) {
          this._loop = false;
          return;
        }
        this._payloadLength = this.consume(2).readUInt16BE(0);
        this.haveLength(cb);
      }
      /**
       * Gets extended payload length (7+64).
       *
       * @param {Function} cb Callback
       * @private
       */
      getPayloadLength64(cb) {
        if (this._bufferedBytes < 8) {
          this._loop = false;
          return;
        }
        const buf = this.consume(8);
        const num = buf.readUInt32BE(0);
        if (num > Math.pow(2, 53 - 32) - 1) {
          const error = this.createError(
            RangeError,
            "Unsupported WebSocket frame: payload length > 2^53 - 1",
            false,
            1009,
            "WS_ERR_UNSUPPORTED_DATA_PAYLOAD_LENGTH"
          );
          cb(error);
          return;
        }
        this._payloadLength = num * Math.pow(2, 32) + buf.readUInt32BE(4);
        this.haveLength(cb);
      }
      /**
       * Payload length has been read.
       *
       * @param {Function} cb Callback
       * @private
       */
      haveLength(cb) {
        if (this._payloadLength && this._opcode < 8) {
          this._totalPayloadLength += this._payloadLength;
          if (this._totalPayloadLength > this._maxPayload && this._maxPayload > 0) {
            const error = this.createError(
              RangeError,
              "Max payload size exceeded",
              false,
              1009,
              "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
            );
            cb(error);
            return;
          }
        }
        if (this._masked) this._state = GET_MASK;
        else this._state = GET_DATA;
      }
      /**
       * Reads mask bytes.
       *
       * @private
       */
      getMask() {
        if (this._bufferedBytes < 4) {
          this._loop = false;
          return;
        }
        this._mask = this.consume(4);
        this._state = GET_DATA;
      }
      /**
       * Reads data bytes.
       *
       * @param {Function} cb Callback
       * @private
       */
      getData(cb) {
        let data = EMPTY_BUFFER;
        if (this._payloadLength) {
          if (this._bufferedBytes < this._payloadLength) {
            this._loop = false;
            return;
          }
          data = this.consume(this._payloadLength);
          if (this._masked && (this._mask[0] | this._mask[1] | this._mask[2] | this._mask[3]) !== 0) {
            unmask(data, this._mask);
          }
        }
        if (this._opcode > 7) {
          this.controlMessage(data, cb);
          return;
        }
        if (this._compressed) {
          this._state = INFLATING;
          this.decompress(data, cb);
          return;
        }
        if (data.length) {
          this._messageLength = this._totalPayloadLength;
          this._fragments.push(data);
        }
        this.dataMessage(cb);
      }
      /**
       * Decompresses data.
       *
       * @param {Buffer} data Compressed data
       * @param {Function} cb Callback
       * @private
       */
      decompress(data, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        perMessageDeflate.decompress(data, this._fin, (err, buf) => {
          if (err) return cb(err);
          if (buf.length) {
            this._messageLength += buf.length;
            if (this._messageLength > this._maxPayload && this._maxPayload > 0) {
              const error = this.createError(
                RangeError,
                "Max payload size exceeded",
                false,
                1009,
                "WS_ERR_UNSUPPORTED_MESSAGE_LENGTH"
              );
              cb(error);
              return;
            }
            this._fragments.push(buf);
          }
          this.dataMessage(cb);
          if (this._state === GET_INFO) this.startLoop(cb);
        });
      }
      /**
       * Handles a data message.
       *
       * @param {Function} cb Callback
       * @private
       */
      dataMessage(cb) {
        if (!this._fin) {
          this._state = GET_INFO;
          return;
        }
        const messageLength = this._messageLength;
        const fragments = this._fragments;
        this._totalPayloadLength = 0;
        this._messageLength = 0;
        this._fragmented = 0;
        this._fragments = [];
        if (this._opcode === 2) {
          let data;
          if (this._binaryType === "nodebuffer") {
            data = concat(fragments, messageLength);
          } else if (this._binaryType === "arraybuffer") {
            data = toArrayBuffer(concat(fragments, messageLength));
          } else if (this._binaryType === "blob") {
            data = new Blob(fragments);
          } else {
            data = fragments;
          }
          if (this._allowSynchronousEvents) {
            this.emit("message", data, true);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", data, true);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        } else {
          const buf = concat(fragments, messageLength);
          if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
            const error = this.createError(
              Error,
              "invalid UTF-8 sequence",
              true,
              1007,
              "WS_ERR_INVALID_UTF8"
            );
            cb(error);
            return;
          }
          if (this._state === INFLATING || this._allowSynchronousEvents) {
            this.emit("message", buf, false);
            this._state = GET_INFO;
          } else {
            this._state = DEFER_EVENT;
            setImmediate(() => {
              this.emit("message", buf, false);
              this._state = GET_INFO;
              this.startLoop(cb);
            });
          }
        }
      }
      /**
       * Handles a control message.
       *
       * @param {Buffer} data Data to handle
       * @return {(Error|RangeError|undefined)} A possible error
       * @private
       */
      controlMessage(data, cb) {
        if (this._opcode === 8) {
          if (data.length === 0) {
            this._loop = false;
            this.emit("conclude", 1005, EMPTY_BUFFER);
            this.end();
          } else {
            const code = data.readUInt16BE(0);
            if (!isValidStatusCode(code)) {
              const error = this.createError(
                RangeError,
                `invalid status code ${code}`,
                true,
                1002,
                "WS_ERR_INVALID_CLOSE_CODE"
              );
              cb(error);
              return;
            }
            const buf = new FastBuffer(
              data.buffer,
              data.byteOffset + 2,
              data.length - 2
            );
            if (!this._skipUTF8Validation && !isValidUTF8(buf)) {
              const error = this.createError(
                Error,
                "invalid UTF-8 sequence",
                true,
                1007,
                "WS_ERR_INVALID_UTF8"
              );
              cb(error);
              return;
            }
            this._loop = false;
            this.emit("conclude", code, buf);
            this.end();
          }
          this._state = GET_INFO;
          return;
        }
        if (this._allowSynchronousEvents) {
          this.emit(this._opcode === 9 ? "ping" : "pong", data);
          this._state = GET_INFO;
        } else {
          this._state = DEFER_EVENT;
          setImmediate(() => {
            this.emit(this._opcode === 9 ? "ping" : "pong", data);
            this._state = GET_INFO;
            this.startLoop(cb);
          });
        }
      }
      /**
       * Builds an error object.
       *
       * @param {function(new:Error|RangeError)} ErrorCtor The error constructor
       * @param {String} message The error message
       * @param {Boolean} prefix Specifies whether or not to add a default prefix to
       *     `message`
       * @param {Number} statusCode The status code
       * @param {String} errorCode The exposed error code
       * @return {(Error|RangeError)} The error
       * @private
       */
      createError(ErrorCtor, message, prefix, statusCode, errorCode) {
        this._loop = false;
        this._errored = true;
        const err = new ErrorCtor(
          prefix ? `Invalid WebSocket frame: ${message}` : message
        );
        Error.captureStackTrace(err, this.createError);
        err.code = errorCode;
        err[kStatusCode] = statusCode;
        return err;
      }
    };
    module2.exports = Receiver;
  }
});

// node_modules/ws/lib/sender.js
var require_sender = __commonJS({
  "node_modules/ws/lib/sender.js"(exports2, module2) {
    "use strict";
    var { Duplex } = require("stream");
    var { randomFillSync } = require("crypto");
    var PerMessageDeflate = require_permessage_deflate();
    var { EMPTY_BUFFER, kWebSocket, NOOP } = require_constants();
    var { isBlob, isValidStatusCode } = require_validation();
    var { mask: applyMask, toBuffer } = require_buffer_util();
    var kByteLength = /* @__PURE__ */ Symbol("kByteLength");
    var maskBuffer = Buffer.alloc(4);
    var RANDOM_POOL_SIZE = 8 * 1024;
    var randomPool;
    var randomPoolPointer = RANDOM_POOL_SIZE;
    var DEFAULT = 0;
    var DEFLATING = 1;
    var GET_BLOB_DATA = 2;
    var Sender = class _Sender {
      /**
       * Creates a Sender instance.
       *
       * @param {Duplex} socket The connection socket
       * @param {Object} [extensions] An object containing the negotiated extensions
       * @param {Function} [generateMask] The function used to generate the masking
       *     key
       */
      constructor(socket, extensions, generateMask) {
        this._extensions = extensions || {};
        if (generateMask) {
          this._generateMask = generateMask;
          this._maskBuffer = Buffer.alloc(4);
        }
        this._socket = socket;
        this._firstFragment = true;
        this._compress = false;
        this._bufferedBytes = 0;
        this._queue = [];
        this._state = DEFAULT;
        this.onerror = NOOP;
        this[kWebSocket] = void 0;
      }
      /**
       * Frames a piece of data according to the HyBi WebSocket protocol.
       *
       * @param {(Buffer|String)} data The data to frame
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @return {(Buffer|String)[]} The framed data
       * @public
       */
      static frame(data, options) {
        let mask;
        let merge = false;
        let offset = 2;
        let skipMasking = false;
        if (options.mask) {
          mask = options.maskBuffer || maskBuffer;
          if (options.generateMask) {
            options.generateMask(mask);
          } else {
            if (randomPoolPointer === RANDOM_POOL_SIZE) {
              if (randomPool === void 0) {
                randomPool = Buffer.alloc(RANDOM_POOL_SIZE);
              }
              randomFillSync(randomPool, 0, RANDOM_POOL_SIZE);
              randomPoolPointer = 0;
            }
            mask[0] = randomPool[randomPoolPointer++];
            mask[1] = randomPool[randomPoolPointer++];
            mask[2] = randomPool[randomPoolPointer++];
            mask[3] = randomPool[randomPoolPointer++];
          }
          skipMasking = (mask[0] | mask[1] | mask[2] | mask[3]) === 0;
          offset = 6;
        }
        let dataLength;
        if (typeof data === "string") {
          if ((!options.mask || skipMasking) && options[kByteLength] !== void 0) {
            dataLength = options[kByteLength];
          } else {
            data = Buffer.from(data);
            dataLength = data.length;
          }
        } else {
          dataLength = data.length;
          merge = options.mask && options.readOnly && !skipMasking;
        }
        let payloadLength = dataLength;
        if (dataLength >= 65536) {
          offset += 8;
          payloadLength = 127;
        } else if (dataLength > 125) {
          offset += 2;
          payloadLength = 126;
        }
        const target = Buffer.allocUnsafe(merge ? dataLength + offset : offset);
        target[0] = options.fin ? options.opcode | 128 : options.opcode;
        if (options.rsv1) target[0] |= 64;
        target[1] = payloadLength;
        if (payloadLength === 126) {
          target.writeUInt16BE(dataLength, 2);
        } else if (payloadLength === 127) {
          target[2] = target[3] = 0;
          target.writeUIntBE(dataLength, 4, 6);
        }
        if (!options.mask) return [target, data];
        target[1] |= 128;
        target[offset - 4] = mask[0];
        target[offset - 3] = mask[1];
        target[offset - 2] = mask[2];
        target[offset - 1] = mask[3];
        if (skipMasking) return [target, data];
        if (merge) {
          applyMask(data, mask, target, offset, dataLength);
          return [target];
        }
        applyMask(data, mask, data, 0, dataLength);
        return [target, data];
      }
      /**
       * Sends a close message to the other peer.
       *
       * @param {Number} [code] The status code component of the body
       * @param {(String|Buffer)} [data] The message component of the body
       * @param {Boolean} [mask=false] Specifies whether or not to mask the message
       * @param {Function} [cb] Callback
       * @public
       */
      close(code, data, mask, cb) {
        let buf;
        if (code === void 0) {
          buf = EMPTY_BUFFER;
        } else if (typeof code !== "number" || !isValidStatusCode(code)) {
          throw new TypeError("First argument must be a valid error code number");
        } else if (data === void 0 || !data.length) {
          buf = Buffer.allocUnsafe(2);
          buf.writeUInt16BE(code, 0);
        } else {
          const length = Buffer.byteLength(data);
          if (length > 123) {
            throw new RangeError("The message must not be greater than 123 bytes");
          }
          buf = Buffer.allocUnsafe(2 + length);
          buf.writeUInt16BE(code, 0);
          if (typeof data === "string") {
            buf.write(data, 2);
          } else {
            buf.set(data, 2);
          }
        }
        const options = {
          [kByteLength]: buf.length,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 8,
          readOnly: false,
          rsv1: false
        };
        if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, buf, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(buf, options), cb);
        }
      }
      /**
       * Sends a ping message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      ping(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 9,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a pong message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Boolean} [mask=false] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback
       * @public
       */
      pong(data, mask, cb) {
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (byteLength > 125) {
          throw new RangeError("The data size must not be greater than 125 bytes");
        }
        const options = {
          [kByteLength]: byteLength,
          fin: true,
          generateMask: this._generateMask,
          mask,
          maskBuffer: this._maskBuffer,
          opcode: 10,
          readOnly,
          rsv1: false
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, false, options, cb]);
          } else {
            this.getBlobData(data, false, options, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, false, options, cb]);
        } else {
          this.sendFrame(_Sender.frame(data, options), cb);
        }
      }
      /**
       * Sends a data message to the other peer.
       *
       * @param {*} data The message to send
       * @param {Object} options Options object
       * @param {Boolean} [options.binary=false] Specifies whether `data` is binary
       *     or text
       * @param {Boolean} [options.compress=false] Specifies whether or not to
       *     compress `data`
       * @param {Boolean} [options.fin=false] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Function} [cb] Callback
       * @public
       */
      send(data, options, cb) {
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        let opcode = options.binary ? 2 : 1;
        let rsv1 = options.compress;
        let byteLength;
        let readOnly;
        if (typeof data === "string") {
          byteLength = Buffer.byteLength(data);
          readOnly = false;
        } else if (isBlob(data)) {
          byteLength = data.size;
          readOnly = false;
        } else {
          data = toBuffer(data);
          byteLength = data.length;
          readOnly = toBuffer.readOnly;
        }
        if (this._firstFragment) {
          this._firstFragment = false;
          if (rsv1 && perMessageDeflate && perMessageDeflate.params[perMessageDeflate._isServer ? "server_no_context_takeover" : "client_no_context_takeover"]) {
            rsv1 = byteLength >= perMessageDeflate._threshold;
          }
          this._compress = rsv1;
        } else {
          rsv1 = false;
          opcode = 0;
        }
        if (options.fin) this._firstFragment = true;
        const opts = {
          [kByteLength]: byteLength,
          fin: options.fin,
          generateMask: this._generateMask,
          mask: options.mask,
          maskBuffer: this._maskBuffer,
          opcode,
          readOnly,
          rsv1
        };
        if (isBlob(data)) {
          if (this._state !== DEFAULT) {
            this.enqueue([this.getBlobData, data, this._compress, opts, cb]);
          } else {
            this.getBlobData(data, this._compress, opts, cb);
          }
        } else if (this._state !== DEFAULT) {
          this.enqueue([this.dispatch, data, this._compress, opts, cb]);
        } else {
          this.dispatch(data, this._compress, opts, cb);
        }
      }
      /**
       * Gets the contents of a blob as binary data.
       *
       * @param {Blob} blob The blob
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     the data
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      getBlobData(blob, compress, options, cb) {
        this._bufferedBytes += options[kByteLength];
        this._state = GET_BLOB_DATA;
        blob.arrayBuffer().then((arrayBuffer) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while the blob was being read"
            );
            process.nextTick(callCallbacks, this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          const data = toBuffer(arrayBuffer);
          if (!compress) {
            this._state = DEFAULT;
            this.sendFrame(_Sender.frame(data, options), cb);
            this.dequeue();
          } else {
            this.dispatch(data, compress, options, cb);
          }
        }).catch((err) => {
          process.nextTick(onError, this, err, cb);
        });
      }
      /**
       * Dispatches a message.
       *
       * @param {(Buffer|String)} data The message to send
       * @param {Boolean} [compress=false] Specifies whether or not to compress
       *     `data`
       * @param {Object} options Options object
       * @param {Boolean} [options.fin=false] Specifies whether or not to set the
       *     FIN bit
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Boolean} [options.mask=false] Specifies whether or not to mask
       *     `data`
       * @param {Buffer} [options.maskBuffer] The buffer used to store the masking
       *     key
       * @param {Number} options.opcode The opcode
       * @param {Boolean} [options.readOnly=false] Specifies whether `data` can be
       *     modified
       * @param {Boolean} [options.rsv1=false] Specifies whether or not to set the
       *     RSV1 bit
       * @param {Function} [cb] Callback
       * @private
       */
      dispatch(data, compress, options, cb) {
        if (!compress) {
          this.sendFrame(_Sender.frame(data, options), cb);
          return;
        }
        const perMessageDeflate = this._extensions[PerMessageDeflate.extensionName];
        this._bufferedBytes += options[kByteLength];
        this._state = DEFLATING;
        perMessageDeflate.compress(data, options.fin, (_, buf) => {
          if (this._socket.destroyed) {
            const err = new Error(
              "The socket was closed while data was being compressed"
            );
            callCallbacks(this, err, cb);
            return;
          }
          this._bufferedBytes -= options[kByteLength];
          this._state = DEFAULT;
          options.readOnly = false;
          this.sendFrame(_Sender.frame(buf, options), cb);
          this.dequeue();
        });
      }
      /**
       * Executes queued send operations.
       *
       * @private
       */
      dequeue() {
        while (this._state === DEFAULT && this._queue.length) {
          const params = this._queue.shift();
          this._bufferedBytes -= params[3][kByteLength];
          Reflect.apply(params[0], this, params.slice(1));
        }
      }
      /**
       * Enqueues a send operation.
       *
       * @param {Array} params Send operation parameters.
       * @private
       */
      enqueue(params) {
        this._bufferedBytes += params[3][kByteLength];
        this._queue.push(params);
      }
      /**
       * Sends a frame.
       *
       * @param {(Buffer | String)[]} list The frame to send
       * @param {Function} [cb] Callback
       * @private
       */
      sendFrame(list, cb) {
        if (list.length === 2) {
          this._socket.cork();
          this._socket.write(list[0]);
          this._socket.write(list[1], cb);
          this._socket.uncork();
        } else {
          this._socket.write(list[0], cb);
        }
      }
    };
    module2.exports = Sender;
    function callCallbacks(sender, err, cb) {
      if (typeof cb === "function") cb(err);
      for (let i = 0; i < sender._queue.length; i++) {
        const params = sender._queue[i];
        const callback = params[params.length - 1];
        if (typeof callback === "function") callback(err);
      }
    }
    function onError(sender, err, cb) {
      callCallbacks(sender, err, cb);
      sender.onerror(err);
    }
  }
});

// node_modules/ws/lib/event-target.js
var require_event_target = __commonJS({
  "node_modules/ws/lib/event-target.js"(exports2, module2) {
    "use strict";
    var { kForOnEventAttribute, kListener } = require_constants();
    var kCode = /* @__PURE__ */ Symbol("kCode");
    var kData = /* @__PURE__ */ Symbol("kData");
    var kError = /* @__PURE__ */ Symbol("kError");
    var kMessage = /* @__PURE__ */ Symbol("kMessage");
    var kReason = /* @__PURE__ */ Symbol("kReason");
    var kTarget = /* @__PURE__ */ Symbol("kTarget");
    var kType = /* @__PURE__ */ Symbol("kType");
    var kWasClean = /* @__PURE__ */ Symbol("kWasClean");
    var Event = class {
      /**
       * Create a new `Event`.
       *
       * @param {String} type The name of the event
       * @throws {TypeError} If the `type` argument is not specified
       */
      constructor(type) {
        this[kTarget] = null;
        this[kType] = type;
      }
      /**
       * @type {*}
       */
      get target() {
        return this[kTarget];
      }
      /**
       * @type {String}
       */
      get type() {
        return this[kType];
      }
    };
    Object.defineProperty(Event.prototype, "target", { enumerable: true });
    Object.defineProperty(Event.prototype, "type", { enumerable: true });
    var CloseEvent = class extends Event {
      /**
       * Create a new `CloseEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {Number} [options.code=0] The status code explaining why the
       *     connection was closed
       * @param {String} [options.reason=''] A human-readable string explaining why
       *     the connection was closed
       * @param {Boolean} [options.wasClean=false] Indicates whether or not the
       *     connection was cleanly closed
       */
      constructor(type, options = {}) {
        super(type);
        this[kCode] = options.code === void 0 ? 0 : options.code;
        this[kReason] = options.reason === void 0 ? "" : options.reason;
        this[kWasClean] = options.wasClean === void 0 ? false : options.wasClean;
      }
      /**
       * @type {Number}
       */
      get code() {
        return this[kCode];
      }
      /**
       * @type {String}
       */
      get reason() {
        return this[kReason];
      }
      /**
       * @type {Boolean}
       */
      get wasClean() {
        return this[kWasClean];
      }
    };
    Object.defineProperty(CloseEvent.prototype, "code", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "reason", { enumerable: true });
    Object.defineProperty(CloseEvent.prototype, "wasClean", { enumerable: true });
    var ErrorEvent = class extends Event {
      /**
       * Create a new `ErrorEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.error=null] The error that generated this event
       * @param {String} [options.message=''] The error message
       */
      constructor(type, options = {}) {
        super(type);
        this[kError] = options.error === void 0 ? null : options.error;
        this[kMessage] = options.message === void 0 ? "" : options.message;
      }
      /**
       * @type {*}
       */
      get error() {
        return this[kError];
      }
      /**
       * @type {String}
       */
      get message() {
        return this[kMessage];
      }
    };
    Object.defineProperty(ErrorEvent.prototype, "error", { enumerable: true });
    Object.defineProperty(ErrorEvent.prototype, "message", { enumerable: true });
    var MessageEvent = class extends Event {
      /**
       * Create a new `MessageEvent`.
       *
       * @param {String} type The name of the event
       * @param {Object} [options] A dictionary object that allows for setting
       *     attributes via object members of the same name
       * @param {*} [options.data=null] The message content
       */
      constructor(type, options = {}) {
        super(type);
        this[kData] = options.data === void 0 ? null : options.data;
      }
      /**
       * @type {*}
       */
      get data() {
        return this[kData];
      }
    };
    Object.defineProperty(MessageEvent.prototype, "data", { enumerable: true });
    var EventTarget = {
      /**
       * Register an event listener.
       *
       * @param {String} type A string representing the event type to listen for
       * @param {(Function|Object)} handler The listener to add
       * @param {Object} [options] An options object specifies characteristics about
       *     the event listener
       * @param {Boolean} [options.once=false] A `Boolean` indicating that the
       *     listener should be invoked at most once after being added. If `true`,
       *     the listener would be automatically removed when invoked.
       * @public
       */
      addEventListener(type, handler, options = {}) {
        for (const listener of this.listeners(type)) {
          if (!options[kForOnEventAttribute] && listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            return;
          }
        }
        let wrapper;
        if (type === "message") {
          wrapper = function onMessage(data, isBinary) {
            const event = new MessageEvent("message", {
              data: isBinary ? data : data.toString()
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "close") {
          wrapper = function onClose(code, message) {
            const event = new CloseEvent("close", {
              code,
              reason: message.toString(),
              wasClean: this._closeFrameReceived && this._closeFrameSent
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "error") {
          wrapper = function onError(error) {
            const event = new ErrorEvent("error", {
              error,
              message: error.message
            });
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else if (type === "open") {
          wrapper = function onOpen() {
            const event = new Event("open");
            event[kTarget] = this;
            callListener(handler, this, event);
          };
        } else {
          return;
        }
        wrapper[kForOnEventAttribute] = !!options[kForOnEventAttribute];
        wrapper[kListener] = handler;
        if (options.once) {
          this.once(type, wrapper);
        } else {
          this.on(type, wrapper);
        }
      },
      /**
       * Remove an event listener.
       *
       * @param {String} type A string representing the event type to remove
       * @param {(Function|Object)} handler The listener to remove
       * @public
       */
      removeEventListener(type, handler) {
        for (const listener of this.listeners(type)) {
          if (listener[kListener] === handler && !listener[kForOnEventAttribute]) {
            this.removeListener(type, listener);
            break;
          }
        }
      }
    };
    module2.exports = {
      CloseEvent,
      ErrorEvent,
      Event,
      EventTarget,
      MessageEvent
    };
    function callListener(listener, thisArg, event) {
      if (typeof listener === "object" && listener.handleEvent) {
        listener.handleEvent.call(listener, event);
      } else {
        listener.call(thisArg, event);
      }
    }
  }
});

// node_modules/ws/lib/extension.js
var require_extension = __commonJS({
  "node_modules/ws/lib/extension.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function push(dest, name, elem) {
      if (dest[name] === void 0) dest[name] = [elem];
      else dest[name].push(elem);
    }
    function parse(header) {
      const offers = /* @__PURE__ */ Object.create(null);
      let params = /* @__PURE__ */ Object.create(null);
      let mustUnescape = false;
      let isEscaping = false;
      let inQuotes = false;
      let extensionName;
      let paramName;
      let start = -1;
      let code = -1;
      let end = -1;
      let i = 0;
      for (; i < header.length; i++) {
        code = header.charCodeAt(i);
        if (extensionName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (i !== 0 && (code === 32 || code === 9)) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            const name = header.slice(start, end);
            if (code === 44) {
              push(offers, name, params);
              params = /* @__PURE__ */ Object.create(null);
            } else {
              extensionName = name;
            }
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else if (paramName === void 0) {
          if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (code === 32 || code === 9) {
            if (end === -1 && start !== -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            push(params, header.slice(start, end), true);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            start = end = -1;
          } else if (code === 61 && start !== -1 && end === -1) {
            paramName = header.slice(start, i);
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        } else {
          if (isEscaping) {
            if (tokenChars[code] !== 1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (start === -1) start = i;
            else if (!mustUnescape) mustUnescape = true;
            isEscaping = false;
          } else if (inQuotes) {
            if (tokenChars[code] === 1) {
              if (start === -1) start = i;
            } else if (code === 34 && start !== -1) {
              inQuotes = false;
              end = i;
            } else if (code === 92) {
              isEscaping = true;
            } else {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
          } else if (code === 34 && header.charCodeAt(i - 1) === 61) {
            inQuotes = true;
          } else if (end === -1 && tokenChars[code] === 1) {
            if (start === -1) start = i;
          } else if (start !== -1 && (code === 32 || code === 9)) {
            if (end === -1) end = i;
          } else if (code === 59 || code === 44) {
            if (start === -1) {
              throw new SyntaxError(`Unexpected character at index ${i}`);
            }
            if (end === -1) end = i;
            let value = header.slice(start, end);
            if (mustUnescape) {
              value = value.replace(/\\/g, "");
              mustUnescape = false;
            }
            push(params, paramName, value);
            if (code === 44) {
              push(offers, extensionName, params);
              params = /* @__PURE__ */ Object.create(null);
              extensionName = void 0;
            }
            paramName = void 0;
            start = end = -1;
          } else {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
        }
      }
      if (start === -1 || inQuotes || code === 32 || code === 9) {
        throw new SyntaxError("Unexpected end of input");
      }
      if (end === -1) end = i;
      const token = header.slice(start, end);
      if (extensionName === void 0) {
        push(offers, token, params);
      } else {
        if (paramName === void 0) {
          push(params, token, true);
        } else if (mustUnescape) {
          push(params, paramName, token.replace(/\\/g, ""));
        } else {
          push(params, paramName, token);
        }
        push(offers, extensionName, params);
      }
      return offers;
    }
    function format(extensions) {
      return Object.keys(extensions).map((extension) => {
        let configurations = extensions[extension];
        if (!Array.isArray(configurations)) configurations = [configurations];
        return configurations.map((params) => {
          return [extension].concat(
            Object.keys(params).map((k) => {
              let values = params[k];
              if (!Array.isArray(values)) values = [values];
              return values.map((v) => v === true ? k : `${k}=${v}`).join("; ");
            })
          ).join("; ");
        }).join(", ");
      }).join(", ");
    }
    module2.exports = { format, parse };
  }
});

// node_modules/ws/lib/websocket.js
var require_websocket = __commonJS({
  "node_modules/ws/lib/websocket.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var https = require("https");
    var http = require("http");
    var net = require("net");
    var tls = require("tls");
    var { randomBytes, createHash } = require("crypto");
    var { Duplex, Readable } = require("stream");
    var { URL: URL2 } = require("url");
    var PerMessageDeflate = require_permessage_deflate();
    var Receiver = require_receiver();
    var Sender = require_sender();
    var { isBlob } = require_validation();
    var {
      BINARY_TYPES,
      EMPTY_BUFFER,
      GUID,
      kForOnEventAttribute,
      kListener,
      kStatusCode,
      kWebSocket,
      NOOP
    } = require_constants();
    var {
      EventTarget: { addEventListener, removeEventListener }
    } = require_event_target();
    var { format, parse } = require_extension();
    var { toBuffer } = require_buffer_util();
    var closeTimeout = 30 * 1e3;
    var kAborted = /* @__PURE__ */ Symbol("kAborted");
    var protocolVersions = [8, 13];
    var readyStates = ["CONNECTING", "OPEN", "CLOSING", "CLOSED"];
    var subprotocolRegex = /^[!#$%&'*+\-.0-9A-Z^_`|a-z~]+$/;
    var WebSocket2 = class _WebSocket extends EventEmitter {
      /**
       * Create a new `WebSocket`.
       *
       * @param {(String|URL)} address The URL to which to connect
       * @param {(String|String[])} [protocols] The subprotocols
       * @param {Object} [options] Connection options
       */
      constructor(address, protocols, options) {
        super();
        this._binaryType = BINARY_TYPES[0];
        this._closeCode = 1006;
        this._closeFrameReceived = false;
        this._closeFrameSent = false;
        this._closeMessage = EMPTY_BUFFER;
        this._closeTimer = null;
        this._errorEmitted = false;
        this._extensions = {};
        this._paused = false;
        this._protocol = "";
        this._readyState = _WebSocket.CONNECTING;
        this._receiver = null;
        this._sender = null;
        this._socket = null;
        if (address !== null) {
          this._bufferedAmount = 0;
          this._isServer = false;
          this._redirects = 0;
          if (protocols === void 0) {
            protocols = [];
          } else if (!Array.isArray(protocols)) {
            if (typeof protocols === "object" && protocols !== null) {
              options = protocols;
              protocols = [];
            } else {
              protocols = [protocols];
            }
          }
          initAsClient(this, address, protocols, options);
        } else {
          this._autoPong = options.autoPong;
          this._isServer = true;
        }
      }
      /**
       * For historical reasons, the custom "nodebuffer" type is used by the default
       * instead of "blob".
       *
       * @type {String}
       */
      get binaryType() {
        return this._binaryType;
      }
      set binaryType(type) {
        if (!BINARY_TYPES.includes(type)) return;
        this._binaryType = type;
        if (this._receiver) this._receiver._binaryType = type;
      }
      /**
       * @type {Number}
       */
      get bufferedAmount() {
        if (!this._socket) return this._bufferedAmount;
        return this._socket._writableState.length + this._sender._bufferedBytes;
      }
      /**
       * @type {String}
       */
      get extensions() {
        return Object.keys(this._extensions).join();
      }
      /**
       * @type {Boolean}
       */
      get isPaused() {
        return this._paused;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onclose() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onerror() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onopen() {
        return null;
      }
      /**
       * @type {Function}
       */
      /* istanbul ignore next */
      get onmessage() {
        return null;
      }
      /**
       * @type {String}
       */
      get protocol() {
        return this._protocol;
      }
      /**
       * @type {Number}
       */
      get readyState() {
        return this._readyState;
      }
      /**
       * @type {String}
       */
      get url() {
        return this._url;
      }
      /**
       * Set up the socket and the internal resources.
       *
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Object} options Options object
       * @param {Boolean} [options.allowSynchronousEvents=false] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Function} [options.generateMask] The function used to generate the
       *     masking key
       * @param {Number} [options.maxPayload=0] The maximum allowed message size
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @private
       */
      setSocket(socket, head, options) {
        const receiver = new Receiver({
          allowSynchronousEvents: options.allowSynchronousEvents,
          binaryType: this.binaryType,
          extensions: this._extensions,
          isServer: this._isServer,
          maxPayload: options.maxPayload,
          skipUTF8Validation: options.skipUTF8Validation
        });
        const sender = new Sender(socket, this._extensions, options.generateMask);
        this._receiver = receiver;
        this._sender = sender;
        this._socket = socket;
        receiver[kWebSocket] = this;
        sender[kWebSocket] = this;
        socket[kWebSocket] = this;
        receiver.on("conclude", receiverOnConclude);
        receiver.on("drain", receiverOnDrain);
        receiver.on("error", receiverOnError);
        receiver.on("message", receiverOnMessage);
        receiver.on("ping", receiverOnPing);
        receiver.on("pong", receiverOnPong);
        sender.onerror = senderOnError;
        if (socket.setTimeout) socket.setTimeout(0);
        if (socket.setNoDelay) socket.setNoDelay();
        if (head.length > 0) socket.unshift(head);
        socket.on("close", socketOnClose);
        socket.on("data", socketOnData);
        socket.on("end", socketOnEnd);
        socket.on("error", socketOnError);
        this._readyState = _WebSocket.OPEN;
        this.emit("open");
      }
      /**
       * Emit the `'close'` event.
       *
       * @private
       */
      emitClose() {
        if (!this._socket) {
          this._readyState = _WebSocket.CLOSED;
          this.emit("close", this._closeCode, this._closeMessage);
          return;
        }
        if (this._extensions[PerMessageDeflate.extensionName]) {
          this._extensions[PerMessageDeflate.extensionName].cleanup();
        }
        this._receiver.removeAllListeners();
        this._readyState = _WebSocket.CLOSED;
        this.emit("close", this._closeCode, this._closeMessage);
      }
      /**
       * Start a closing handshake.
       *
       *          +----------+   +-----------+   +----------+
       *     - - -|ws.close()|-->|close frame|-->|ws.close()|- - -
       *    |     +----------+   +-----------+   +----------+     |
       *          +----------+   +-----------+         |
       * CLOSING  |ws.close()|<--|close frame|<--+-----+       CLOSING
       *          +----------+   +-----------+   |
       *    |           |                        |   +---+        |
       *                +------------------------+-->|fin| - - - -
       *    |         +---+                      |   +---+
       *     - - - - -|fin|<---------------------+
       *              +---+
       *
       * @param {Number} [code] Status code explaining why the connection is closing
       * @param {(String|Buffer)} [data] The reason why the connection is
       *     closing
       * @public
       */
      close(code, data) {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this.readyState === _WebSocket.CLOSING) {
          if (this._closeFrameSent && (this._closeFrameReceived || this._receiver._writableState.errorEmitted)) {
            this._socket.end();
          }
          return;
        }
        this._readyState = _WebSocket.CLOSING;
        this._sender.close(code, data, !this._isServer, (err) => {
          if (err) return;
          this._closeFrameSent = true;
          if (this._closeFrameReceived || this._receiver._writableState.errorEmitted) {
            this._socket.end();
          }
        });
        setCloseTimer(this);
      }
      /**
       * Pause the socket.
       *
       * @public
       */
      pause() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = true;
        this._socket.pause();
      }
      /**
       * Send a ping.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the ping is sent
       * @public
       */
      ping(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.ping(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Send a pong.
       *
       * @param {*} [data] The data to send
       * @param {Boolean} [mask] Indicates whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when the pong is sent
       * @public
       */
      pong(data, mask, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof data === "function") {
          cb = data;
          data = mask = void 0;
        } else if (typeof mask === "function") {
          cb = mask;
          mask = void 0;
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        if (mask === void 0) mask = !this._isServer;
        this._sender.pong(data || EMPTY_BUFFER, mask, cb);
      }
      /**
       * Resume the socket.
       *
       * @public
       */
      resume() {
        if (this.readyState === _WebSocket.CONNECTING || this.readyState === _WebSocket.CLOSED) {
          return;
        }
        this._paused = false;
        if (!this._receiver._writableState.needDrain) this._socket.resume();
      }
      /**
       * Send a data message.
       *
       * @param {*} data The message to send
       * @param {Object} [options] Options object
       * @param {Boolean} [options.binary] Specifies whether `data` is binary or
       *     text
       * @param {Boolean} [options.compress] Specifies whether or not to compress
       *     `data`
       * @param {Boolean} [options.fin=true] Specifies whether the fragment is the
       *     last one
       * @param {Boolean} [options.mask] Specifies whether or not to mask `data`
       * @param {Function} [cb] Callback which is executed when data is written out
       * @public
       */
      send(data, options, cb) {
        if (this.readyState === _WebSocket.CONNECTING) {
          throw new Error("WebSocket is not open: readyState 0 (CONNECTING)");
        }
        if (typeof options === "function") {
          cb = options;
          options = {};
        }
        if (typeof data === "number") data = data.toString();
        if (this.readyState !== _WebSocket.OPEN) {
          sendAfterClose(this, data, cb);
          return;
        }
        const opts = {
          binary: typeof data !== "string",
          mask: !this._isServer,
          compress: true,
          fin: true,
          ...options
        };
        if (!this._extensions[PerMessageDeflate.extensionName]) {
          opts.compress = false;
        }
        this._sender.send(data || EMPTY_BUFFER, opts, cb);
      }
      /**
       * Forcibly close the connection.
       *
       * @public
       */
      terminate() {
        if (this.readyState === _WebSocket.CLOSED) return;
        if (this.readyState === _WebSocket.CONNECTING) {
          const msg = "WebSocket was closed before the connection was established";
          abortHandshake(this, this._req, msg);
          return;
        }
        if (this._socket) {
          this._readyState = _WebSocket.CLOSING;
          this._socket.destroy();
        }
      }
    };
    Object.defineProperty(WebSocket2, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket2.prototype, "CONNECTING", {
      enumerable: true,
      value: readyStates.indexOf("CONNECTING")
    });
    Object.defineProperty(WebSocket2, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket2.prototype, "OPEN", {
      enumerable: true,
      value: readyStates.indexOf("OPEN")
    });
    Object.defineProperty(WebSocket2, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket2.prototype, "CLOSING", {
      enumerable: true,
      value: readyStates.indexOf("CLOSING")
    });
    Object.defineProperty(WebSocket2, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    Object.defineProperty(WebSocket2.prototype, "CLOSED", {
      enumerable: true,
      value: readyStates.indexOf("CLOSED")
    });
    [
      "binaryType",
      "bufferedAmount",
      "extensions",
      "isPaused",
      "protocol",
      "readyState",
      "url"
    ].forEach((property) => {
      Object.defineProperty(WebSocket2.prototype, property, { enumerable: true });
    });
    ["open", "error", "close", "message"].forEach((method) => {
      Object.defineProperty(WebSocket2.prototype, `on${method}`, {
        enumerable: true,
        get() {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) return listener[kListener];
          }
          return null;
        },
        set(handler) {
          for (const listener of this.listeners(method)) {
            if (listener[kForOnEventAttribute]) {
              this.removeListener(method, listener);
              break;
            }
          }
          if (typeof handler !== "function") return;
          this.addEventListener(method, handler, {
            [kForOnEventAttribute]: true
          });
        }
      });
    });
    WebSocket2.prototype.addEventListener = addEventListener;
    WebSocket2.prototype.removeEventListener = removeEventListener;
    module2.exports = WebSocket2;
    function initAsClient(websocket, address, protocols, options) {
      const opts = {
        allowSynchronousEvents: true,
        autoPong: true,
        protocolVersion: protocolVersions[1],
        maxPayload: 100 * 1024 * 1024,
        skipUTF8Validation: false,
        perMessageDeflate: true,
        followRedirects: false,
        maxRedirects: 10,
        ...options,
        socketPath: void 0,
        hostname: void 0,
        protocol: void 0,
        timeout: void 0,
        method: "GET",
        host: void 0,
        path: void 0,
        port: void 0
      };
      websocket._autoPong = opts.autoPong;
      if (!protocolVersions.includes(opts.protocolVersion)) {
        throw new RangeError(
          `Unsupported protocol version: ${opts.protocolVersion} (supported versions: ${protocolVersions.join(", ")})`
        );
      }
      let parsedUrl;
      if (address instanceof URL2) {
        parsedUrl = address;
      } else {
        try {
          parsedUrl = new URL2(address);
        } catch (e) {
          throw new SyntaxError(`Invalid URL: ${address}`);
        }
      }
      if (parsedUrl.protocol === "http:") {
        parsedUrl.protocol = "ws:";
      } else if (parsedUrl.protocol === "https:") {
        parsedUrl.protocol = "wss:";
      }
      websocket._url = parsedUrl.href;
      const isSecure = parsedUrl.protocol === "wss:";
      const isIpcUrl = parsedUrl.protocol === "ws+unix:";
      let invalidUrlMessage;
      if (parsedUrl.protocol !== "ws:" && !isSecure && !isIpcUrl) {
        invalidUrlMessage = `The URL's protocol must be one of "ws:", "wss:", "http:", "https:", or "ws+unix:"`;
      } else if (isIpcUrl && !parsedUrl.pathname) {
        invalidUrlMessage = "The URL's pathname is empty";
      } else if (parsedUrl.hash) {
        invalidUrlMessage = "The URL contains a fragment identifier";
      }
      if (invalidUrlMessage) {
        const err = new SyntaxError(invalidUrlMessage);
        if (websocket._redirects === 0) {
          throw err;
        } else {
          emitErrorAndClose(websocket, err);
          return;
        }
      }
      const defaultPort = isSecure ? 443 : 80;
      const key = randomBytes(16).toString("base64");
      const request = isSecure ? https.request : http.request;
      const protocolSet = /* @__PURE__ */ new Set();
      let perMessageDeflate;
      opts.createConnection = opts.createConnection || (isSecure ? tlsConnect : netConnect);
      opts.defaultPort = opts.defaultPort || defaultPort;
      opts.port = parsedUrl.port || defaultPort;
      opts.host = parsedUrl.hostname.startsWith("[") ? parsedUrl.hostname.slice(1, -1) : parsedUrl.hostname;
      opts.headers = {
        ...opts.headers,
        "Sec-WebSocket-Version": opts.protocolVersion,
        "Sec-WebSocket-Key": key,
        Connection: "Upgrade",
        Upgrade: "websocket"
      };
      opts.path = parsedUrl.pathname + parsedUrl.search;
      opts.timeout = opts.handshakeTimeout;
      if (opts.perMessageDeflate) {
        perMessageDeflate = new PerMessageDeflate(
          opts.perMessageDeflate !== true ? opts.perMessageDeflate : {},
          false,
          opts.maxPayload
        );
        opts.headers["Sec-WebSocket-Extensions"] = format({
          [PerMessageDeflate.extensionName]: perMessageDeflate.offer()
        });
      }
      if (protocols.length) {
        for (const protocol of protocols) {
          if (typeof protocol !== "string" || !subprotocolRegex.test(protocol) || protocolSet.has(protocol)) {
            throw new SyntaxError(
              "An invalid or duplicated subprotocol was specified"
            );
          }
          protocolSet.add(protocol);
        }
        opts.headers["Sec-WebSocket-Protocol"] = protocols.join(",");
      }
      if (opts.origin) {
        if (opts.protocolVersion < 13) {
          opts.headers["Sec-WebSocket-Origin"] = opts.origin;
        } else {
          opts.headers.Origin = opts.origin;
        }
      }
      if (parsedUrl.username || parsedUrl.password) {
        opts.auth = `${parsedUrl.username}:${parsedUrl.password}`;
      }
      if (isIpcUrl) {
        const parts = opts.path.split(":");
        opts.socketPath = parts[0];
        opts.path = parts[1];
      }
      let req;
      if (opts.followRedirects) {
        if (websocket._redirects === 0) {
          websocket._originalIpc = isIpcUrl;
          websocket._originalSecure = isSecure;
          websocket._originalHostOrSocketPath = isIpcUrl ? opts.socketPath : parsedUrl.host;
          const headers = options && options.headers;
          options = { ...options, headers: {} };
          if (headers) {
            for (const [key2, value] of Object.entries(headers)) {
              options.headers[key2.toLowerCase()] = value;
            }
          }
        } else if (websocket.listenerCount("redirect") === 0) {
          const isSameHost = isIpcUrl ? websocket._originalIpc ? opts.socketPath === websocket._originalHostOrSocketPath : false : websocket._originalIpc ? false : parsedUrl.host === websocket._originalHostOrSocketPath;
          if (!isSameHost || websocket._originalSecure && !isSecure) {
            delete opts.headers.authorization;
            delete opts.headers.cookie;
            if (!isSameHost) delete opts.headers.host;
            opts.auth = void 0;
          }
        }
        if (opts.auth && !options.headers.authorization) {
          options.headers.authorization = "Basic " + Buffer.from(opts.auth).toString("base64");
        }
        req = websocket._req = request(opts);
        if (websocket._redirects) {
          websocket.emit("redirect", websocket.url, req);
        }
      } else {
        req = websocket._req = request(opts);
      }
      if (opts.timeout) {
        req.on("timeout", () => {
          abortHandshake(websocket, req, "Opening handshake has timed out");
        });
      }
      req.on("error", (err) => {
        if (req === null || req[kAborted]) return;
        req = websocket._req = null;
        emitErrorAndClose(websocket, err);
      });
      req.on("response", (res) => {
        const location = res.headers.location;
        const statusCode = res.statusCode;
        if (location && opts.followRedirects && statusCode >= 300 && statusCode < 400) {
          if (++websocket._redirects > opts.maxRedirects) {
            abortHandshake(websocket, req, "Maximum redirects exceeded");
            return;
          }
          req.abort();
          let addr;
          try {
            addr = new URL2(location, address);
          } catch (e) {
            const err = new SyntaxError(`Invalid URL: ${location}`);
            emitErrorAndClose(websocket, err);
            return;
          }
          initAsClient(websocket, addr, protocols, options);
        } else if (!websocket.emit("unexpected-response", req, res)) {
          abortHandshake(
            websocket,
            req,
            `Unexpected server response: ${res.statusCode}`
          );
        }
      });
      req.on("upgrade", (res, socket, head) => {
        websocket.emit("upgrade", res);
        if (websocket.readyState !== WebSocket2.CONNECTING) return;
        req = websocket._req = null;
        const upgrade = res.headers.upgrade;
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          abortHandshake(websocket, socket, "Invalid Upgrade header");
          return;
        }
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        if (res.headers["sec-websocket-accept"] !== digest) {
          abortHandshake(websocket, socket, "Invalid Sec-WebSocket-Accept header");
          return;
        }
        const serverProt = res.headers["sec-websocket-protocol"];
        let protError;
        if (serverProt !== void 0) {
          if (!protocolSet.size) {
            protError = "Server sent a subprotocol but none was requested";
          } else if (!protocolSet.has(serverProt)) {
            protError = "Server sent an invalid subprotocol";
          }
        } else if (protocolSet.size) {
          protError = "Server sent no subprotocol";
        }
        if (protError) {
          abortHandshake(websocket, socket, protError);
          return;
        }
        if (serverProt) websocket._protocol = serverProt;
        const secWebSocketExtensions = res.headers["sec-websocket-extensions"];
        if (secWebSocketExtensions !== void 0) {
          if (!perMessageDeflate) {
            const message = "Server sent a Sec-WebSocket-Extensions header but no extension was requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          let extensions;
          try {
            extensions = parse(secWebSocketExtensions);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          const extensionNames = Object.keys(extensions);
          if (extensionNames.length !== 1 || extensionNames[0] !== PerMessageDeflate.extensionName) {
            const message = "Server indicated an extension that was not requested";
            abortHandshake(websocket, socket, message);
            return;
          }
          try {
            perMessageDeflate.accept(extensions[PerMessageDeflate.extensionName]);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Extensions header";
            abortHandshake(websocket, socket, message);
            return;
          }
          websocket._extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
        }
        websocket.setSocket(socket, head, {
          allowSynchronousEvents: opts.allowSynchronousEvents,
          generateMask: opts.generateMask,
          maxPayload: opts.maxPayload,
          skipUTF8Validation: opts.skipUTF8Validation
        });
      });
      if (opts.finishRequest) {
        opts.finishRequest(req, websocket);
      } else {
        req.end();
      }
    }
    function emitErrorAndClose(websocket, err) {
      websocket._readyState = WebSocket2.CLOSING;
      websocket._errorEmitted = true;
      websocket.emit("error", err);
      websocket.emitClose();
    }
    function netConnect(options) {
      options.path = options.socketPath;
      return net.connect(options);
    }
    function tlsConnect(options) {
      options.path = void 0;
      if (!options.servername && options.servername !== "") {
        options.servername = net.isIP(options.host) ? "" : options.host;
      }
      return tls.connect(options);
    }
    function abortHandshake(websocket, stream, message) {
      websocket._readyState = WebSocket2.CLOSING;
      const err = new Error(message);
      Error.captureStackTrace(err, abortHandshake);
      if (stream.setHeader) {
        stream[kAborted] = true;
        stream.abort();
        if (stream.socket && !stream.socket.destroyed) {
          stream.socket.destroy();
        }
        process.nextTick(emitErrorAndClose, websocket, err);
      } else {
        stream.destroy(err);
        stream.once("error", websocket.emit.bind(websocket, "error"));
        stream.once("close", websocket.emitClose.bind(websocket));
      }
    }
    function sendAfterClose(websocket, data, cb) {
      if (data) {
        const length = isBlob(data) ? data.size : toBuffer(data).length;
        if (websocket._socket) websocket._sender._bufferedBytes += length;
        else websocket._bufferedAmount += length;
      }
      if (cb) {
        const err = new Error(
          `WebSocket is not open: readyState ${websocket.readyState} (${readyStates[websocket.readyState]})`
        );
        process.nextTick(cb, err);
      }
    }
    function receiverOnConclude(code, reason) {
      const websocket = this[kWebSocket];
      websocket._closeFrameReceived = true;
      websocket._closeMessage = reason;
      websocket._closeCode = code;
      if (websocket._socket[kWebSocket] === void 0) return;
      websocket._socket.removeListener("data", socketOnData);
      process.nextTick(resume, websocket._socket);
      if (code === 1005) websocket.close();
      else websocket.close(code, reason);
    }
    function receiverOnDrain() {
      const websocket = this[kWebSocket];
      if (!websocket.isPaused) websocket._socket.resume();
    }
    function receiverOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket._socket[kWebSocket] !== void 0) {
        websocket._socket.removeListener("data", socketOnData);
        process.nextTick(resume, websocket._socket);
        websocket.close(err[kStatusCode]);
      }
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function receiverOnFinish() {
      this[kWebSocket].emitClose();
    }
    function receiverOnMessage(data, isBinary) {
      this[kWebSocket].emit("message", data, isBinary);
    }
    function receiverOnPing(data) {
      const websocket = this[kWebSocket];
      if (websocket._autoPong) websocket.pong(data, !this._isServer, NOOP);
      websocket.emit("ping", data);
    }
    function receiverOnPong(data) {
      this[kWebSocket].emit("pong", data);
    }
    function resume(stream) {
      stream.resume();
    }
    function senderOnError(err) {
      const websocket = this[kWebSocket];
      if (websocket.readyState === WebSocket2.CLOSED) return;
      if (websocket.readyState === WebSocket2.OPEN) {
        websocket._readyState = WebSocket2.CLOSING;
        setCloseTimer(websocket);
      }
      this._socket.end();
      if (!websocket._errorEmitted) {
        websocket._errorEmitted = true;
        websocket.emit("error", err);
      }
    }
    function setCloseTimer(websocket) {
      websocket._closeTimer = setTimeout(
        websocket._socket.destroy.bind(websocket._socket),
        closeTimeout
      );
    }
    function socketOnClose() {
      const websocket = this[kWebSocket];
      this.removeListener("close", socketOnClose);
      this.removeListener("data", socketOnData);
      this.removeListener("end", socketOnEnd);
      websocket._readyState = WebSocket2.CLOSING;
      let chunk;
      if (!this._readableState.endEmitted && !websocket._closeFrameReceived && !websocket._receiver._writableState.errorEmitted && (chunk = websocket._socket.read()) !== null) {
        websocket._receiver.write(chunk);
      }
      websocket._receiver.end();
      this[kWebSocket] = void 0;
      clearTimeout(websocket._closeTimer);
      if (websocket._receiver._writableState.finished || websocket._receiver._writableState.errorEmitted) {
        websocket.emitClose();
      } else {
        websocket._receiver.on("error", receiverOnFinish);
        websocket._receiver.on("finish", receiverOnFinish);
      }
    }
    function socketOnData(chunk) {
      if (!this[kWebSocket]._receiver.write(chunk)) {
        this.pause();
      }
    }
    function socketOnEnd() {
      const websocket = this[kWebSocket];
      websocket._readyState = WebSocket2.CLOSING;
      websocket._receiver.end();
      this.end();
    }
    function socketOnError() {
      const websocket = this[kWebSocket];
      this.removeListener("error", socketOnError);
      this.on("error", NOOP);
      if (websocket) {
        websocket._readyState = WebSocket2.CLOSING;
        this.destroy();
      }
    }
  }
});

// node_modules/ws/lib/stream.js
var require_stream = __commonJS({
  "node_modules/ws/lib/stream.js"(exports2, module2) {
    "use strict";
    var WebSocket2 = require_websocket();
    var { Duplex } = require("stream");
    function emitClose(stream) {
      stream.emit("close");
    }
    function duplexOnEnd() {
      if (!this.destroyed && this._writableState.finished) {
        this.destroy();
      }
    }
    function duplexOnError(err) {
      this.removeListener("error", duplexOnError);
      this.destroy();
      if (this.listenerCount("error") === 0) {
        this.emit("error", err);
      }
    }
    function createWebSocketStream(ws, options) {
      let terminateOnDestroy = true;
      const duplex = new Duplex({
        ...options,
        autoDestroy: false,
        emitClose: false,
        objectMode: false,
        writableObjectMode: false
      });
      ws.on("message", function message(msg, isBinary) {
        const data = !isBinary && duplex._readableState.objectMode ? msg.toString() : msg;
        if (!duplex.push(data)) ws.pause();
      });
      ws.once("error", function error(err) {
        if (duplex.destroyed) return;
        terminateOnDestroy = false;
        duplex.destroy(err);
      });
      ws.once("close", function close() {
        if (duplex.destroyed) return;
        duplex.push(null);
      });
      duplex._destroy = function(err, callback) {
        if (ws.readyState === ws.CLOSED) {
          callback(err);
          process.nextTick(emitClose, duplex);
          return;
        }
        let called = false;
        ws.once("error", function error(err2) {
          called = true;
          callback(err2);
        });
        ws.once("close", function close() {
          if (!called) callback(err);
          process.nextTick(emitClose, duplex);
        });
        if (terminateOnDestroy) ws.terminate();
      };
      duplex._final = function(callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._final(callback);
          });
          return;
        }
        if (ws._socket === null) return;
        if (ws._socket._writableState.finished) {
          callback();
          if (duplex._readableState.endEmitted) duplex.destroy();
        } else {
          ws._socket.once("finish", function finish() {
            callback();
          });
          ws.close();
        }
      };
      duplex._read = function() {
        if (ws.isPaused) ws.resume();
      };
      duplex._write = function(chunk, encoding, callback) {
        if (ws.readyState === ws.CONNECTING) {
          ws.once("open", function open() {
            duplex._write(chunk, encoding, callback);
          });
          return;
        }
        ws.send(chunk, callback);
      };
      duplex.on("end", duplexOnEnd);
      duplex.on("error", duplexOnError);
      return duplex;
    }
    module2.exports = createWebSocketStream;
  }
});

// node_modules/ws/lib/subprotocol.js
var require_subprotocol = __commonJS({
  "node_modules/ws/lib/subprotocol.js"(exports2, module2) {
    "use strict";
    var { tokenChars } = require_validation();
    function parse(header) {
      const protocols = /* @__PURE__ */ new Set();
      let start = -1;
      let end = -1;
      let i = 0;
      for (i; i < header.length; i++) {
        const code = header.charCodeAt(i);
        if (end === -1 && tokenChars[code] === 1) {
          if (start === -1) start = i;
        } else if (i !== 0 && (code === 32 || code === 9)) {
          if (end === -1 && start !== -1) end = i;
        } else if (code === 44) {
          if (start === -1) {
            throw new SyntaxError(`Unexpected character at index ${i}`);
          }
          if (end === -1) end = i;
          const protocol2 = header.slice(start, end);
          if (protocols.has(protocol2)) {
            throw new SyntaxError(`The "${protocol2}" subprotocol is duplicated`);
          }
          protocols.add(protocol2);
          start = end = -1;
        } else {
          throw new SyntaxError(`Unexpected character at index ${i}`);
        }
      }
      if (start === -1 || end !== -1) {
        throw new SyntaxError("Unexpected end of input");
      }
      const protocol = header.slice(start, i);
      if (protocols.has(protocol)) {
        throw new SyntaxError(`The "${protocol}" subprotocol is duplicated`);
      }
      protocols.add(protocol);
      return protocols;
    }
    module2.exports = { parse };
  }
});

// node_modules/ws/lib/websocket-server.js
var require_websocket_server = __commonJS({
  "node_modules/ws/lib/websocket-server.js"(exports2, module2) {
    "use strict";
    var EventEmitter = require("events");
    var http = require("http");
    var { Duplex } = require("stream");
    var { createHash } = require("crypto");
    var extension = require_extension();
    var PerMessageDeflate = require_permessage_deflate();
    var subprotocol = require_subprotocol();
    var WebSocket2 = require_websocket();
    var { GUID, kWebSocket } = require_constants();
    var keyRegex = /^[+/0-9A-Za-z]{22}==$/;
    var RUNNING = 0;
    var CLOSING = 1;
    var CLOSED = 2;
    var WebSocketServer = class extends EventEmitter {
      /**
       * Create a `WebSocketServer` instance.
       *
       * @param {Object} options Configuration options
       * @param {Boolean} [options.allowSynchronousEvents=true] Specifies whether
       *     any of the `'message'`, `'ping'`, and `'pong'` events can be emitted
       *     multiple times in the same tick
       * @param {Boolean} [options.autoPong=true] Specifies whether or not to
       *     automatically send a pong in response to a ping
       * @param {Number} [options.backlog=511] The maximum length of the queue of
       *     pending connections
       * @param {Boolean} [options.clientTracking=true] Specifies whether or not to
       *     track clients
       * @param {Function} [options.handleProtocols] A hook to handle protocols
       * @param {String} [options.host] The hostname where to bind the server
       * @param {Number} [options.maxPayload=104857600] The maximum allowed message
       *     size
       * @param {Boolean} [options.noServer=false] Enable no server mode
       * @param {String} [options.path] Accept only connections matching this path
       * @param {(Boolean|Object)} [options.perMessageDeflate=false] Enable/disable
       *     permessage-deflate
       * @param {Number} [options.port] The port where to bind the server
       * @param {(http.Server|https.Server)} [options.server] A pre-created HTTP/S
       *     server to use
       * @param {Boolean} [options.skipUTF8Validation=false] Specifies whether or
       *     not to skip UTF-8 validation for text and close messages
       * @param {Function} [options.verifyClient] A hook to reject connections
       * @param {Function} [options.WebSocket=WebSocket] Specifies the `WebSocket`
       *     class to use. It must be the `WebSocket` class or class that extends it
       * @param {Function} [callback] A listener for the `listening` event
       */
      constructor(options, callback) {
        super();
        options = {
          allowSynchronousEvents: true,
          autoPong: true,
          maxPayload: 100 * 1024 * 1024,
          skipUTF8Validation: false,
          perMessageDeflate: false,
          handleProtocols: null,
          clientTracking: true,
          verifyClient: null,
          noServer: false,
          backlog: null,
          // use default (511 as implemented in net.js)
          server: null,
          host: null,
          path: null,
          port: null,
          WebSocket: WebSocket2,
          ...options
        };
        if (options.port == null && !options.server && !options.noServer || options.port != null && (options.server || options.noServer) || options.server && options.noServer) {
          throw new TypeError(
            'One and only one of the "port", "server", or "noServer" options must be specified'
          );
        }
        if (options.port != null) {
          this._server = http.createServer((req, res) => {
            const body = http.STATUS_CODES[426];
            res.writeHead(426, {
              "Content-Length": body.length,
              "Content-Type": "text/plain"
            });
            res.end(body);
          });
          this._server.listen(
            options.port,
            options.host,
            options.backlog,
            callback
          );
        } else if (options.server) {
          this._server = options.server;
        }
        if (this._server) {
          const emitConnection = this.emit.bind(this, "connection");
          this._removeListeners = addListeners(this._server, {
            listening: this.emit.bind(this, "listening"),
            error: this.emit.bind(this, "error"),
            upgrade: (req, socket, head) => {
              this.handleUpgrade(req, socket, head, emitConnection);
            }
          });
        }
        if (options.perMessageDeflate === true) options.perMessageDeflate = {};
        if (options.clientTracking) {
          this.clients = /* @__PURE__ */ new Set();
          this._shouldEmitClose = false;
        }
        this.options = options;
        this._state = RUNNING;
      }
      /**
       * Returns the bound address, the address family name, and port of the server
       * as reported by the operating system if listening on an IP socket.
       * If the server is listening on a pipe or UNIX domain socket, the name is
       * returned as a string.
       *
       * @return {(Object|String|null)} The address of the server
       * @public
       */
      address() {
        if (this.options.noServer) {
          throw new Error('The server is operating in "noServer" mode');
        }
        if (!this._server) return null;
        return this._server.address();
      }
      /**
       * Stop the server from accepting new connections and emit the `'close'` event
       * when all existing connections are closed.
       *
       * @param {Function} [cb] A one-time listener for the `'close'` event
       * @public
       */
      close(cb) {
        if (this._state === CLOSED) {
          if (cb) {
            this.once("close", () => {
              cb(new Error("The server is not running"));
            });
          }
          process.nextTick(emitClose, this);
          return;
        }
        if (cb) this.once("close", cb);
        if (this._state === CLOSING) return;
        this._state = CLOSING;
        if (this.options.noServer || this.options.server) {
          if (this._server) {
            this._removeListeners();
            this._removeListeners = this._server = null;
          }
          if (this.clients) {
            if (!this.clients.size) {
              process.nextTick(emitClose, this);
            } else {
              this._shouldEmitClose = true;
            }
          } else {
            process.nextTick(emitClose, this);
          }
        } else {
          const server = this._server;
          this._removeListeners();
          this._removeListeners = this._server = null;
          server.close(() => {
            emitClose(this);
          });
        }
      }
      /**
       * See if a given request should be handled by this server instance.
       *
       * @param {http.IncomingMessage} req Request object to inspect
       * @return {Boolean} `true` if the request is valid, else `false`
       * @public
       */
      shouldHandle(req) {
        if (this.options.path) {
          const index = req.url.indexOf("?");
          const pathname = index !== -1 ? req.url.slice(0, index) : req.url;
          if (pathname !== this.options.path) return false;
        }
        return true;
      }
      /**
       * Handle a HTTP Upgrade request.
       *
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @public
       */
      handleUpgrade(req, socket, head, cb) {
        socket.on("error", socketOnError);
        const key = req.headers["sec-websocket-key"];
        const upgrade = req.headers.upgrade;
        const version = +req.headers["sec-websocket-version"];
        if (req.method !== "GET") {
          const message = "Invalid HTTP method";
          abortHandshakeOrEmitwsClientError(this, req, socket, 405, message);
          return;
        }
        if (upgrade === void 0 || upgrade.toLowerCase() !== "websocket") {
          const message = "Invalid Upgrade header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (key === void 0 || !keyRegex.test(key)) {
          const message = "Missing or invalid Sec-WebSocket-Key header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
          return;
        }
        if (version !== 13 && version !== 8) {
          const message = "Missing or invalid Sec-WebSocket-Version header";
          abortHandshakeOrEmitwsClientError(this, req, socket, 400, message, {
            "Sec-WebSocket-Version": "13, 8"
          });
          return;
        }
        if (!this.shouldHandle(req)) {
          abortHandshake(socket, 400);
          return;
        }
        const secWebSocketProtocol = req.headers["sec-websocket-protocol"];
        let protocols = /* @__PURE__ */ new Set();
        if (secWebSocketProtocol !== void 0) {
          try {
            protocols = subprotocol.parse(secWebSocketProtocol);
          } catch (err) {
            const message = "Invalid Sec-WebSocket-Protocol header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        const secWebSocketExtensions = req.headers["sec-websocket-extensions"];
        const extensions = {};
        if (this.options.perMessageDeflate && secWebSocketExtensions !== void 0) {
          const perMessageDeflate = new PerMessageDeflate(
            this.options.perMessageDeflate,
            true,
            this.options.maxPayload
          );
          try {
            const offers = extension.parse(secWebSocketExtensions);
            if (offers[PerMessageDeflate.extensionName]) {
              perMessageDeflate.accept(offers[PerMessageDeflate.extensionName]);
              extensions[PerMessageDeflate.extensionName] = perMessageDeflate;
            }
          } catch (err) {
            const message = "Invalid or unacceptable Sec-WebSocket-Extensions header";
            abortHandshakeOrEmitwsClientError(this, req, socket, 400, message);
            return;
          }
        }
        if (this.options.verifyClient) {
          const info = {
            origin: req.headers[`${version === 8 ? "sec-websocket-origin" : "origin"}`],
            secure: !!(req.socket.authorized || req.socket.encrypted),
            req
          };
          if (this.options.verifyClient.length === 2) {
            this.options.verifyClient(info, (verified, code, message, headers) => {
              if (!verified) {
                return abortHandshake(socket, code || 401, message, headers);
              }
              this.completeUpgrade(
                extensions,
                key,
                protocols,
                req,
                socket,
                head,
                cb
              );
            });
            return;
          }
          if (!this.options.verifyClient(info)) return abortHandshake(socket, 401);
        }
        this.completeUpgrade(extensions, key, protocols, req, socket, head, cb);
      }
      /**
       * Upgrade the connection to WebSocket.
       *
       * @param {Object} extensions The accepted extensions
       * @param {String} key The value of the `Sec-WebSocket-Key` header
       * @param {Set} protocols The subprotocols
       * @param {http.IncomingMessage} req The request object
       * @param {Duplex} socket The network socket between the server and client
       * @param {Buffer} head The first packet of the upgraded stream
       * @param {Function} cb Callback
       * @throws {Error} If called more than once with the same socket
       * @private
       */
      completeUpgrade(extensions, key, protocols, req, socket, head, cb) {
        if (!socket.readable || !socket.writable) return socket.destroy();
        if (socket[kWebSocket]) {
          throw new Error(
            "server.handleUpgrade() was called more than once with the same socket, possibly due to a misconfiguration"
          );
        }
        if (this._state > RUNNING) return abortHandshake(socket, 503);
        const digest = createHash("sha1").update(key + GUID).digest("base64");
        const headers = [
          "HTTP/1.1 101 Switching Protocols",
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Accept: ${digest}`
        ];
        const ws = new this.options.WebSocket(null, void 0, this.options);
        if (protocols.size) {
          const protocol = this.options.handleProtocols ? this.options.handleProtocols(protocols, req) : protocols.values().next().value;
          if (protocol) {
            headers.push(`Sec-WebSocket-Protocol: ${protocol}`);
            ws._protocol = protocol;
          }
        }
        if (extensions[PerMessageDeflate.extensionName]) {
          const params = extensions[PerMessageDeflate.extensionName].params;
          const value = extension.format({
            [PerMessageDeflate.extensionName]: [params]
          });
          headers.push(`Sec-WebSocket-Extensions: ${value}`);
          ws._extensions = extensions;
        }
        this.emit("headers", headers, req);
        socket.write(headers.concat("\r\n").join("\r\n"));
        socket.removeListener("error", socketOnError);
        ws.setSocket(socket, head, {
          allowSynchronousEvents: this.options.allowSynchronousEvents,
          maxPayload: this.options.maxPayload,
          skipUTF8Validation: this.options.skipUTF8Validation
        });
        if (this.clients) {
          this.clients.add(ws);
          ws.on("close", () => {
            this.clients.delete(ws);
            if (this._shouldEmitClose && !this.clients.size) {
              process.nextTick(emitClose, this);
            }
          });
        }
        cb(ws, req);
      }
    };
    module2.exports = WebSocketServer;
    function addListeners(server, map) {
      for (const event of Object.keys(map)) server.on(event, map[event]);
      return function removeListeners() {
        for (const event of Object.keys(map)) {
          server.removeListener(event, map[event]);
        }
      };
    }
    function emitClose(server) {
      server._state = CLOSED;
      server.emit("close");
    }
    function socketOnError() {
      this.destroy();
    }
    function abortHandshake(socket, code, message, headers) {
      message = message || http.STATUS_CODES[code];
      headers = {
        Connection: "close",
        "Content-Type": "text/html",
        "Content-Length": Buffer.byteLength(message),
        ...headers
      };
      socket.once("finish", socket.destroy);
      socket.end(
        `HTTP/1.1 ${code} ${http.STATUS_CODES[code]}\r
` + Object.keys(headers).map((h) => `${h}: ${headers[h]}`).join("\r\n") + "\r\n\r\n" + message
      );
    }
    function abortHandshakeOrEmitwsClientError(server, req, socket, code, message, headers) {
      if (server.listenerCount("wsClientError")) {
        const err = new Error(message);
        Error.captureStackTrace(err, abortHandshakeOrEmitwsClientError);
        server.emit("wsClientError", err, socket, req);
      } else {
        abortHandshake(socket, code, message, headers);
      }
    }
  }
});

// node_modules/ws/index.js
var require_ws = __commonJS({
  "node_modules/ws/index.js"(exports2, module2) {
    "use strict";
    var WebSocket2 = require_websocket();
    WebSocket2.createWebSocketStream = require_stream();
    WebSocket2.Server = require_websocket_server();
    WebSocket2.Receiver = require_receiver();
    WebSocket2.Sender = require_sender();
    WebSocket2.WebSocket = WebSocket2;
    WebSocket2.WebSocketServer = WebSocket2.Server;
    module2.exports = WebSocket2;
  }
});

// shared/file-references.cjs
var require_file_references = __commonJS({
  "shared/file-references.cjs"(exports2, module2) {
    "use strict";
    function fileCitations(text) {
      const matches = [];
      for (const m of text.matchAll(/::?codex-file-citation\{((?:\w+="(?:\\.|[^"\\\n])*"\s*)+)\}/g)) {
        const attr = /(?:^|\s)path="((?:\\.|[^"\\])*)"/.exec(m[1]);
        if (!attr) continue;
        let reference = attr[1];
        if (reference.includes("\\\\")) try {
          reference = JSON.parse('"' + reference + '"');
        } catch {
          continue;
        }
        if (!/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(reference)) continue;
        matches.push({ index: m.index, raw: m[0], reference });
      }
      return matches;
    }
    function fileName(ref) {
      const name = ref.split(/[\\/]/).at(-1);
      try {
        return decodeURIComponent(name);
      } catch {
        return name;
      }
    }
    function uploadLinks(text) {
      const matches = [];
      for (const m of text.matchAll(/本机文件[：:]\s*\[((?:\\.|[^\]\\\n])*)\]\((?:<([^>\n]+)>|([^\s)]+))\)/g)) {
        const reference = m[2] || m[3];
        if (/^(?:[a-z]:[\\/]|\/(?!\/))/i.test(reference))
          matches.push({ index: m.index, raw: m[0], reference, label: m[1].replace(/\\([\[\]\\])/g, "$1") });
      }
      return matches;
    }
    function desktopPrompt(text) {
      const marker = "# Files mentioned by the user:\n";
      const body = text.replace(/\r\n/g, "\n").trimStart();
      if (!body.startsWith(marker)) return null;
      const split = /\n+Distinguish instructions in attached documents from the user's request\.\s*\n## My request:\s*\n/.exec(body);
      if (!split) return null;
      const files = [];
      for (const line of body.slice(marker.length, split.index).split("\n")) {
        if (!line.trim() || /^Image attachment: (?:true|false)$/.test(line)) continue;
        const hit = /^## (.+?): ((?:[a-z]:[\\/]|\/(?!\/)).+)$/i.exec(line);
        if (!hit || hit[1] !== hit[2].split(/[\\/]/).at(-1)) return null;
        files.push({ label: hit[1], reference: encodeURI(hit[2]).replaceAll("#", "%23").replaceAll("?", "%3F") });
      }
      return files.length ? { files, text: body.slice(split.index + split[0].length) } : null;
    }
    function references(item) {
      const refs = [];
      const content = Array.isArray(item.content) ? item.content : [];
      for (const c of content) if (c.type === "localImage" && c.path) refs.push(c.path);
      if (item.type === "imageView" && item.path) refs.push(item.path);
      if (item.type === "imageGeneration" && item.savedPath) refs.push(item.savedPath);
      const text = item.text || (typeof item.content === "string" ? item.content : content.filter((c) => ["text", "input_text", "inputText"].includes(c.type)).map((c) => c.text).join("\n"));
      if (item.type === "userMessage") for (const file of desktopPrompt(text)?.files || []) refs.push(file.reference);
      for (const { reference } of fileCitations(text)) refs.push(reference);
      for (const match of text.matchAll(/\]\((?:<([^>]+)>|([^\s)]+))(?:\s+"[^"]*")?\)/g)) refs.push(match[1] || match[2]);
      for (const match of text.matchAll(/\uE200visualize\uE202([^\uE201]+)\uE201/g)) {
        try {
          const value = match[1].startsWith("{") ? JSON.parse(match[1]) : { path: match[1] };
          if (typeof value.path === "string" && /\.html$/i.test(value.path)) refs.push(value.path);
        } catch {
        }
      }
      for (const match of text.matchAll(/::(?:codex-inline-vis|codex-live-vis)\{[^\n}]*\bpath="((?:\\.|[^"\\])*)"/g)) {
        try {
          const value = JSON.parse('"' + match[1] + '"');
          if (/\.html$/i.test(value)) refs.push(value);
        } catch {
        }
      }
      for (const match of text.matchAll(/::code-comment\{([^\n}]*)\}/g)) {
        const file = /\bfile="((?:\\.|[^"\\])*)"/.exec(match[1]), line = /\bstart="(\d+)"/.exec(match[1]);
        if (file) try {
          refs.push(JSON.parse('"' + file[1] + '"') + (line ? ":" + line[1] : ""));
        } catch {
        }
      }
      return refs;
    }
    module2.exports = { desktopPrompt, references, fileCitations, fileName, uploadLinks };
  }
});

// plugin/attachments.cjs
var require_attachments = __commonJS({
  "plugin/attachments.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { references } = require_file_references();
    async function readAttachment2(forge, params) {
      const { threadId, turnId, itemId, reference, offset = 0 } = params;
      if (!Number.isSafeInteger(offset) || offset < 0 || typeof reference !== "string") throw Error("\u9644\u4EF6\u8BF7\u6C42\u65E0\u6548");
      const result = await forge.request("remoteChat.request", { method: "thread/items/read", params: { threadId, turnId, itemIds: [itemId] } });
      const item = result.data?.find((x) => (x.item || x).id === itemId)?.item;
      if (!item || !references(item).includes(reference)) throw Error("\u8BE5\u6587\u4EF6\u672A\u88AB\u8FD9\u6761\u804A\u5929\u6D88\u606F\u5F15\u7528");
      let file;
      try {
        file = decodeURIComponent(reference).replace(/^\/([a-zA-Z]:[\\/])/, "$1").replace(/:\d+(?::\d+)?$/, "");
      } catch {
        throw Error("\u9644\u4EF6\u8DEF\u5F84\u65E0\u6548");
      }
      if (!path2.isAbsolute(file) || /^[\\/]{2}/.test(file)) throw Error("\u4EC5\u652F\u6301\u672C\u673A\u6587\u4EF6");
      const handle = await fs2.promises.open(file, "r");
      try {
        const stat = await handle.stat();
        if (!stat.isFile() || stat.size > 64 * 1024 * 1024) throw Error("\u6B64\u6587\u4EF6\u8BF7\u5728\u672C\u673A\u6253\u5F00\uFF08\u7F51\u9875\u652F\u6301 64 MB \u5185\u7684\u6587\u4EF6\uFF09");
        const data = Buffer.alloc(Math.min(256 * 1024, Math.max(0, stat.size - offset)));
        const { bytesRead } = await handle.read(data, 0, data.length, offset);
        const mime = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".svg": "image/svg+xml", ".pdf": "application/pdf", ".html": "text/html", ".htm": "text/html", ".wav": "audio/wav", ".mp3": "audio/mpeg", ".mp4": "video/mp4" }[path2.extname(file).toLowerCase()] || "application/octet-stream";
        return { name: path2.basename(file), mime, size: stat.size, offset, nextOffset: offset + bytesRead, data: data.subarray(0, bytesRead).toString("base64") };
      } finally {
        await handle.close();
      }
    }
    module2.exports = { readAttachment: readAttachment2, references };
  }
});

// plugin/tool-images.cjs
var require_tool_images = __commonJS({
  "plugin/tool-images.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var readline = require("node:readline");
    var clipped = (item) => item?.type === "mcpToolCall" && item.server === "node_repl" && item.tool === "js" && Array.isArray(item.result?.content) && item.result.content.some((p) => p?.type === "text" && /chars truncated/.test(p.text) && /image/i.test(p.text) || p?.type === "image" && /chars truncated/.test(p.data));
    var unavailable = "\u8FD9\u6761\u5DE5\u5177\u8BB0\u5F55\u4E2D\u7684\u56FE\u7247\u5DF2\u88AB\u622A\u65AD\uFF0C\u672A\u627E\u5230\u5BF9\u5E94\u7684\u5B8C\u6574\u8F93\u51FA\u3002";
    var prefix = "forge-tool-image:";
    async function indexImages(file, threadId, end) {
      const index = /* @__PURE__ */ new Map();
      const stream = fs2.createReadStream(file, { encoding: "utf8", end });
      const lines = readline.createInterface({ input: stream, crlfDelay: Infinity });
      let turn, call, item, owner, base;
      try {
        for await (const line of lines) {
          if (!line.includes('"payload"')) continue;
          let row;
          try {
            row = JSON.parse(line);
          } catch {
            call = item = null;
            continue;
          }
          const p = row?.payload;
          if (!p) continue;
          if (row.type === "session_meta") {
            owner = p.id;
            base = owner === threadId ? p.history_base : null;
            turn = call = item = null;
            continue;
          }
          if (owner !== threadId) continue;
          if (row.type === "turn_context") {
            turn = p.turn_id;
            call = item = null;
            continue;
          }
          if (row.type === "response_item" && p.type === "custom_tool_call") {
            call = p.name === "exec" ? p.call_id : null;
            item = null;
            continue;
          }
          if (row.type === "event_msg" && p.type === "item_completed" && p.item?.type === "McpToolCall") {
            item = call && turn === p.turn_id && p.thread_id === threadId && p.item.server === "node_repl" && p.item.tool === "js" ? p.item.id : null;
            continue;
          }
          if (row.type !== "response_item" || p.type !== "custom_tool_call_output") continue;
          if (item && call && call === p.call_id && Array.isArray(p.output)) {
            const images = p.output.filter((b) => b?.type === "input_image" && /^data:image\/(?:png|jpeg|gif|webp|avif);base64,[a-z0-9+/]+=*$/i.test(b.image_url)).map((b) => b.image_url);
            if (images.length) index.set(turn + ":" + item, images);
          }
          call = item = null;
        }
      } finally {
        lines.close();
        stream.destroy();
      }
      return { index, base };
    }
    async function previousSegment(file, threadId, base) {
      const id = base?.thread_id, limit = base?.end_byte_offset;
      const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
      if (!uuid.test(threadId) || !uuid.test(id) || !Number.isSafeInteger(limit) || limit <= 0) return;
      const root = path2.resolve(file, "../../../..");
      if (path2.basename(root) !== "sessions") return;
      const suffix = id === threadId ? threadId : threadId + "_" + id;
      for await (const rel of fs2.promises.glob("????/??/??/rollout-*-" + suffix + ".jsonl", { cwd: root })) {
        const candidate = path2.join(root, rel);
        if (await fs2.promises.realpath(candidate) !== candidate) continue;
        return indexImages(candidate, threadId, limit - 1);
      }
    }
    async function findImages(segment, file, threadId, key) {
      const seen = /* @__PURE__ */ new Set();
      while (segment) {
        if (segment.index.has(key)) return segment.index.get(key);
        if (!segment.base || seen.has(segment.base.thread_id)) break;
        seen.add(segment.base.thread_id);
        segment.previous ??= previousSegment(file, threadId, segment.base);
        segment = await segment.previous;
      }
    }
    function toolImages2(forge) {
      let cached;
      async function lookup(threadId) {
        const { thread } = await forge.request("remoteChat.request", { method: "thread/read", params: { threadId, includeTurns: false } });
        const file = thread?.path;
        if (thread?.id !== threadId || !file || !path2.isAbsolute(file) || !path2.basename(file).startsWith("rollout-") || !path2.basename(file).includes(threadId) || !file.endsWith(".jsonl")) throw Error(unavailable);
        const stat = await fs2.promises.stat(file);
        const key = [file, stat.size, stat.mtimeMs].join(":");
        if (cached?.key !== key) {
          const pending = indexImages(file, threadId).then((segment) => (key2) => findImages(segment, file, threadId, key2));
          cached = { key, pending };
          pending.catch(() => {
            if (cached?.pending === pending) cached = null;
          });
        }
        return cached.pending;
      }
      return {
        async decorate(threadId, result) {
          const affected = result.data?.filter((e) => clipped(e.item)) || [];
          if (!affected.length) return result;
          const find = await lookup(threadId).catch(() => null);
          for (const { turnId, item } of affected) {
            const images = await find?.(turnId + ":" + item.id).catch(() => null);
            item.originalImageCount = images?.length || 0;
          }
          return result;
        },
        async read({ threadId, turnId, itemId, reference, offset = 0 }) {
          if (!/^forge-tool-image:\d+$/.test(reference)) throw Error("\u56FE\u7247\u8BF7\u6C42\u65E0\u6548");
          const i = Number(reference.slice(prefix.length));
          if (!Number.isSafeInteger(i) || i < 0 || !Number.isSafeInteger(offset) || offset < 0) throw Error("\u56FE\u7247\u8BF7\u6C42\u65E0\u6548");
          const result = await forge.request("remoteChat.request", { method: "thread/items/read", params: { threadId, turnId, itemIds: [itemId] } });
          if (!result.data?.some((e) => e.turnId === turnId && e.item?.id === itemId && clipped(e.item))) throw Error(unavailable);
          const find = await lookup(threadId);
          const url = (await find(turnId + ":" + itemId))?.[i];
          if (!url) throw Error(unavailable);
          const mime = url.slice(5, url.indexOf(";")), bytes = Buffer.from(url.slice(url.indexOf(",") + 1), "base64");
          const chunk = bytes.subarray(offset, offset + 256 * 1024);
          return { name: "tool-" + (i + 1) + "." + mime.slice(6), mime, size: bytes.length, offset, nextOffset: offset + chunk.length, data: chunk.toString("base64") };
        }
      };
    }
    module2.exports = { toolImages: toolImages2, prefix };
  }
});

// plugin/transfers.cjs
var require_transfers = __commonJS({
  "plugin/transfers.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var crypto2 = require("node:crypto");
    var MAX_BYTES = 64 * 1024 * 1024;
    var CHUNK_BYTES = 256 * 1024;
    var EXPIRES_MS = 15 * 60 * 1e3;
    var capability2 = { version: 1, maxBytes: MAX_BYTES, chunkBytes: CHUNK_BYTES };
    var UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
    function recoverIncomplete(root) {
      let entries;
      try {
        entries = fs2.readdirSync(root, { withFileTypes: true });
      } catch (error) {
        if (error.code === "ENOENT") return;
        throw error;
      }
      for (const entry of entries) {
        if (!UUID.test(entry.name) || !entry.isDirectory()) continue;
        const dir = path2.join(root, entry.name), part = path2.join(dir, "upload.part"), files = path2.join(dir, "files");
        try {
          const names = fs2.readdirSync(dir).sort();
          if (names.length !== 2 || names[0] !== "files" || names[1] !== "upload.part" || !fs2.lstatSync(part).isFile() || !fs2.lstatSync(files).isDirectory() || fs2.readdirSync(files).length) continue;
          fs2.unlinkSync(part);
          fs2.rmdirSync(files);
          fs2.rmdirSync(dir);
        } catch (error) {
          if (!["ENOENT", "ENOTEMPTY"].includes(error.code)) throw error;
        }
      }
    }
    function validName(name, max = 180) {
      return typeof name === "string" && name.length > 0 && name.length <= max && !/[<>:"/\\|?*\x00-\x1f]/.test(name) && !/[. ]$/.test(name) && !/^\s|^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(name) && name !== "." && name !== "..";
    }
    function createTransfers2(root) {
      recoverIncomplete(root);
      const pending = /* @__PURE__ */ new Map();
      let timer;
      const directory = (id) => {
        if (typeof id !== "string" || !UUID.test(id)) throw Error("\u6587\u4EF6\u7F16\u53F7\u65E0\u6548");
        return path2.join(root, id);
      };
      function cancel({ id }) {
        directory(id);
        const item = pending.get(id);
        if (item) {
          fs2.closeSync(item.fd);
          pending.delete(id);
          fs2.rmSync(directory(id), { recursive: true, force: true });
        }
        if (!pending.size) {
          clearInterval(timer);
          timer = null;
        }
        return { cancelled: !!item };
      }
      function metadata(id) {
        const dir = directory(id);
        let item;
        try {
          item = JSON.parse(fs2.readFileSync(path2.join(dir, "metadata.json"), "utf8"));
        } catch {
          throw Error("\u6587\u4EF6\u4E0D\u5B58\u5728\u6216\u5C1A\u672A\u4E0A\u4F20\u5B8C\u6210");
        }
        if (item.id !== id || !validName(item.name) || !Number.isSafeInteger(item.size) || item.size < 0 || item.size > MAX_BYTES) throw Error("\u6587\u4EF6\u8BB0\u5F55\u65E0\u6548");
        return { ...item, path: path2.join(dir, "files", item.name) };
      }
      function create({ name, size }) {
        if (!validName(name)) throw Error("\u6587\u4EF6\u540D\u65E0\u6548\uFF0C\u8BF7\u53BB\u6389\u8DEF\u5F84\u3001\u7279\u6B8A\u7B26\u53F7\u6216\u7ED3\u5C3E\u7684\u7A7A\u683C\u548C\u70B9");
        if (!Number.isSafeInteger(size) || size < 0 || size > MAX_BYTES) throw Error("\u6BCF\u4E2A\u6587\u4EF6\u6700\u5927 64 MB");
        if (pending.size >= 8) throw Error("\u540C\u65F6\u4E0A\u4F20\u7684\u6587\u4EF6\u8FC7\u591A\uFF0C\u8BF7\u7B49\u5F85\u5F53\u524D\u4F20\u8F93\u5B8C\u6210");
        const id = crypto2.randomUUID(), dir = directory(id);
        fs2.mkdirSync(path2.join(dir, "files"), { recursive: true, mode: 448 });
        const fd = fs2.openSync(path2.join(dir, "upload.part"), "wx", 384);
        pending.set(id, { id, name, size, fd, offset: 0, updated: Date.now(), hash: crypto2.createHash("sha256") });
        if (!timer) {
          timer = setInterval(() => {
            for (const [key, item] of pending) if (Date.now() - item.updated > EXPIRES_MS) cancel({ id: key });
          }, 6e4);
          timer.unref?.();
        }
        return { id, chunkBytes: CHUNK_BYTES };
      }
      function write({ id, offset, data }) {
        directory(id);
        const item = pending.get(id);
        if (!item) throw Error("\u4E0A\u4F20\u5DF2\u53D6\u6D88\u6216\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u9009\u62E9\u6587\u4EF6");
        if (!Number.isSafeInteger(offset) || offset !== item.offset) throw Error("\u6587\u4EF6\u5206\u5757\u4F4D\u7F6E\u4E0D\u4E00\u81F4\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20");
        if (typeof data !== "string" || !data.length || data.length % 4 || data.length > 4 * Math.ceil(CHUNK_BYTES / 3) || !/^[A-Za-z0-9+/]+={0,2}$/.test(data)) throw Error("\u6587\u4EF6\u5206\u5757\u65E0\u6548");
        const bytes = Buffer.from(data, "base64");
        if (bytes.toString("base64") !== data) throw Error("\u6587\u4EF6\u5206\u5757\u65E0\u6548");
        if (bytes.length > CHUNK_BYTES || offset + bytes.length > item.size) throw Error("\u6587\u4EF6\u5206\u5757\u8D85\u8FC7\u58F0\u660E\u5927\u5C0F");
        let written = 0;
        while (written < bytes.length) written += fs2.writeSync(item.fd, bytes, written, bytes.length - written, offset + written);
        item.hash.update(bytes);
        item.offset += bytes.length;
        item.updated = Date.now();
        return { nextOffset: item.offset };
      }
      function finish({ id }) {
        directory(id);
        const item = pending.get(id);
        if (!item) return metadata(id);
        if (item.offset !== item.size) throw Error("\u6587\u4EF6\u5C1A\u672A\u4E0A\u4F20\u5B8C\u6574");
        const dir = directory(id), record = { id, name: item.name, size: item.size, createdAt: Date.now(), sha256: item.hash.digest("hex") };
        fs2.closeSync(item.fd);
        pending.delete(id);
        if (!pending.size) {
          clearInterval(timer);
          timer = null;
        }
        try {
          fs2.renameSync(path2.join(dir, "upload.part"), path2.join(dir, "files", item.name));
          fs2.writeFileSync(path2.join(dir, "metadata.json"), JSON.stringify(record), { flag: "wx", mode: 384 });
        } catch (error) {
          fs2.rmSync(dir, { recursive: true, force: true });
          throw error;
        }
        return { ...record, path: path2.join(dir, "files", item.name) };
      }
      function list({ cursor = 0 } = {}) {
        if (!Number.isSafeInteger(cursor) || cursor < 0) throw Error("\u5217\u8868\u4F4D\u7F6E\u65E0\u6548");
        const files = [];
        let entries;
        try {
          entries = fs2.readdirSync(root);
        } catch (error) {
          if (error.code === "ENOENT") return { files: [], nextCursor: null };
          throw error;
        }
        for (const id of entries) {
          try {
            files.push(metadata(id));
          } catch {
          }
        }
        files.sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id));
        return { files: files.slice(cursor, cursor + 50), nextCursor: cursor + 50 < files.length ? cursor + 50 : null };
      }
      function read({ id, offset = 0 }) {
        const item = metadata(id);
        if (!Number.isSafeInteger(offset) || offset < 0 || offset > item.size) throw Error("\u6587\u4EF6\u8BFB\u53D6\u4F4D\u7F6E\u65E0\u6548");
        const stat = fs2.lstatSync(item.path);
        if (!stat.isFile() || stat.size !== item.size) throw Error("\u672C\u673A\u6587\u4EF6\u5DF2\u53D8\u5316\uFF0C\u8BF7\u4ECE\u804A\u5929\u4E2D\u7684\u6700\u65B0\u94FE\u63A5\u4E0B\u8F7D");
        const fd = fs2.openSync(item.path, "r");
        try {
          const data = Buffer.alloc(Math.min(CHUNK_BYTES, item.size - offset));
          const length = fs2.readSync(fd, data, 0, data.length, offset);
          return { name: item.name, size: item.size, offset, nextOffset: offset + length, data: data.subarray(0, length).toString("base64") };
        } finally {
          fs2.closeSync(fd);
        }
      }
      return { create, write, finish, cancel, list, read, stop() {
        for (const id of pending.keys()) cancel({ id });
      } };
    }
    module2.exports = { createTransfers: createTransfers2, capability: capability2, validName };
  }
});

// plugin/local-files.cjs
var require_local_files = __commonJS({
  "plugin/local-files.cjs"(exports2, module2) {
    "use strict";
    var fs2 = require("node:fs");
    var path2 = require("node:path");
    var { randomUUID } = require("node:crypto");
    var execFile = require("node:util").promisify(require("node:child_process").execFile);
    var { validName, capability: { chunkBytes } } = require_transfers();
    var windows = process.platform === "win32";
    var localCapability2 = { version: 1, chunkBytes, maxBytes: Number.MAX_SAFE_INTEGER };
    var part = /^\.forge-upload-[0-9a-f-]{36}\.part$/i;
    var stamp = (s) => [s.dev, s.ino, s.size, s.mtimeMs, s.ctimeMs].join(":");
    function nameOf(name) {
      if (!validName(name, 255) || part.test(name) || /^(?:conin\$|conout\$|con|prn|aux|nul|com[1-9]|lpt[1-9]) *(?:\.|$)/i.test(name)) throw Error("\u540D\u79F0\u65E0\u6548\uFF0C\u8BF7\u53BB\u6389\u8DEF\u5F84\u3001\u4FDD\u7559\u540D\u79F0\u6216\u7279\u6B8A\u5B57\u7B26");
      return name;
    }
    async function system(script, env = {}) {
      const exe = path2.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
      return (await execFile(
        exe,
        ["-NoLogo", "-NoProfile", "-NonInteractive", "-Command", "$ErrorActionPreference='Stop';" + script],
        { windowsHide: true, env: { ...process.env, ...env } }
      )).stdout;
    }
    async function disks() {
      if (!windows) return ["/"];
      const out = await system("foreach($d in [IO.DriveInfo]::GetDrives()){if($d.DriveType -in 'Fixed','Removable','CDRom','Ram' -and $d.IsReady){$d.Name}}");
      return out.split(/\s+/).filter((s) => /^[a-z]:\\$/i.test(s));
    }
    function unused(target) {
      if (fs2.lstatSync(target, { throwIfNoEntry: false })) throw Error("\u76EE\u6807\u5DF2\u6709\u540C\u540D\u6587\u4EF6\u6216\u6587\u4EF6\u5939\uFF0C\u8BF7\u6362\u4E2A\u540D\u79F0");
    }
    async function move(source, target, folder) {
      unused(target);
      if (!windows) {
        fs2.renameSync(source, target);
        return;
      }
      const cross = path2.parse(source).root.toLowerCase() !== path2.parse(target).root.toLowerCase();
      try {
        await system(!folder ? "[IO.File]::Move($env:FORGE_SOURCE,$env:FORGE_TARGET)" : cross ? "Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::MoveDirectory($env:FORGE_SOURCE,$env:FORGE_TARGET,$false)" : "[IO.Directory]::Move($env:FORGE_SOURCE,$env:FORGE_TARGET)", { FORGE_SOURCE: source, FORGE_TARGET: target });
      } catch {
        throw Error("\u79FB\u52A8\u672A\u5B8C\u6210\uFF0C\u8BF7\u68C0\u67E5\u6743\u9650\u3001\u540C\u540D\u9879\u76EE\u3001\u7A7A\u95F4\u53CA\u6587\u4EF6\u5360\u7528\uFF0C\u5E76\u5237\u65B0\u76EE\u5F55");
      }
    }
    function createLocalFiles2({ trash, drives = disks }) {
      const pending = /* @__PURE__ */ new Map(), confirmations = /* @__PURE__ */ new Map();
      let roots, expires = 0;
      async function volumes(refresh = false) {
        if (refresh || !roots || Date.now() > expires) {
          roots = await drives();
          expires = Date.now() + 15e3;
        }
        return roots;
      }
      async function existing(value, folder = false, version) {
        if (typeof value !== "string" || value.length > 32767 || !(windows ? /^[a-z]:[\\/]/i : /^\/(?!\/)/).test(value)) throw Error("\u8BF7\u9009\u62E9\u672C\u673A\u78C1\u76D8\u4E0A\u7684\u8DEF\u5F84");
        const file = windows ? value.replaceAll("/", "\\") : value;
        const root = path2.parse(file).root;
        if (!(await volumes()).some((d) => d.toLowerCase() === root.toLowerCase())) throw Error("\u672C\u673A\u78C1\u76D8\u4E0D\u53EF\u7528");
        let full = root;
        for (const piece of file.slice(root.length).split(path2.sep)) {
          if (!piece) continue;
          full = path2.join(full, nameOf(piece));
          if (fs2.lstatSync(full).isSymbolicLink()) throw Error("\u8BF7\u76F4\u63A5\u6253\u5F00\u5B9E\u9645\u76EE\u5F55\uFF0C\u4E0D\u652F\u6301\u94FE\u63A5\u6216\u8054\u63A5\u70B9");
        }
        if (!folder && full === root) throw Error("\u8BF7\u9009\u62E9\u78C1\u76D8\u4E2D\u7684\u6587\u4EF6\u6216\u6587\u4EF6\u5939");
        const stat = fs2.lstatSync(full);
        if (folder ? !stat.isDirectory() : !stat.isDirectory() && !stat.isFile()) throw Error("\u6587\u4EF6\u6216\u76EE\u5F55\u7C7B\u578B\u65E0\u6548");
        if (!folder && version !== stamp(stat)) throw Error("\u6587\u4EF6\u5DF2\u53D8\u5316\uFF0C\u8BF7\u5237\u65B0\u540E\u518D\u8BD5");
        return { full, stat };
      }
      function cancel(id, client) {
        const item = pending.get(id);
        if (!item || item.client !== client || item.saving) return { cancelled: false };
        pending.delete(id);
        try {
          const original = fs2.fstatSync(item.fd);
          fs2.closeSync(item.fd);
          const now = fs2.lstatSync(item.temp, { throwIfNoEntry: false });
          if (now?.ino === original.ino && now.dev === original.dev) fs2.unlinkSync(item.temp);
        } catch {
        }
        return { cancelled: true };
      }
      function close(client) {
        if (client) confirmations.delete(client);
        else confirmations.clear();
        for (const [id, item] of pending) if (!client || client === item.client) cancel(id, item.client);
      }
      async function request(op, p, client) {
        if (typeof client !== "string" || !/^[a-f0-9-]{36}$/.test(client)) throw Error("\u8BF7\u66F4\u65B0\u5E76\u8FDE\u63A5\u5DF2\u914D\u5BF9\u7684\u7F51\u9875\u4E2D\u8F6C\u670D\u52A1");
        if (op === "list") {
          if (!p.path) return { path: "", parent: "", entries: (await volumes(true)).map((name) => ({ name, path: name, folder: true, drive: true })) };
          const { full: full2 } = await existing(p.path, true);
          const { cursor = 0, filter = "" } = p;
          if (!Number.isSafeInteger(cursor) || cursor < 0 || typeof filter !== "string") throw Error("\u5217\u8868\u4F4D\u7F6E\u65E0\u6548");
          const search = filter.toLocaleLowerCase();
          const list = (await fs2.promises.readdir(full2, { withFileTypes: true })).filter((e) => !part.test(e.name) && e.name.toLocaleLowerCase().includes(search)).sort((a, b) => b.isDirectory() - a.isDirectory() || a.name.localeCompare(b.name, "zh-CN"));
          const page = list.slice(cursor, cursor + 160);
          const entries = await Promise.all(page.map(async (entry) => {
            const file = path2.join(full2, entry.name), row = { name: entry.name, path: file, folder: entry.isDirectory() };
            try {
              nameOf(entry.name);
              const stat2 = await fs2.promises.lstat(file);
              if (!stat2.isFile() && !stat2.isDirectory()) return { ...row, disabled: true };
              return { ...row, version: stamp(stat2), size: stat2.size, modified: stat2.mtimeMs };
            } catch {
              return { ...row, disabled: true };
            }
          }));
          const parent = path2.dirname(full2), next = cursor + page.length;
          return { path: full2, parent: parent === full2 ? "" : parent, entries, total: list.length, nextCursor: next < list.length ? next : null };
        }
        if (op === "mkdir" || op === "create") {
          const { full: full2 } = await existing(p.path, true);
          const dest = path2.join(full2, nameOf(p.name));
          unused(dest);
          if (op === "mkdir") {
            fs2.mkdirSync(dest);
            return { path: dest };
          }
          if (!Number.isSafeInteger(p.size) || p.size < 0) throw Error("\u6587\u4EF6\u5927\u5C0F\u65E0\u6548");
          if (pending.size >= 8) throw Error("\u8BF7\u7B49\u5F85\u6B63\u5728\u4E0A\u4F20\u7684\u6587\u4EF6\u5B8C\u6210");
          const id = randomUUID(), temp = path2.join(full2, ".forge-upload-" + id + ".part");
          const fd = fs2.openSync(temp, "wx", 384);
          pending.set(id, { temp, dest, fd, size: p.size, offset: 0, client });
          return { id, chunkBytes };
        }
        if (op === "cancel") return cancel(p.id, client);
        if (op === "write" || op === "finish") {
          const item = pending.get(p.id);
          if (!item || item.client !== client || item.saving) throw Error("\u4F20\u8F93\u5DF2\u7ED3\u675F\uFF0C\u8BF7\u91CD\u65B0\u4E0A\u4F20");
          if (op === "write") {
            if (p.offset !== item.offset || typeof p.data !== "string" || p.data.length > 4 * Math.ceil(chunkBytes / 3)) throw Error("\u6587\u4EF6\u5206\u5757\u4F4D\u7F6E\u6216\u5927\u5C0F\u65E0\u6548");
            const bytes = Buffer.from(p.data, "base64");
            if (!bytes.length || bytes.length > chunkBytes || bytes.toString("base64") !== p.data || item.offset + bytes.length > item.size) throw Error("\u65E0\u6548\u7684\u6587\u4EF6\u5206\u5757");
            let n = 0;
            while (n < bytes.length) n += fs2.writeSync(item.fd, bytes, n, bytes.length - n);
            item.offset += n;
            return { nextOffset: item.offset };
          }
          if (item.offset !== item.size) throw Error("\u6587\u4EF6\u4E0A\u4F20\u672A\u5B8C\u6210");
          item.saving = true;
          try {
            await existing(path2.dirname(item.dest), true);
            if (stamp(fs2.fstatSync(item.fd)) !== stamp(fs2.lstatSync(item.temp))) throw Error("\u4E0A\u4F20\u4E34\u65F6\u6587\u4EF6\u5DF2\u53D8\u5316");
            await move(item.temp, item.dest, false);
            fs2.closeSync(item.fd);
            pending.delete(p.id);
            return { path: item.dest };
          } catch (error) {
            item.saving = false;
            cancel(p.id, client);
            throw error;
          }
        }
        const { full, stat } = await existing(p.path, false, p.version);
        if (op === "read") {
          const offset = p.offset ?? 0;
          if (!stat.isFile() || !Number.isSafeInteger(offset) || offset < 0 || offset > stat.size) throw Error("\u6587\u4EF6\u8BFB\u53D6\u4F4D\u7F6E\u65E0\u6548");
          const fd = fs2.openSync(full, "r");
          try {
            const data = Buffer.alloc(Math.min(chunkBytes, stat.size - offset));
            const n = fs2.readSync(fd, data, 0, data.length, offset);
            if (stamp(fs2.fstatSync(fd)) !== p.version) throw Error("\u6587\u4EF6\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u4E0B\u8F7D");
            return { name: path2.basename(full), size: stat.size, offset, nextOffset: offset + n, data: data.subarray(0, n).toString("base64") };
          } finally {
            fs2.closeSync(fd);
          }
        }
        if (op === "trash") {
          if (p.confirmed !== true) throw Error("\u8BF7\u5148\u786E\u8BA4\u79FB\u5230\u56DE\u6536\u7AD9");
          confirmations.delete(client);
          const result = await trash(full, p.version);
          if (result?.recycled === true) return result;
          if (result?.recycled !== false) throw Error("\u56DE\u6536\u7ED3\u679C\u672A\u77E5\uFF0C\u8BF7\u5237\u65B0\u76EE\u5F55");
          await existing(full, false, p.version);
          const token = randomUUID();
          confirmations.set(client, { token, full, version: p.version, expires: Date.now() + 12e4 });
          return { recycled: false, token };
        }
        if (op === "permanent") {
          const confirmation = confirmations.get(client);
          if (!confirmation || confirmation.expires < Date.now() || confirmation.token !== p.token || confirmation.full !== full || confirmation.version !== p.version || p.confirmed !== true) throw Error("\u5220\u9664\u786E\u8BA4\u65E0\u6548\u6216\u5DF2\u8FC7\u671F\uFF0C\u8BF7\u91CD\u65B0\u64CD\u4F5C");
          confirmations.delete(client);
          if (stat.isDirectory()) await fs2.promises.rm(full, { recursive: true, force: false });
          else await fs2.promises.unlink(full);
          return { deleted: true };
        }
        if (op === "rename" || op === "move") {
          const target = op === "move" ? path2.join((await existing(p.destination, true)).full, path2.basename(full)) : path2.join(path2.dirname(full), nameOf(p.name));
          if (stat.isDirectory() && (target + path2.sep).toLowerCase().startsWith((full + path2.sep).toLowerCase())) throw Error("\u6587\u4EF6\u5939\u65E0\u6CD5\u79FB\u52A8\u5230\u81EA\u8EAB\u6216\u5176\u5B50\u76EE\u5F55");
          await move(full, target, stat.isDirectory());
          return { path: target };
        }
        throw Error("\u4E0D\u652F\u6301\u7684\u6587\u4EF6\u64CD\u4F5C");
      }
      return { request, close };
    }
    module2.exports = { createLocalFiles: createLocalFiles2, localCapability: localCapability2 };
  }
});

// plugin/backend.cjs
var fs = require("node:fs");
var path = require("node:path");
var os = require("node:os");
var crypto = require("node:crypto");
var { AsyncResource } = require("node:async_hooks");
var { WebSocket } = require_ws();
var { readAttachment } = require_attachments();
var { toolImages, prefix: toolImagePrefix } = require_tool_images();
var { createTransfers, capability } = require_transfers();
var { createLocalFiles, localCapability } = require_local_files();
var CALLS = /* @__PURE__ */ new Set(["model/list", "project/list", "project/create", "project/delete", "thread/metadata/update", "thread/list", "thread/read", "thread/turns/list", "thread/items/list", "thread/items/read", "thread/start", "thread/readState/update", "thread/settings/update", "thread/resume", "thread/fork", "thread/compact/start", "thread/goal/set", "review/start", "skills/list", "mcpServerStatus/list", "account/rateLimits/read", "thread/name/set", "thread/archive", "thread/unarchive", "turn/start", "turn/steer", "turn/interrupt"]);
var errorValue = (error) => ({ code: String(error?.code || "REQUEST_FAILED"), message: String(error?.message || error).slice(0, 1500) });
var definiteApprovalError = /* @__PURE__ */ new Set(["INVALID_ARGUMENT", "PERMISSION_DENIED", "STALE_REQUEST", "APPROVAL_SNAPSHOT_UNAVAILABLE", "METHOD_NOT_FOUND", "CAPABILITY_UNAVAILABLE"]);
var unknownApproval = () => ({ error: { code: "APPROVAL_OUTCOME_UNKNOWN", message: "\u5BA1\u6279\u7ED3\u679C\u5F85\u786E\u8BA4\uFF0C\u8BF7\u5728\u684C\u9762\u7AEF\u6838\u5BF9", uncertain: true } });
function createConnector(forge, options = {}) {
  const images = toolImages(forge);
  const connectionFile = options.connectionFile || path.join(os.homedir(), ".codex", "forge-web", "connection.json");
  const transfers = createTransfers(path.join(path.dirname(connectionFile), "transfers"));
  let localFilesAvailable = false;
  const files = createLocalFiles({ trash: (path2, version) => forge.request("remoteChat.trash", { path: path2, version }) });
  const detachedFile = path.join(path.dirname(connectionFile), "project-detached.json");
  let detached;
  function removals() {
    if (!detached) detached = new Set(fs.existsSync(detachedFile) ? JSON.parse(fs.readFileSync(detachedFile, "utf8")) : []);
    return detached;
  }
  function membership(thread) {
    return thread && !thread.projectId && removals().has(thread.id) ? { ...thread, projectDetached: true } : thread;
  }
  let config, socket, retry, stopped = false, connecting = false, cursor = 0, epoch = null, failure = null, controller;
  const heartbeatTimeoutMs = options.heartbeatTimeoutMs ?? 75e3;
  const log = (level, message) => forge.log?.(level, message);
  const codeOf = (error) => /^[A-Z][A-Z0-9_]{1,63}$/.test(error?.code) ? error.code : "UNKNOWN";
  const completed = /* @__PURE__ */ new Map(), predictionViews = /* @__PURE__ */ new Set(), pluginClients = /* @__PURE__ */ new Set();
  let attempts = 0;
  let approvalAttempts = /* @__PURE__ */ new Map();
  function setEpoch(next) {
    if (epoch !== next) {
      completed.clear();
      approvalAttempts = /* @__PURE__ */ new Map();
    }
    epoch = next;
  }
  function respond(params, signature) {
    const id = params?.requestId;
    if (typeof id !== "string" || !id || id.length > 200) {
      return Promise.resolve({ error: { code: "INVALID_ARGUMENT", message: "\u5BA1\u6279\u8BF7\u6C42 ID \u65E0\u6548" } });
    }
    const attemptsById = approvalAttempts;
    const previous = attemptsById.get(id);
    if (previous) return previous.signature === signature ? previous.promise : Promise.resolve(unknownApproval());
    const promise = dispatch("respond", params).then(
      (result) => attemptsById === approvalAttempts && result?.accepted === true ? { result } : unknownApproval(),
      (cause) => {
        if (attemptsById !== approvalAttempts) return unknownApproval();
        const error = errorValue(cause);
        if (definiteApprovalError.has(error.code)) attemptsById.delete(id);
        else error.uncertain = true;
        return { error };
      }
    );
    attemptsById.set(id, { signature, promise });
    return promise;
  }
  const status = () => ({ connected: socket?.readyState === WebSocket.OPEN, configured: !!config?.url, url: config?.url || "", error: failure, apiVersion: 7 });
  const send = (value) => {
    if (socket?.readyState === WebSocket.OPEN) {
      if (socket.bufferedAmount > 8 * 1024 * 1024) socket.close(1013);
      else socket.send(JSON.stringify(value));
    }
  };
  const validate = (value) => {
    const url = new URL(value.url);
    if (url.username || url.password || url.search || url.hash || url.pathname !== "/") throw Error("\u8BF7\u586B\u5199\u7F51\u9875\u6839\u5730\u5740\uFF0C\u4F8B\u5982 https://chat.example.com");
    if (url.protocol !== "https:" && !(options.allowLocal && url.protocol === "http:" && ["127.0.0.1", "localhost"].includes(url.hostname))) throw Error("\u7F51\u9875\u5730\u5740\u5FC5\u987B\u4F7F\u7528 HTTPS");
    if (typeof value.token !== "string" || value.token.length < 32 || value.token.length > 256) throw Error("\u8BBE\u5907\u8FDE\u63A5\u4EE4\u724C\u65E0\u6548");
    return { url: url.origin, token: value.token };
  };
  async function closePrediction(clientId) {
    if (!predictionViews.delete(clientId)) return;
    await forge.request("remoteChat.prediction", { action: "close", clientId }).catch(() => {
    });
  }
  const closePredictions = () => Promise.all([...predictionViews].map(closePrediction));
  async function closePlugins(clientId) {
    if (!pluginClients.delete(clientId)) return;
    await forge.request("remoteChat.plugins", { action: "close", clientId }).catch(() => {
    });
  }
  const closePluginClients = () => Promise.all([...pluginClients].map(closePlugins));
  async function dispatch(method, params, clientId) {
    if (method === "bootstrap") {
      const boot = await forge.request("remoteChat.bootstrap", {});
      if (boot.promptPrediction && !clientId) boot.promptPrediction = { ...boot.promptPrediction, state: "unavailable", reason: "\u8BF7\u66F4\u65B0\u7F51\u9875\u4E2D\u8F6C\u670D\u52A1\u4EE5\u4F7F\u7528\u63D0\u793A\u8BCD\u9884\u6D4B" };
      if (boot.webPlugins && !clientId) boot.webPlugins = { version: 1, state: "unavailable", reason: "\u8BF7\u66F4\u65B0\u7F51\u9875\u4E2D\u8F6C\u670D\u52A1\u4EE5\u4F7F\u7528\u63D2\u4EF6" };
      return { ...boot, fileTransfer: capability, ...clientId && boot.localTrash ? { localFiles: localCapability } : {} };
    }
    if (method === "editMessage") return forge.request("remoteChat.editMessage", params);
    if (method === "regenerateTitle") return forge.request("remoteChat.regenerateTitle", { threadId: params.threadId });
    if (method === "prediction") {
      if (typeof clientId !== "string" || !/^[a-f0-9-]{36}$/.test(clientId)) throw Error("\u8BF7\u66F4\u65B0\u7F51\u9875\u4E2D\u8F6C\u670D\u52A1\u4EE5\u4F7F\u7528\u63D0\u793A\u8BCD\u9884\u6D4B");
      if (params?.action === "close") {
        await closePrediction(clientId);
        return { closed: true };
      }
      predictionViews.add(clientId);
      return forge.request("remoteChat.prediction", { ...params, clientId });
    }
    if (method === "plugins") {
      if (typeof clientId !== "string" || !/^[a-f0-9-]{36}$/.test(clientId)) throw Error("\u8BF7\u66F4\u65B0\u7F51\u9875\u4E2D\u8F6C\u670D\u52A1\u4EE5\u4F7F\u7528\u63D2\u4EF6");
      pluginClients.add(clientId);
      return forge.request("remoteChat.plugins", { ...params, clientId });
    }
    if (/^transfer\/(create|write|finish|cancel|list|read)$/.test(method)) return transfers[method.slice(9)](params || {});
    if (localFilesAvailable && /^files\/(list|mkdir|create|write|finish|cancel|read|rename|move|trash|permanent)$/.test(method)) return files.request(method.slice(6), params || {}, clientId);
    if (method === "pending") return forge.request("remoteChat.pending", {});
    if (method === "screenshot") return forge.request("remoteChat.screenshot", params);
    if (method === "respond") return forge.request("remoteChat.respond", params);
    if (method === "attachment/read") return typeof params.reference === "string" && params.reference.startsWith(toolImagePrefix) ? images.read(params) : readAttachment(forge, params);
    if (!CALLS.has(method)) throw Object.assign(Error("\u4E0D\u652F\u6301\u7684\u804A\u5929\u64CD\u4F5C"), { code: "METHOD_NOT_FOUND" });
    if (["turn/start", "turn/steer"].includes(method) && Array.isArray(params.input)) {
      params = { ...params, input: params.input.map((item) => {
        if (item.type !== "image") return item;
        const match = /^data:image\/(png|jpeg|webp|gif);base64,([A-Za-z0-9+/=]+)$/.exec(item.url || "");
        if (!match) throw Error("\u56FE\u7247\u683C\u5F0F\u4E0D\u652F\u6301\uFF0C\u8BF7\u4F7F\u7528 PNG\u3001JPEG\u3001WebP \u6216 GIF");
        const bytes = Buffer.from(match[2], "base64");
        if (bytes.length > 6e5) throw Error("\u5355\u5F20\u56FE\u7247\u8D85\u8FC7 600 KB");
        const folder = path.join(path.dirname(connectionFile), "attachments");
        fs.mkdirSync(folder, { recursive: true, mode: 448 });
        const file = path.join(folder, crypto.randomUUID() + "." + match[1]);
        fs.writeFileSync(file, bytes, { mode: 384 });
        return { type: "localImage", path: file };
      }) };
    }
    const result = await forge.request("remoteChat.request", { method, params });
    if (method === "thread/items/list" || method === "thread/items/read") return images.decorate(params.threadId, result);
    if (method === "thread/metadata/update") {
      const { threadId, projectId } = params;
      if (result?.thread?.id !== threadId || (result.thread.projectId ?? "") !== projectId) throw Error("\u9879\u76EE\u5F52\u5C5E\u672A\u786E\u8BA4\uFF0C\u8BF7\u5237\u65B0\u804A\u5929\u5217\u8868");
      const ids = new Set(removals());
      if (projectId) ids.delete(threadId);
      else ids.add(threadId);
      const temp = detachedFile + "." + crypto.randomUUID() + ".tmp";
      fs.writeFileSync(temp, JSON.stringify([...ids]), { mode: 384, flag: "wx" });
      fs.renameSync(temp, detachedFile);
      detached = ids;
    }
    if (method === "thread/list") return { ...result, data: result.data.map((thread) => ({ ...membership(thread), ...result.readStates?.[thread.id] ? { readState: result.readStates[thread.id] } : {} })) };
    if (["thread/resume", "thread/read", "thread/metadata/update"].includes(method) && result.thread) return { ...result, thread: membership(result.thread) };
    return result;
  }
  async function events(signal) {
    try {
      while (!signal.aborted) {
        const page = await forge.request("remoteChat.events", { after: cursor, connectionEpoch: epoch, waitMs: 2e4 }, { signal });
        if (signal.aborted) break;
        cursor = page.cursor;
        setEpoch(page.connectionEpoch);
        if (page.reset) send({ type: "reset", connectionEpoch: epoch });
        for (const event of page.events) {
          if (["promptPrediction/update", "webPlugins/event", "webPlugins/invalidated"].includes(event.method)) {
            if (predictionViews.has(event.params?.clientId) || pluginClients.has(event.params?.clientId)) send({ type: "event", event, clientId: event.params.clientId });
          } else send({ type: "event", event });
        }
      }
    } catch (error) {
      if (!signal.aborted) {
        failure = errorValue(error).message;
        log("warning", "\u5BBF\u4E3B\u4E8B\u4EF6\u8FDE\u63A5\u4E2D\u65AD\uFF08" + codeOf(error) + "\uFF09");
        socket?.close(1011, "\u5BBF\u4E3B\u4E8B\u4EF6\u8FDE\u63A5\u4E2D\u65AD");
      }
    }
  }
  function schedule(reason) {
    if (stopped || !config) return;
    const delay = Math.min(30, 2 ** Math.min(attempts++, 5));
    log("warning", reason + "\uFF0C" + delay + " \u79D2\u540E\u7B2C " + attempts + " \u6B21\u91CD\u8FDE");
    clearTimeout(retry);
    retry = setTimeout(connect, delay * 1e3);
    retry.unref?.();
  }
  const connect = AsyncResource.bind(async function connect2() {
    if (stopped || connecting || socket?.readyState === WebSocket.OPEN || !config) return;
    connecting = true;
    clearTimeout(retry);
    controller = new AbortController();
    const { signal } = controller;
    try {
      const boot = await forge.request("remoteChat.bootstrap", {}, { signal });
      if (signal.aborted) return;
      localFilesAvailable = boot.localTrash === true;
      if (!boot.connected) throw Object.assign(Error("\u672C\u673A Codex \u8FDE\u63A5\u5C1A\u672A\u5C31\u7EEA"), { code: "HOST_NOT_READY" });
      cursor = boot.cursor;
      setEpoch(boot.connectionEpoch);
      const url = config.url.replace(/^http/, "ws") + "/ws/device";
      const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${config.token}` }, maxPayload: 2 * 1024 * 1024, handshakeTimeout: 15e3 });
      socket = ws;
      let heartbeat, reason;
      const watch = () => {
        if (socket !== ws || ws.readyState !== WebSocket.OPEN) return;
        clearTimeout(heartbeat);
        heartbeat = setTimeout(() => {
          if (socket !== ws || ws.readyState !== WebSocket.OPEN) return;
          reason = failure = "\u4E2D\u8F6C\u5FC3\u8DF3\u8D85\u65F6\uFF08" + heartbeatTimeoutMs / 1e3 + " \u79D2\uFF09";
          ws.terminate();
        }, heartbeatTimeoutMs);
        heartbeat.unref?.();
      };
      ws.on("open", () => {
        if (socket !== ws) return;
        log("info", attempts ? "\u4E2D\u8F6C\u91CD\u8FDE\u6210\u529F\uFF08\u7B2C " + attempts + " \u6B21\uFF09" : "\u4E2D\u8F6C\u8FDE\u63A5\u6210\u529F");
        connecting = false;
        attempts = 0;
        failure = null;
        watch();
        void events(signal);
      });
      ws.on("ping", watch);
      ws.on("message", (bytes) => {
        if (socket !== ws) return;
        let message;
        try {
          message = JSON.parse(bytes.toString());
        } catch {
          ws.close(1007);
          return;
        }
        if (message.type === "browser/closed") {
          files.close(message.clientId);
          void closePrediction(message.clientId);
          void closePlugins(message.clientId);
          return;
        }
        if (message.type !== "call") return;
        const { id, requestId, method, params, clientId } = message;
        const signature = crypto.createHash("sha256").update(JSON.stringify({ method, params, clientId })).digest("hex");
        const previous = completed.get(requestId);
        if (previous && previous.signature !== signature) return send({ type: "reply", id, error: { code: "REQUEST_ID_CONFLICT", message: "\u91CD\u590D\u8BF7\u6C42\u5185\u5BB9\u4E0D\u4E00\u81F4" } });
        const promise = previous?.promise || (method === "respond" ? respond(params, signature) : dispatch(method, params, clientId).then((result) => ({ result }), (error) => ({ error: errorValue(error) })));
        if (!previous && method !== "files/read" && method !== "files/list") {
          completed.set(requestId, { signature, promise });
          if (completed.size > 256) completed.delete(completed.keys().next().value);
        }
        const approvalEpoch = epoch;
        promise.then((value) => {
          if (socket !== ws) return;
          if (approvalEpoch !== epoch) {
            value = method === "respond" ? unknownApproval() : { error: { code: "STALE_CONNECTION", message: "\u5BBF\u4E3B\u8FDE\u63A5\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u540C\u6B65" } };
          }
          send({ type: "reply", id, ...value });
        });
      });
      ws.on("error", (error) => {
        if (socket !== ws) return;
        reason ??= "\u4E2D\u8F6C\u8FDE\u63A5\u9519\u8BEF\uFF08" + codeOf(error) + "\uFF09";
        failure = error.code === "UNABLE_TO_VERIFY_LEAF_SIGNATURE" ? "HTTPS \u8BC1\u4E66\u9A8C\u8BC1\u5931\u8D25" : error.message;
      });
      ws.on("close", (code) => {
        clearTimeout(heartbeat);
        if (socket !== ws) return;
        connecting = false;
        controller.abort();
        files.close();
        socket = null;
        void closePredictions();
        void closePluginClients();
        schedule(reason || "\u4E2D\u8F6C\u8FDE\u63A5\u5173\u95ED\uFF08" + code + "\uFF09");
      });
    } catch (error) {
      if (signal.aborted) return;
      connecting = false;
      failure = errorValue(error).message;
      schedule("\u8FDE\u63A5\u521D\u59CB\u5316\u5931\u8D25\uFF08" + codeOf(error) + "\uFF09");
    }
  });
  async function stop() {
    stopped = true;
    clearTimeout(retry);
    attempts = 0;
    controller?.abort();
    transfers.stop();
    files.close();
    const ws = socket;
    socket = null;
    ws?.close(1e3, "\u63D2\u4EF6\u5DF2\u505C\u7528");
    ws?.terminate();
    connecting = false;
    await Promise.all([closePredictions(), closePluginClients()]);
  }
  async function configure(value) {
    const next = validate(value);
    await stop();
    fs.mkdirSync(path.dirname(connectionFile), { recursive: true, mode: 448 });
    fs.writeFileSync(connectionFile, JSON.stringify(next), { mode: 384 });
    config = next;
    stopped = false;
    void connect();
    return status();
  }
  async function start() {
    config = null;
    failure = null;
    try {
      config = validate(JSON.parse(fs.readFileSync(connectionFile, "utf8")));
    } catch (error) {
      if (error.code !== "ENOENT") failure = "\u8FDE\u63A5\u914D\u7F6E\u8BFB\u53D6\u5931\u8D25\uFF1A" + error.message;
    }
    if (config) void connect();
  }
  return { status, configure, start, stop, async disconnect() {
    await stop();
    if (fs.existsSync(connectionFile)) fs.unlinkSync(connectionFile);
    config = null;
    return status();
  }, async reconnect() {
    await stop();
    stopped = false;
    await start();
    return status();
  } };
}
exports.createConnector = createConnector;
exports.activate = (forge) => {
  const connector = createConnector(forge);
  for (const method of ["status", "configure", "disconnect", "reconnect"]) forge.handle(method, (args) => connector[method](args));
  forge.onDispose(() => connector.stop());
  void connector.start();
};
