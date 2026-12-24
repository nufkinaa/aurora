// Express's sendFile, download and static, for what is sent as it lies on disk (pieces of
// a film, prepared copies, pictures, the apps' installers): through lib/filebytes.js
// instead of a stream with a new buffer for every 64 KB. Ranges, validators, headers and
// errors stay the `send` package's; only its last step, the bytes, is another one.
//
// What the compression middleware packs (scripts, styles, playlists) keeps the stream:
// it does not say when a write is done, and lib/filebytes.js would wait for ever.
//
// This replaces an inner function of another package. install() looks whether it is still
// there and still what express and serve-static use, and says so in the log when not:
// everything goes out as before then, films only cost more.
"use strict";
const path = require("path");
const filebytes = require("./filebytes");
const { byType: isPacked } = require("./compressible");

const AS_IT_IS = /^(video|audio|image)\/|^application\/(octet-stream|vnd\.android\.package-archive|zip)/i;
const goesAsItIs = (type) => AS_IT_IS.test(String(type || "")) && !isPacked(type);

const streamWith = (usual) => function stream(file, options) {
  const res = this.res;
  // Express hands an error on to the route. Before the first byte, what it answers is not this file: neither
  // its length, which would be waited for, nor how long it may be kept. After it (a drive that was pulled)
  // nobody can say anything any more, and the device would wait for the rest for ever.
  const tell = this.onStatError;
  this.onStatError = (err) => {
    const begun = res.headersSent;
    if (!begun) for (const h of ["Content-Length", "Content-Range", "Cache-Control"]) res.removeHeader(h);
    tell.call(this, err);
    if (begun) res.destroy();
  };
  if (!goesAsItIs(res.getHeader("Content-Type")) || res.getHeader("Content-Encoding")) return usual.call(this, file, options);
  this.emit("stream"); // (express: the answer has begun)
  const ended = () => { res.end(); this.emit("end"); };
  if (Number(res.getHeader("Content-Length")) === 0) return ended();
  filebytes.send(res, file, {
    start: options.start, end: options.end, tail: ended,
    // (shorter than it was: broken off, not a short answer that somebody waits on)
    onError: (err) => (err.code === "ESHORT" ? res.destroy() : this.onStatError(err)),
  });
};

// `send` as the package that asks for it finds it: there may be more than one copy
const copyOf = (user) => {
  const at = (name, from) => require.resolve(name, { paths: [from] });
  const express = path.dirname(require.resolve("express"));
  return require(at("send", user === "express" ? express : path.dirname(at(user, express))));
};

const patched = new Map(); // the prototype -> its own function
const patch = (send) => {
  const proto = Object.getPrototypeOf(send({ headers: {}, url: "/" }, "/"));
  if (patched.has(proto)) return;
  // (its send() ends in this.stream(path, options): without that call a new function is never used)
  if (typeof proto.stream !== "function" || !/\bthis\.stream\(/.test(String(proto.send))) throw new Error("the package has changed inside");
  patched.set(proto, proto.stream);
  proto.stream = streamWith(proto.stream);
};

/** → true: everything sent as it lies on disk goes through lib/filebytes.js from now on. */
const install = ({ copy = copyOf, log = console.warn } = {}) => {
  if (!filebytes.AGAIN) { log("[films] read buffers are not used again (AURORA_FILM_BUFFERS=0)"); return false; }
  let ok = true;
  for (const user of ["express", "serve-static"]) {
    try { patch(copy(user)); } catch (e) {
      ok = false;
      log(`[films] what ${user} sends (pieces of films, pictures, downloads) goes out the old way and costs the server more: ${e.message} (lib/sendfilms.js)`);
    }
  }
  return ok;
};
const uninstall = () => { for (const [proto, usual] of patched) proto.stream = usual; patched.clear(); };

module.exports = { install, uninstall, goesAsItIs };
