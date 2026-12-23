// Backdrops: a real frame from the video (about 22% in, past any intro), cached.
// Landscape art for the hero and the detail pages.
const fs = require("fs");
const path = require("path");
const config = require("../config");
const metadata = require("./metadata");

const STILL_DIR = path.join(config.CACHE_DIR, "stills");
const scannerLib = require("../lib/lazy")(require, "./scanner");
const spawnerLib = require("../lib/lazy")(require, "../lib/spawner");
// A library video's date as the scanner's last walk saw it (no stat), or null.
const walkedMtime = (videoPath) => {
  try {
    const st = scannerLib().walkedStat(videoPath);
    return st ? Math.floor(st.mtimeMs) : null;
  } catch {
    return null;
  }
};
// What a film's still is kept under. (An HDR film's own word: those made before the colours
// were mapped are grey, and are made again.)
const keyOf = (videoPath, mtime) => {
  const { video } = metadata.getCached(videoPath) || {};
  return `${videoPath}|${mtime}${video && video.hdr ? "|sdr" : ""}`;
};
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

// A picture whose film's colours are not read yet (tonemap.js picture()): shown under a name of
// its own, and made again once this old.
const SOON_MS = 10 * 60 * 1000;
const soonOf = (outFile) => outFile.replace(/\.jpg$/, "-soon.jpg");
const isSoon = (file) => file.endsWith("-soon.jpg");
const fresh = (file) => fs.promises.stat(file).then((st) => Date.now() - st.mtimeMs < SOON_MS, () => false);

// (started from a worker thread: lib/spawner.js; an HDR film's colours are mapped, or its
// pictures come out grey)
const shoot = async (videoPath, at, scale, quality, name, keepAs) => {
  const { vf = null, early = false } = await require("./tonemap").picture(videoPath, scale, at).catch(() => ({}));
  const outFile = early ? soonOf(keepAs) : keepAs;
  if (early && (await fresh(outFile))) return outFile;
  const r = await spawnerLib().run(config.FFMPEG, ["-v", "error", "-ss", String(at), "-i", videoPath, "-frames:v", "1", "-vf", vf || scale, "-q:v", quality, "-y", outFile], { timeoutMs: 30000, maxBuffer: 64 * 1024, name, lower: true });
  // (its colours were what failed: this film's pictures are cut without them from here on)
  if (r.code !== 0 && vf && vf !== scale && require("./tonemap").vetoFile(videoPath, r.stderr)) return shoot(videoPath, at, scale, quality, name, keepAs);
  if (r.code !== 0 || !(await fs.promises.access(outFile).then(() => true, () => false))) return null;
  if (!early) fs.promises.rm(soonOf(keepAs), { force: true }).catch(() => {});
  if (writes++ % cap.every === 0) sweep();
  return use(outFile);
};
const generate = (videoPath, outFile) => {
  const meta = metadata.getCached(videoPath);
  const duration = meta ? meta.duration : 0;
  return shoot(videoPath, duration > 120 ? Math.floor(duration * 0.22) : Math.floor(duration / 2) || 10, "scale=1280:-2", "3", "still", outFile);
};

// A frame at roughly a given second, for the resume prompt. Bucketed to 10 s so a
// slowly moving resume point doesn't make a new file on every save; 640px, as it is
// a thumbnail.
const generateAt = (videoPath, seconds, outFile) => shoot(videoPath, Math.max(0, Math.floor(seconds)), "scale=640:-2", "4", "frame", outFile);

// Where in an episode the apps ask for its picture (title/episodes.js, Episodes.tsx).
const episodeSecond = (duration) => Math.max(30, Math.floor((duration || 600) * 0.12));

const getFrame = (videoPath, seconds) => {
  if (!config.ffmpegAvailable) return Promise.resolve(null);
  let mtime = walkedMtime(videoPath);
  if (mtime == null) {
    try {
      mtime = Math.floor(fs.statSync(videoPath).mtimeMs);
    } catch {
      return Promise.resolve(null);
    }
  }
  const bucket = Math.max(0, Math.floor((Number(seconds) || 0) / 10) * 10);
  const outFile = fileOf(`${keyOf(videoPath, mtime)}|frame|${bucket}`);
  if (fs.existsSync(outFile)) return Promise.resolve(use(outFile));
  const key = `frame|${outFile}`;
  if (inflight.has(key)) return inflight.get(key);
  fs.mkdirSync(STILL_DIR, { recursive: true });
  const p = new Promise((resolve) => {
    queue.push(() => generateAt(videoPath, bucket, outFile).then(resolve));
    runNext();
  }).finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
};

// Returns the cached still path, generating it on first request.
const getStill = (videoPath) => {
  if (!config.ffmpegAvailable) return Promise.resolve(null);

  let mtime = 0;
  // (the date from the library walk when it has one — no stat — and a still
  // already known to be made is not looked for on disk again: hasStill below)
  const walked = walkedMtime(videoPath);
  if (walked != null) mtime = walked;
  else {
    try {
      mtime = Math.floor(fs.statSync(videoPath).mtimeMs);
    } catch {
      return Promise.resolve(null);
    }
  }

  const key = keyOf(videoPath, mtime);
  const outFile = fileOf(key);
  if (made.has(key) || fs.existsSync(outFile)) return Promise.resolve(use(outFile));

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
  let mtime = walkedMtime(videoPath);
  if (mtime == null) {
    try {
      mtime = Math.floor(fs.statSync(videoPath).mtimeMs);
    } catch {
      return false;
    }
  }
  const key = keyOf(videoPath, mtime);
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

module.exports = { getStill, getFrame, episodeSecond, hasStill, isSoon, room, forget: () => made.clear(), _internals: { made, notYet, cap } };
