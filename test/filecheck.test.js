// Damaged films, found before somebody presses Play: what counts as a broken part and where in
// the film it is (media/brokenparts.js), when files are read and what is said of them
// (media/filecheck.js), on a clock of its own and with a stand-in for the reading process, and
// once with the real one.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { lookThrough, strideOf } = require("../src/media/brokenparts");
const filecheck = require("../src/media/filecheck");
const { decide } = require("../src/lib/adminsummary");

const KB = 1024;
const MB = 1024 * KB;
const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

// ---------- films made of noise ----------
const el = (id, ...body) => { const b = Buffer.concat(body); const n = Buffer.alloc(8); n.writeUIntBE(b.length, 2, 6); n[0] = 1; return Buffer.concat([Buffer.from(id, "hex"), n, b]); };
const num = (v, l = 4) => { const b = Buffer.alloc(l); b.writeUIntBE(v, 0, l); return b; };
const noise = (n) => { const b = crypto.randomBytes(n); for (let i = 0; i < n; i += 512) b[i] = 7; return b; };
const CLUSTER = 512 * KB;
// An MKV of `n` clusters of ten seconds each, 512 KB apiece, an empty megabyte (Void) in front of
// them and its index in the head. `at(k)`: where cluster k begins.
const mkv = (n) => {
  const clusters = Array.from({ length: n }, () => el("1f43b675", noise(CLUSTER - 12)));
  const seconds = Buffer.alloc(8);
  seconds.writeDoubleBE(n * 10000);
  const info = el("1549a966", el("4489", seconds));
  const tracks = el("1654ae6b", el("ae", el("d7", num(1, 1)), el("83", num(1, 1))));
  const room = el("ec", Buffer.alloc(MB));
  const cues = (first) => el("1c53bb6b", ...clusters.map((_, k) => el("bb", el("b3", num(k * 10000)), el("b7", el("f7", num(1, 1)), el("f1", num(first + k * CLUSTER))))));
  const seek = (at) => el("114d9b74", el("4dbb", el("53ab", Buffer.from("1c53bb6b", "hex")), el("53ac", num(at))));
  const cuesAt = seek(0).length + info.length + tracks.length;
  const first = cuesAt + cues(0).length + room.length;
  const ebml = el("1a45dfa3", Buffer.alloc(4));
  const film = Buffer.concat([ebml, el("18538067", seek(cuesAt), info, tracks, cues(first), room, ...clusters)]);
  return { film, at: (k) => ebml.length + 12 + first + k * CLUSTER };
};
const reading = (film, bad = () => false) => async (at, length) => {
  if (bad(at)) throw Object.assign(new Error("EIO: i/o error, read"), { code: "EIO" });
  return film.subarray(at, at + length);
};

test("a film's missing pieces are found to the byte and named by their time; its own empty places are not", async () => {
  const { film, at } = mkv(40); // 400 s
  assert.deepEqual(await lookThrough(reading(film), film.length), { runs: [], short: 0, places: [], lost: 0, starts: true });
  film.fill(0, at(12), at(13)); // one whole piece, at two minutes
  film.fill(0, at(30) + 256 * KB, at(32)); // and one that begins in the middle of a cluster
  let reads = 0;
  const count = (read) => (a, n) => { reads += n; return read(a, n); };
  const r = await lookThrough(count(reading(film)), film.length);
  assert.deepEqual(r.runs.map(([a, b]) => [Math.abs(a - at(12)) < 4, b]), [[true, at(13)], [false, at(32)]]);
  assert.deepEqual(r.places.map((p) => p.map(Math.round)), [[120, 130], [305, 320]], "from where the picture freezes to the next keyframe");
  assert.ok(reads < film.length / 3, `${reads} of ${film.length} bytes read`);
  // stopped half way and gone on with: the same answer
  let half = null;
  await lookThrough(reading(film), film.length, { onAt: (a, found) => { if (!half && a > at(20)) half = { from: a, found: found.map((x) => [...x]) }; } });
  assert.deepEqual((await lookThrough(reading(film), film.length, half)).runs, r.runs);
  assert.ok([[3e8, 256 * KB], [4e9, 1e6], [6e10, 2 * MB]].every(([size, about]) => Math.abs(strideOf(size) - about) < 8 * KB));
});

