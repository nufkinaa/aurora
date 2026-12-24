// Downscaled artwork for the screen that asked for it. Catalogue backdrops arrive as
// 1920×1080 JPEGs of about 1 MB, far too much for a phone on a poor line. /img/ext
// and /img/:id take ?w=<px>: the first request for a size re-encodes the cached
// original through ffmpeg, every later one is a plain file send. No ffmpeg, or a
// failed encode: the original. Sizes snap to a short ladder, so many screens share a
// few variants.
//
// A size is found again by its source's path, date and length; a picture from outside by a
// name that stands for its address (`opts.id`, lib/extart.js). That one needs no original:
// the originals come and go (thousands a day in a house that browses), and a new date used
// to mean every size was fetched and made again.
//
// ?blur=<px> (1..8): blurred here, because the TV's own blur works on the full-size
// bitmap at every hero rotation. The SAME filter as Android's
// IterativeBoxBlurPostProcessor(2, r): two passes of a (2r+1) box on the original
// pixels before any downscale, at most one level apart on any channel.
//
// ?fmt=webp: the blurred variant as WebP instead of the full-chroma JPEG. Means
// something only together with ?blur=; any other value is ignored.
//
// AVIF: an unblurred variant for a browser that accepts image/avif (`opts.avif`, see
// wantsAvif) or asks with ?fmt=avif. Its encode costs several times a WebP's CPU, so
// it is NEVER waited for: the first ask gets the WebP (`opts.avifPending`, so the
// route caches that answer briefly) and the AVIF is made in the background for the
// next one. The TV and phone apps never ask for it (Android 9 has no decoder).
// Blurred variants are never AVIF. The files sit beside the WebPs, under their own
// cap.
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");
const config = require("../config");
const { awake } = require("./awake");
const spawnerLib = require("./lazy")(require, "./spawner");
const { settle } = require("./imgcheck");

const DIR = path.join(config.CACHE_DIR, "img-variants");
try {
  fs.mkdirSync(DIR, { recursive: true });
} catch {}

// Few steps, so that the devices share what is made: 256 a TV's poster, 360 its wide
// card, 480 a poster on a phone or a sharp screen, 1600 and 1920 the picture across
// a desktop monitor (the TV app asks for the plain address above 1280).
const LADDER = [256, 360, 480, 640, 800, 960, 1280, 1600, 1920];
// From here up the picture fills a monitor and is looked at, not glanced at:
// a finer WebP (1920: ~0.98 SSIM against the source at 84, ~0.967 at 78).
const HERO_STEP = 1600;
const MAX_BLUR = 8;
// ffmpeg encodes at once, each about 0.15 s of one core, below normal priority: a page
// of new posters waits for them
const MAX_CONCURRENT = Math.max(2, Math.min(6, Math.floor(os.availableParallelism() / 2)));
// The wait behind those is bounded, for everyone together and for one client
// (`opts.client`; a page of forty posters fits): past it the caller sends the
// original straight away, cached briefly.
const MAX_QUEUE = 200;
const MAX_QUEUE_CLIENT = 48;
const waitingOf = new Map(); // client -> jobs waiting
const shedStats = { shed: 0 };
let running = 0;
const queue = [];
// Made ahead of anybody asking (`opts.ahead`): behind every one that somebody waits for, never
// in the last free place, and moved to the other queue the moment somebody asks for it.
const later = [];
const MAX_LATER = 600;
const inflight = new Map(); // out path -> promise
const failed = new Map(); // out path -> failedAt (don't retry a broken source every request)
const FAIL_TTL = 10 * 60 * 1000;
// (a library of 3,000 titles in three sizes, and what people browse beside it: some 15 KB each)
const MAX_FILES = 24000;
let writes = 0;
let avifWrites = 0;
const used = new Map(); // file -> when a screen was last sent it (this run of the server)
const sent = (file) => { if (used.size >= 2 * MAX_FILES) used.clear(); used.set(file, Date.now()); return file; };
// A size of a picture from outside this old is sent, and made again behind the answer: a
// film's poster changes before it comes out.
const RENEW_MS = 14 * 24 * 3600 * 1000;

