// A full garbage collection when Buffers nobody holds pile up. Torrent streaming
// moves pieces of 2 to 16 MB through Buffers while the JavaScript heap stays small,
// so V8 sees no reason for a full collection (peaks up to 1,291 MB RSS without this,
// 336 to 509 MB with it). When ArrayBuffers pass LIMIT_MB: one full collection (a
// few ms), at most once per MIN_GAP_MS. `global.gc` needs --expose-gc; the V8 flag
// is set at run time for that, and if it is refused nothing happens.
"use strict";
const v8 = require("v8");
const vm = require("vm");

const LIMIT_MB = 384;
const MIN_GAP_MS = 5000;
let gc = null;
let tried = false;
let last = 0;
let runs = 0;
let lastMs = 0;
const getGc = () => {
  if (gc || tried) return gc;
  tried = true;
  if (typeof global.gc === "function") return (gc = global.gc);
  try {
    v8.setFlagsFromString("--expose-gc");
    gc = vm.runInNewContext("gc");
  } catch { gc = null; }
  return gc;
};
// → true when a collection ran
const check = (now = Date.now(), limitMb = LIMIT_MB) => {
  if (now - last < MIN_GAP_MS) return false;
  const ab = process.memoryUsage().arrayBuffers / 1048576;
  if (ab < limitMb) return false;
  const fn = getGc();
  if (!fn) return false;
  last = now;
  const t0 = Date.now();
  try { fn(); } catch { return false; }
  lastMs = Date.now() - t0;
  runs++;
  return true;
};
// A full collection now -> how long it took (ms), or null when V8 gives none
// (the watchdog, when the JavaScript heap is what is large).
const collect = () => {
  const fn = getGc();
  if (!fn) return null;
  const t0 = Date.now();
  fn();
  return Date.now() - t0;
};
const stats = () => ({ runs, lastMs, available: !!getGc() });
module.exports = { check, collect, stats };
