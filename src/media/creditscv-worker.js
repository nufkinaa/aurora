// The credits picture's analysis (media/creditscv.js features + estimate) on a
// thread of its own: 3,000 samples of a film's tail are half a second of solid CPU,
// two seconds on an old two-core box.
//   workerData: { packed (creditscv pack()) } -> postMessage({ est } | { error })
"use strict";
const { parentPort, workerData } = require("worker_threads");
const creditscv = require("./creditscv");

try {
  const feats = creditscv.features(creditscv._internals.unpack(workerData.packed));
  const est = creditscv.estimate(feats);
  parentPort.postMessage({ est: est || null });
} catch (e) {
  parentPort.postMessage({ error: (e && e.message) || String(e) });
}