// Snap a requested width onto the ladder (up, never down — the picture must
// still cover the box it was asked for). Anything absurd → null (no variant).
const snap = (w) => {
  const n = parseInt(w, 10);
  if (!Number.isFinite(n) || n < 64) return null;
  for (const step of LADDER) if (n <= step) return step;
  return null; // wider than the biggest step: serve the original
};

// A blur radius from a query string → 1..MAX_BLUR, or 0 (no blur).
const blurOf = (b) => {
  const n = parseInt(b, 10);
  return Number.isFinite(n) && n >= 1 && n <= MAX_BLUR ? n : 0;
};

// ?fmt= → "webp" or "" (anything else: not asked for).
const fmtOf = (f) => (typeof f === "string" && f.trim().toLowerCase() === "webp" ? "webp" : "");

// Does this Accept header say AVIF? Only an explicit `image/avif` with a q above
// zero: an Android image loader that sends `*/*` cannot decode it.
const acceptsAvif = (accept) => {
  if (typeof accept !== "string" || !accept) return false;
  for (const part of accept.toLowerCase().split(",")) {
    const [type, ...params] = part.split(";").map((x) => x.trim());
    if (type !== "image/avif") continue;
    const q = params.find((x) => x.startsWith("q="));
    return !q || parseFloat(q.slice(2)) > 0;
  }
  return false;
};
// Should this request get the AVIF? ?fmt=avif asks outright; any other fmt, or a
// blur, says no; otherwise the Accept header decides. `q`: the query ({ fmt, blur
// }).
const wantsAvif = (q, accept) => {
  if (q && blurOf(q.blur)) return false;
  const fmt = q && typeof q.fmt === "string" ? q.fmt.trim().toLowerCase() : q && q.fmt != null ? "?" : "";
  if (fmt === "avif") return true;
  if (fmt) return false;
  return acceptsAvif(accept);
};

// THE FAST PATH. A variant found or made is remembered for TRUST_MS by what was
// asked (source, width, blur, format), and the next request goes straight to sending
// the file: no stat, no hash. A source that changes is seen at the next look; a
// sweep forgets everything it may have removed.
const TRUST_MS = 30 * 1000;
const FAST_MAX = 8000;
const fast = new Map(); // `${src}|${w}|${blur}|${fmt}` -> { out, at }
const fastStats = { hits: 0, misses: 0 };
// Every variant of a source known to exist, by its kind (blur, format) and
// width — what a request that cannot wait is handed instead (nearest()).
const bySrc = new Map(); // src -> Map<`${blur}|${fmt}`, Map<width, out>>
const noteSize = (src, w, blur, fmt, out) => {
  if (!w) return;
  let kinds = bySrc.get(src);
  if (!kinds) {
    if (bySrc.size >= FAST_MAX) bySrc.clear();
    bySrc.set(src, (kinds = new Map()));
  }
  const k = `${blur}|${fmt}`;
  if (!kinds.has(k)) kinds.set(k, new Map());
  kinds.get(k).set(w, out);
};
// The nearest size of this picture already made: the smallest that still
// covers the box, else the biggest there is. null when none is known.
const nearest = (src, w, blur, fmt) => {
  const sizes = bySrc.get(src) && bySrc.get(src).get(`${blur}|${fmt}`);
  if (!sizes || !sizes.size) return null;
  let up = null;
  let down = null;
  for (const [width, out] of sizes) {
    if (width === w) continue;
    if (width >= w) { if (!up || width < up.width) up = { width, out }; }
    else if (!down || width > down.width) down = { width, out };
  }
  return (up || down || {}).out || null;
};

// A picture is not waited for longer than limits.waitMs: then the nearest size
// already made goes out, or the original (null), marked `opts.shed` so the route
// caches that answer for a minute only. The variant goes on being made for next
// time. Thirty new posters on a busy machine are all there after 2 s with 0.3 s,
// after 8 to 17 s with 2.5 s.
const limits = { waitMs: 400 };
const waitStats = { waited: 0, gaveNearest: 0, gaveOriginal: 0 };

// Asynchronous (lib/dirsweep.js). The AVIFs are counted apart, under their own cap,
// so that they never push out the WebPs the TVs are sent.
const isAvifName = (n) => n.endsWith(".avif");
const sweep = () =>
  require("./dirsweep").trim(DIR, { max: MAX_FILES, down: MAX_FILES - 500, filter: (n) => !isAvifName(n), usedAt: (f) => used.get(f), onRemoved: () => { fast.clear(); bySrc.clear(); } }).catch(() => 0);
