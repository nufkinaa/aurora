// Blur-up placeholders: a poster slot shows the picture's colours and rough shape
// from the first frame, and the real picture sharpens over it.
//
// For every picture address the API hands out the server keeps a 16-pixel-wide WebP
// (about 150 bytes) as a data: URI. A JSON answer to a client that asks (header
// `X-Blur: 1`) gains a top-level `_blur: { "<picture address>":
// "data:image/webp;base64,…" }` for the pictures whose placeholder is known; the
// others are made in the background for next time. Clients that do not ask get the
// plain payload.
//
// Made with ffmpeg from the picture itself as it lies on this disk (one from outside is fetched
// first, lib/extart.js).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const lazy = require("./lazy");
const extartLib = lazy(require, "./extart");
const stillLib = lazy(require, "../media/stills");
const spawnerLib = lazy(require, "./spawner");
const scannerLib = lazy(require, "../media/scanner");
const onlineLib = lazy(require, "../media/online");
const drivesLib = lazy(require, "./drives");
const posterfallback = lazy(require, "../media/posterfallback");

const DIR = path.join(config.CACHE_DIR, "blur");
try {
  fs.mkdirSync(DIR, { recursive: true });
} catch {}

const WIDTH = 16;
const MAX_PER_RESPONSE = 120; // the hero and the first rows of a page: ~35 KB beside the answer, less gzipped
const MAX_CONCURRENT = 2;
const FAIL_TTL = 6 * 3600 * 1000;
const KEYS = ["cover", "poster", "backdrop"];

// (bounded: one entry per picture address ever asked for otherwise — about
// 200 bytes each; the least recently used go first, and come back from disk)
const { BoundedMap } = require("./caches");
const mem = new BoundedMap({ max: 20000, name: "blur-up placeholders", bytesOf: (k, v) => k.length + v.length });
// Counts every placeholder that arrives in `mem`. annotate() of one body changes
// only when this does, so lib/answermemo.js's stamps know when kept bytes are out of
// date.
let generation = 0;
const learn = (u, uri) => { mem.set(u, uri); generation++; };
const failed = new BoundedMap({ max: 5000, ttlMs: FAIL_TTL, name: "blur-up failures" }); // picture address -> failedAt
const queued = new Set();
const queue = [];
let running = 0;

// (one small file per address there ever was, and people browse to thousands of new ones a day)
const cap = { max: 30000, down: 27000, every: 500 };
let writes = 0;
const used = new Map(); // file -> when an answer first carried it (this run of the server)
const use = (file) => {
  if (used.size >= 2 * cap.max) used.clear();
  used.set(file, Date.now());
};
const sweep = () => require("./dirsweep").trim(DIR, { max: cap.max, down: cap.down, usedAt: (f) => used.get(f) }).catch(() => 0);

const fileFor = (u) => path.join(DIR, crypto.createHash("md5").update(u).digest("hex") + ".b64");

// Is it a picture this server has, or may fetch?
const OWN = /^\/img\/(?:(meta|still|poster)\/)?([A-Za-z0-9._-]+)(?:\?(.*))?$/;
const mayHave = (u) => OWN.test(u) || extartLib().extAllowed(u);
// The file it is, on this disk; null when there is none.
const fileOf = async (u) => {
  if (u.startsWith("https://")) {
    if (extartLib().has(u)) return extartLib().fileOf(u);
    return extartLib().failed(u) ? null : extartLib().get(u);
  }
  const [, kind, name, query] = OWN.exec(u);
  if (kind === "meta") return onlineLib().posterFile(name);
  if (kind === "poster") {
    const q = new URLSearchParams(query || "");
    const found = await posterfallback().resolve({ imdbId: name, type: q.get("type"), title: q.get("t") || "", year: parseInt(q.get("y"), 10) || null });
    return found && onlineLib().posterFile(found);
  }
  const entry = scannerLib().resolve(name);
  if (!entry || entry.kind !== (kind ? "video" : "image")) return null;
  if (kind) return stillLib().getStill(entry.path);
  return drivesLib().isDown(entry.path) ? null : entry.path;
};

// (started from a worker thread: lib/spawner.js — a process start held the
// event loop 50-90 ms on a loaded Windows box)
const shrink = (file) => {
  if (!config.FFMPEG) return Promise.reject(new Error("no ffmpeg"));
  return spawnerLib()
    .run(config.FFMPEG, ["-v", "error", "-threads", "1", "-filter_threads", "1", "-i", file, "-vf", `scale=${WIDTH}:-2`, "-frames:v", "1", "-c:v", "libwebp", "-quality", "40", "-f", "webp", "pipe:1"], { timeoutMs: 15000, maxBuffer: 64 * 1024, name: "blur-up", lower: true })
    .then((r) => {
      const b = r.stdout || Buffer.alloc(0);
      if (r.code !== 0 || b.length < 30 || b.length > 4000) throw new Error(`ffmpeg ${r.code}, ${b.length} bytes`);
      return b;
    });
};

