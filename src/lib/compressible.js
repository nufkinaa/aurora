// Which answers are worth compressing (the filter of server.js's `compression`). An
// allow-list, not the middleware's default: video, HLS segments and the APK must
// stream untouched, and buffering a range response to deflate it turns instant
// seeking into a stall.
//
// HLS PLAYLISTS are on the list: a two-hour film's is ~30 kB of near-identical
// lines, ~3 kB compressed, which saves a round trip on a new connection. Every HLS
// client must accept gzip for playlists (RFC 8216 §4).
"use strict";

const COMPRESSIBLE = /^(?:application\/(?:json|javascript|xml|manifest|vnd\.apple\.mpegurl|x-mpegurl)|text\/|image\/svg)/i;

const byType = (contentType) => COMPRESSIBLE.test(String(contentType || ""));

// The middleware's filter.
const filter = (req, res) => {
  if (req.headers["x-no-compression"]) return false;
  // 206 Partial Content is the seek path. Leave it alone.
  if (res.statusCode === 206) return false;
  return byType(res.getHeader("Content-Type"));
};

module.exports = { filter, byType };
