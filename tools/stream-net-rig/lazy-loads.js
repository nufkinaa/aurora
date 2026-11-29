// (loop-prof.js --lazy) preload: every module load that takes > 20 ms (inclusive), with its time since boot.
const Module = require("module");
const fs = require("fs");
const t0 = Date.now();
const out = process.env.LAZY_OUT;
const orig = Module._load;
let depth = 0;
Module._load = function (request, parent, isMain) {
  const a = process.hrtime.bigint();
  depth++;
  try { return orig.apply(this, arguments); } finally {
    depth--;
    const ms = Number(process.hrtime.bigint() - a) / 1e6;
    if (ms > 20 && depth === 0) {
      try { fs.appendFileSync(out, JSON.stringify({ at: Date.now() - t0, ms: Math.round(ms), request, from: parent && parent.filename ? parent.filename.replace(/^.*aurora-streamweb2/, "") : null, stack: new Error().stack.split("\n").slice(2, 9).map((s) => s.trim().replace(/^.*aurora-streamweb2/, "")).join(" < ") }) + "\n"); } catch {}
    }
  }
};
