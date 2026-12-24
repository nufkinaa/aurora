// The hourly clean-up of the files prepared overnight (media/overnight.js): what it throws away,
// and what it must not. Nothing here touches the disk or runs ffmpeg.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const overnight = require("../src/media/overnight");
const prepared = require("../src/media/prepared");
const profiles = require("../src/profiles");
const identity = require("../src/media/identity");
const libroots = require("../src/lib/libroots");
const scanner = require("../src/media/scanner");
const settings = require("../src/lib/settings");
const { deps, run, reset } = overnight._internals;

const HOUR = 3600e3;
const DAY = 24 * HOUR;
const NOW = new Date(2026, 11, 23, 15).getTime();
let files, sources, away, removed, ticks, hourly;
const rec = (id, over = {}) => ({ key: `${id}|copy`, id, srcMtime: 1, madeAt: NOW - HOUR, persons: [], ...over });

test.beforeEach((t) => {
  files = []; sources = { film: 1, ep: 1 }; away = []; removed = []; ticks = [];
  const kept = [];
  const put = (o, n, f) => { kept.push([o, n, o[n]]); o[n] = f; };
  put(prepared, "list", () => files);
  put(prepared, "sourceOf", (id) => (sources[id] ? { path: `/lib/${id}`, mtime: sources[id], size: 1 } : null));
  put(prepared, "remove", (key, why) => { removed.push([key, why]); return 1; });
  put(prepared, "reconcile", () => {});
  put(libroots, "missing", () => away);
  put(deps, "now", () => NOW);
  put(deps, "setInterval", (fn, ms) => { ticks.push(fn); hourly = fn; return ms; }); // (the night's own look is the first one, the clean-up's the last)
  put(deps, "clearInterval", () => {});
  put(settings.data, "overnight", undefined);
  reset();
  overnight.start();
  t.after(() => { overnight.stop(); for (const [o, n, was] of kept.reverse()) o[n] = was; });
});

test("the drive the library is on is unplugged: what was prepared for its titles stays", () => {
  files = [rec("film")];
  sources = {};
  away = [{ kind: "movies", dir: "E:/movies" }];
  hourly();
  assert.deepEqual(removed, []);
  away = []; // the drive is there and the film is not
  hourly();
  assert.deepEqual(removed, [["film|copy", "the title is no longer in the library"]]);
});

test("the server starts at night and has yet to read the folders (other library folders in the settings, an update): nothing prepared is thrown away", async () => {
  const was = { at: scanner.index.scannedAt, gather: deps.gather, busy: deps.busy, now: deps.now };
  const settle = async () => { for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r)); };
  Object.assign(deps, { gather: async () => ({ wants: [], considered: [], notes: [] }), busy: () => ({ busy: false, why: null }), now: () => new Date(2026, 11, 24, 3).getTime() });
  try {
    files = [rec("film")];
    sources = {}; // (no title is known yet)
    scanner.index.scannedAt = null;
    ticks[0]();
    await settle();
    assert.deepEqual(removed, []);
    sources = { film: 1 };
    scanner.index.scannedAt = 1;
    ticks[0]();
    await settle();
    assert.ok(run.lastPlan, "then the night begins");
    assert.deepEqual(removed, []);
  } finally { scanner.index.scannedAt = was.at; delete was.at; Object.assign(deps, was); }
});

test("the server started again today: what last night's plan still wanted is not thrown away before the next plan", () => {
  files = [rec("ep", { madeAt: NOW - 9 * DAY })];
  hourly();
  assert.deepEqual(removed, []);
  // a plan was made, and it does not want it
  run.lastPlan = { keep: [], make: [] };
  hourly();
  assert.deepEqual(removed, [["ep|copy", "not needed for 7 days"]]);
  // turned off: no plan will ever be made
  removed = []; run.lastPlan = null; settings.data.overnight = { on: false };
  hourly();
  assert.deepEqual(removed, [["ep|copy", "not needed for 7 days"]]);
});

test("turned off by the admin while the server runs: what the last plan had wanted goes like the rest, not only after the next start", () => {
  files = [rec("ep", { madeAt: NOW - 9 * DAY }), rec("film")];
  run.lastPlan = { keep: ["ep|copy"], make: [{ key: "film|copy" }] };
  hourly();
  assert.deepEqual(removed, [], "on: tonight's plan may want it again");
  settings.data.overnight = { on: false };
  hourly();
  assert.deepEqual(removed, [["ep|copy", "not needed for 7 days"]]);
});

test("watched by everyone it was made for: the file's own row or the title's, whichever is newer, and one row read, not a whole history", (t) => {
  const kept = ["list", "getProgress", "getTitleRow", "getProgressView"].map((n) => [n, profiles[n]]);
  const stamped = identity.ensureStamped;
  t.after(() => { for (const [n, f] of kept) profiles[n] = f; identity.ensureStamped = stamped; });
  const end = (updatedAt) => ({ position: 2700, duration: 2700, finished: true, updatedAt });
  const middle = (updatedAt) => ({ position: 900, duration: 2700, updatedAt });
  let own = {}, titles = {};
  profiles.list = () => [{ id: "p1", name: "Pat" }, { id: "p2", name: "Sam" }];
  profiles.getProgress = (pid) => own[pid] || {};
  profiles.getTitleRow = (pid, key) => (key === "tt1:1:3" && titles[pid]) || null;
  profiles.getProgressView = () => { throw new Error("the whole history is built for one row"); };
  identity.ensureStamped = () => new Map([["ep", "tt1:1:3"]]);
  const goes = () => { removed = []; hourly(); return removed.length === 1; };
  files = [rec("ep", { persons: ["p1"] })];
  assert.equal(goes(), false, "not watched");
  own = { p1: { ep: end(2) } };
  assert.equal(goes(), true);
  own = {}; titles = { p1: end(2) };
  assert.equal(goes(), true, "watched from another copy of it");
  own = { p1: { ep: end(1) } }; titles = { p1: middle(2) };
  assert.equal(goes(), false, "begun again since, elsewhere");
  own = { p1: { ep: middle(1) } }; titles = { p1: end(2) };
  assert.equal(goes(), true);
  titles.p2 = middle(1);
  assert.equal(goes(), false, "somebody else is in the middle of it");
});
