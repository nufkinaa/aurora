// The posters of the library in the sizes screens ask for (a TV's, a phone's), made before anybody
// opens the page: one at a time after a scan that changed something, and only while no viewer's film
// is being converted. A settled library costs one look at each file after a start.
"use strict";
const scanner = require("./scanner");
const imgvariant = require("../lib/imgvariant");
const lazy = require("../lib/lazy");
const onlineLib = lazy(require, "./online");
const cpuworkLib = lazy(require, "./cpuwork");

const WIDTHS = [256, 480];
const START_MS = 90 * 1000; // after a start or a landing: people first
const BREATH_MS = 60;
const BUSY_MS = 30 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

const fileOf = (cover) => {
  const [, meta, name] = /^\/img\/(meta\/)?([A-Za-z0-9._-]+)$/.exec(cover || "") || [];
  if (!name) return null;
  if (meta) return onlineLib().posterFile(name);
  const entry = scanner.resolve(name);
  return entry && entry.kind === "image" ? entry.path : null;
};

const done = new Set(); // covers made since the start
const pass = async ({ breath = BREATH_MS } = {}) => {
  let made = 0;
  for (const item of scanner.allItems()) {
    if (!item.cover || done.has(item.cover)) continue;
    const file = fileOf(item.cover);
    if (!file) continue;
    while (cpuworkLib().viewer.busy() || imgvariant._internals.queue.length) await sleep(BUSY_MS);
    let all = true;
    for (const w of WIDTHS) {
      const opts = { client: "warm", maxWaitMs: 60 * 1000 };
      if (!(await imgvariant.variant(file, w, opts).catch(() => null)) || opts.shed) all = false;
    }
    if (all) { done.add(item.cover); made++; }
    await sleep(breath);
  }
  return made;
};

let timer = null;
let running = false;
const soon = () => {
  if (timer || running) return;
  timer = setTimeout(async () => {
    timer = null;
    running = true;
    try { await pass(); } catch (e) { console.warn(`[art] posters ahead of time: ${(e && e.message) || e}`); } finally { running = false; }
  }, START_MS);
  timer.unref();
};
scanner.events.on("scanned", (info) => { if (!info || info.changed !== false) soon(); });

module.exports = { pass, _internals: { fileOf, done, WIDTHS } };
