// The posters of the library in the sizes screens ask for (a TV's, a phone's), made before anybody
// opens the page: one at a time after a scan that changed something, and only while no viewer's film
// is being converted. A settled library costs one look at each file after a start.
// Then the frames of the episodes the catalogue has no picture of (a title page asks for all
// of them at once, and waited 2 to 40 s: two at a time, behind a drive that slept).
"use strict";
const scanner = require("./scanner");
const imgvariant = require("../lib/imgvariant");
const lazy = require("../lib/lazy");
const onlineLib = lazy(require, "./online");
const cpuworkLib = lazy(require, "./cpuwork");
const discoverLib = lazy(require, "./discover");
const posterfallback = lazy(require, "./posterfallback");
const stillsLib = lazy(require, "./stills");
const drivesLib = lazy(require, "../lib/drives");

const WIDTHS = [256, 480];
const START_MS = 90 * 1000; // after a start or a landing: people first
const BREATH_MS = 60;
const BUSY_MS = 30 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

const fileOf = async ({ cover, imdbId, type, title, year }) => {
  // a title without a poster of its own: the replacement is looked for now
  if (/^\/img\/poster\//.test(cover || "")) {
    const name = await posterfallback().resolve({ imdbId, type, title, year });
    return name && onlineLib().posterFile(name);
  }
  const [, meta, name] = /^\/img\/(meta\/)?([A-Za-z0-9._-]+)$/.exec(cover || "") || [];
  if (!name) return null;
  if (meta) return onlineLib().posterFile(name);
  const entry = scanner.resolve(name);
  // (a look at a file on a network drive that does not answer would stop the whole server until it does)
  return entry && entry.kind === "image" && !drivesLib().isDown(entry.path) ? entry.path : null;
};

const done = new Set(); // covers and episodes made since the start
const quiet = async () => { while (cpuworkLib().viewer.busy() || imgvariant._internals.queue.length) await sleep(BUSY_MS); };
const pass = async ({ breath = BREATH_MS } = {}) => {
  let made = 0;
  for (const item of scanner.allItems()) {
    if (!item.cover || done.has(item.cover)) continue;
    await quiet();
    const file = await fileOf(item);
    if (!file) continue;
    let all = true;
    for (const w of WIDTHS) {
      const opts = { ahead: true, maxWaitMs: 60 * 1000 };
      if (!(await imgvariant.variant(file, w, opts).catch(() => null)) || opts.shed) all = false;
    }
    if (all) { done.add(item.cover); made++; }
    await sleep(breath);
  }
  return made;
};

// Episodes without a picture in the catalogue, the shows that came last first; so many a pass.
const FRAMES = 300;
const frames = async ({ breath = BREATH_MS } = {}) => {
  let made = 0;
  for (const show of [...scanner.index.shows].sort((a, b) => b.addedAt - a.addedAt)) {
    const eps = show.seasons.flatMap((s) => s.episodes).filter((e) => e.duration > 0 && !done.has(e.id));
    if (!eps.length) continue;
    if ((await stillsLib().room()) <= 0) return made;
    const meta = show.imdbId ? discoverLib().metaOnFile(`series|${show.imdbId}`) : null;
    const pictured = new Set(((meta && meta.seasons) || []).flatMap((s) => s.episodes).filter((e) => e.thumbnail).map((e) => `${e.season}:${e.episode}`));
    for (const ep of eps) {
      if (pictured.has(`${ep.season}:${ep.episode}`)) continue;
      const file = scanner.resolve(ep.id);
      if (!file) continue;
      const second = stillsLib().episodeSecond(ep.duration);
      if (stillsLib().hasFrame(file.path, second)) { done.add(ep.id); await new Promise(setImmediate); continue; }
      await quiet();
      const cut = await stillsLib().getFrame(file.path, second).catch(() => null);
      if (cut && !stillsLib().isSoon(cut)) done.add(ep.id);
      if (cut && ++made >= FRAMES) return made;
      await sleep(breath);
    }
  }
  return made;
};

let timer = null;
let running = false;
let more = false; // (something landed while it ran: it may have been waiting for a film to end for hours)
const soon = () => {
  if (running) more = true;
  if (timer || running) return;
  timer = setTimeout(async () => {
    timer = null;
    running = true;
    try { await pass(); await frames(); } catch (e) { console.warn(`[art] pictures ahead of time: ${(e && e.message) || e}`); } finally { running = false; }
    if (more) { more = false; soon(); }
  }, START_MS);
  timer.unref();
};
scanner.events.on("scanned", (info) => { if (!info || info.changed !== false) soon(); });

module.exports = { pass, frames, _internals: { fileOf, done, WIDTHS } };
