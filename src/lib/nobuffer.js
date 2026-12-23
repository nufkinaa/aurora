// "Don't buffer this" to nginx in front of the server. By default it reads an answer
// as fast as the server sends it, a whole film for a direct play, into temporary
// files on its own disk (up to 1 GB each): that takes the disk bandwidth every other
// viewer needs, and the server already reads at the viewer's pace. nginx honours
// X-Accel-Buffering per answer; other proxies ignore it. For whatever sends a film:
// /stream/*, the same behind an AirPlay link (/air/<token>/stream/*: this runs before
// lib/airtoken.js takes the token off), saved copies (/offline/file), and what
// Clipwave reads (routes/clipwave.js: the file itself, and the cuts made of it).
"use strict";

const STREAMING = /^\/(?:(?:air\/[^/]+\/)?stream|offline\/file)\/|^\/clipwave\/v1\/items\/[^/]+\/(?:file|clip|audio)$/;
const middleware = (req, res, next) => {
  if (STREAMING.test(req.path)) res.setHeader("X-Accel-Buffering", "no");
  next();
};

module.exports = { middleware };