const AVIF_MAX_FILES = 24000;
const sweepAvif = () =>
  require("./dirsweep").trim(DIR, { max: AVIF_MAX_FILES, down: AVIF_MAX_FILES - 500, filter: isAvifName, usedAt: (f) => used.get(f), onRemoved: () => { fast.clear(); bySrc.clear(); } }).catch(() => 0);

const pump = () => {
  while (running < MAX_CONCURRENT && (queue.length || (later.length && running < MAX_CONCURRENT - 1))) {
    const job = queue.shift() || later.shift();
    if (job.client != null) {
      const n = (waitingOf.get(job.client) || 1) - 1;
      if (n > 0) waitingOf.set(job.client, n); else waitingOf.delete(job.client);
    }
    running++;
    job.run().finally(() => {
      running--;
      pump();
      pumpAvif();
    });
  }
};
// Is there room to wait? (the two limits above)
const roomFor = (client) => queue.length < MAX_QUEUE && (client == null || (waitingOf.get(client) || 0) < MAX_QUEUE_CLIENT);

// THE AVIF QUEUE. Nobody waits on it.
//   AVIF_CONCURRENT   encodes at once
//   AVIF_QUEUE_MAX    waiting; past it the ask is not queued, and not looked at again
//                     for AVIF_RETRY_MS
// An AVIF encode starts only when no WebP/JPEG variant is being made or waiting, and
// not while a viewer's video encode runs (then it is looked at again in
// AVIF_VIEWER_WAIT_MS).
const AVIF_CONCURRENT = 1;
const AVIF_QUEUE_MAX = 400;
const AVIF_RETRY_MS = 30 * 1000;
const AVIF_VIEWER_WAIT_MS = 5000;
const avifQueue = [];
let avifRunning = 0;
let avifTimer = null;
const avifInflight = new Map(); // `${src}|${w}|0|avif` -> promise
const avifWait = new Map(); // same key -> not asked again before this time (failed, or the queue was full)
const avifStats = { queued: 0, made: 0, failed: 0, full: 0, heldForViewers: 0 };
const cpuworkLib = require("./lazy")(require, "../media/cpuwork");
const avifDeps = { viewerBusy: () => { try { return cpuworkLib().viewer.busy(); } catch { return false; } } };
const pumpAvif = () => {
  while (avifRunning < AVIF_CONCURRENT && avifQueue.length) {
    if (queue.length || later.length || running > 0) return; // pump() calls again when one ends
    if (avifDeps.viewerBusy()) {
      if (!avifTimer) {
        avifStats.heldForViewers++;
        avifTimer = setTimeout(() => { avifTimer = null; pumpAvif(); }, AVIF_VIEWER_WAIT_MS);
        if (avifTimer.unref) avifTimer.unref();
      }
      return;
    }
    const job = avifQueue.shift();
    avifRunning++;
    job.run().finally(() => {
      avifRunning--;
      pumpAvif();
    });
  }
};
const avifLater = (k, ms) => {
  if (avifWait.size > 4000) avifWait.clear();
  avifWait.set(k, Date.now() + ms);
};
const rememberAvif = (k, file, old = false) => {
  if (fast.size >= FAST_MAX) fast.delete(fast.keys().next().value);
  fast.set(k, { out: file, at: Date.now(), old });
  return file;
};
// Put an AVIF on the queue (once, however many ask). true: it is being made.
const queueAvif = (src, out, w, k) => {
  if (avifInflight.has(k)) return true;
  if (avifQueue.length >= AVIF_QUEUE_MAX) {
    avifStats.full++;
    avifLater(k, AVIF_RETRY_MS);
    return false;
  }
  const p = new Promise((resolve, reject) => {
    avifQueue.push({ run: () => encode(src, out, w, 0).then(resolve, reject) });
  });
  avifInflight.set(k, p);
  avifStats.queued++;
  p.then(
    (made) => { avifStats.made++; rememberAvif(k, made); },
    () => { avifStats.failed++; avifLater(k, FAIL_TTL); },
  ).finally(() => avifInflight.delete(k));
  // (on the next turn: the WebP this same request is about to queue goes first)
  setImmediate(pumpAvif);
  return true;
};

