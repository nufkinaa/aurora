// What the TV asks about a library file before it plays it.
//
// keyframes: the times of its whole pictures (GET /api/tv/keyframes/:id). ExoPlayer decodes
// every frame since the one before the place it is sent to, unseen; a resume may land on it.
// start: which bytes a start reads (GET /api/tv/start/:id?at=<second>), as the stream route
// serves them, so the TV can ask for all of them at once (tv-native HeadStart.kt) instead of
// finding them one request after the other: the head, the index (an MKV has it at the end),
// and where the whole pictures around that second are. &pk=1: of the film as ?pk=1 gives it
// (media/packed.js).
//
// Both come from the file's own index, read once per file. What the readers do not take (an
// AVI, a damaged index) answers null, and the TV plays as it does without.
"use strict";

const fs = require("fs");
const lazy = require("./lazy");
const { parseMkvIndex } = require("../media/mkvindex");
const { parseMp4Index } = require("../media/mp4index");
const faststart = require("../media/faststart");
const packedFilm = require("../media/packed");

const MAX_FILES = 100;
// (a film of 2.5 hours with one every 2 s has 4,500)
const MAX_KEYS = 20000;
// Around the second that was asked about: the place the TV knew may be a few seconds old.
const BEFORE_S = 20;
const AFTER_S = 10;
const cache = new Map(); // path|size|mtime -> Promise<{ keys, offs, index, mp4, size }|null>

const readIndex = async (filePath, size) => {
  const fh = await fs.promises.open(filePath, "r");
  try {
    const readRange = async (start, len) => {
      const b = Buffer.alloc(len);
      await fh.read(b, 0, len, start);
      return b;
    };
    let index = await parseMkvIndex(readRange, size);
    const mp4 = !index && /\.(mp4|m4v|mov)$/i.test(filePath);
    if (mp4) index = await parseMp4Index(readRange, size);
    if (!index || !Array.isArray(index.cues) || index.cues.length < 2 || index.cues.length > MAX_KEYS) return null;
    return {
      size,
      mp4,
      // (up to the next millisecond: a start sent a hair before one decodes from the one before)
      keys: index.cues.map((c) => Math.max(0, Math.ceil(c.t * 1000 - 0.001)) / 1000),
      offs: Float64Array.from(index.cues, (c) => c.offset),
      index: index.cuesAt || null,
    };
  } finally {
    await fh.close().catch(() => {});
  }
};

const indexOf = async (filePath, st) => {
  const key = `${filePath}|${st.size}|${st.mtimeMs}`;
  const hit = cache.get(key);
  if (hit) {
    cache.delete(key);
    cache.set(key, hit);
    return hit;
  }
  const p = readIndex(filePath, st.size).catch(() => null);
  while (cache.size >= MAX_FILES) cache.delete(cache.keys().next().value);
  cache.set(key, p);
  // a failure that may pass (a drive waking) is not kept
  p.then((v) => { if (v == null) cache.delete(key); });
  return p;
};
// (a network drive that does not answer is not touched: such a call never comes back)
const drives = lazy(require, "./drives");
const statOf = async (filePath) => (drives().isDown(filePath) ? null : fs.promises.stat(filePath).catch(() => null));

/** The keyframe times (seconds, ascending) of the file at `filePath`, or null. */
const keyframesOf = async (filePath) => {
  const st = await statOf(filePath);
  const x = st && (await indexOf(filePath, st));
  return x ? x.keys : null;
};

/** Which bytes a start at `at` seconds reads, or null. PURE but for the index it is given:
 *  `moved` turns a place on disk into the place the stream route serves it at. */
const readsAt = (x, at, moved = (o) => o) => {
  const { keys, offs } = x;
  const last = keys.length - 1;
  let i = 0;
  while (i < last && keys[i + 1] <= at) i++;
  let j = i;
  while (j < last && keys[j] < keys[i] + 10) j++;
  if (j === i) i = Math.max(0, i - 1);
  const rate = Math.max(0, Math.round((offs[j] - offs[i]) / Math.max(0.1, keys[j] - keys[i]))); // bytes a second, here
  const head = moved(offs[0]);
  // An MP4's sound of the same second lies a little before its picture.
  const lead = x.mp4 ? Math.min(1 << 20, Math.max(1 << 17, rate)) : 0;
  const near = [];
  for (let k = 0; k <= last && keys[k] <= at + AFTER_S; k++) {
    if (keys[k] >= at - BEFORE_S) near.push([keys[k], Math.max(k ? head : 0, moved(offs[k]) - (k ? lead : 0))]);
  }
  const index = x.index && x.index[0] >= head ? x.index : null; // (in front: part of the head)
  return { size: x.size, head, index, rate, near };
};

const fileOf = (id, resolve) => {
  const entry = typeof id === "string" && id && !id.startsWith("torrent|") ? resolve(id) : null;
  return entry && entry.kind === "video" && entry.path ? entry.path : null;
};
const byScanner = (x) => require("../media/scanner").resolve(x);

/** The answer for a library item id: {v: 1, keys: number[] | null}. */
const forItem = async (id, resolve = byScanner) => {
  const file = fileOf(id, resolve);
  return { v: 1, keys: file ? await keyframesOf(file) : null };
};

/** The same of a film that is served with a small index. PURE. */
const readsPacked = (plan, at) => {
  const { size, head, places: { t: times, at: starts } } = plan;
  const last = times.length - 1;
  let i = 0;
  while (i < last && times[i + 1] <= at + 0.001) i++;
  let j = i;
  while (j < last && times[j] < times[i] + 10) j++;
  if (j === i) i = Math.max(0, i - 1);
  const rate = Math.max(0, Math.round((starts[j] - starts[i]) / Math.max(0.1, times[j] - times[i])));
  const near = [];
  for (let k = 0; k <= last && times[k] <= at + AFTER_S; k++) {
    if (times[k] >= at - BEFORE_S) near.push([Math.max(0, Math.ceil(times[k] * 1000 - 0.001)) / 1000, starts[k]]);
  }
  return { size, head: head.length, index: null, rate, near };
};

/** The same for a start at `at` seconds: {v: 1, reads: {size, head, index, rate, near} | null}. */
const forStart = async (id, at = 0, resolve = byScanner, { packed = false } = {}) => {
  const file = fileOf(id, resolve);
  const st = file && (await statOf(file));
  const pack = packed && st ? await packedFilm.planFor(file, st) : null;
  if (pack) return { v: 1, reads: readsPacked(pack, Math.max(0, Number(at) || 0)) };
  const x = st && (await indexOf(file, st));
  if (!x) return { v: 1, reads: null };
  // an MP4 with its index at the end is served with the index in front (media/faststart.js)
  const plan = x.mp4 ? await faststart.planForAsync(file, st).catch(() => null) : null;
  const moved = plan ? (o) => (o < plan.head ? o : o + plan.moov.length) : undefined;
  return { v: 1, reads: readsAt(x, Math.max(0, Number(at) || 0), moved) };
};

module.exports = { keyframesOf, forItem, forStart, _internals: { readsAt, readsPacked } };