test("a film that ends before it says it does, one whose beginning is missing, and a place the disk cannot read", async () => {
  const { film, at } = mkv(40);
  const cut = film.subarray(0, at(30));
  const short = await lookThrough(reading(cut), cut.length);
  assert.equal(short.short, 10 * CLUSTER);
  assert.equal(short.lost, 100);
  const torn = Buffer.from(film);
  torn.fill(0, 0, MB);
  assert.equal((await lookThrough(reading(torn), torn.length, { duration: 400 })).starts, false);
  // one spot of the disk: a broken part. From some place on everything: a drive that has gone.
  const spot = await lookThrough(reading(film, (a) => a >= at(20) && a < at(21)), film.length);
  assert.equal(spot.places.length, 1);
  assert.ok(spot.places[0][0] > 185 && spot.places[0][1] <= 220, JSON.stringify(spot.places));
  await assert.rejects(lookThrough(reading(film, (a) => a >= at(20)), film.length));
});

test("an MP4: its free boxes are no damage, a hole is, and one cut off in its pictures ends early", async () => {
  const box = (type, body) => { const h = Buffer.alloc(8); h.writeUInt32BE(body.length + 8); h.write(type, 4, "latin1"); return Buffer.concat([h, body]); };
  const parts = [box("ftyp", Buffer.from("isom0000")), box("moov", noise(20000)), box("free", Buffer.alloc(2 * MB)), box("mdat", noise(8 * MB))];
  const film = Buffer.concat(parts);
  const whole = await lookThrough(reading(film), film.length, { duration: 100 });
  assert.deepEqual([whole.runs, whole.short], [[], 0]);
  const mdat = film.length - 8 * MB;
  film.fill(0, mdat + 4 * MB, mdat + 5 * MB);
  assert.deepEqual((await lookThrough(reading(film), film.length, { duration: 100 })).runs.map(([a, b]) => Math.round((b - a) / KB)), [1024]);
  const cut = film.subarray(0, mdat + 3 * MB);
  assert.equal((await lookThrough(reading(cut), cut.length)).short, 5 * MB);
});

// ---------- when, and what is said ----------
const NIGHT = new Date(2026, 11, 24, 2, 0).getTime();
const D = filecheck._internals.deps;
const real = { ...D };
const house = (t) => {
  const h = { now: NIGHT, watching: false, making: false, scanned: 1, files: [], asked: [], ended: 0, told: [], answer: null };
  const items = { a: { id: "a", title: "Inception" }, b: { id: "b", title: "Heat" }, e: { id: "e", showId: "s", showTitle: "Dark", season: 1, episode: 2 } };
  Object.assign(D, {
    now: () => h.now, busy: () => h.watching, working: () => h.making, night: (now) => new Date(now).getHours() >= 2 && new Date(now).getHours() < 7, quietMs: () => 10 * MIN,
    scanned: () => h.scanned, files: () => h.files.map((f) => ({ ...f })), away: () => false, inReach: () => true, item: (id) => items[id],
    reader: (on) => { h.answer = on; return { ask: (m) => h.asked.push(m), end: () => { h.ended++; } }; }, tell: (m) => h.told.push(m),
  });
  filecheck._internals.use({ data: { fine: {}, broken: {}, said: {} }, save() {} });
  h.file = (id, days, size = 1000) => ({ id, file: `/films/${id}.mkv`, size, mtimeMs: h.now - days * DAY, born: h.now - days * DAY });
  h.look = (ms = 0) => { h.now += ms; filecheck._internals.look(); };
  h.read = () => h.asked.map((m) => path.basename(m.file, ".mkv")).join("");
  t.after(() => { filecheck._internals.use(null); Object.assign(D, real); });
  return h;
};
const FINE = { result: { runs: [], short: 0, places: [], lost: 0, starts: true } };
const BROKEN = { result: { runs: [[1, 2], [3, 4]], short: 0, places: [[720, 740.5], [6000, 6013.2]], lost: 0, starts: true } };

test("each file once, at night, when nobody has watched for ten minutes; somebody watching stops it at once, and it goes on from there", (t) => {
  const h = house(t);
  h.files = [h.file("a", 100), h.file("b", 90)];
  h.watching = true;
  h.look();
  h.watching = false;
  h.look(9 * MIN);
  assert.equal(h.read(), "", "not ten minutes yet");
  h.look(MIN);
  assert.equal(h.read(), "b", "the newest first, and one at a time");
  h.answer({ at: 500, found: [[1, 2]] });
  h.watching = true;
  filecheck._internals.watch();
  assert.equal(h.ended, 1, "the reading process is ended");
  h.watching = false;
  h.look(11 * MIN);
  assert.deepEqual([h.asked[1].from, h.asked[1].found], [500, [[1, 2]]]);
  h.answer(FINE);
  assert.equal(h.read(), "bba");
  // the night makes a version of a film meanwhile: never two readers on one disk
  h.making = true;
  filecheck._internals.watch();
  h.look();
  assert.deepEqual([h.ended, h.read()], [2, "bba"]);
  h.making = false;
  h.look();
  assert.equal(h.read(), "bbaa", "without another ten minutes");
  h.answer(FINE);
  h.look(DAY);
  assert.equal(h.read(), "bbaa", "nothing is read twice");
  h.scanned++;
  h.files = [h.file("a", 100), h.file("b", 90, 2000)];
  h.look();
  assert.equal(h.read(), "bbaab", "only when it changed");
  // the quiet hours are over: what is not new waits for the next night
  h.now += 6 * HOUR;
  filecheck._internals.watch();
  h.look(HOUR);
  assert.equal(h.read(), "bbaab");
});