const make = async (u) => {
  const file = await fileOf(u);
  if (!file) throw new Error("no such picture here");
  const webp = await shrink(file);
  const uri = `data:image/webp;base64,${webp.toString("base64")}`;
  learn(u, uri);
  const kept = fileFor(u);
  use(kept);
  fs.writeFile(kept, uri, () => { if (++writes % cap.every === 0) sweep(); });
  return uri;
};

const pump = () => {
  while (running < MAX_CONCURRENT && queue.length) {
    const u = queue.shift();
    running++;
    make(u)
      .catch(() => failed.set(u, Date.now()))
      .finally(() => {
        queued.delete(u);
        running--;
        pump();
      });
  }
};

// A film's still (/img/still/<id>) is cut out of its video when a screen asks for
// it. Its placeholder waits until it exists: asking for one must not be what makes
// the still.
const STILL = /^\/img\/still\/([A-Za-z0-9]+)$/;
const stillMade = (u) => {
  const m = STILL.exec(u);
  if (!m) return true; // not a still: nothing to wait for
  try {
    const entry = scannerLib().resolve(m[1]);
    return !!(entry && entry.kind === "video" && stillLib().hasStill(entry.path));
  } catch {
    return false;
  }
};

// The placeholder if it is known; otherwise null — and it is on its way.
// `make: false`: only what is in memory (nothing is read or made).
const get = (u, { make = true } = {}) => {
  if (typeof u !== "string" || u.length > 600) return null;
  const hit = mem.get(u);
  if (hit) return hit;
  if (!make) return null;
  if (queued.has(u)) return null;
  if (Date.now() - (failed.get(u) || 0) < FAIL_TTL) return null;
  if (!mayHave(u)) return null;
  if (!stillMade(u)) return null;
  queued.add(u);
  // a restart finds yesterday's on disk — cheap, async, never blocks a request
  const kept = fileFor(u);
  fs.readFile(kept, "utf8", (err, text) => {
    if (!err && text.startsWith("data:image/")) {
      use(kept);
      learn(u, text);
      queued.delete(u);
      return;
    }
    if (queue.length > 2000) return queued.delete(u); // a flood: let it be asked again later
    queue.push(u);
    pump();
  });
  return null;
};

// Every picture address in a JSON answer, in the order it appears: posters
// and covers in one set, backdrops in another.
const collect = (node, out, depth = 0, wide = null) => {
  if (!node || typeof node !== "object" || depth > 8 || out.size > 1200) return;
  if (Array.isArray(node)) {
    for (const x of node) collect(x, out, depth + 1, wide);
    return;
  }
  for (const k of KEYS) {
    const v = node[k];
    if (typeof v === "string" && v) (k === "backdrop" && wide ? wide : out).add(v);
  }
  for (const k in node) {
    const v = node[k];
    if (v && typeof v === "object") collect(v, out, depth + 1, wide);
  }
};

// What a page draws first decides the order: the first few backdrops (the hero's
// slides), then every poster, then the other backdrops while there is room.
//
// Only the first MAX_PER_RESPONSE addresses are read from disk or queued; the rest
// are looked up in memory only. The library list names 2,523 pictures, and queuing
// them all meant 1,262 ffmpeg starts in the first minute for placeholders no answer
// could carry.
const HERO_BACKDROPS = 8;
const annotate = (body) => {
  const posters = new Set();
  const backdrops = new Set();
  collect(body, posters, 0, backdrops);
  if (!posters.size && !backdrops.size) return null;
  const wide = [...backdrops];
  const order = [...wide.slice(0, HERO_BACKDROPS), ...posters, ...wide.slice(HERO_BACKDROPS)];
  const map = {};
  let n = 0;
  let asked = 0;
  for (const u of order) {
    // the first MAX_PER_RESPONSE are asked for (read or made), so the next answer has them
    const uri = get(u, { make: asked++ < MAX_PER_RESPONSE });
    if (uri && n < MAX_PER_RESPONSE && !(u in map)) {
      map[u] = uri;
      n++;
    }
  }
  return n ? map : null;
};

// Express middleware: GET /api/* answers for a client that asked.
const middleware = (req, res, next) => {
  if (req.method !== "GET" || req.get("X-Blur") !== "1" || !req.path.startsWith("/api/") || req.path.startsWith("/api/admin")) return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    try {
      if (body && typeof body === "object" && !Array.isArray(body) && res.statusCode === 200 && body._blur === undefined) {
        const map = annotate(body);
        if (map) return json({ ...body, _blur: map });
      }
    } catch {}
    return json(body);
  };
  next();
};

module.exports = { middleware, get, annotate, generation: () => generation, _internals: { collect, mayHave, fileOf, mem, shrink, make, learn, queued, queue, stillMade, MAX_PER_RESPONSE, cap, DIR } };
