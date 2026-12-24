// Streaming endpoints: video (range requests), covers, subtitles, downloads.
const fs = require("fs");
const path = require("path");
const express = require("express");
const scanner = require("../media/scanner");
const subtitles = require("../media/subtitles");
const faststart = require("../media/faststart");
const packedFilm = require("../media/packed");
const { ownDecoderOnly } = require("../media/playpath");

const router = express.Router();
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
const lazy = require("../lib/lazy");
const { awake } = require("../lib/awake");
const configLib = lazy(require, "../config");
const admissionLib = lazy(require, "../lib/admission");
const stillsLib = lazy(require, "../media/stills");

// Every request for a library file's bytes says "someone is on this file
// right now" (lib/inuse.js) — what the admin's "delete this copy" asks
// before it deletes anything.
const inuse = require("../lib/inuse");
router.use(["/stream/video/:id", "/stream/hls/:id", "/stream/transcode/:id", "/stream/download/:id", "/stream/prepared/:id"], (req, res, next) => {
  if (req.query.warm !== "1") inuse.hold(req.params.id, res); // (&warm=1: read ahead of a start; nobody is watching yet)
  next();
});

// A library file on a network drive that is not answering (lib/drives):
// the request is answered at once — 503 with the sentence every app shows —
// instead of a file call that would wait for ever and, a few of them later,
// hold the server for everyone. Other titles are not touched. A local disk may
// be asleep: only who asked waits until it is awake (lib/awake.js).
const drivesLib = lazy(require, "../lib/drives");
const viewerLib = lazy(require, "../lib/viewer");
router.use(["/stream/video/:id", "/stream/hls/:id", "/stream/transcode/:id", "/stream/download/:id", "/stream/airplay/:id", "/stream/subtitle/:id", "/stream/embedded/:id", "/offline/file/:id", "/img/:id"], (req, res, next) => {
  const entry = scanner.resolve(req.params.id);
  if (!entry || !entry.path) return next();
  // (a cover lies beside its film, and the sizes of it that are asked for lie elsewhere)
  if (entry.kind === "image" && !(drivesLib().onPath(entry.path) || {}).network) return next();
  lookFirst(entry.path, req, res, next);
});
const lookFirst = (file, req, res, next) => {
  const o = drivesLib().onPath(file);
  if (!o || !o.network) return awake(file).then(() => next());
  let who = null;
  try { who = viewerLib().viewerOf(req); } catch {}
  drivesLib().guard(file, who).then((g) => {
    if (g.ok) return next();
    res.set("Retry-After", "60");
    res.set("X-Aurora-Error", g.code);
    res.status(g.status || 503).json({ error: g.message, code: g.code });
  }, () => next());
};

const MIME = {
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mkv": "video/x-matroska",
  ".webm": "video/webm",
  ".avi": "video/x-msvideo",
  ".mov": "video/quicktime",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
};

const resolveKind = (id, kind) => {
  const entry = scanner.resolve(id);
  return entry && entry.kind === kind ? entry : null;
};

// Video streaming with HTTP range support. What the RFC asks of a byte
// server (validators, If-Range, 416, HEAD) is lib/rangeserve.js; how the
// bytes leave the disk is lib/filebytes.js and lib/diskread.js — 1 MB reads
// that take turns per disk, so many viewers on one hard disk share it fairly
// instead of making its head jump between them on every 64 KB (measured).
const rangeserve = require("../lib/rangeserve");
const diskread = require("../lib/diskread");
const filebytes = require("../lib/filebytes");
const disktype = require("../lib/disktype");
router.get("/stream/video/:id", async (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  const stat = entry && rangeserve.statOf(entry.path);
  if (!stat) return res.status(404).send("Not found");

  const mime = MIME[path.extname(entry.path).toLowerCase()] || "video/mp4";

  // Tear the read stream down on client disconnect (seek/close) so we don't
  // leak file descriptors on the hottest route, and handle read errors instead
  // of letting them throw up to the global uncaughtException net.
  const onErr = () => {
    rangeserve.forgetStat(entry.path); // (the file may have changed under us)
    if (!res.headersSent) res.status(500).end(); else res.destroy();
  };
  // An MP4 with its index at the end goes out with the index in front
  // (media/faststart.js): the same length, the same film, two round trips
  // fewer before a player can show a frame. null = as it is on disk.
  // (looked at off the event loop: the index is megabytes — lib/faststart.js buildAsync)
  // ?pk=1 (Aurora's apps): with a small index where a start needs it, so that the first
  // picture does not wait for all of it (media/packed.js); the file as it is when that
  // cannot be. One answer for one file: a disk that fails now is an error, not another film.
  let packed = null;
  let plan = null;
  if (req.query.pk === "1") {
    try { packed = await packedFilm.planFor(entry.path, stat); } catch { return onErr(); }
  }
  if (!packed) { try { plan = await faststart.planForAsync(entry.path, stat); } catch { return onErr(); } }
  if (res.destroyed || res.writableEnded) return;
  const total = packed ? packed.size : stat.size;
  const etag = rangeserve.etagOf(stat, packed ? "pk" : plan ? "fs" : "");
  const lastModified = rangeserve.lastModifiedOf(stat);
  const common = {
    "Accept-Ranges": "bytes",
    "Content-Type": mime,
    ETag: etag,
    "Last-Modified": lastModified,
    // a signed-in viewer's film: never kept by a shared cache (a proxy)
    "Cache-Control": "private, max-age=0",
  };

  let range = rangeserve.parseRange(req.headers.range, total);
  if (!range.none && !rangeserve.ifRangeOk(req.headers, etag, lastModified)) range = { none: true }; // changed: all of it
  if (range.none && rangeserve.notModified(req.headers, etag, stat)) {
    res.writeHead(304, { ETag: etag, "Last-Modified": lastModified, "Cache-Control": common["Cache-Control"] });
    return res.end();
  }
  if (range.unsatisfiable) {
    res.writeHead(416, { "Content-Range": `bytes */${total}`, "Accept-Ranges": "bytes" });
    return res.end();
  }
  const start = range.none ? 0 : range.start;
  const end = range.none ? total - 1 : range.end;
  if (range.none) {
    res.writeHead(200, { ...common, "Content-Length": total });
  } else {
    res.writeHead(206, { ...common, "Content-Range": `bytes ${start}-${end}/${total}`, "Content-Length": end - start + 1 });
  }
  // HEAD: the headers are the answer — the file is not read
  if (req.method === "HEAD" || total === 0) return res.end();
  rangeserve.watch(res); // a client that stopped reading for good is let go
  // big reads, in turns on a spinning disk (lib/diskread.js policyFor; lib/disktype.js asks
  // the OS once per disk), through two buffers that are used again (lib/filebytes.js)
  const { read, limit } = diskread.policyFor(disktype.kindFor(entry.path, stat.dev));
  const reading = { read, gate: limit ? { dev: disktype.diskKey(entry.path, stat.dev), limit } : null };
  if (packed) return packedFilm.pipe(entry.path, packed, start, end, res, onErr, reading);
  if (plan) return faststart.pipe(entry.path, plan, start, end, res, onErr, reading);
  filebytes.send(res, entry.path, { start, end, ...reading, onError: onErr });
});

// (Express takes a name that begins with a dot for a hidden file and says 404: "...And Justice for All")
const ANY_NAME = { dotfiles: "allow" };
// File download (videos and extras like APKs)
router.get("/stream/download/:id", (req, res) => {
  const entry = scanner.resolve(req.params.id);
  if (
    !entry ||
    (entry.kind !== "video" && entry.kind !== "extra") ||
    !fs.existsSync(entry.path)
  ) {
    return res.status(404).send("Not found");
  }
  res.download(entry.path, path.basename(entry.path), ANY_NAME);
});