// WebP when this ffmpeg has libwebp, about a third smaller; a JPEG at q4 otherwise.
// Asked once, at load, and again when a machine busy with its own start gave no answer in time.
// Until there is one nothing is made: as a JPEG a drawn name would lie on a black box, in
// every screen's cache for a week.
let webp = false;
let asking = null; // a promise, until it is known
// AVIF needs both libaom's AV1 encoder and the avif muxer (ffmpeg 6.0 on;
// Ubuntu 24.04's 6.1 has both) — asked once, at load, like the WebP probe.
let aom = false;
let avifMux = false;
if (config.FFMPEG) {
  const ask = (args, then) => execFile(config.FFMPEG, ["-hide_banner", ...args], { windowsHide: true, timeout: 20000 }, (err, out) => (err && err.killed ? ask(args, then) : then(err ? "" : String(out || ""))));
  asking = new Promise((known) => ask(["-encoders"], (list) => {
    webp = /\blibwebp\b/.test(list);
    asking = null;
    known();
    // also new enough for libaom's still-picture and all-intra modes: an older one would
    // fail every encode
    if (/\blibaom-av1\b/.test(list)) ask(["-h", "encoder=libaom-av1"], (help) => { aom = /still-picture/.test(help) && /allintra/.test(help); });
  }));
  ask(["-muxers"], (list) => { avifMux = /^\s*E\s+avif\b/m.test(list); });
}
const hasWebp = () => webp;
// (WebP is the fallback, so no WebP encoder means no AVIF either)
const hasAvif = () => !!(aom && avifMux && webp);

// The filter chain. Blurred: to planar RGB first (boxblur on YUV would blur the
// subsampled chroma at twice the reach), the two-pass box at the source's own
// resolution, then the downscale. Written as a full-chroma (4:4:4) JPEG at q 2:
// WebP's 4:2:0 chroma put pixels up to ~50 levels off the on-device blur at 1280 px,
// this stays within ~25 at worst.
//
// fmt "webp": the same blur and downscale with BLUR_WEBP_PIX and BLUR_WEBP_CODEC.
const blurChain = (width, blur) => {
  const bb = `format=gbrp,boxblur=lr=${blur}:lp=2:cr=${blur}:cp=2`;
  return width ? `${bb},scale='min(${width},iw)':-2` : bb;
};
const BLUR_WEBP_PIX = "bgra";
const filterFor = (width, blur, fmt) => {
  if (!blur) return `scale='min(${width},iw)':-2`;
  return `${blurChain(width, blur)},format=${fmt === "webp" ? BLUR_WEBP_PIX : "yuvj444p"}`;
};
const BLUR_CODEC = ["-q:v", "2"];
const BLUR_WEBP_CODEC = ["-c:v", "libwebp", "-quality", "78", "-compression_level", "4"];
// The encoder arguments for a variant written to `out`.
const codecFor = (out, width, blur) =>
  blur
    ? out.endsWith(".webp")
      ? BLUR_WEBP_CODEC
      : BLUR_CODEC
    : out.endsWith(".webp")
    ? ["-c:v", "libwebp", "-quality", width >= HERO_STEP ? "84" : "78", "-compression_level", "4"]
    : ["-q:v", "4"];

