// The pictures of the catalogue's hosts, kept on this disk: fetched once, sent from here ever after
// (/img/ext, routes/stream.js), and fetched ahead of the people who will look at them
// (media/artahead.js). Never an open proxy: imghosts.js lists the hosts, every redirect is checked
// against the same list, and bytes that are no picture are not kept.
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const config = require("../config");
const { extAllowed } = require("./imghosts");
const { MIN_IMAGE_BYTES, magicOk, validImageFile, settle, forget } = require("./imgcheck");
const lazy = require("./lazy");
const backdrops = lazy(require, "../media/backdrop");
const upstream = lazy(require, "./upstream");
const logoink = lazy(require, "./logoink");
const variantLib = lazy(require, "./imgvariant");

const DIR = path.join(config.CACHE_DIR, "posters-web");
try { fs.mkdirSync(DIR, { recursive: true }); } catch {}
const MAX_FILES = 4000; // the byte cap below bounds each file
const MAX_BYTES = 6 * 1024 * 1024; // backdrops can be big; originals aren't welcome
const FAIL_TTL = 5 * 60 * 1000;

// (+ "#2": the small backgrounds kept before 1.16 are fetched again)
const fileOf = (url) => path.join(DIR, crypto.createHash("md5").update(backdrops().isOne(url) ? url + "#2" : url).digest("hex") + ".img");
const used = new Map(); // file -> when somebody last asked for it (this run of the server)
const has = (url) => {
  const file = fileOf(url);
  if (!validImageFile(file)) return false;
  if (used.size >= 2 * MAX_FILES) used.clear();
  used.set(file, Date.now());
  return true;
};

// ---------- the sizes of it that screens ask for (lib/imgvariant.js) ----------
// They are found by a name that stands for the address, whether or not the original is
// still here. A picture whose better one is on its way, and a drawn name nobody could look
// at, keep the old way (the file's date), as what is made of them now is not to last.
const idOf = (url) => {
  const file = fileOf(url);
  if (smallForNow.has(file)) return null;
  const name = path.basename(file, ".img");
  return logoink().isLogo(url) ? `${name}-${logoink().RULE}` : name;
};
/** A size made before: its file, or null. `opts`: imgvariant.variant's. */
// (`anew`: what an earlier version cut of a drawn name was cut of the drawing as it came)
const sizeOf = async (url, w, opts) => {
  const id = idOf(url);
  const src = fileOf(url);
  const logo = logoink().isLogo(url);
  return id && !(logo && !logoink().judged(src) && fs.existsSync(src)) ? variantLib().variant(src, w, Object.assign(opts, { id, look: true, anew: logo })) : null;
};
/** The original is here: this size of it, made now. Answers { file, sized }. */
const makeSize = async (url, w, opts) => {
  const src = fileOf(url);
  const logo = logoink().isLogo(url);
  const file = logo ? await logoink().readable(src) : src;
  const unseen = logo && !logoink().judged(src);
  if (unseen && config.FFMPEG) opts.shed = true; // (dark on the dark page for now: kept for a minute only)
  const id = unseen ? null : idOf(url);
  return { file, sized: await variantLib().variant(file, w, Object.assign(opts, { id, look: false, anew: logo })) };
};

/** How long ago the original was fetched (ms); Infinity when it is not here. */
const age = (url) => { try { return Date.now() - fs.statSync(fileOf(url)).mtimeMs; } catch { return Infinity; } };

let writes = 0;
// every 100th write only, and then down to well under the cap (lib/dirsweep.js)
const sweep = () =>
  require("./dirsweep").trim(DIR, { max: MAX_FILES, down: MAX_FILES - 400, usedAt: (f) => used.get(f), onRemoved: (f) => { forget(f); logoink().forget(f); } }).catch(() => 0);