// A sidecar subtitle downloaded next to its video: the original .srt/.vtt
// rather than the WebVTT conversion the player streams, named after the video
// so the viewer's own player finds it without being told.
router.get("/stream/download/:id/sub/:subId", (req, res) => {
  const video = resolveKind(req.params.id, "video");
  const sub = resolveKind(req.params.subId, "subtitle");
  if (!video || !sub || !fs.existsSync(sub.path)) return res.status(404).send("Not found");
  res.download(sub.path, scanner.subtitleDownloadName(video.path, sub.path), ANY_NAME);
});

// Cinematic backdrop: a real frame from the video, generated on demand
router.get("/img/still/:id", async (req, res) => {
  try {
    const entry = resolveKind(req.params.id, "video");
    if (!entry) return res.status(404).send("Not found");
    const stills = stillsLib();
    const file = await stills.getStill(entry.path);
    if (!file) return res.status(404).send("No still available");
    res.setHeader("Cache-Control", `public, max-age=${stills.isSoon(file) ? 600 : 604800}`);
    res.sendFile(file);
  } catch {
    res.status(500).send("Still generation failed");
  }
});

// The phone-playable copy made by media/offline.js (Range-capable, so the
// phone's cache can pull it in one go and the player can seek if it ever
// plays it straight from here).
// Its validator is the copy's own name (the source's date and the quality are
// in it) and size — never its modification time, which every request moves
// (offline.js touchCopy keeps a copy in use from the sweep): a device saving
// it in parts compares them, and a moving date read as "the file changed" on
// every part (2026-11-10).
router.get("/offline/file/:id", (req, res) => {
  const off = require("../media/offline");
  const file = off.fileFor(req.params.id, off.normQuality(req.query.q, req.query.a));
  if (!file) return res.status(404).send("Not prepared");
  off.sending(file, res); // (kept from the sweep until it is there)
  res.setHeader("Cache-Control", "private, max-age=0");
  let etag = null;
  try { etag = `"${path.basename(file, ".mp4")}-${fs.statSync(file).size.toString(16)}"`; } catch {}
  if (etag) res.setHeader("ETag", etag);
  res.sendFile(file, { etag: !etag, lastModified: !etag });
});

// A file made overnight for devices that cannot play the title as it is
// (media/prepared.js — ?k=copy | h264). Range-capable: the players open it as
// they would the file itself, and every seek is native.
router.get("/stream/prepared/:id", (req, res) => {
  const file = require("../media/prepared").fileFor(req.params.id, String(req.query.k || ""));
  if (!file) return res.status(404).send("Not prepared");
  rangeserve.watch(res); // (played like the film itself: a client that stopped reading for good is let go)
  res.setHeader("Cache-Control", "private, max-age=0");
  res.sendFile(file, { headers: { "Content-Type": "video/mp4" } });
});

// A frame at a given second (?t=), for "resume from here" prompts.
router.get("/img/frame/:id", async (req, res) => {
  try {
    const entry = resolveKind(req.params.id, "video");
    if (!entry) return res.status(404).send("Not found");
    const t = Math.max(0, parseFloat(req.query.t) || 0);
    const stills = stillsLib();
    const file = await stills.getFrame(entry.path, t);
    if (!file) return res.status(404).send("No frame available");
    res.setHeader("Cache-Control", `public, max-age=${stills.isSoon(file) ? 600 : 604800}`);
    res.sendFile(file);
  } catch {
    res.status(500).send("Frame generation failed");
  }
});

// Preview pictures for the progress bar (media/scrubsprites.js): the index a
// player asks for once ({ ready:false } until they are made — the player then
// scrubs as it always did), and the sheets it names.
router.get("/api/scrub/:id", (req, res) => {
  res.setHeader("Cache-Control", "private, no-cache");
  try {
    res.json(require("../media/scrubsprites").answerFor(req.params.id));
  } catch {
    res.json({ ready: false });
  }
});
router.get("/img/scrub/:id/:sheet", (req, res) => {
  const m = /^(\d{1,4})\.jpg$/.exec(req.params.sheet || "");
  const file = m ? require("../media/scrubsprites").sheetFile(req.params.id, Number(m[1])) : null;
  if (!file) return res.status(404).send("Not found");
  // (the address carries the file's key: a new copy of the title is a new address)
  res.setHeader("Cache-Control", "private, max-age=31536000, immutable");
  // (not there, or not readable for a moment: that is not kept for a year)
  res.sendFile(file, (err) => { if (err && !res.headersSent) { res.removeHeader("Cache-Control"); res.status(404).send("Not found"); } });
});

// ---------- external artwork proxy-cache ----------
// Discover posters/backdrops hotlink external CDNs — measured 2026-08-23:
// ~319 unique posters per home load, all from one host, at 200–650ms each.
// That's the dominant real-world cold-load cost, and every CDN hiccup was a
// grey tile. Fetch once, keep on disk, serve at LAN speed forever after.
// (the fetching, the keeping and the allow-list: lib/extart.js)
const extart = require("../lib/extart");
const artahead = require("../media/artahead");
const { mimeOfFile } = require("../lib/imgcheck");
const EXT_WAIT_MS = 4000;
// ?w=<px>: a downscaled variant for the screen that asked (lib/imgvariant.js
// — ffmpeg, cached; the original when it can't be had). The catalogue's
// backdrops are 1920px, 0.8–1.3 MB JPEGs; a phone drew them 360px wide.
const { variant: imgVariant } = require("../lib/imgvariant");
// ?blur=<px>: pre-blurred (the TV's billboard layers — see imgvariant.js).
// ?fmt=webp: that blurred variant as WebP (opt-in; ignored otherwise).
// AVIF for a browser whose Accept says image/avif, or ?fmt=avif (imgvariant.js
// wantsAvif): the same address answers by the Accept header, so it says
// `Vary: Accept`, and the WebP sent while the AVIF is still being made is
// kept for AVIF_PENDING_S only, so the AVIF is what the next look gets.
const { wantsAvif, hasAvif, blurOf: imgBlurOf } = require("../lib/imgvariant");
const AVIF_PENDING_S = 300;
// Who is asking, for the variant queue's per-client limit (lib/admission.js).
const artClient = (res) => { try { return admissionLib().heavy.clientKey(res.req); } catch { return null; } };
// The variant options of a request, and the headers its answer needs.
const artOpts = (req, res) => {
  const q = req.query || {};
  const opts = { blur: q.blur, fmt: q.fmt, client: artClient(res), avif: false };
  if (q.w && hasAvif() && !imgBlurOf(q.blur)) {
    res.vary("Accept");
    opts.avif = wantsAvif(q, req.get("accept"));
  }
  return opts;
};
const artCache = (opts, long) =>
  // (the original sent because the variant queue was full is kept for a
  // minute only: the variant is asked for again once the rush is over)
  opts.shed ? "public, max-age=60" : opts.avifPending ? `public, max-age=${AVIF_PENDING_S}` : `public, max-age=${long}`;