// The AVIF encode, every choice measured against the WebP on real posters and
// backdrops (SSIM, MS-SSIM, PSNR-HVS, banding):
//   - 4:2:0 8-bit, the profile every AVIF decoder reads, FULL range: limited range
//     bands more than the WebP in dark skies; 10-bit shifts colours by a level in Chrome;
//   - libaom's all-intra mode tuned for SSIM, speed 6 (speed 4: 6× the CPU for ~3%
//     fewer bytes);
//   - crf 24 up to 1280 px, 18 from HERO_STEP up: the highest at which the AVIF is as
//     good as the WebP. 4–5% fewer bytes on posters, 17–19% on backdrops;
//   - explicit colour tags (sRGB, BT.601 matrix as the JPEG's), so no decoder guesses;
//   - two threads, below normal priority.
const AVIF_CRF = 24;
const AVIF_CRF_HERO = 18;
const AVIF_CPU = 6;
const AVIF_THREADS = 2;
const avifCodec = (width) => [
  "-c:v", "libaom-av1", "-still-picture", "1", "-usage", "allintra",
  "-crf", String(width >= HERO_STEP ? AVIF_CRF_HERO : AVIF_CRF), "-cpu-used", String(AVIF_CPU), "-threads", String(AVIF_THREADS),
  "-aom-params", "tune=ssim",
  "-color_range", "pc", "-color_primaries", "bt709", "-color_trc", "iec61966-2-1", "-colorspace", "bt470bg",
];
const AVIF_TIMEOUT_MS = 60000;
const avifFilter = (width) => `scale='min(${width},iw)':-2:out_range=full,format=yuv420p`;

const ONE = ["-threads", "1", "-filter_threads", "1"];
const encode = async (src, out, width, blur = 0) => {
  await fs.promises.mkdir(DIR, { recursive: true }).catch(() => {}); // (the owner may have emptied the cache by hand since the start)
  return new Promise((resolve, reject) => {
    const tmp = `${out}.tmp${path.extname(out)}`;
    // -2 keeps the height even (a JPEG requirement); q 4 / webp quality 78 are
    // visually transparent for artwork at these sizes.
    const isAvif = out.endsWith(".avif");
    const codec = isAvif ? avifCodec(width) : codecFor(out, width, blur);
    const fmt = blur && out.endsWith(".webp") ? "webp" : "";
    const vf = isAvif ? avifFilter(width) : filterFor(width, blur, fmt);
    // (started from a worker thread: lib/spawner.js — starting a process
    // blocked the event loop 50-90 ms each on a loaded Windows box)
    spawnerLib()
      // (one thread, but for the AVIF: the same bytes in half to four fifths of the time, as one
      // picture is not worth starting a dozen threads for)
      .run(config.FFMPEG, ["-v", "error", "-y", ...(isAvif ? [] : ONE), "-i", src, "-vf", vf, "-frames:v", "1", ...codec, ...(isAvif ? [] : ONE.slice(0, 2)), tmp], { timeoutMs: isAvif ? AVIF_TIMEOUT_MS : 20000, name: isAvif ? "picture variant (avif)" : "picture variant", maxBuffer: 64 * 1024, lower: true })
      .then((r) => {
        if (r.code !== 0) {
          fs.unlink(tmp, () => {});
          return reject(new Error(r.timedOut ? "ffmpeg timed out" : `ffmpeg ${r.code}: ${String(r.stderr || r.error || "").trim().slice(-200)}`));
        }
        settle(tmp, out).then(() => {
          if (isAvif) { if (++avifWrites % 100 === 0) sweepAvif(); }
          else if (++writes % 100 === 0) sweep();
          resolve(out);
        }, reject);
      });
  });
};

// Does this picture have see-through parts (a title's logo art)? The AVIF has no
// alpha plane and would put it on a black or white box, so such a picture keeps its
// WebP. PNG says so in its colour type (or a tRNS chunk before the pixels), WebP in
// its header flags.
const seeThrough = new Map(); // src -> boolean
const hasAlpha = (src) => {
  if (seeThrough.has(src)) return seeThrough.get(src);
  let yes = false;
  try {
    const fd = fs.openSync(src, "r");
    const b = Buffer.alloc(1024);
    let n = 0;
    try { n = fs.readSync(fd, b, 0, b.length, 0); } finally { fs.closeSync(fd); }
    if (n > 26 && b.readUInt32BE(0) === 0x89504e47) yes = b[25] === 4 || b[25] === 6 || b.subarray(0, n).includes("tRNS");
    else if (n > 26 && b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP") {
      const kind = b.toString("latin1", 12, 16);
      yes = (kind === "VP8X" && (b[20] & 0x10) !== 0) || (kind === "VP8L" && (b[24] & 0x10) !== 0);
    }
  } catch { return false; }
  if (seeThrough.size >= FAST_MAX) seeThrough.clear();
  seeThrough.set(src, yes);
  return yes;
};

