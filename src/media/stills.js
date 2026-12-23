// Backdrops: a real frame from the video (about 22% in, past any intro), cached.
// Landscape art for the hero and the detail pages.
const fs = require("fs");
const path = require("path");
const config = require("../config");
const metadata = require("./metadata");

const STILL_DIR = path.join(config.CACHE_DIR, "stills");
const scannerLib = require("../lib/lazy")(require, "./scanner");
const spawnerLib = require("../lib/lazy")(require, "../lib/spawner");
const drivesLib = require("../lib/lazy")(require, "../lib/drives");
const { settle } = require("../lib/imgcheck");
// A video's date: as the scanner's last walk saw it (no look at the disk), else the disk's; null
// when it is gone.
const dateOf = (videoPath) => {
  try {
    return Math.floor((scannerLib().walkedStat(videoPath) || fs.statSync(videoPath)).mtimeMs);
  } catch {
    return null;
  }
};
// What a film's still is kept under. (Two words for those made wrong before, so that they are made
// again: an HDR film's were grey, a DVD's and a recording's squeezed.)
const keyOf = (videoPath, mtime) => {
  const { video } = metadata.getCached(videoPath) || {};
  const narrow = video && (video.width === 1440 || (video.width > 0 && video.width <= 720));
  return `${videoPath}|${mtime}${video && video.hdr ? "|sdr" : ""}${narrow ? "|dar" : ""}`;
};
// `w` wide, in the shape the film is shown in: the pixels of a DVD are not square.
const scaleTo = (w) => `scale=${w}:round(${w / 2}/dar)*2`;
const fileOf = (key) => path.join(STILL_DIR, require("crypto").createHash("md5").update(key).digest("hex") + ".jpg");

// The folder keeps to so many files, about 25 KB each (a film's 100, an episode's 15): those
// nobody has looked at for longest go. What nobody has asked for yet (artwarm.js) stops at
// `ahead`, so it never pushes out what somebody did.
const cap = { max: 5000, down: 4500, ahead: 4000, every: 100 };
const used = new Map(); // file -> when somebody last asked for it
const use = (file) => {
  if (used.size >= 2 * cap.max) used.clear();
  used.set(file, Date.now());
  return file;
};
let writes = 0;
const sweep = () => require("../lib/dirsweep").trim(STILL_DIR, { max: cap.max, down: cap.down, usedAt: (f) => used.get(f), onRemoved: () => made.clear() }).catch(() => 0);
/** How many more may be made before anybody asks. */
const room = async () => cap.ahead - (await fs.promises.readdir(STILL_DIR).catch(() => [])).length;

const inflight = new Map(); // file -> Promise<string|null>
let active = 0;
const queue = [];
const MAX_CONCURRENT = require("os").availableParallelism() >= 8 ? 4 : 2; // (a series page asks for eight)

const runNext = () => {
  if (active >= MAX_CONCURRENT || queue.length === 0) return;
  active++;
  const job = queue.shift();
  job().finally(() => {
    active--;
    runNext();
  });
};

// A picture whose film's colours or length are not read yet (tonemap.js picture(), generate()):
// shown under a name of its own, and made again once this old.
const SOON_MS = 10 * 60 * 1000;
const soonOf = (outFile) => outFile.replace(/\.jpg$/, "-soon.jpg");
const isSoon = (file) => file.endsWith("-soon.jpg");
const fresh = (file) => fs.promises.stat(file).then((st) => Date.now() - st.mtimeMs < SOON_MS, () => false);

// A film no picture comes out of (a copy that broke off) is read for up to half a minute, in one of
// the few places: not at every look at it.
const FAIL_TTL = 5 * 60 * 1000;
const failed = new Map(); // outFile -> when
const lately = (outFile) => Date.now() - (failed.get(outFile) || 0) < FAIL_TTL;

// (started from a worker thread: lib/spawner.js; an HDR film's colours are mapped, or its
// pictures come out grey)
const shoot = async (videoPath, at, scale, quality, name, keepAs, soon = false) => {
  // (it would hold one of the few places for half a minute, and there is nothing to read)
  if (drivesLib().isDown(videoPath)) return null;
  const { vf = null, early = false } = await require("./tonemap").picture(videoPath, scale, at).catch(() => ({}));
  const outFile = soon || early ? soonOf(keepAs) : keepAs;
  if (outFile !== keepAs && (await fresh(outFile))) return outFile;
  // (it gets its name when it is whole: what a full disk or a stopped ffmpeg leaves is not a picture)
  const tmp = outFile.replace(/\.jpg$/, ".tmp.jpg");
  const r = await spawnerLib().run(config.FFMPEG, ["-v", "error", "-ss", String(at), "-i", videoPath, "-frames:v", "1", "-vf", vf || scale, "-q:v", quality, "-y", tmp], { timeoutMs: 30000, maxBuffer: 64 * 1024, name, lower: true });
  // (its colours were what failed: this film's pictures are cut without them from here on)
  if (r.code !== 0 && vf && vf !== scale && require("./tonemap").vetoFile(videoPath, r.stderr)) return shoot(videoPath, at, scale, quality, name, keepAs, soon);
  if (r.code !== 0 || !(await settle(tmp, outFile).then(() => true, () => false))) {
    await fs.promises.rm(tmp, { force: true }).catch(() => {}); // (waited for: the next try writes a file of this name)
    if (failed.size > 2000) failed.clear();
    failed.set(keepAs, Date.now());
    return null;
  }
  if (outFile === keepAs) fs.promises.rm(soonOf(keepAs), { force: true }).catch(() => {});
  if (writes++ % cap.every === 0) sweep();
  return use(outFile);
};
const generate = (videoPath, outFile) => {
  // (a film nobody has read yet, or not to the end, metadata.js: ten seconds in is a studio's name, or black)
  const meta = metadata.getCached(videoPath);
  const duration = meta ? meta.duration : 0;
  return shoot(videoPath, duration > 120 ? Math.floor(duration * 0.22) : Math.floor(duration / 2) || 10, scaleTo(1280), "3", "still", outFile, !meta || !!meta.again);
};