const SIZE_TYPE = { ".webp": "image/webp", ".avif": "image/avif", ".jpg": "image/jpeg" };
const sendArtFile = (res, file, opts, sized) => {
  res.setHeader("Content-Type", (sized && SIZE_TYPE[path.extname(file)]) || mimeOfFile(file) || "image/jpeg");
  res.setHeader("Cache-Control", artCache(opts, 604800));
  res.sendFile(file);
};
const sendArt = async (res, file, width, blur) => {
  const opts = artOpts(res.req, res);
  const v = width || blur ? await imgVariant(file, width, opts) : null;
  sendArtFile(res, v || file, opts, !!v);
};
router.get("/img/ext", async (req, res) => {
  const url = String(req.query.u || "");
  if (!extart.extAllowed(url)) return res.status(403).send("host not allowed");
  const { w, blur } = req.query;
  const opts = artOpts(req, res);
  artahead.asked(url, req.query, opts);
  try {
    // (a size made before is sent as it is: its original need not be here)
    const made = w || blur ? await extart.sizeOf(url, w, opts) : null;
    if (made) {
      if (opts.old) artahead.renew(url, w, opts);
      return sendArtFile(res, made, opts, true);
    }
    if (!extart.has(url)) {
      const failed = extart.failed(url);
      if (failed) throw Object.assign(new Error("recently failed"), { none: failed.none });
      // a picture that has to be FETCHED counts against the client's
      // allowance (lib/ratelimit.js); one already kept never does
      const rl = require("../lib/ratelimit").take("img-fetch", req);
      if (!rl.ok) return require("../lib/ratelimit").refuse(res, "img-fetch", rl.retryAfterSec);
      // A card waits EXT_WAIT_MS for a picture it does not have: past that it
      // gets its placeholder now, and the fetch goes on — the picture lands on
      // disk for the next ask. A host that keeps not answering in time opens
      // its breaker (lib/upstream.js), and then misses fail in microseconds.
      // (a fetch already in flight for this picture counts from when IT
      // began: a card asking again for a picture that is still coming does
      // not wait a second EXT_WAIT_MS — it gets its placeholder at once)
      const p = extart.get(url);
      const left = Math.max(0, EXT_WAIT_MS - (Date.now() - (p.startedAt || Date.now())));
      let timer = null;
      const late = left === 0 || await Promise.race([p.then(() => false), new Promise((r) => { timer = setTimeout(() => r(true), left); })]).finally(() => clearTimeout(timer));
      if (late) {
        p.catch(() => {});
        if (!p.struck) { p.struck = true; require("../lib/upstream").tooSlow(url, p, p.startedAt || Date.now()); }
        throw new Error("still being fetched");
      }
    }
    if (extart.smallForNow.has(extart.fileOf(url))) opts.shed = true;
    const { file, sized } = await extart.makeSize(url, w, opts);
    sendArtFile(res, sized || file, opts, !!sized);
  } catch (e) {
    // said out loud: a TV with no pictures is otherwise a silent 502 (2026-10-09)
    // (a picture the catalogue does not have is one line, not one per screen that asks again)
    if (!e || (e.message !== "recently failed" && e.message !== "still being fetched" && e.code !== "open" && e.code !== "busy")) console.warn(`[img] ext ${url.slice(0, 80)} w=${req.query.w || "-"} failed: ${(e && e.message) || e}`);
    if (res.headersSent) return;
    // an unknown title's poster is simply not there: no fault of ours, and no use asking again soon
    if (e && e.none) res.status(404).set("Cache-Control", "private, max-age=3600").send("no such picture");
    else res.status(502).send("artwork unavailable");
  }
});

// The backup poster for a title, by IMDb id (media/posterfallback.js): the
// chain of other sources a card falls back to when its own cover is missing
// or won't load. Answers the image itself (so an <img> can point straight at
// it); 404 when no source anywhere has one — remembered for a week.
router.get("/img/poster/:imdbId", async (req, res) => {
  try {
    // a backup poster not found yet costs provider calls: it counts against
    // the client's picture allowance (lib/ratelimit.js); one already found never does
    const pf = require("../media/posterfallback");
    if (typeof pf.known === "function" && !pf.known(req.params.imdbId, req.query.t)) {
      const rl = require("../lib/ratelimit").take("img-fetch", req);
      if (!rl.ok) return require("../lib/ratelimit").refuse(res, "img-fetch", rl.retryAfterSec);
    }
    // (the card waits EXT_WAIT_MS at most, as for /img/ext: past it, "none
    // yet" — not kept by the client — and the search goes on and is kept)
    const looking = pf.resolve({
      imdbId: req.params.imdbId,
      type: /^(show|series)$/.test(req.query.type) ? "show" : "movie", // (the phone app says "series")
      title: req.query.t ? String(req.query.t).slice(0, 80) : "",
      year: parseInt(req.query.y, 10) || null,
    });
    let timer = null;
    const LATE = Symbol("late");
    const left = Math.max(0, EXT_WAIT_MS - (Date.now() - (looking.startedAt || Date.now())));
    const name = left === 0 ? LATE : await Promise.race([looking, new Promise((r) => { timer = setTimeout(() => r(LATE), left); })]).finally(() => clearTimeout(timer));
    if (name === LATE) {
      looking.catch(() => {});
      res.setHeader("Cache-Control", "no-store");
      return res.status(404).send("No poster yet");
    }
    const file = name && require("../media/online").posterFile(name);
    if (!file) return res.status(404).send("No poster");
    await sendArt(res, file, req.query.w, req.query.blur);
  } catch {
    if (!res.headersSent) res.status(404).send("No poster");
  }
});

// Downloaded metadata posters (cached on disk by src/media/online.js)
router.get("/img/meta/:name", async (req, res) => {
  const online = require("../media/online");
  const file = online.posterFile(req.params.name);
  if (!file) return res.status(404).send("Not found");
  try {
    await sendArt(res, file, req.query.w, req.query.blur); // ?w= as on /img/:id
  } catch {
    if (!res.headersSent) res.status(404).send("Not found");
  }
});

// Cover images (?w= for a downscaled variant — library posters are ~200 KB
// scans, drawn 150–260px wide)
router.get("/img/:id", async (req, res) => {
  const entry = resolveKind(req.params.id, "image");
  // (no existsSync first: a cover the library walk listed is there, and one
  // removed since is a 404 all the same — sendFile's ENOENT, server.js — so a
  // blocking call per picture was paid for nothing; server round 2026-10-18)
  if (!entry) return res.status(404).send("Not found");
  try {
    const opts = artOpts(req, res);
    const v = req.query.w || req.query.blur ? await imgVariant(entry.path, req.query.w, opts) : null;
    res.setHeader("Cache-Control", artCache(opts, 86400));
    // (an .avif is typed here: the static file server's type table predates it)
    if (v && v.endsWith(".avif")) res.setHeader("Content-Type", "image/avif");
    res.sendFile(v || entry.path, ANY_NAME);
  } catch (e) {
    console.warn(`[img] ${req.params.id} w=${req.query.w || "-"} blur=${req.query.blur || "-"} failed: ${(e && e.message) || e}`);
    if (!res.headersSent) res.status(404).send("Not found");
  }
});

// The file is not there (its drive is away for a moment, or it was swept): no screen may keep that
// for the week it would have kept the picture.
router.use("/img", (err, req, res, next) => {
  if (!res.headersSent) res.removeHeader("Cache-Control");
  next(err);
});

// Compatibility remux (HLS, video copied + audio -> AAC) for files whose
// audio the browser can't decode (AC-3, DTS...). Playlist request starts the
// job; segments stream as ffmpeg produces them.
const remux = require("../media/remux");
// "The server is busy" (no room in the encode budget) is 503 with
// Retry-After on every stream route — the older single-rendition routes
// answered 500, which a monitor and a client both read as a fault.
const sendStreamError = (res, err) => {
  if (err && err.busy) {
    res.setHeader("Retry-After", String(err.retryAfter || 5));
    return res.status(503).send(err.message);
  }
  if (err && err.status === 404) return res.status(404).send(err.message); // (remux.js: a job that failed here)
  res.status(500).send((err && err.message) || "stream failed");
};

// Under 2 GB no stream is begun that has to be made. Room is made meanwhile (jit.js whenShort,
// remux.js keepRoom), so the player is told to ask again.
const DISK_FULL = { busy: true, message: "Server disk is nearly full — free space to stream" };
const diskFull = () => require("../lib/disk").freeBytesCached(configLib().CACHE_DIR) < 2 * 1024 * 1024 * 1024;

router.get("/stream/hls/:id/index.m3u8", async (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry || !fs.existsSync(entry.path)) return res.status(404).send("Not found");
  if (!configLib().ffmpegAvailable) return res.status(503).send("ffmpeg not available");

  try {
    const dir = await remux.ensure(entry.path, req.params.id);
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-cache");
    res.sendFile(path.join(dir, "index.m3u8"));
  } catch (err) {
    sendStreamError(res, err);
  }
});

