#!/usr/bin/env node
// A PIECE OF A FILM PUT TOGETHER from its keyframe groups (src/lib/joinfiles.js), the old way
// (everything read and written again into a new file) against the new one, in one process, taking
// turns. CPU of the whole process, the collections included, and how long each piece took.
//
//   node --expose-gc tools/backend-perf/joins.js [--heap 180] [--rounds 7] [--n 30] [--dir <on another disk>]
const fs = require("fs");
const os = require("os");
const path = require("path");
const { PerformanceObserver } = require("perf_hooks");
const { arg, median, round, table } = require("./lib");
const { join } = require("../../src/lib/joinfiles");

(async () => {
  // a heap like the server's with a household in it: a collection costs what it costs there
  const heap = +arg("heap", 180);
  global.keep = [];
  for (let i = 0; i % 10000 || process.memoryUsage().heapUsed < heap * 1048576; i++) global.keep.push({ a: i, b: `x${i}`, c: [i, i + 1] });
  const dir = fs.mkdtempSync(path.join(String(arg("dir", os.tmpdir())), "aurora-joins-"));
  process.on("exit", () => fs.rmSync(dir, { recursive: true, force: true }));
  let gcs = 0;
  new PerformanceObserver((l) => { for (const e of l.getEntries()) if (e.detail.kind === 4) gcs++; }).observe({ entryTypes: ["gc"] });
  const done = path.join(dir, "o");
  const part = path.join(dir, "part");
  const gone = (files) => Promise.all(files.map((f) => fs.promises.unlink(f)));
  const ways = {
    old: async (files) => {
      const out = await fs.promises.open(part, "w");
      try { for (const f of files) await out.appendFile(await fs.promises.readFile(f)); } finally { await out.close(); }
      await fs.promises.rename(part, done);
      await gone(files);
    },
    new: async (files) => {
      const whole = await join(files, part);
      await fs.promises.rename(whole, done);
      await gone(files.filter((f) => f !== whole));
    },
  };
  const bytes = require("crypto").randomBytes(16e6);
  const SIZES = [[2, 7.5e6], [3, 1e6], [5, 4e6], [2, 0.5e6], [30, 0.04e6]];
  const rows = new Map();
  const N = +arg("n", 30);
  for (let k = 0; k <= +arg("rounds", 7); k++) for (const way of k % 2 ? ["new", "old"] : ["old", "new"]) for (const [n, size] of SIZES) {
    global.gc?.();
    await new Promise((r) => setTimeout(r, 20));
    let cpu = 0, wall = 0;
    gcs = 0;
    for (let i = 0; i < N; i++) {
      const files = Array.from({ length: n }, (_, j) => path.join(dir, `g${j}`));
      files.forEach((f, j) => fs.writeFileSync(f, bytes.subarray(j * 1000, j * 1000 + size)));
      const c = process.cpuUsage(), t = performance.now();
      await ways[way](files);
      const d = process.cpuUsage(c);
      wall += performance.now() - t;
      cpu += (d.user + d.system) / 1000;
      if (!i) { const want = Buffer.concat(files.map((_, j) => bytes.subarray(j * 1000, j * 1000 + size))); if (!fs.readFileSync(done).equals(want)) throw new Error(`${way}: not the same bytes`); }
    }
    await new Promise((r) => setTimeout(r, 5));
    if (!k) continue; // (the first turn of each warms up)
    const key = `${n} x ${size / 1e6} MB|${way}`;
    if (!rows.has(key)) rows.set(key, { what: `${n} x ${size / 1e6} MB`, way, cpu: [], wall: [], gcs: [] });
    const r = rows.get(key);
    r.cpu.push(cpu / N); r.wall.push(wall / N); r.gcs.push(gcs);
  }
  console.log(process.platform, process.version, "heap", Math.round(process.memoryUsage().heapUsed / 1048576), "MB");
  console.log(table([...rows.values()].sort((a, b) => a.what.localeCompare(b.what)), [
    ["a piece of", "what"], ["way", "way"],
    ["CPU ms each, median", (r) => round(median(r.cpu), 1)], ["least", (r) => round(Math.min(...r.cpu), 1)], ["most", (r) => round(Math.max(...r.cpu), 1)],
    ["ms each, median", (r) => round(median(r.wall), 1)], ["least ", (r) => round(Math.min(...r.wall), 1)],
    [`whole-heap collections in ${N}`, (r) => median(r.gcs)],
  ]));
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