// A frame at roughly a given second, for the resume prompt. Bucketed to 10 s so a
// slowly moving resume point doesn't make a new file on every save; 640px, as it is
// a thumbnail.
const generateAt = (videoPath, seconds, outFile) => shoot(videoPath, Math.max(0, Math.floor(seconds)), scaleTo(640), "4", "frame", outFile);

// Where in an episode the apps ask for its picture (title/episodes.js, Episodes.tsx).
const episodeSecond = (duration) => Math.max(30, Math.floor((duration || 600) * 0.12));

const bucketOf = (seconds) => Math.max(0, Math.floor((Number(seconds) || 0) / 10) * 10);
const frameFile = (videoPath, seconds) => {
  const date = dateOf(videoPath);
  return date == null ? null : fileOf(`${keyOf(videoPath, date)}|frame|${bucketOf(seconds)}`);
};
/** Is this frame cut already? */
const hasFrame = (videoPath, seconds) => {
  const file = frameFile(videoPath, seconds);
  return !!file && fs.existsSync(file);
};
const getFrame = (videoPath, seconds) => {
  const outFile = config.ffmpegAvailable ? frameFile(videoPath, seconds) : null;
  if (!outFile) return Promise.resolve(null);
  if (fs.existsSync(outFile)) return Promise.resolve(use(outFile));
  if (lately(outFile)) return Promise.resolve(null);
  const key = `frame|${outFile}`;
  if (inflight.has(key)) return inflight.get(key);
  fs.mkdirSync(STILL_DIR, { recursive: true });
  const p = new Promise((resolve) => {
    queue.push(() => generateAt(videoPath, bucketOf(seconds), outFile).then(resolve));
    runNext();
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
};

// Returns the cached still path, generating it on first request.
const getStill = (videoPath) => {
  if (!config.ffmpegAvailable) return Promise.resolve(null);

  const date = dateOf(videoPath);
  if (date == null) return Promise.resolve(null);
  const key = keyOf(videoPath, date);
  const outFile = fileOf(key);
  // (one already known to be made is not looked for on disk again: hasStill below)
  if (made.has(key) || fs.existsSync(outFile)) return Promise.resolve(use(outFile));

  if (lately(outFile)) return Promise.resolve(null);
  if (inflight.has(outFile)) return inflight.get(outFile);

  fs.mkdirSync(STILL_DIR, { recursive: true });
  const promise = new Promise((resolve) => {
    queue.push(() =>
      // A synchronous throw inside generate() would otherwise leave this promise pending
      // forever and the dead entry in `inflight`, hanging every later request for this
      // video.
      generate(videoPath, outFile)
        .catch(() => null)
        .then((r) => {
          inflight.delete(outFile);
          if (r) notYet.delete(videoPath); // its placeholder may be made now (hasStill)
          resolve(r);
          return r;
        })
    );
    runNext();
  });
  inflight.set(outFile, promise);
  return promise;
};

// Is this film's still already made? (Without making it.) The blur-up placeholders
// (lib/blurup.js) ask before they fetch /img/still/: otherwise a list of films has a
// frame cut out of every video just for its placeholder. "Made" is remembered (until
// one is swept); "not made" is asked again after a minute.
const MADE_MAX = 20000;
const made = new Map(); // keyOf() -> true
const notYet = new Map(); // videoPath -> checkedAt
const NOT_YET_MS = 60 * 1000;
const hasStill = (videoPath, now = Date.now()) => {
  const checked = notYet.get(videoPath);
  if (checked && now - checked < NOT_YET_MS) return false;
  const date = dateOf(videoPath);
  if (date == null) return false;
  const key = keyOf(videoPath, date);
  if (made.has(key)) return true;
  if (fs.existsSync(fileOf(key))) {
    if (made.size >= MADE_MAX) made.clear();
    made.set(key, true);
    notYet.delete(videoPath);
    return true;
  }
  if (notYet.size >= MADE_MAX) notYet.clear();
  notYet.set(videoPath, now);
  return false;
};

module.exports = { getStill, getFrame, hasFrame, episodeSecond, hasStill, isSoon, room, forget: () => made.clear(), _internals: { made, notYet, failed, cap } };