router.get("/stream/hls/:id/:file", (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry) return res.status(404).send("Not found");
  let mtime = 0;
  try {
    mtime = Math.floor(fs.statSync(entry.path).mtimeMs);
  } catch {
    return res.status(404).send("Not found");
  }
  remux.touch(req.params.id, mtime, "copy", 0, null, 0, null, req.params.file); // keep an actively-watched remux alive (and how far it is read)
  const abs = remux.filePath(`${req.params.id}-${mtime}`, req.params.file);
  if (!abs) return res.status(404).send("Not found");
  res.setHeader("Content-Type", "video/mp2t");
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(abs);
});

// Offset-aware library transcode (HLS). ?v=h264 re-encodes video for devices
// that can't decode the file (HEVC/AV1/10-bit on phones); ?v=copy keeps the
// video and only fixes the audio. URL shape matches the torrent transcode
// ---------- S7: JIT full-timeline VOD (library files) ----------
// One COMPLETE playlist, exact duration + boundaries from the file's own
// MKV index; segments materialize on demand (media/jit.js). Registered
// BEFORE the /:ss routes so the literal "jit" path can't parse as an offset.
const jit = require("../media/jit");
const ladder = require("../media/ladder");
const { timed } = require("../lib/servertiming");
const starttrace = require("../lib/starttrace");
// THE SOUND of a library stream (media/sound.js): &snd=mc — the device takes
// the film's own channels — gives 5.1 as 5.1 (192k per pair); anything else
// stereo 192k, as always. Read from the library's probe of the file (cached;
// probed once when it is missing) — a property of the file, so the playlist
// and every segment route name the same cache folder.
const soundLib = require("../media/sound");
const soundFor = async (entryPath, audio, snd) => {
  const want = soundLib.wantFromQuery(snd);
  if (!want) return soundLib.plan({});
  const meta = require("../media/metadata");
  let m = meta.getCached(entryPath);
  if (!m || !(m.audioStreams || []).length) { try { m = await meta.probeAsync(entryPath); } catch { m = null; } }
  return soundLib.plan({ ...soundLib.trackOf(m, audio), want: "mc" }); // (Dolby Digital: the offset streams only)
};
// (the address a start is kept under — the same the play marks use)
const clientIpOf = (req) => { try { return require("../realtime").clientIp(req); } catch { return ""; } };

// Who is reading a stream, for "whose goodbye is it" (jit.release, and
// remux.release for the offset jobs): the sign-in session, the TV app's own
// tag, else the device's address and browser — lib/viewer.js.
const { viewerOf } = require("../lib/viewer");
const airtoken = require("../lib/airtoken");

// The version of a file a jit segment URL names (&m=): its mtime, base 36, and a letter
// for how its pieces are made (another one when that changes: browsers keep them).
const segVersion = (st) => `${Math.floor(st.mtimeMs).toString(36)}-b`;
// Which cut a jit address is about (jit.cutOf) is what it names, also when this file has been
// refused that one since: whoever asks is in the film, and all their lists and pieces are of one
// cut. And the name of its folder.
const jitDir = (key, v, fmt, audio, tag, cut) => path.join(configLib().CACHE_DIR, "jit", ladder.dirName(key, v, fmt, audio, tag) + (cut ? `-${cut}` : ""));

// The file's segment table (cached by jit; read from the file when it is not).
// (the index is read with async reads: on a sleeping hard disk a read of
// the cues at the far end of a film is a seek, and it used to be a
// synchronous one on the event loop)
const libraryTable = async (entry, key, size) => {
  const cached = await jit.tableFor(key, null, 0).catch(() => null);
  if (cached) return cached;
  const fh = await fs.promises.open(entry.path, "r");
  const readRange = async (start, len) => {
    const b = Buffer.alloc(len);
    const { bytesRead } = await fh.read(b, 0, len, start);
    void bytesRead; // (a short read leaves zeros, as the synchronous read did)
    return b;
  };
  return jit.tableFor(key, readRange, size, { mp4: true }).finally(() => fh.close().catch(() => {}));
};

// THE START HINT. A player that is about to start says so on its first
// playlist request (X-Aurora-Start: where in the film, what its line carried
// last time, or the rendition it will begin on — ladder.parseStartHint), and
// the making of its first segment begins HERE, while the playlists are still
// travelling: by the time the segment is asked for — two round trips later
// on a master, one on a single playlist — it is made, or well on its way.
// Nothing is waited for and nothing is answered differently; the bounds are
// jit.warmSegment's (never a second producer, an encode only where it fits
// beside those that run, a few starts a minute, the producer stops by itself).
// (`at`: where the player begins when the request itself says so — a native
// player's ?start=, which can send no header of its own)
// (`need`: a lower rung offered because the full encode does not fit, ladder.master)
const warmStart = async (req, { entry, key, table, fmt, cut = null, rungs = null, name = null, at = null, need = false, easy = null }) => {
  const hint = ladder.parseStartHint(req.get("x-aurora-start")) || (Number.isFinite(at) ? { at, kbps: 0, v: null } : null);
  if (!hint) return;
  try {
    // which rendition: the one the client named, else by its line (the
    // website's own rule), else the single playlist's own
    let v = name;
    if (!v) {
      if (!rungs || !rungs.length) return;
      const named = hint.v ? rungs.find((r) => r.name === hint.v) : null;
      v = (named || rungs[Math.max(0, ladder.startRung(rungs, hint.kbps))]).name;
    }
    const audio = ladder.audioFromQuery(req.query.a);
    const view = jit.cutOf(table, cut);
    const k = jit.segmentAt(view.table, easy != null ? easy : hint.at);
    if (k < 0) return;
    const sound = await soundFor(entry.path, audio, req.query.snd);
    let dir = jitDir(key, v, fmt, audio, sound.tag, cut);
    let input = { url: entry.path, extra: [], fmt, vtagHvc1: req.query.vtag === "hvc1", audio, sound };
    let hw = false;
    if (v !== "copy") {
      if (jit.encodeDeclined(key, cut)) return;
      const use = await ladder.useHw({ key, dir, input: entry.path, jit });
      input = await ladder.encInput(input, { key, name: v, fmt, audio, jit, label: path.basename(entry.path), need, hw: use.hw, why: use.why, sound });
      if (!input) return;
      hw = !!input.enc.hw;
      if (hw) dir += "-hw";
      if (input.enc.early) dir += "-early";
    }
    jit.warmSegment(dir, jit.jobFor(dir, view, { enc: v !== "copy", hw }), input, k);
  } catch {}
};

// ---------- the quality ladder (library files) ----------
// A MASTER playlist over the jit stream: the file's video as it is (or the
// full encode, ?top=h264) and 720p / 480p encodes below it, all cut by the
// same segment table — the player switches between them by itself. A new
// URL: the single-rendition playlist below answers exactly as it always did.
// Parameters and answers: media/ladder.js (master).
router.get("/stream/transcode/:id/jit/master.m3u8", async (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry || !fs.existsSync(entry.path)) return res.status(404).send("Not found");
  if (!configLib().ffmpegAvailable) return res.status(503).send("ffmpeg not available");
  // (the free space as last read, kept fresh off the event loop: lib/disk.js freeBytesCached)
  if (diskFull()) return sendStreamError(res, DISK_FULL);
  try {
    const st = fs.statSync(entry.path);
    const key = `${req.params.id}-${Math.floor(st.mtimeMs)}`;
    const table = await timed(res, "table", () => libraryTable(entry, key, st.size));
    if (!table) return res.status(404).send("No usable index in this file");
    const sound = await soundFor(entry.path, ladder.audioFromQuery(req.query.a), req.query.snd);
    const fmt = req.query.seg === "fmp4" ? "fmp4" : null;
    const cut = jit.cutFor(table, { encoded: req.query.top === "h264", rungs: true });
    const m = await timed(res, "ladder", () => ladder.master(table, { key, input: entry.path, query: req.query, jit, sound, cut }));
    if (!m.text) {
      // (busy — not "this file cannot be encoded": say when to ask again, as every stream route does)
      if (m.status === 503) res.setHeader("Retry-After", String(m.retryAfter || 5));
      return res.status(m.status).send(m.message);
    }
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-cache");
    // a resume of a 4K film that has to be encoded: the spot just before it that is there
    // sooner (jit.easyStart), in a line of our own: any other player takes no notice of it
    const hint = m.big && req.query.top === "h264" ? ladder.parseStartHint(req.get("x-aurora-start")) : null;
    const easy = hint ? jit.easyStart(jit.cutOf(table, cut), hint.at) : null;
    res.send(easy != null ? m.text.replace("#EXTM3U\n", `#EXTM3U\n#EXT-X-AURORA-START:${easy.toFixed(3)}\n`) : m.text);
    warmStart(req, { entry, key, table, fmt, cut, rungs: m.rungs, need: !!m.degraded, easy });
  } catch (err) {
    res.status(500).send(err.message);
  }
});

