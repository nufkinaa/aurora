// Preloaded into every private server (instance.js), beside the UI tests' fence, which refuses every
// connection in net.Socket.prototype.connect. Two ways out pass beside that one:
//   - a program of its own that goes to the internet by itself: the download engine
//   - in Bun, fetch() and http.request(), which are native there: the same refusal stands at those
//     doors, and one that is asked says so
"use strict";
{
  const cp = require("child_process");
  for (const name of ["spawn", "execFile"]) {
    const orig = cp[name];
    cp[name] = function (file, args, ...rest) {
      if (!/(^|[\\/])(aria2c|curl)(\.exe)?$/i.test(String(file))) return orig.call(this, file, args, ...rest);
      return orig.call(this, "no-such-program-fence", [], { windowsHide: true }, ...rest.filter((x) => typeof x === "function"));
    };
  }
}
if (process.versions.bun) {
  const LOCAL = /^(localhost|127\.\d+\.\d+\.\d+|::1|\[::1\]|0\.0\.0\.0|::ffff:127\.0\.0\.1)$/i;
  const seen = new Set();
  const refuse = (host) => {
    if (!seen.has(host)) { seen.add(host); process.stdout.write(`[ui-test] blocked outbound connection to ${host}\n`); }
    return Object.assign(new Error(`ui-test: outbound network is disabled (${host})`), { code: "ECONNREFUSED" });
  };
  const real = globalThis.fetch;
  globalThis.fetch = Object.assign(function fetch(input, init) {
    let host = "?";
    try { host = new URL(typeof input === "string" || input instanceof URL ? input : input.url).hostname; } catch {}
    return LOCAL.test(host) ? real(input, init) : Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: refuse(host) }));
  }, real);
  const { EventEmitter } = require("events");
  for (const name of ["http", "https"]) {
    const lib = require(name);
    const request = lib.request;
    lib.request = function (...a) {
      const o = typeof a[0] === "string" || a[0] instanceof URL ? new URL(a[0]) : a[0] || {};
      const host = o.hostname || (o.host || "localhost").replace(/:\d+$/, "");
      if (LOCAL.test(host) || o.socketPath) return request.apply(this, a);
      const r = new EventEmitter();
      for (const m of ["end", "write", "destroy", "abort", "setTimeout", "setHeader", "flushHeaders"]) r[m] = () => r;
      setImmediate(() => { if (r.listenerCount("error")) r.emit("error", refuse(host)); });
      return r;
    };
    lib.get = function (...a) { const r = lib.request(...a); r.end(); return r; };
  }
  const W = globalThis.WebSocket;
  if (W) globalThis.WebSocket = class extends W { constructor(u, ...r) { const host = new URL(u).hostname; if (!LOCAL.test(host)) throw refuse(host); super(u, ...r); } };
}