test("a damaged film is said once, after the quiet hours, with its places; the admin sees it until the file is another", (t) => {
  const h = house(t);
  h.files = [h.file("a", 100)];
  h.look();
  h.answer(BROKEN);
  h.look(HOUR);
  assert.deepEqual(h.told, [], "nobody is woken");
  h.look(5 * HOUR);
  const where = "The picture freezes at 12 min and 1 h 40 min, 34 s in all.";
  assert.deepEqual(h.told, [`Inception has broken parts. ${where} A fresh copy helps.`]);
  h.look(DAY);
  h.look(DAY);
  assert.equal(h.told.length, 1);
  assert.equal(filecheck.whereIn("a"), where);
  const c = filecheck.check();
  assert.equal(c.status, "warn");
  const [m] = decide({ healer: [{ id: "films", name: "Damaged movies", ...c }] }).minor;
  assert.deepEqual([m.title, m.why], ["Inception has broken parts", `${where} A fresh copy helps.`]);
  // moved to another drive: read again, not said again. Then a fresh copy: nothing is left of it.
  h.scanned++;
  h.files = [{ ...h.files[0], id: "b" }];
  h.files[0].file = "/films/a.mkv";
  h.look(20 * HOUR);
  h.answer(BROKEN);
  h.look(10 * HOUR);
  assert.equal(h.told.length, 1);
  h.scanned++;
  h.files = [h.file("b", 1, 3000)];
  h.look(0);
  h.answer(FINE);
  assert.equal(filecheck.check().status, "ok");
  assert.equal(filecheck.whereIn("a"), null);
});

test("what has just come is read by day too, not while it is still being copied, and believed only an hour later", (t) => {
  const h = house(t);
  h.now += 12 * HOUR;
  h.files = [h.file("e", 0), h.file("a", 100)];
  h.look(5 * MIN);
  assert.equal(h.read(), "", "it may still be on its way");
  h.look(6 * MIN);
  h.answer(BROKEN);
  assert.equal(filecheck.check().status, "ok");
  h.look(30 * MIN);
  assert.equal(h.read(), "e");
  h.look(31 * MIN);
  h.answer(BROKEN);
  h.look();
  assert.match(h.told[0], /^Dark S1 E2 has broken parts\./);
  assert.equal(h.read(), "ee", "the old film waits for the night");
});

test("the real reading process: it finds a hole in a file, and is gone within a second when somebody starts to watch", { timeout: 60000 }, async (t) => {
  const h = house(t);
  D.reader = real.reader;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-filecheck-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 50 }));
  const { film, at } = mkv(40);
  film.fill(0, at(12), at(13));
  const file = path.join(dir, "a.mkv");
  fs.writeFileSync(file, film);
  const st = fs.statSync(file);
  h.now = st.mtimeMs + 30 * DAY;
  h.files = [{ id: "a", file, size: st.size, mtimeMs: st.mtimeMs, born: st.mtimeMs }];
  D.night = () => true;
  h.look();
  for (let i = 0; i < 400 && !filecheck.whereIn("a"); i++) await new Promise((r) => setTimeout(r, 50));
  assert.equal(filecheck.whereIn("a"), "The picture freezes at 2 min, for 10 s.");
  // a film that takes longer: half a gigabyte of nothing
  const long = path.join(dir, "b.mkv");
  fs.writeFileSync(long, noise(MB));
  fs.truncateSync(long, 512 * MB);
  const l = fs.statSync(long);
  h.scanned++;
  h.files = [{ id: "b", file: long, size: l.size, mtimeMs: l.mtimeMs, born: l.mtimeMs }];
  const readers = () => require("../src/lib/children").list().filter((c) => c.name === "file-check").length;
  const gone = async () => { const t0 = Date.now(); while (readers() && Date.now() - t0 < 5000) await new Promise((r) => setTimeout(r, 20)); return Date.now() - t0; };
  await gone(); // (the one of the first film)
  h.look();
  assert.equal(readers(), 1);
  h.watching = true;
  const ms = await gone();
  assert.ok(ms < 1000, `${ms} ms`);
});