router.get("/stream/transcode/:id/jit/index.m3u8", async (req, res) => {
  const reqAt = Date.now();
  const entry = resolveKind(req.params.id, "video");
  if (!entry || !fs.existsSync(entry.path)) return res.status(404).send("Not found");
  if (!configLib().ffmpegAvailable) return res.status(503).send("ffmpeg not available");
  // Same disk guard as the other transcoders: on a nearly-full disk the
  // producer grinds/fails silently and every segment request hangs to its
  // 90s deadline — refuse up front so the player falls back cleanly.
  // (the free space as last read, kept fresh off the event loop: lib/disk.js freeBytesCached)
  if (diskFull()) return sendStreamError(res, DISK_FULL);
  try {
    const st = fs.statSync(entry.path);
    const key = `${req.params.id}-${Math.floor(st.mtimeMs)}`;
    // The index already in memory (every playlist after the first for this
    // file): the film is not opened just to be closed again.
    // (the same lookup the master playlist makes: libraryTable — memory
    // first, then the file's own index, an MP4's included)
    const table = await timed(res, "table", () => libraryTable(entry, key, st.size));
    // Permanent property of the file (not MKV / no usable Cues) — 404, so
    // the client falls back and nothing reads it as a server fault.
    if (!table) return res.status(404).send("No usable index in this file");
    // ?seg=fmp4 → fragmented-MP4 segments (Apple native HLS; required for
    // HEVC there) with the hvc1 tag riding along when the client asked.
    const fmt = req.query.seg === "fmp4" ? "fmp4" : null;
    // ?v= names a rendition of the ladder (h264 / h264-720 / h264-480) and
    // ?a= an audio track; without them this is the copy with the first
    // track, and the answer is what it always was.
    let v = ladder.renditionFromQuery(req.query.v);
    let need = v !== "copy" && req.query.need === "1";
    const audio = ladder.audioFromQuery(req.query.a);
    const sound = await soundFor(entry.path, audio, req.query.snd);
    // (named by the master this playlist is a rendition of; one asked for by itself has no other
    // to agree with: a master always names v, and Apple's player asks for every one by itself)
    const alone = req.query.cut == null && (!!fmt || req.query.v == null);
    const cut = alone ? jit.cutFor(table, { encoded: v !== "copy" }) : jit.cutFromQuery(req.query.cut);
    if (v !== "copy") {
      if (jit.encodeDeclined(key, cut)) return res.status(404).send("This file cannot be re-encoded on the full timeline");
      if (!(await ladder.hasRendition(key, entry.path, v))) return res.status(404).send("No such rendition of this file");
      // no encoder free: say so now, before the player commits to the rendition
      // (&need=1: the master playlist offered this rung because the full
      // encode did not fit — it is this viewer's only way to play)
      // (a rendition the graphics card would make costs the CPU a sliver; any other what the
      // master counted: a 720p rung asked for at the price of 1080p was refused here for as
      // long as two others were watching, right after the master had offered it)
      const own = jitDir(key, v, fmt, audio, sound.tag, cut);
      const onCard = (await ladder.useHw({ key, dir: own, input: entry.path, jit })).hw;
      // (a list read again by who is being encoded for already: the same one)
      const made = alone && jit.jobState(own);
      const room = (made && !made.broken && Date.now() - made.lastAccess < 60 * 1000) || jit.encodeRoom(key, v === "h264" || need, onCard ? ladder.HW_COST : await ladder.priceOf(key, entry.path, v), true);
      // (an iPhone asks for the full encode by itself, with no master to name a lower rung: it
      // is given what a master would have offered)
      const other = !room && alone && v === "h264" ? await ladder.roomFor(key, await ladder.probe(key, entry.path), { jit, onCard }) : null;
      if (other && other !== v) { v = other; need = true; }
      if (!room && !other) {
        try { require("../lib/signals").hit("no-encoder", "rendition"); } catch {}
        res.setHeader("Retry-After", "5");
        return res.status(503).send("Server is busy — that rendition isn't available right now");
      }
    }
    // &m=: which version of the file the segments were cut from (its mtime) —
    // so a segment URL names bytes that never change, and may be kept by the
    // player's own cache (see the segment route); the routes ignore it otherwise
    const suffix = `?v=${v}${fmt ? "&seg=fmp4" : ""}${req.query.vtag === "hvc1" ? "&vtag=hvc1" : ""}${audio ? `&a=${audio}` : ""}${sound.tag ? "&snd=mc" : ""}${need ? "&need=1" : ""}${cut ? `&cut=${cut}` : ""}&m=${segVersion(st)}`;
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-cache");
    // a native player's own start point (EXT-X-START: jit.playlistStart)
    const start = jit.playlistStart(req.query, { ua: req.get("user-agent"), durationSec: table.durationSec });
    res.send(jit.playlistText(jit.cutOf(table, cut), suffix, fmt, { start }));
    // (the server's side of this start, for the start-up line: lib/starttrace.js)
    const hinted = ladder.parseStartHint(req.get("x-aurora-start"));
    try { starttrace.playlist({ ip: clientIpOf(req), id: req.params.id, ms: Date.now() - reqAt, start: start != null ? start : hinted ? hinted.at : null }); } catch {}
    warmStart(req, { entry, key, table, fmt, cut, name: v, at: start, need });
  } catch (err) {
    res.status(500).send(err.message);
  }
});
// The player closed (or went on to the next episode): this title's producers
// that nobody is waiting on stop now, so the encoder is free for whatever is
// played next (jit.release). A beacon — nothing is answered.
// Behind the same walls as the stream itself (sign-in, a forced password
// reset, the kids gate: all run before any /stream route), and it only ever
// stops what the one who says it was reading (viewerOf): a goodbye from
// anybody else — or for a film they are not in — stops nothing.
// The SAME goodbye stops the viewer's OFFSET transcodes of the file too
// (remux.release, same ownership rule — media/goodbye.js): the TV app plays
// those, and sends this beacon on leaving the player; before, its job ran on
// until the idle sweep, 2.5 minutes later, holding an encoder for nobody.
// `link`: the AirPlay link the player itself played through (an iPhone with a TV in reach,
// js/airplay.js "THE IPHONE"). That reader is this player, and leaves with it.
router.post("/stream/transcode/:id/jit/bye", async (req, res) => {
  const viewer = viewerOf(req);
  const link = airtoken.verify((req.body || {}).link);
  const leaving = link ? [viewer, viewerOf({ air: { viewer: link.n, title: link.t } })] : [viewer];
  // (every version of the title: the one the person chose played, and an older app says
  // goodbye to the one it had asked for)
  const several = require("../media/versions").group(req.params.id);
  for (const id of new Set([req.params.id, ...((several && several.ids) || [])])) {
    const entry = resolveKind(id, "video");
    if (!entry) continue;
    try {
      // (another version may lie on another drive than the one this request was let through for)
      if (drivesLib().isDown(entry.path) || !(await drivesLib().guard(entry.path, viewer)).ok) continue;
      const st = await fs.promises.stat(entry.path);
      for (const who of leaving) {
        jit.release(`${id}-${Math.floor(st.mtimeMs)}`, who);
        remux.release(id, st.mtimeMs, who);
      }
    } catch {}
  }
  res.status(204).end();
});

