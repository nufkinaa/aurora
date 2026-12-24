// A route that fails is answered, also when it fails after its first `await`.
//
// Express 4 looks at what a route throws, not at the promise it gives back: one that failed later
// (a field that was a list where a word was meant, a store that could not be read) was logged, and
// whoever had asked waited until giving up, as if the server were gone. Here the promise is looked
// at too. Only while nothing has been answered: an answer that has begun goes on as it did, a film
// is not cut off because something beside it failed.
//
// This replaces one inner function of another package, as lib/sendfilms.js does. install() looks
// whether it is still what it was written for, and says so in the log when not: everything is as
// it was then.
"use strict";

const failed = (err, req, res, passed) => {
  // (the healer and Health count this word; the pattern of the address, never what stood in it)
  console.error("[unhandledRejection]", `${req.method} ${(req.baseUrl || "") + ((req.route && req.route.path) || "")}:`, err && err.stack ? err.stack : err);
  if (res.headersSent || res.writableEnded || res.destroyed) return;
  // (somebody else answers: the one it was passed on to, or a file whose first bytes are being read)
  if (passed || res.listenerCount("unpipe")) return;
  // (what the route had already said about an answer that did not come is not true of this one)
  for (const h of res.getHeaderNames()) if (/^(cache-control|content-|etag|last-modified|accept-ranges)/.test(h)) res.removeHeader(h);
  res.setHeader("Cache-Control", "no-store");
  res.status(500).json({ error: "That didn't work. Try again." });
};

const install = () => {
  let Layer = null;
  try { Layer = require("express/lib/router/layer"); } catch {}
  const usual = Layer && Layer.prototype.handle_request;
  if (usual && usual.answers) return true;
  if (typeof usual !== "function" || !/fn\(req, res, next\)/.test(String(usual))) {
    console.warn("[http] this version of express is another one: a route that fails late is not answered");
    return false;
  }
  Layer.prototype.handle_request = function handle(req, res, next) {
    const fn = this.handle;
    if (fn.length > 3) return next(); // (one for errors)
    try {
      let passed = false;
      const p = fn(req, res, (e) => { passed = true; next(e); });
      if (p && typeof p.then === "function") p.then(null, (err) => failed(err, req, res, passed));
    } catch (err) {
      next(err);
    }
  };
  Layer.prototype.handle_request.answers = true;
  return true;
};

module.exports = { install };
