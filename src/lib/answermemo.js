// The finished answer of an expensive request, kept for a short while. GET /api/home
// costs 20 to 50 ms of the one event-loop thread, for bytes that are the same for
// everyone asking as the same profile until something changes; 100 devices asking
// after a library change froze the server for 4 to 8 s.
//
// What is kept is the FINAL bytes (after the kids filter and the blur-up
// placeholders), their compressed forms and a validator:
//
//   begin(req, res, { key, stamp })
//     key    who is asking, as far as the answer depends on it (profile, the TV's
//            slim shape, kids limit, placeholders or not)
//     stamp  everything the answer was built FROM, as version numbers: a string,
//            or a function that works it out (asked again by recheck())
//   Same key AND same stamp, no older than MAX_AGE_MS: sent from memory (304, or
//   the stored bytes) and begin() returns true. Otherwise false, and what the
//   route sends is captured on the way out.
//
//   recheck(req, res)
//     For a request that waited its turn (lib/admission.js): somebody asking for
//     the same thing may have had it composed meanwhile. The stamp is as it is NOW.
//
// MAX_AGE_MS bounds what a stamp cannot see (a background fetch landing, the clock
// crossing a release date). pool({ name, maxEntries, maxAgeMs }) makes a separate
// set, so a route with a key per profile never pushes Home's answers out; the module
// itself is the first pool.
//
// Answers over SYNC_MAX are compressed on libuv's thread pool (about 50 ms for a 1.5
// MB library), and requests that arrive meanwhile wait for that one compression.
"use strict";
const zlib = require("zlib");
const crypto = require("crypto");

const MAX_AGE_MS = 30 * 1000;
const MAX_ENTRIES = 64;
const BR_QUALITY = 6; // the same as server.js
const SYNC_MAX = 64 * 1024; // up to this size, compressing in place costs well under a millisecond

// What the client accepts, best first. (q=0 means "not this one".)
const pickEncoding = (header) => {
  const h = String(header || "").toLowerCase();
  const ok = (name) => new RegExp(`(^|,)\\s*${name}\\s*(;\\s*q=(0\\.\\d*[1-9]\\d*|1(\\.0*)?))?\\s*(,|$)`).test(h);
  if (ok("br")) return "br";
  if (ok("gzip")) return "gzip";
  return null;
};