router.get("/stream/transcode/:id/jit/:file", async (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry) return res.status(404).send("Not found");
  const fmt = req.query.seg === "fmp4" ? "fmp4" : null;
  const m = String(req.params.file).match(fmt ? /^seg(\d{5})\.m4s$/ : /^seg(\d{5})\.ts$/);
  const isInit = fmt && req.params.file === "init.mp4";
  if (!m && !isInit) return res.status(404).send("Not found");
  // The client hanging up (a seek, a level change, the player closing) ends the wait for a piece
  // still being made (jit.ensureSegment), and starts nothing. (Heard from here on: the film's
  // index may have to be read first, from a disk that sleeps.)
  let hungUp = false;
  res.on("close", () => { if (!res.writableEnded) hungUp = true; });
  try {
    const st = fs.statSync(entry.path);
    const key = `${req.params.id}-${Math.floor(st.mtimeMs)}`;
    // Normally the playlist fetch populated the table cache — but after a
    // server restart mid-watch the player still holds the full playlist and
    // just asks for the next segment. Rebuild the table from the file
    // rather than 409ing a perfectly resumable stream.
    // (declined: the file's index lied once — 404, as the playlist says, so
    // the player falls back; it used to be 409 "Playlist first", which a
    // player can only retry)
    if (jit.declinedReason(key)) return res.status(404).send("No usable index in this file");
    const cut = jit.cutFromQuery(req.query.cut);
    let table = null;
    try { table = jit.cutOf(await libraryTable(entry, key, st.size), cut); } catch {
      // (it could not be read just now, which says nothing about the file: the player leaves this
      // stream for good at a 404, and asks again at a 503)
      res.setHeader("Retry-After", "2");
      return res.status(503).send("The film cannot be read right now");
    }
    if (!table) return res.status(404).send("No usable index in this file");
    // The film was replaced by another file of its name since this player got its list (&m=): the
    // piece of that number is another place in this one. 404: the player opens the film again.
    const listed = /^([0-9a-z]{1,11})-/.exec(String(req.query.m || ""));
    if (listed && req.query.m !== segVersion(st)) {
      const was = jit.cutOf(await jit.tableFor(`${req.params.id}-${parseInt(listed[1], 36)}`, null, 0), cut);
      if (was && !jit.sameCut(was, table)) return res.status(404).send("Another file has taken this one's place");
    }
    // fMP4 producers get their own dir — same table, different segment
    // files; so does every rendition of the ladder, and every audio track.
    const v = ladder.renditionFromQuery(req.query.v);
    const audio = ladder.audioFromQuery(req.query.a);
    const sound = await soundFor(entry.path, audio, req.query.snd);
    let dir = jitDir(key, v, fmt, audio, sound.tag, cut);
    let input = { url: entry.path, extra: [], fmt, vtagHvc1: req.query.vtag === "hvc1", audio, sound };
    let hw = false;
    if (v !== "copy") {
      if (!cut && jit.encodeDeclined(key)) return res.status(404).send("This file cannot be re-encoded on the full timeline");
      // made on the graphics card, or not (ladder.useHw — sticky per rendition)
      const use = await ladder.useHw({ key, dir, input: entry.path, jit });
      input = await ladder.encInput(input, { key, name: v, fmt, audio, jit, label: path.basename(entry.path), need: req.query.need === "1", hw: use.hw, why: use.why, sound });
      if (!input) return res.status(404).send("No such rendition of this file");
      hw = !!input.enc.hw;
      if (hw) dir += "-hw";
      if (input.enc.early) dir += "-early"; // (a Dolby Vision film still being read: media/dv5.js)
    }
    if (hungUp) return;
    const job = jit.jobFor(dir, table, { enc: v !== "copy", hw });
    // &warm=1: a start is coming (the pointer is on Play, or the player is
    // still loading its playlists) — begin making this segment now, send
    // nothing. Bounded in jit.warmSegment; the answer says what was done.
    // (&warm=line: the pointer rests on the film's own line)
    if (req.query.warm === "1" || req.query.warm === "line") {
      const did = isInit ? "no" : jit.warmSegment(dir, job, input, parseInt(m[1], 10), Date.now(), req.query.warm === "line");
      res.setHeader("X-Aurora-Warm", did);
      res.setHeader("Cache-Control", "no-store");
      return res.status(204).end();
    }
    const askedAt = Date.now();
    jit.noteViewer(job, viewerOf(req)); // (whose goodbye may stop this job's producers: jit.release)
    const onDisk = !isInit && fs.existsSync(jit.segPath(dir, parseInt(m[1], 10), fmt));
    const file = await timed(res, "seg", () => (isInit
      ? jit.ensureInit(dir, job, input, { gone: () => hungUp })
      : jit.ensureSegment(dir, job, input, parseInt(m[1], 10), { gone: () => hungUp })), onDisk ? "ready" : "made");
    if (hungUp) return; // nobody to answer
    // how long a player waited for this segment — a tally, for the healer
    if (!isInit) { try { require("../lib/signals").hit("seg-wait", !file ? "none" : jit.slowPiece(table.table, parseInt(m[1], 10), Date.now() - askedAt) ? "slow" : "ok"); } catch {} }
    // …and for this start's server side (lib/starttrace.js)
    if (file) {
      try {
        if (isInit) starttrace.init({ ip: clientIpOf(req), id: req.params.id });
        else starttrace.segment({ ip: clientIpOf(req), id: req.params.id, k: parseInt(m[1], 10), waitMs: Date.now() - askedAt, made: !onDisk, table: table.table });
      } catch {}
    }
    // refused for good: 404, and the list, asked for again, has another cut or lacks this rung
    if (!file && jit.refused(job)) return res.status(404).send("This cannot be made of this file");
    // an encoded rendition with no encoder free: 503, so the player moves to
    // another rendition instead of waiting on this one
    if (!file && jit.refusedJustNow(job)) {
      res.setHeader("Retry-After", "5");
      return res.status(503).send("Server is busy — that rendition isn't available right now");
    }
    if (!file) return res.status(504).send("Segment not ready");
    res.setHeader("Content-Type", fmt ? "video/mp4" : "video/mp2t");
    // A published copy segment never changes (jit.js: its bytes depend only on
    // the file), so one named for THIS version of the file (&m=) is kept by the
    // player's cache for a day: a seek back, a second look, a replay is not
    // asked for again. Private: a signed-in viewer's film is never kept by a
    // shared cache. Without &m= (an older playlist): revalidated, as before.
    // (the COPY only: an encoded rendition's bytes also depend on how it was
    // encoded — tone mapped or not, on the CPU or the card — which can differ
    // from one job to the next; those are revalidated, as before)
    res.setHeader("Cache-Control", v === "copy" && req.query.m && req.query.m === segVersion(st) ? "private, max-age=86400, immutable" : "no-cache");
    res.sendFile(file);
  } catch (err) {
    // the film was deleted, or replaced by another file, while somebody was in it
    if (err.code === "ENOENT" && err.path === entry.path) return res.status(404).send("Not found");
    res.status(500).send(err.message);
  }
});
// The piece was swept or could not be read as it was sent: no player keeps that answer for the day it
// would have kept the piece.
router.use("/stream/transcode", (err, req, res, next) => {
  if (!res.headersSent) res.removeHeader("Cache-Control");
  next(err);
});

