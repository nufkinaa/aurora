// The finished answer of an expensive request, kept for a short while. GET /api/home
// costs 20 to 50 ms of the event loop for bytes that are the same for everyone on
// the same profile until something changes; 100 devices asking at once froze the
// server for 4 to 8 s.
//
// Kept are the FINAL bytes (after the kids filter and the blur-up placeholders),
// their compressed forms and a validator:
//
//   begin(req, res, { key, stamp })
//     key    who is asking, as far as the answer depends on it (profile, the TV's
//            slim shape, kids limit, placeholders or not)
//     stamp  everything the answer was built FROM, as version numbers: a string,
//            or a function that works it out
//   Same key AND same stamp, no older than MAX_AGE_MS: sent from memory, returns true.
//   Otherwise false, and what the route sends is captured on the way out.
//
//   recheck(req, res)
//     For a request that waited its turn (lib/admission.js): somebody else may have
//     had the same answer composed meanwhile. The stamp is worked out again.
//
//   KEPT READY. People come back after an hour, not within half a minute, and then waited
//   for a Home composed from nothing. A route that can make its body without a request says
//   so with `make` (or a promise of it: a little at a time, lib/slices.js): its answers are made
//   again behind the scenes, one at a time: when the stamp has moved and stood still for SETTLE_MS
//   (somebody watching saves every few seconds), once SETTLE_MS after one was made for a
//   request (what it set going has landed by then), and every REFRESH_MS. So one that is up to
//   READY_AGE_MS old may be sent. `soft` is the part of the stamp that may be behind by
//   that much (the catalogue's lists; never what the person or their household did).
//   For as long as somebody asked for it in the last READY_FOR_MS.
//
// MAX_AGE_MS bounds what a stamp cannot see (a background fetch landing). pool({
// name, maxEntries, maxAgeMs }) makes a separate set, so a route with a key per
// profile never pushes Home's answers out. Answers over SYNC_MAX are compressed on
// libuv's thread pool, once for everyone waiting.
"use strict";
const zlib = require("zlib");
const crypto = require("crypto");

const MAX_AGE_MS = 30 * 1000;
const MAX_ENTRIES = 192; // (sixty-odd people, some with two devices)
const READY_SHARE = 0.75; // of them, at most, are kept ready
const SETTLE_MS = 15 * 1000;
const REFRESH_MS = 30 * 60 * 1000;
const READY_AGE_MS = 40 * 60 * 1000;
const READY_FOR_MS = 3 * 24 * 3600 * 1000;
const LOOK_MS = 3000;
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
  const entries = new Map(); // key -> { stamp, soft, at, life, raw: Buffer, hash, br, gzip }
  const ready = new Map(); // key -> { stampNow, softNow, make, askedAt, seen, since }
  const stats = { hits: 0, misses: 0, notModified: 0, stored: 0, ahead: 0 };

  const get = (key, stamp, now = Date.now(), soft = "", made = false) => {
    const e = entries.get(key);
    if (!e) return null;
    if (e.stamp !== stamp || (made ? now - e.at > READY_AGE_MS : e.soft !== soft || now - e.at > maxAgeMs)) {
      entries.delete(key);
      return null;
    }
    return e;
  };

  const put = (key, stamp, body, now = Date.now(), soft = "") => {
    const raw = Buffer.isBuffer(body) ? body : Buffer.from(String(body), "utf8");
    const e = { stamp, soft, at: now, life: ready.has(key) ? READY_AGE_MS : maxAgeMs, raw, hash: crypto.createHash("sha1").update(raw).digest("base64url").slice(0, 22), br: null, gzip: null };
    // (too old to be sent to anybody: a child's whole library is megabytes)
    for (const [k, old] of entries) if (now - old.at > old.life) entries.delete(k);
    entries.delete(key);
    entries.set(key, e);
    // (one that is kept ready would only be made again: the others make room)
    for (const k of entries.keys()) { if (entries.size <= maxEntries) break; if (!ready.has(k)) entries.delete(k); }
    stats.stored++;
    return e;
  };

  const self = { name, stats, MAX_AGE_MS: maxAgeMs, MAX_ENTRIES: maxEntries };

  // See the note at the top. Returns true when the request has been answered.
  self.begin = (req, res, { key, stamp, soft = "", make = null }) => {
    const stampNow = typeof stamp === "function" ? stamp : () => stamp;
    const softNow = typeof soft === "function" ? soft : () => soft;
    const ctx = { key, stampNow, softNow, made: !!make, stamp: stampNow(), soft: softNow(), send: res.send, pool: self };
    if (make) {
      ready.delete(key); // (the last one asked for stands last)
      ready.set(key, { stampNow, softNow, make, askedAt: Date.now(), seen: ctx.stamp, since: Date.now() });
      while (ready.size > maxEntries * READY_SHARE) ready.delete(ready.keys().next().value);
      watch();
    }
    const hit = get(key, ctx.stamp, Date.now(), ctx.soft, ctx.made);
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
          return void deliver(req, res, put(key, ctx.stamp, body, Date.now(), ctx.soft), stats);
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
    ctx.soft = ctx.softNow();
    const hit = get(ctx.key, ctx.stamp, Date.now(), ctx.soft, ctx.made);
    if (!hit) return false;
    stats.hits++;
    stats.misses--; // it was counted as a miss on arrival; it was answered from memory after all
    res.send = ctx.send;
    deliver(req, res, hit, stats);
    return true;
  };

  // One look at the answers that are kept ready: the first that is due is made again, one at a time.
  // -> its key, or null
  let making = null;
  const look = (now = Date.now()) => {
    if (making) return null;
    for (const [key, r] of ready) {
      if (now - r.askedAt > READY_FOR_MS) { ready.delete(key); continue; }
      let stamp;
      try { stamp = r.stampNow(); } catch { continue; }
      if (r.seen !== stamp) { r.seen = stamp; r.since = now; }
      const e = entries.get(key);
      if (e && e.stamp === stamp ? now - e.at < (e.ahead ? REFRESH_MS : SETTLE_MS) : now - r.since < SETTLE_MS) continue;
      making = again(key, r, now).finally(() => { making = null; });
      return key;
    }
    return null;
  };
  const again = async (key, r, now) => {
    try {
      const [st, soft] = [r.stampNow(), r.softNow()];
      const body = await r.make();
      if (!body) return ready.delete(key);
      if (r.stampNow() !== st) return; // (something moved on the way: a later look makes it from that)
      const e = put(key, st, body, now, soft);
      e.ahead = true;
      stats.ahead++;
      if (e.raw.length > SYNC_MAX) compressed(e, "br"); // (off the event loop: whoever comes does not wait for it)
    } catch { if (ready.get(key) === r) ready.delete(key); } // (the next one who asks gets the route's own answer, or its error)
  };
  let timer = null;
  const watch = () => { if (!timer) { timer = setInterval(() => look(), LOOK_MS); timer.unref(); } };

  self.clear = () => {
    const n = entries.size;
    entries.clear();
    ready.clear(); // (or they would all be made again within minutes)
    return n;
  };
  self._internals = { entries, ready, get, put, look, made: () => making };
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
  begin: main.begin, recheck: main.recheck, clear: main.clear, stats: main.stats, MAX_AGE_MS, MAX_ENTRIES, SETTLE_MS, REFRESH_MS, READY_AGE_MS, pool, pools,
  _internals: {
    ...main._internals,
    deliver: (req, res, e) => deliver(req, res, e, main.stats), pickEncoding, matches, compressed, SYNC_MAX,
  },
};
