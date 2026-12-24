// Posters made ahead of time (media/artwarm.js): every cover once, in the sizes screens ask for, and
// nothing while a viewer's film is being converted.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert");
const scanner = require("../src/media/scanner");
const imgvariant = require("../src/lib/imgvariant");
const cpuwork = require("../src/media/cpuwork");
const discover = require("../src/media/discover");
const stills = require("../src/media/stills");
const drives = require("../src/lib/drives");
const artwarm = require("../src/media/artwarm");
const hurry = require("./support/clock");

// (its pauses do not keep a process up: something here has to)
const alive = setInterval(() => {}, 1000);
test.after(() => clearInterval(alive));

test("each cover once, in every size; one that could not be made is tried again; a title without one is passed over", async (t) => {
  const { WIDTHS, done } = artwarm._internals;
  const asked = [];
  let broken = "b.jpg";
  t.mock.method(scanner, "allItems", () => [{ cover: "/img/a" }, { cover: "/img/b" }, { cover: null }, { cover: "https://elsewhere/x.jpg" }]);
  t.mock.method(scanner, "resolve", (id) => ({ kind: "image", path: `${id}.jpg` }));
  t.mock.method(imgvariant, "variant", async (file, w) => { asked.push(`${file} ${w}`); return file === broken ? null : `${file}-${w}.webp`; });
  done.clear();
  assert.equal(await artwarm.pass({ breath: 0 }), 1);
  assert.deepEqual(asked, ["a.jpg", "b.jpg"].flatMap((f) => WIDTHS.map((w) => `${f} ${w}`)));
  asked.length = 0;
  broken = null;
  assert.equal(await artwarm.pass({ breath: 0 }), 1);
  assert.deepEqual(asked, WIDTHS.map((w) => `b.jpg ${w}`));
  done.clear();
});

test("an episode without a picture in the catalogue gets its frame, once; the others are left alone", async (t) => {
  const ep = (id, episode, duration = 1500) => ({ id, season: 1, episode, duration });
  const was = scanner.index.shows;
  scanner.index.shows = [{ imdbId: "tt1", addedAt: 1, seasons: [{ episodes: [ep("a", 1), ep("b", 2), ep("c", 3, 0)] }] }, { imdbId: null, addedAt: 2, seasons: [{ episodes: [ep("d", 1)] }] }];
  t.after(() => { scanner.index.shows = was; artwarm._internals.done.clear(); });
  t.mock.method(scanner, "resolve", (id) => ({ kind: "video", path: `${id}.mkv` }));
  t.mock.method(discover, "metaOnFile", () => ({ seasons: [{ episodes: [{ season: 1, episode: 1, thumbnail: "x" }] }] }));
  const cut = t.mock.method(stills, "getFrame", async (file) => `${file}.jpg`);
  assert.equal(await artwarm.frames({ breath: 0 }), 2);
  assert.deepEqual(cut.mock.calls.map((c) => c.arguments), [["d.mkv", 180], ["b.mkv", 180]]);
  assert.equal(await artwarm.frames({ breath: 0 }), 0);
});

test("a poster on a network drive that does not answer is not looked at", async (t) => {
  t.mock.method(scanner, "allItems", () => [{ cover: "/img/a" }, { cover: "/img/b" }]);
  t.mock.method(scanner, "resolve", (id) => ({ kind: "image", path: `/${id === "a" ? "nas" : "disk"}/${id}.jpg` }));
  t.mock.method(drives, "isDown", (p) => p.startsWith("/nas"));
  const looked = t.mock.method(imgvariant, "variant", async () => "x.webp");
  t.after(() => artwarm._internals.done.clear());
  assert.equal(await artwarm.pass({ breath: 0 }), 1);
  assert.deepEqual([...new Set(looked.mock.calls.map((c) => c.arguments[0]))], ["/disk/b.jpg"]);
});

test("after a restart: the episodes whose frame is there already do not use up what a pass may cut", async (t) => {
  const was = scanner.index.shows;
  scanner.index.shows = [{ imdbId: null, addedAt: 1, seasons: [{ episodes: Array.from({ length: 700 }, (_, i) => ({ id: `e${i}`, season: 1, episode: i + 1, duration: 1500 })) }] }];
  t.after(() => { scanner.index.shows = was; artwarm._internals.done.clear(); });
  t.mock.method(scanner, "resolve", (id) => ({ kind: "video", path: `${id}.mkv` }));
  const has = (file) => Number(file.slice(1, -4)) < 600;
  t.mock.method(stills, "hasFrame", has);
  const cut = [];
  t.mock.method(stills, "getFrame", async (file) => { if (!has(file)) cut.push(file); return `${file}.jpg`; });
  assert.equal(await artwarm.frames({ breath: 0 }), 100);
  assert.equal(cut.length, 100);
});

test("what lands while a pass waits for somebody's film to end gets its posters too", async (t) => {
  hurry(t, 5000);
  const turns = async (n) => { for (let i = 0; i < n; i++) await new Promise(setImmediate); };
  const items = [{ cover: "/img/a" }];
  t.mock.method(scanner, "allItems", () => [...items]);
  t.mock.method(scanner, "resolve", (id) => ({ kind: "image", path: `${id}.jpg` }));
  const made = new Set();
  t.mock.method(imgvariant, "variant", async (file) => { made.add(file); return "x"; });
  let watching = true;
  t.mock.method(cpuwork.viewer, "busy", () => watching);
  t.after(() => artwarm._internals.done.clear());
  scanner.events.emit("scanned", { changed: true });
  await turns(60);
  items.push({ cover: "/img/b" });
  scanner.events.emit("scanned", { changed: true });
  watching = false;
  await turns(200);
  assert.deepEqual([...made], ["a.jpg", "b.jpg"]);
});

test("it waits while somebody's film is being converted", async (t) => {
  t.mock.method(scanner, "allItems", () => [{ cover: "/img/a" }]);
  t.mock.method(scanner, "resolve", (id) => ({ kind: "image", path: `${id}.jpg` }));
  const asked = t.mock.method(imgvariant, "variant", async () => "x");
  t.mock.method(cpuwork.viewer, "busy", () => true);
  artwarm.pass({ breath: 0 });
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(asked.mock.callCount(), 0);
});
