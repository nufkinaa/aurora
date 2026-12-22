// "Don't buffer this" to nginx in front of the server. By default it reads an answer
// as fast as the server sends it, a whole film for a direct play, into temporary
// files on its own disk (up to 1 GB each): that takes the disk bandwidth every other
// viewer needs, and the server already reads at the viewer's pace. nginx honours
// X-Accel-Buffering per answer; other proxies ignore it. For /stream/* and saved
// copies (/offline/file) only.
"use strict";

const STREAMING = /^\/(stream|offline\/file)\//;
const middleware = (req, res, next) => {
  if (STREAMING.test(req.path)) res.setHeader("X-Accel-Buffering", "no");
  next();
};

module.exports = { middleware };