// Does If-None-Match name this entry? Any form counts ("<hash>", "<hash>-br",
// "<hash>-gz"), weak or strong, alone or in a list.
const matches = (header, hash) => {
  if (!header) return false;
  if (String(header).trim() === "*") return true;
  for (const part of String(header).split(",")) {
    const t = part.trim().replace(/^W\//, "").replace(/^"|"$/g, "");
    if (t === hash || t === `${hash}-br` || t === `${hash}-gz`) return true;
  }
  return false;
};

const brOpts = (raw) => ({ params: { [zlib.constants.BROTLI_PARAM_QUALITY]: BR_QUALITY, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });

// An entry's compressed form: a Buffer when it is ready (or small enough to
// make now), otherwise the one Promise every waiting request shares.
const compressed = (e, enc) => {
  const k = enc === "br" ? "br" : "gzip";
  if (e[k]) return e[k];
  if (e.raw.length <= SYNC_MAX) return (e[k] = k === "br" ? zlib.brotliCompressSync(e.raw, brOpts(e.raw)) : zlib.gzipSync(e.raw));
  const wait = `${k}Wait`;
  if (!e[wait]) {
    e[wait] = new Promise((resolve, reject) => {
      const done = (err, out) => (err ? reject(err) : resolve((e[k] = out)));
      if (k === "br") zlib.brotliCompress(e.raw, brOpts(e.raw), done);
      else zlib.gzip(e.raw, done);
    });
    e[wait].catch(() => { e[wait] = null; }); // a failure is not remembered: the next request tries again
  }
  return e[wait];
};

const deliver = (req, res, e, stats) => {
  const enc = e.raw.length >= 1024 ? pickEncoding(req.headers["accept-encoding"]) : null;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  // personal, and to be checked every time — the check is the cheap part
  res.setHeader("Cache-Control", "private, no-cache");
  res.setHeader("Vary", "Accept-Encoding");
  // a strong validator over the bytes that are sent (each encoding its own)
  const tag = (as) => `"${e.hash}${as === "br" ? "-br" : as === "gzip" ? "-gz" : ""}"`;
  res.setHeader("ETag", tag(enc));
  if ((req.method === "GET" || req.method === "HEAD") && matches(req.headers["if-none-match"], e.hash)) {
    stats.notModified++;
    res.statusCode = 304;
    res.end();
    return;
  }
  const finish = (body, as) => {
    if (res.writableEnded || res.destroyed) return;
    if (as) res.setHeader("Content-Encoding", as);
    else if (res.getHeader("Content-Encoding")) res.removeHeader("Content-Encoding");
    res.setHeader("ETag", tag(as));
    res.setHeader("Content-Length", body.length);
    res.statusCode = 200;
    if (req.method === "HEAD") return void res.end();
    res.end(body);
  };
  if (!enc) return finish(e.raw, null);
  let out;
  try { out = compressed(e, enc); } catch { return finish(e.raw, null); }
  if (Buffer.isBuffer(out)) return finish(out, enc);
  // (a compression that fails sends the plain bytes, under their own validator)
  out.then((b) => finish(b, enc), () => finish(e.raw, null));
};

const pools = new Set();

// A set of kept answers. See the note at the top.
const pool = ({ name = "answers", maxEntries = MAX_ENTRIES, maxAgeMs = MAX_AGE_MS } = {}) => {
  const entries = new Map(); // key -> { stamp, at, raw: Buffer, hash, br, gzip }
  const stats = { hits: 0, misses: 0, notModified: 0, stored: 0 };

  const get = (key, stamp, now = Date.now()) => {
    const e = entries.get(key);
    if (!e) return null;
    if (e.stamp !== stamp || now - e.at > maxAgeMs) {
      entries.delete(key);
      return null;
    }
    return e;
  };

  const put = (key, stamp, body, now = Date.now()) => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
    const e = { stamp, at: now, raw, hash: crypto.createHash("sha1").update(raw).digest("base64url").slice(0, 22), br: null, gzip: null };
    entries.delete(key);
    entries.set(key, e);
    while (entries.size > maxEntries) entries.delete(entries.keys().next().value);
    stats.stored++;
    return e;
  };

  const self = { name, stats, MAX_AGE_MS: maxAgeMs, MAX_ENTRIES: maxEntries };

  // See the note at the top. Returns true when the request has been answered.
  self.begin = (req, res, { key, stamp }) => {
    const stampNow = typeof stamp === "function" ? stamp : () => stamp;
    const ctx = { key, stampNow, stamp: stampNow(), send: res.send, pool: self };
    const hit = get(key, ctx.stamp);
    if (hit) {
      stats.hits++;
      deliver(req, res, hit, stats);
      return true;
    }
    stats.misses++;
    res._kept = ctx;
    // Capture what the route sends: res.json ends in res.send(string), after every
    // wrapper in front of the route (the kids filter, the placeholders) has had its
    // turn.
    res.send = function (body) {
      res.send = ctx.send;
      if (res.statusCode === 200 && (typeof body === "string" || Buffer.isBuffer(body)) && !res.headersSent) {
        try {
          return void deliver(req, res, put(key, ctx.stamp, body), stats);
        } catch {}
      }
      return ctx.send.call(this, body);
    };
    return false;
  };

  // See the note at the top. Returns true when the request has been answered.
  self.recheck = (req, res) => {
    const ctx = res._kept;
    if (!ctx || ctx.pool !== self) return false;
    ctx.stamp = ctx.stampNow(); // what the answer about to be composed is built from
    const hit = get(ctx.key, ctx.stamp);
    if (!hit) return false;
    stats.hits++;
    stats.misses--; // it was counted as a miss on arrival; it was answered from memory after all
    res.send = ctx.send;
    deliver(req, res, hit, stats);
    return true;
  };

  self.clear = () => {
    const n = entries.size;
    entries.clear();
    return n;
  };
  self._internals = { entries, get, put };
  pools.add(self);
  return self;
};

const main = pool({ name: "home and library" });

// under memory pressure these go first: they are rebuilt on the next request
try {
  require("./watchdog").onSoftHeal(() => {
    let n = 0;
    for (const p of pools) n += p.clear();
    return n ? `${n} kept answers dropped` : null;
  });
} catch {}

module.exports = {
  begin: main.begin, recheck: main.recheck, clear: main.clear, stats: main.stats, MAX_AGE_MS, MAX_ENTRIES, pool, pools,
  _internals: {
    entries: main._internals.entries, get: main._internals.get, put: main._internals.put,
    deliver: (req, res, e) => deliver(req, res, e, main.stats), pickEncoding, matches, compressed, SYNC_MAX,
  },
};