// The path of a variant of `src` at `width` (ladder-snapped), made if it doesn't
// exist yet. Null when no variant can be had: the caller sends the original.
//   opts.client  who is asking (the per-client limit)
//   opts.id      a picture from outside: the name its sizes are found by (`src` may be gone)
//   opts.anew    nothing made under its older name is taken over
//   opts.look    only what is made already, never an encode
//   opts.again   make it again over the one there is
//   opts.ahead   nobody has asked for it yet
//   opts.blur    pre-blurred, at `width` or, without a usable one, at the original size
//   opts.fmt     "webp": the blurred variant as WebP (the JPEG where ffmpeg has no libwebp)
//   opts.avif    the route's wantsAvif: the AVIF when it is made, else the other variant
//   opts.shed          set here: it could not be made (in time), keep this answer out of long caches
//   opts.avifPending   set here: the AVIF is on its way, cache this answer briefly
//   opts.old           set here: older than RENEW_MS
const variant = async (src, width, opts = {}) => {
  const w = snap(width);
  const blur = blurOf(opts && opts.blur);
  const fmt = blur && hasWebp() ? fmtOf(opts && opts.fmt) : "";
  if ((!w && !blur) || !config.FFMPEG) return null;
  // not what was asked for, but all there is just now: a minute only, in no cache for a week
  const forNow = (file) => { if (opts && typeof opts === "object") opts.shed = true; return file; };
  const id = (opts && opts.id) || null;
  const own = id || src;
  const fastKey = `${own}|${w || 0}|${blur}|${fmt}`;
  const known = opts && opts.again ? null : fast.get(fastKey);
  const now = Date.now();
  // (a cover lies beside its film, on a disk that may sleep or hang)
  if (!id && !(known && now - known.at < TRUST_MS) && !(await awake(src, { waitMs: 30 * 1000 }))) return null;
  // The AVIF first, for an asker that can have it: made → sent; on its way →
  // the WebP meanwhile; not known → looked for on disk below.
  const avifKey = !blur && w && opts && opts.avif && hasAvif() && !opts.again && !hasAlpha(src) ? `${own}|${w}|0|avif` : null;
  let lookForAvif = false;
  if (avifKey) {
    const a = fast.get(avifKey);
    if (a && now - a.at < TRUST_MS) { fastStats.hits++; if (a.old) opts.old = true; return sent(a.out); }
    if (avifInflight.has(avifKey)) opts.avifPending = true;
    else if (now >= (avifWait.get(avifKey) || 0)) lookForAvif = true;
  }
  if (known && now - known.at < TRUST_MS && !lookForAvif) { fastStats.hits++; if (known.old) opts.old = true; return sent(known.out); }
  fastStats.misses++;
  let st = null;
  try {
    st = fs.statSync(src);
  } catch {
    if (!id) return null;
  }
  // these names are what the variants already on disk are found by; the blurred WebP
  // has a key and a name of its own
  const dated = !st ? null : crypto
    .createHash("md5")
    .update(
      blur
        ? `${src}|${st.mtimeMs}|${st.size}|${w || 0}|b${blur}${fmt ? `|${fmt}` : ""}`
        : `${src}|${st.mtimeMs}|${st.size}|${w}`,
    )
    .digest("hex");
  const key = id || dated;
  const tail = blur ? `-w${w || "full"}-b${blur}.${fmt || "jpg"}` : `-w${w}.${hasWebp() || asking ? "webp" : "jpg"}`;
  const out = path.join(DIR, `${key}${tail}`);
  const remember = (file, old = false) => {
    if (fast.size >= FAST_MAX) fast.delete(fast.keys().next().value);
    fast.set(fastKey, { out: file, at: Date.now(), old });
    noteSize(own, w, blur, fmt, file);
    return sent(file);
  };
  // On disk, whole? `old`: due to be made again (only a picture from outside ever is).
  // (sizes made before 1.16.2 are under their dated name: they keep, under the new one)
  const there = (end) => {
    const file = path.join(DIR, `${key}${end}`);
    for (const first of [true, false]) {
      try {
        const s = fs.statSync(file);
        // (a dark or plain picture is a few hundred bytes; a half-made one never gets this name)
        if (s.size > 0) return { file, old: !!id && now - s.mtimeMs > RENEW_MS };
      } catch {}
      if (!first || !id || !dated || opts.anew) break;
      try { fs.renameSync(path.join(DIR, `${dated}${end}`), file); } catch { break; }
    }
    return null;
  };
  if (lookForAvif) {
    // (the same key as the WebP's: the same source, the same width)
    const avif = there(`-w${w}.avif`);
    if (avif) { if (avif.old) opts.old = true; return sent(rememberAvif(avifKey, avif.file, avif.old)); }
    if (st && queueAvif(src, path.join(DIR, `${key}-w${w}.avif`), w, avifKey)) opts.avifPending = true;
    if (known && now - known.at < TRUST_MS) return sent(known.out);
  }
  const made = opts && opts.again ? null : there(tail);
  if (made) { if (made.old) opts.old = true; return remember(made.file, made.old); }
  if (!st || (opts && opts.look)) return null;
  const maxWait = opts && opts.maxWaitMs != null ? opts.maxWaitMs : limits.waitMs;
  if (asking && !blur) {
    let timer = null;
    await Promise.race([asking, new Promise((r) => { timer = setTimeout(r, maxWait); })]);
    clearTimeout(timer);
    if (!asking) return variant(src, width, opts);
    return forNow(null);
  }
  if (Date.now() - (failed.get(out) || 0) < FAIL_TTL) return forNow(null);
  let p = inflight.get(out);
  const ahead = !!(opts && opts.ahead);
  if (p && !ahead) {
    const i = later.findIndex((j) => j.out === out);
    if (i >= 0) { queue.push(later.splice(i, 1)[0]); pump(); }
  }
  if (!p) {
    const client = !ahead && opts && opts.client != null ? String(opts.client) : null;
    if (ahead ? later.length >= MAX_LATER : running >= MAX_CONCURRENT && !roomFor(client)) {
      shedStats.shed++;
      return forNow(null); // the original, now — not a place in a queue that long
    }
    p = new Promise((resolve, reject) => {
      (ahead ? later : queue).push({ out, client, run: () => encode(src, out, w, blur).then(resolve, reject) });
      if (client != null) waitingOf.set(client, (waitingOf.get(client) || 0) + 1);
      pump();
    });
    inflight.set(out, p);
    const done = () => inflight.delete(out);
    p.then(done, done);
    // remembered when it is made, whoever is still waiting for it by then
    // (made again: its AVIF is of the picture before, and made at the next ask)
    p.then((made) => {
      if (made) remember(made);
      if (made && opts && opts.again && !blur) fs.unlink(path.join(DIR, `${key}-w${w}.avif`), () => fast.delete(`${own}|${w}|0|avif`));
    }, () => {});
    p.catch(() => {
      if (failed.size > 2000) failed.clear();
      failed.set(out, Date.now());
    });
  }
  let timer = null;
  const late = new Promise((resolve) => { timer = setTimeout(() => resolve(LATE), maxWait); });
  try {
    const done = await Promise.race([p, late]);
    if (done === LATE) {
      waitStats.waited++;
      const near = nearest(own, w, blur, fmt);
      if (near) waitStats.gaveNearest++;
      else waitStats.gaveOriginal++;
      return forNow(near);
    }
    return done ? remember(done) : done;
  } catch {
    return forNow(null); // (ffmpeg got no turn on a busy machine, or no room on the disk)
  } finally {
    clearTimeout(timer);
  }
};
const LATE = Symbol("late");

module.exports = { variant, RENEW_MS, snap, blurOf, fmtOf, acceptsAvif, wantsAvif, filterFor, blurChain, codecFor, hasWebp, hasAvif, LADDER, DIR, MAX_QUEUE, MAX_QUEUE_CLIENT, TRUST_MS, forget: () => { fast.clear(); bySrc.clear(); avifWait.clear(); }, _internals: { used, limits, queue, later, waitingOf, shedStats, waitStats, roomFor, inflight, fast, fastStats, sweep, sweepAvif, nearest, bySrc, avifQueue, avifInflight, avifWait, avifStats, avifDeps, pumpAvif, probe: { set: (v) => { if ("aom" in v) aom = v.aom; if ("avifMux" in v) avifMux = v.avifMux; if ("webp" in v) webp = v.webp; }, get: () => ({ aom, avifMux, webp }) } } };