const bytesOf = async (url) => {
  // Redirects are validated hop-by-hop against the same allow-list — an
  // open redirect on a CDN must not turn this into a fetch of anything.
  let target = url;
  let res = null;
  for (let hop = 0; hop < 3; hop++) {
    // (Wikimedia refuses requests with no descriptive User-Agent)
    // (lib/upstream.js: timeout over the whole picture, a fair share per
    // picture host, its breaker, the size cap while reading)
    res = await upstream().fetch(target, { timeoutMs: 15000, maxBytes: MAX_BYTES, redirect: "manual", headers: { "User-Agent": "Aurora/1.6 (personal media server)" } });
    if (res.status < 300 || res.status >= 400) break;
    const loc = new URL(res.headers.get("location") || "", target).href;
    if (!extAllowed(loc)) throw new Error("redirect off allow-list");
    target = loc;
    res = null;
  }
  if (!res || !res.ok) throw Object.assign(new Error(`upstream ${res ? res.status : "redirect loop"}`), { none: !!res && (res.status === 404 || res.status === 410) });
  const len = parseInt(res.headers.get("content-length") || "0", 10);
  if (len > MAX_BYTES) throw new Error("image too large");
  const buf = Buffer.from(await res.arrayBuffer());
  if (buf.length > MAX_BYTES) throw new Error("image too large");
  if (buf.length < MIN_IMAGE_BYTES || !magicOk(buf)) throw new Error("not an image");
  return buf;
};
const keep = async (file, buf) => {
  await fs.promises.mkdir(DIR, { recursive: true }); // (the owner may have emptied the cache by hand since the start)
  const tmp = `${file}.tmp`;
  await fs.promises.writeFile(tmp, buf);
  await settle(tmp, file);
  forget(file);
  logoink().forget(file);
  if (++writes % 100 === 0) sweep();
};

// Without a memory of what failed, a host's hiccup turns one Home (some 300 posters, each asked for
// twice by its card) into waves of fetches that wait 15 s each.
const fails = new Map(); // url -> { at, none }; none: the host said it has no such picture
const failed = (url) => { const f = fails.get(url); return f && Date.now() - f.at < FAIL_TTL ? f : null; };

// The picture behind a title, when a better one is known (media/backdrop.js). Whoever asked waits
// a little for it; a later one takes the first one's place on disk.
const BETTER_WAIT_MS = 1500;
const smallForNow = new Set(); // files whose better picture is still on its way

const inflight = new Map(); // url -> promise (a row of 20 cards fetches it once)
/** The file of this picture, fetched now unless it is on its way already. The promise has `startedAt`.
 *  `ahead`: nobody is waiting for it. */
const get = (url, { ahead = false } = {}) => {
  let p = inflight.get(url);
  if (p) return p;
  const file = fileOf(url);
  p = (async () => {
    const one = backdrops().isOne(url);
    // (somebody waits: TMDB is asked beside the picture, not after it)
    const find = one && !ahead ? backdrops().finder(url) : undefined;
    const buf = await bytesOf(url);
    const better = one ? backdrops().betterThan(url, buf, find).then((u) => u && bytesOf(u)).catch(() => null) : null;
    const now = better && await (ahead ? better : Promise.race([better, new Promise((r) => setTimeout(r, BETTER_WAIT_MS))]));
    await keep(file, now || buf);
    if (better && now === undefined) {
      smallForNow.add(file);
      better.then((b) => b && keep(file, b)).catch(() => {}).finally(() => smallForNow.delete(file));
    }
    return file;
  })();
  p.startedAt = Date.now();
  inflight.set(url, p);
  const done = () => inflight.delete(url);
  p.then(done, done);
  p.then(
    () => fails.delete(url),
    (e) => {
      // (a picture host that was only BUSY — every slot taken by a cold Home — has not said no,
      // and one that is not asked at all just now (upstream.js, "open") was not even asked for
      // this one: asked again at once next time)
      if (e && (e.code === "busy" || e.code === "open")) return;
      if (fails.size > 2000) fails.clear();
      fails.set(url, { at: Date.now(), none: !!(e && e.none) });
    },
  );
  return p;
};

module.exports = { DIR, extAllowed, fileOf, has, get, sizeOf, makeSize, age, failed, smallForNow };