// (/base/:ss/index.m3u8?v=) so the player reuses one code path — and unlike
// torrents, the file is complete on disk so ANY offset works (resume + seek).
router.get("/stream/transcode/:id/:ss/index.m3u8", async (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry || !fs.existsSync(entry.path)) return res.status(404).send("Not found");
  if (!configLib().ffmpegAvailable) return res.status(503).send("ffmpeg not available");
  const ss = Math.max(0, parseInt(req.params.ss, 10) || 0);
  try {
    // (a film nobody has looked at yet, or another one under the old one's name: what its picture
    // is, how many channels it has and when its clock begins is asked first, or the next list
    // would be of another stream than this one)
    await require("../media/metadata").probeAsync(entry.path);
    // effectiveVcodec (now the identity — offset copy is PTS-honest, see
    // remux.js) is still applied here so the segment URIs below always name
    // the same job dir the segment route computes.
    let v = remux.effectiveVcodec(remux.vcodecFromQuery(req.query.v), ss);
    // (Dolby Vision that is nothing without its own decoder: copied into a stream it plays green and purple)
    if (v === "copy" && ownDecoderOnly((require("../media/metadata").getCached(entry.path) || {}).video)) v = "h264";
    // ?seek=1 marks a deliberate seek by the viewer (the player probe sets it;
    // hls.js playlist refreshes never do). Only that may re-create an offset we
    // just retired — see `retired` in remux.js.
    const fmt = req.query.seg === "fmp4" ? "fmp4" : null; // Apple's HEVC-in-HLS format (S4)
    const vtag = req.query.vtag === "hvc1";
    const audio = Math.max(0, Math.min(31, parseInt(req.query.a, 10) || 0)); // which audio stream (multi-dub)
    // &snd=mc / dd: the film's own channels (remux.soundOf); rides every segment URI below
    const want = soundLib.wantFromQuery(req.query.snd);
    const snd = want && remux.soundOf(entry.path, audio, want).tag ? want : null;
    const dir = await timed(res, "job", () => remux.ensure(entry.path, req.params.id, { vcodec: v, ss, seek: req.query.seek === "1", fmt, vtag, audio, snd, viewer: viewerOf(req) }));
    remux.noteViewer(dir, viewerOf(req)); // whose goodbye may stop it (the bye route below)
    // Segment URIs carry ?v= (and &seg= for fMP4 jobs, &a= for a chosen audio
    // stream, EXT-X-MAP included) so the segment route can resolve this
    // exact job dir.
    const q = `?v=${v}${fmt ? "&seg=fmp4" : ""}${audio ? `&a=${audio}` : ""}${snd ? `&snd=${snd}` : ""}`;
    let text = fs
      .readFileSync(path.join(dir, "index.m3u8"), "utf-8")
      .split("\n")
      .map((line) => {
        const t = line.trim();
        if (t.endsWith(".ts") || t.endsWith(".m4s")) return `${t}${q}`;
        if (t.startsWith("#EXT-X-MAP:")) return t.replace(/URI="[^"]*init\.mp4"/, `URI="init.mp4${q}"`);
        return line;
      })
      .join("\n");
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-cache");
    // A copy job at an offset keeps the source's real timestamps (-copyts,
    // see remux.js): tell the player where playback begins — audio starts
    // exactly at ss, video rolls back to its keyframe. Header for our own
    // player, EXT-X-START for native HLS (iPhone).
    if (v === "copy" && ss > 0 && fmt === "fmp4") {
      // the iPhone's copy job: zero-based, so the header says what content
      // time its media 0 is (streamprobe.fmp4ClockBase) — no EXT-X-START,
      // the native player starts where the job starts
      const sp = require("../media/streamprobe");
      const meta = require("../media/metadata").getCached(entry.path);
      const base = await sp.fmp4ClockBase(entry.path, dir, ss, meta && meta.start).catch(() => null);
      if (base != null) {
        res.setHeader("X-Aurora-Base", String(base));
        res.setHeader("X-Aurora-Offset", "0");
      }
    } else if (v === "copy" && ss > 0) {
      const sp = require("../media/streamprobe");
      const s = await sp.segmentStart(path.join(dir, "seg00000.ts"));
      if (s) {
        // The clock in the FILM's time. -copyts keeps the file's own
        // timestamps, which begin at its start time — nearly always 0, but a
        // cut from a TV capture starts seconds in, and every other path (the
        // file itself, jit, the subtitles ffmpeg extracts, the sidecars)
        // counts from that start. Measured with tools/subs-rig: a file
        // starting at 1.5 s had every cue 1.53 s early after a resume here.
        const meta = require("../media/metadata").getCached(entry.path);
        res.setHeader("X-Aurora-Base", String(sp.clockBase(s.base, meta && meta.start)));
        res.setHeader("X-Aurora-Offset", String(s.offset));
        text = text.replace("#EXTM3U", `#EXTM3U\n#EXT-X-START:TIME-OFFSET=${s.offset},PRECISE=YES`);
      }
    }
    res.send(text);
  } catch (err) {
    sendStreamError(res, err);
  }
});

router.get("/stream/transcode/:id/:ss/:file", (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry) return res.status(404).send("Not found");
  let mtime = 0;
  try {
    mtime = fs.statSync(entry.path).mtimeMs;
  } catch {
    return res.status(404).send("Not found");
  }
  const ss = Math.max(0, parseInt(req.params.ss, 10) || 0);
  const v = remux.effectiveVcodec(remux.vcodecFromQuery(req.query.v), ss);
  const fmt = req.query.seg === "fmp4" ? "fmp4" : null;
  const audio = Math.max(0, Math.min(31, parseInt(req.query.a, 10) || 0));
  const sndTag = remux.soundOf(entry.path, audio, req.query.snd).tag;
  remux.touch(req.params.id, mtime, v, ss, fmt, audio, viewerOf(req), req.params.file, sndTag); // keep an actively-watched job alive (whose it is, and how far they have read)
  const abs = remux.filePath(remux.dirName(req.params.id, mtime, v, ss, fmt, audio, sndTag), req.params.file);
  if (!abs) return res.status(404).send("Not found");
  res.setHeader("Content-Type", /\.(m4s|mp4)$/.test(req.params.file) ? "video/mp4" : "video/mp2t");
  res.setHeader("Cache-Control", "no-cache");
  res.sendFile(abs);
});

