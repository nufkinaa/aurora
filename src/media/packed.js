// A film's own file, served so that it starts at once: ?pk=1 on /stream/video/:id, which
// Aurora's apps ask for (ExoPlayer). The film is the same, byte for byte; only the index is
// another one, small and where it is needed: media/vmp4.js for an MP4, media/vmkv.js for a
// Matroska file. Nothing is written, and a file neither can do this for is served as it is.
//
// A plan says what is served:
//   head    Buffer: what comes first (the index, a few KB)
//   cuts    where on disk each stretch of film begins, and where the last one ends (n + 1)
//   pack    Buffer: what is put in front of each stretch, one after the other…
//   packAt  …and where in it each one's begins (n + 1)
//   starts  where in what is served each stretch begins, its piece of `pack` first (n + 1)
//   size    of all that is served
//   places  the whole pictures a player may be sent to: {t: seconds[], at: served bytes[]}
"use strict";
const fs = require("fs");
const vmp4 = require("./vmp4");
const vmkv = require("./vmkv");

const KEEP_BYTES = 64 * 1024 * 1024; // what is held at once, all films together
const IDLE_MS = 15 * 60 * 1000;

// ---------- the few that are kept ----------
const plans = new Map(); // key -> { p: Promise<plan | null>, bytes, at }
const builderFor = (filePath) => (/\.(mp4|m4v|mov)$/i.test(filePath) ? vmp4.build : /\.(mkv|webm)$/i.test(filePath) ? vmkv.build : null);

const read = async (build, filePath, size) => {
  const fh = await fs.promises.open(filePath, "r");
  try {
    return await build(async (start, len) => {
      const b = Buffer.allocUnsafe(len);
      const { bytesRead } = await fh.read(b, 0, len, start);
      return bytesRead === len ? b : b.subarray(0, bytesRead);
    }, size);
  } finally {
    await fh.close().catch(() => {});
  }
};

/** The plan for a file, or null when it is served as it is. Throws only when the file could not be
 *  read this time: an answer that changes from one request to the next would be another film. */
const planFor = (filePath, stat) => {
  const build = builderFor(filePath);
  if (!build) return Promise.resolve(null);
  const key = `${filePath}|${stat.size}|${stat.mtimeMs}`;
  const hit = plans.get(key);
  if (hit) {
    hit.at = Date.now();
    plans.delete(key);
    plans.set(key, hit);
    return hit.p;
  }
  const mine = { p: null, bytes: 0, at: Date.now() };
  mine.p = read(build, filePath, stat.size).catch((e) => {
    if (e.refused || e instanceof RangeError) return null; // (a table that points outside itself)
    plans.delete(key);
    throw e;
  }).then((plan) => {
    if (plan) {
      mine.bytes = plan.pack.length + plan.head.length;
      let sum = 0;
      for (const x of plans.values()) sum += x.bytes;
      for (const [k, x] of plans) {
        if (sum <= KEEP_BYTES) break;
        if (x === mine || !x.bytes) continue;
        sum -= x.bytes;
        plans.delete(k);
      }
    }
    return plan;
  });
  plans.set(key, mine);
  if (plans.size > 1000) for (const [k, x] of plans) if (!x.bytes && x !== mine) plans.delete(k);
  return mine.p;
};
setInterval(() => {
  const now = Date.now();
  for (const [k, x] of plans) if (x.bytes && now - x.at > IDLE_MS) plans.delete(k);
}, 60000).unref?.();

// ---------- serving ----------
/** The stretch that holds the served byte `pos`. */
const stretchAt = (plan, pos) => {
  let lo = 0;
  let hi = plan.starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (plan.starts[mid] <= pos) lo = mid;
    else hi = mid - 1;
  }
  return lo;
};

/** Served bytes [start, end] into `res`: one read of the file from its first to its last byte, and the
 *  pieces of the index put in between on the way. */
const pipe = (filePath, plan, start, end, res, onError, open = fs.createReadStream) => {
  const { head, pack, packAt, cuts, starts } = plan;
  let pos = start; // the next served byte
  let ok = true;
  const out = (b) => {
    pos += b.length;
    ok = res.write(b);
  };
  if (pos < head.length) out(head.subarray(pos, Math.min(head.length, end + 1)));
  if (pos > end) return res.end();
  let f = stretchAt(plan, pos);
  const n = cuts.length - 1;
  const indexOf = () => packAt[f + 1] - packAt[f];
  // what of this stretch's index is still to come goes out; true: its film follows
  const index = () => {
    const into = pos - starts[f];
    if (into < indexOf()) out(pack.subarray(packAt[f] + into, Math.min(packAt[f + 1], packAt[f] + into + end + 1 - pos)));
    return pos <= end;
  };
  if (!index()) return res.end();
  const from = cuts[f] + (pos - starts[f] - indexOf());
  const l = stretchAt(plan, end);
  const to = cuts[l] + Math.max(0, end - starts[l] + 1 - (packAt[l + 1] - packAt[l])) - 1; // the last byte of film
  const s = open(filePath, { start: from, end: Math.max(from, to) });
  let left = from; // the next byte of the file
  s.on("data", (chunk) => {
    let c = chunk;
    while (c.length && pos <= end) {
      const here = Math.min(c.length, cuts[f + 1] - left, end + 1 - pos);
      out(here === c.length ? c : c.subarray(0, here));
      left += here;
      c = c.subarray(here);
      while (pos <= end && f + 1 < n && left === cuts[f + 1] && pos === starts[f + 1]) {
        f++;
        if (!index()) break;
      }
    }
    if (!ok && !res.destroyed) {
      s.pause();
      res.once("drain", () => s.resume());
    }
  });
  s.on("error", onError);
  s.on("end", () => (pos > end ? res.end() : res.destroy())); // (the file ended early: never a short answer that looks whole)
  res.on("close", () => s.destroy());
};

module.exports = { planFor, pipe, _internals: { plans } };