// ---------- AirPlay: the film WITH its subtitles, for an Apple TV ----------
// A film handed to an Apple TV is fetched by the Apple TV (lib/airtoken.js),
// and it shows no subtitles the page draws or adds as <track>s: only the
// subtitle renditions a MASTER playlist names (Apple's HLS rules). So a
// library title with subtitles goes to the receiver through this master: the
// jit stream (exactly the playlist the player would name — the same query,
// passed through) as its one variant, and every subtitle of the title as a
// WebVTT rendition the receiver's own subtitle menu offers.
//   ?sub=<n>   the one showing on the sender: DEFAULT=YES (the receiver
//              starts with it on); the rest AUTOSELECT=YES, DEFAULT=NO
//   &s=<key>   the same one by its own name (airSubKey): the sender's list keeps the order it
//              was opened with, this one's changes. Without it (an older page): its place
// Each subtitle is ONE segment as long as the film; its cues are timed from
// the film's start, and X-TIMESTAMP-MAP ties them to the jit media clock
// (movie time + jit.TS_OFFSET_SEC, in 90 kHz units).
const airItem = (id) => {
  const entry = resolveKind(id, "video");
  if (!entry || !fs.existsSync(entry.path)) return null;
  return { entry, item: scanner.findById(id) || {} };
};
const airQuery = (q) => {
  const parts = [];
  const v = ladder.renditionFromQuery(q.v);
  if (v !== "copy") parts.push(`v=${v}`);
  if (q.seg === "fmp4") parts.push("seg=fmp4");
  if (q.vtag === "hvc1") parts.push("vtag=hvc1");
  const a = ladder.audioFromQuery(q.a);
  if (a) parts.push(`a=${a}`);
  if (soundLib.wantFromQuery(q.snd)) parts.push("snd=mc"); // (an Apple TV plays the film's own 5.1: sound.js)
  return parts.length ? `?${parts.join("&")}` : "";
};
// Which subtitle an address means: a file's own id, or the track's number in the film. (Its place in the
// title's list changes when another one lands.)
const airSubKey = (s) => (/^\/stream\/(?:subtitle|embedded\/[^/]+)\/([^/?]+)$/.exec(s.url || "") || [])[1] || "";
const airLabel = (s) => String(s || "Subtitles").replace(/["\r\n]/g, "'").slice(0, 60);
// What the one variant IS — its picture size, frame rate and codecs — as the
// ladder's own master says it of the same stream (media/ladder.js describe):
// a receiver that is told there is a picture, and which, never has to guess
// (one that cannot decode it refuses the variant — an error the player
// answers with the H.264 encode — instead of playing the sound alone).
// Whatever cannot be said for certain is left out, never guessed; a probe
// that is slow to answer leaves it all out.
const airVariant = async (entry, v) => {
  if (v !== "copy" && v !== "h264") return null;
  try {
    const st = fs.statSync(entry.path);
    const key = `${entry.id || ""}-${Math.floor(st.mtimeMs)}`;
    const facts = await Promise.race([
      ladder.probe(key, entry.path),
      new Promise((r) => setTimeout(() => r(null), 3000)),
    ]);
    if (!facts) return null;
    return ladder.describe({ facts, rate: null, top: v, lower: false, anyRate: true })[0] || null;
  } catch {
    return null;
  }
};
router.get("/stream/airplay/:id/master.m3u8", async (req, res) => {
  const found = airItem(req.params.id);
  if (!found) return res.status(404).send("Not found");
  const { entry, item } = found;
  const subs = Array.isArray(item.subtitles) ? item.subtitles.slice(0, 40) : [];
  const named = String(req.query.s || "");
  const def = named ? subs.findIndex((s) => airSubKey(s) === named) : parseInt(req.query.sub, 10);
  // BANDWIDTH is required on a variant: the file's own rate (the copy) or
  // the full encode's ceiling, with the audio on top — an upper bound, as
  // the attribute is defined
  const v = ladder.renditionFromQuery(req.query.v);
  const fileBps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration : 0;
  const airSound = await soundFor(entry.path, ladder.audioFromQuery(req.query.a), req.query.snd);
  const bandwidth = Math.ceil(v === "copy" && fileBps > 0 ? fileBps * 1.25 + airSound.kbps * 1000 : 12000000);
  const rung = await airVariant({ ...entry, id: req.params.id }, v);
  const lines = ["#EXTM3U", "#EXT-X-VERSION:7", "#EXT-X-INDEPENDENT-SEGMENTS"];
  subs.forEach((s, i) => {
    // LANGUAGE from the track's language (media/subnames.js: ISO 639-1, or
    // the 3-letter code) so the receiver's own menu and auto-pick know it
    const lang = /^[a-z]{2,3}$/i.test(String(s.lang || "")) ? `,LANGUAGE="${String(s.lang).toLowerCase()}"` : "";
    lines.push(`#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="subs",NAME="${airLabel(s.label)}"${lang},DEFAULT=${i === def ? "YES" : "NO"},AUTOSELECT=YES,FORCED=NO,URI="sub/${i}.m3u8?s=${encodeURIComponent(airSubKey(s))}"`);
  });
  const attrs = [`BANDWIDTH=${bandwidth}`];
  if (rung && rung.w > 0 && rung.h > 0) attrs.push(`RESOLUTION=${rung.w}x${rung.h}`);
  if (rung && rung.fps > 0) attrs.push(`FRAME-RATE=${rung.fps.toFixed(3)}`);
  // (the hvc1 tag is what the copy carries when the player asked for it —
  // every HEVC title it sends here does; without it the string would be a lie)
  const hevcUntagged = rung && /^hvc1\./.test(rung.codecs || "") && req.query.vtag !== "hvc1";
  if (rung && rung.codecs && !hevcUntagged) attrs.push(`CODECS="${rung.codecs}"`);
  if (subs.length) attrs.push('SUBTITLES="subs"');
  lines.push(`#EXT-X-STREAM-INF:${attrs.join(",")}`);
  // relative: under /air/<token>/stream/airplay/<id>/ this is
  // /air/<token>/stream/transcode/<id>/jit/index.m3u8 — the token rides along
  lines.push(`../../transcode/${encodeURIComponent(req.params.id)}/jit/index.m3u8${airQuery(req.query)}`);
  res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
  res.setHeader("Cache-Control", "no-cache");
  res.send(lines.join("\n") + "\n");
});
router.get("/stream/airplay/:id/sub/:file", async (req, res) => {
  const m = /^(\d{1,2})\.(m3u8|vtt)$/.exec(req.params.file);
  const found = m ? airItem(req.params.id) : null;
  if (!found) return res.status(404).send("Not found");
  const { entry, item } = found;
  const key = String(req.query.s || "");
  const sub = key ? (item.subtitles || []).find((s) => airSubKey(s) === key) : (item.subtitles || [])[Number(m[1])];
  if (!sub) return res.status(404).send("Not found");
  if (m[2] === "m3u8") {
    const dur = item.duration > 0 ? item.duration : 4 * 3600;
    res.setHeader("Content-Type", "application/vnd.apple.mpegurl");
    res.setHeader("Cache-Control", "no-cache");
    return res.send([
      "#EXTM3U", "#EXT-X-VERSION:3", `#EXT-X-TARGETDURATION:${Math.ceil(dur)}`, "#EXT-X-MEDIA-SEQUENCE:0",
      "#EXT-X-PLAYLIST-TYPE:VOD", `#EXTINF:${dur.toFixed(3)},`, `${m[1]}.vtt${key ? `?s=${encodeURIComponent(key)}` : ""}`, "#EXT-X-ENDLIST", "",
    ].join("\n"));
  }
  // the subtitle's own text: a sidecar file, or a track inside the film
  let text = null;
  const ext = /^\/stream\/subtitle\/([^/?]+)$/.exec(sub.url || "");
  const emb = /^\/stream\/embedded\/[^/]+\/(\d+)$/.exec(sub.url || "");
  if (ext) {
    const s = resolveKind(ext[1], "subtitle");
    if (s) text = await subtitles.vttText({ subPath: s.path });
  } else if (emb) {
    text = await subtitles.vttText({ videoPath: entry.path, trackIndex: parseInt(emb[1], 10) || 0 });
  }
  if (text == null) return res.status(404).send("Subtitle not available");
  res.setHeader("Content-Type", "text/vtt; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache");
  res.send(airVtt(text, jit.TS_OFFSET_SEC || 10));
});
// The WebVTT with Apple's timestamp map in its header (kept when it has one).
const airVtt = (text, offsetSec) => {
  const t = String(text).replace(/^﻿/, "").replace(/\r\n?/g, "\n");
  if (/^X-TIMESTAMP-MAP=/m.test(t.split("\n\n")[0])) return t;
  const map = `X-TIMESTAMP-MAP=MPEGTS:${Math.round(offsetSec * 90000)},LOCAL:00:00:00.000`;
  if (!/^WEBVTT/.test(t)) return `WEBVTT\n${map}\n\n${t}`;
  const nl = t.indexOf("\n");
  return nl < 0 ? `${t}\n${map}\n` : `${t.slice(0, nl)}\n${map}${t.slice(nl)}`;
};
router._internals = { airVtt, airQuery };

// External subtitle file -> WebVTT
router.get("/stream/subtitle/:id", (req, res) => {
  const entry = resolveKind(req.params.id, "subtitle");
  if (!entry) return res.status(404).send("Not found");
  subtitles.serveExternal(entry.path, res);
});

// Embedded subtitle track -> WebVTT (extracted + cached)
router.get("/stream/embedded/:id/:track", (req, res) => {
  const entry = resolveKind(req.params.id, "video");
  if (!entry) return res.status(404).send("Not found");
  const track = parseInt(req.params.track, 10) || 0;
  subtitles.serveEmbedded(entry.path, track, res);
});

module.exports = router;
module.exports.lookFirst = lookFirst;
