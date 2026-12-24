// The finer cuts of a film (jit.cutOf): its pieces are short, so the first one is there soon,
// at a start and after a jump. A piece must still start
// with a whole picture at the time its playlist says, and hold every frame once, whoever
// makes it and from wherever; a film that cannot keep that gets the ordinary cut.
//   node -r ./test/support/setup.js --test test/jit-cut.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const jit = require("../src/media/jit");
const ladder = require("../src/media/ladder");
const { parseMkvIndex } = require("../src/media/mkvindex");
const scanner = require("../src/media/scanner");
const config = require("../src/config");
const media = require("./support/media");
const J = jit._internals;

const entryOf = (cues, durationSec, key = "x") => ({ key, cues, durationSec, table: J.buildTable({ cues: cues.map((t) => ({ t })), durationSec }) });
const whole = (t, durationSec) => t.every((s, k) => Math.abs((k + 1 < t.length ? t[k + 1].start : durationSec) - (s.start + s.dur)) < 1e-9);

test("which playlist gets which cut", () => {
  const e = entryOf([0, 3, 7, 12], 15);
  assert.equal(jit.cutFor(e), "k");
  assert.equal(jit.cutFor(e, { encoded: true }), "g", "a film being converted");
  assert.equal(jit.cutFor({ ...e, cues: undefined }), null, "no keyframes known: nothing to cut at");
  assert.equal(jit.cutFor({ ...e, durationSec: 4 * 3600 }, { encoded: true }), null, "longer than a command line holds");
  assert.equal(jit.cutOf(e, null), e);
  assert.equal(jit.cutOf(e, "k"), jit.cutOf(e, "k"), "made once");
});

test("a cut covers the whole film, and its last piece has a picture in it", () => {
  const e = entryOf([0.083, 1, 2.5, 4.4, 9, 14, 14.2], 19.7);
  const k = jit.cutOf(e, "k").table;
  assert.deepEqual(k.map((s) => s.start), [0.083, 2.5, 9, 14]);
  const g = jit.cutOf(e, "g").table;
  assert.deepEqual(g.map((s) => s.start), [0.083, 2, 4, 6, 8, 10, 12, 14], "nothing after the last keyframe: the sound may be longer than the picture");
  assert.ok(whole(k, 19.7) && whole(g, 19.7));
});

test("a resume of a 4K film begins a few seconds early, where little has to be decoded first, and the player goes there", async () => {
  const g = jit.cutOf(entryOf([0, 10, 20, 31.5, 60], 90), "g");
  assert.equal(jit.easyStart(g, 18), 12, "the first piece a second after the keyframe at 10: that is where a producer reaches back to");
  assert.equal(jit.easyStart(g, 12.4), null, "nothing to gain");
  assert.equal(jit.easyStart(g, 39), 34);
  assert.equal(jit.easyStart(g, 58), null, "never more than eight seconds");
  assert.equal(jit.easyStart(g, 0), null);
  const { easyStart } = await import("../public/js/playstart.js");
  const text = "#EXTM3U\n#EXT-X-AURORA-START:12.000\n#EXT-X-VERSION:3\n";
  assert.equal(easyStart(text, 18), 12);
  assert.equal(easyStart(text, 0), 0, "from the top, though the list was asked for a resume");
  assert.equal(easyStart(text, 600), 600, "another spot by now");
  assert.equal(easyStart("#EXTM3U\n", 18), 18);
});

test("a film that broke a finer cut gets the ordinary one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  try {
    const e = entryOf([0, 3, 7, 12], 15, "cutfix");
    J.decline(jit.jobFor(path.join(dir, "a"), jit.cutOf(e, "k")).key, "test");
    assert.equal(jit.cutFor(e), null);
    assert.equal(jit.cutFor(e, { encoded: true }), "g", "the other one is not to blame");
    assert.equal(jit.declinedReason("cutfix"), null, "nor is the file");
  } finally {
    J.dropJob(path.join(dir, "a"));
    J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// 23.976 pictures a second: the grid's two seconds never fall on a frame
const ntsc = () => media.film("ntsc.mkv", ["-f", "lavfi", "-i", "testsrc2=duration=31:size=160x90:rate=24000/1001", "-f", "lavfi", "-i", "sine=frequency=440:duration=33.4:sample_rate=48000",
  "-map", "0:v", "-map", "1:a", "-c:v", "libx264", "-preset", "ultrafast", "-bf", "2", "-g", "9999", "-force_key_frames", "0,1.2,3.3,9.1,9.8,14.6,22.4,29.9", "-pix_fmt", "yuv420p", "-c:a", "ac3"]);
for (const [name, film] of [["irregular", () => media.irregular()], ["ntsc", ntsc]]) for (const cut of ["k", "g"]) for (const fmt of cut === "k" ? ["fmp4"] : [null, "fmp4"]) {
  test(`real ffmpeg, ${name}, cut ${cut}, ${fmt || "mpegts"}: every piece starts where the playlist says and holds its own frames`, { skip: media.skip }, async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
    J.setDeclinedFile(path.join(dir, "declined.json"));
    J.setOutsideEncodes(() => 0);
    const dirs = [];
    try {
      const file = film();
      const buf = fs.readFileSync(file);
      const key = `cut-${name}-${cut}-${fmt}-${Date.now()}`;
      const entry = jit.cutOf(await jit.tableFor(key, media.rangeOf(buf), buf.length), cut);
      const T = entry.table;
      let input = { url: file, extra: [], fmt, vtagHvc1: false, audio: 0 };
      if (cut === "g") input = await ladder.encInput(input, { key, name: "h264", fmt, audio: 0, jit });
      const make = async (tag, ks) => {
        const d = path.join(dir, tag);
        dirs.push(d);
        const job = jit.jobFor(d, entry, { enc: cut === "g" });
        for (const k of ks) assert.ok(await jit.ensureSegment(d, job, input, k), `${tag}: piece ${k} (${job.broken || "ok"})`);
        return d;
      };
      const frames = async (d, k) => (await media.packets(jit.segPath(d, k, fmt))).filter((p) => p.type === "video").map((p) => ({ t: p.pts - J.TS_OFFSET_SEC, key: p.key }));
      const all = T.map((_, k) => k);
      const top = await make("top", all);
      const film1 = (await media.packets(file)).filter((p) => p.type === "video").map((p) => p.pts).sort((a, b) => a - b);
      const got = [];
      for (const k of all) {
        const f = await frames(top, k);
        assert.ok(f.length && f[0].key, `piece ${k} opens with a whole picture`);
        const late = f[0].t - T[k].start;
        assert.ok(late > -0.002 && late < (cut === "g" ? 0.043 : 0.002), `piece ${k} starts at ${f[0].t}, its playlist says ${T[k].start}`);
        got.push(...f.map((x) => x.t));
      }
      assert.equal(got.length, film1.length, "every frame once");
      got.sort((a, b) => a - b).forEach((t, i) => assert.ok(Math.abs(t - film1[i]) <= 0.002, `frame ${i}`));
      // begun in the middle, and at the last piece
      const mid = Math.floor(T.length / 2);
      for (const [d, k] of [[await make("mid", [mid, mid + 1]), mid], [await make("last", [T.length - 1]), T.length - 1]]) {
        const [a, b] = await Promise.all([d, top].map(async (x) => (await frames(x, k)).map((f) => f.t).sort((m, n) => m - n)));
        assert.ok(a.length === b.length && a.every((t, i) => Math.abs(t - b[i]) <= 0.002), `piece ${k} differs when its producer began there`);
      }
      assert.ok(!jit.cutDeclined(key, cut));
    } finally {
      for (const d of dirs) J.dropJob(d);
      await media.remove(dir);
      J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
    }
  });
}

// ---------- a film damaged where only the finer cut looks ----------
// Its keyframes at 7.5, 15... s are whole (the ordinary cut), seven of those between are not,
// nor is the last one of the film.
const damaged = (dir, cues = [4, 7, 10, 13, 16, 19, 23]) => {
  const from = media.film("quarters.mkv", [...media.picture(60, "640x360"), ...media.tone(60), "-map", "0:v", "-map", "1:a", ...media.x264(60), ...media.AC3]);
  const buf = Buffer.from(fs.readFileSync(from));
  return parseMkvIndex(media.rangeOf(buf), buf.length).then((ix) => {
    for (const n of cues) buf.fill(0x55, ix.cues[n].offset, ix.cues[n].offset + 1500);
    const file = path.join(dir, "damaged.mkv");
    fs.writeFileSync(file, buf);
    return file;
  });
};
test("a film damaged between the ordinary cut's keyframes: who is in it plays to the end, a lighter rung alone is refused, and the next list has the ordinary cut", { skip: media.skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
  const was = { resolve: scanner.resolve, cache: config.CACHE_DIR };
  J.setDeclinedFile(path.join(dir, "declined.json"));
  J.setOutsideEncodes(() => 0);
  config.CACHE_DIR = path.join(dir, "cache");
  let server;
  try {
    const file = await damaged(dir);
    scanner.resolve = (id) => (id === "film" ? { kind: "video", path: file } : null);
    const app = require("express")();
    app.use(require("../src/routes/stream"));
    server = require("http").createServer(app);
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const at = `http://127.0.0.1:${server.address().port}/stream/transcode/film/jit/`;
    const list = async (q) => (await (await fetch(at + q)).text()).split("\n").filter((l) => /^seg/.test(l));
    const ask = async (seg) => { const r = await fetch(at + seg); await r.arrayBuffer(); return r.status; };
    const master = async () => (await fetch(`${at}master.m3u8`)).text();
    assert.match(await master(), /index\.m3u8\?v=copy[^\n]*cut=k/);
    const copy = await list("index.m3u8?v=copy&cut=k");
    const rung = await list("index.m3u8?v=h264&cut=k");
    assert.equal(copy.length, 24);
    // the lighter picture meets the first damaged place: it is refused (404: "leave this one"), the film is not
    assert.equal(await ask(rung[0]), 200);
    assert.equal(await ask(rung[3]), 404);
    assert.equal(await ask(rung[0]), 200, "what is made is still given");
    assert.doesNotMatch(await master(), /cut=[kg]/, "a new start has the cut they can all be had in");
    // the film itself, to its end
    for (const [k, seg] of copy.entries()) assert.equal(await ask(seg), 200, `piece ${k} of the film`);
    assert.match(copy[0], /cut=k/);
    assert.doesNotMatch((await list("index.m3u8"))[0], /cut=[kg]/, "nor has the next one of the film alone the finer cut");
    // and there the lighter picture is whole
    const whole = await list("index.m3u8?v=h264");
    assert.equal(whole.length, 8);
    for (const seg of whole) assert.equal(await ask(seg), 200);
  } finally {
    for (const d of [...J.jobs.keys()]) J.dropJob(d);
    if (server) { server.closeAllConnections(); await new Promise((r) => server.close(r)); }
    scanner.resolve = was.resolve;
    config.CACHE_DIR = was.cache;
    await media.remove(dir);
    J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
  }
});

// Every try of an encode is an encoder's start, and none of them can get it over the damage: its
// viewer waits for the 404 that sends them back to the film itself.
test("a film damaged for a minute, watched in a lighter picture: refused after four encoder starts at the most", { skip: media.skip }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  J.setOutsideEncodes(() => 0);
  const d = path.join(dir, "job");
  try {
    const file = await damaged(dir, [6, 9, 12, 15, 18]); // (what the ordinary cut begins its pieces 2 to 6 with)
    const buf = fs.readFileSync(file);
    const key = `minute-${Date.now()}`;
    const entry = await jit.tableFor(key, media.rangeOf(buf), buf.length);
    const input = await ladder.encInput({ url: file, extra: [], fmt: null, vtagHvc1: false, audio: 0 }, { key, name: "h264", fmt: null, audio: 0, jit });
    const job = jit.jobFor(d, entry, { enc: true });
    assert.equal(await jit.ensureSegment(d, job, input, 6), null);
    assert.ok(job.broken, "refused in one go");
    assert.ok(job.gen <= 4, `${job.gen} encoders were started`);
    assert.equal(jit.declinedReason(key), null, "the film itself is not to blame");
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
  }
});

test("a piece is slow when it took longer than it plays", () => {
  const table = [{ start: 0, dur: 2 }, { start: 2, dur: 9 }];
  assert.equal(jit.slowPiece(table, 0, 1900), false);
  assert.equal(jit.slowPiece(table, 0, 2100), true);
  assert.equal(jit.slowPiece(table, 1, 3900), false);
  assert.equal(jit.slowPiece(table, 1, 4100), true, "four seconds is a wait whatever the piece");
});

// The same film (a keyframe every 2.5 s, the ordinary cut at every third) with one longer hole in it.
const inDamaged = async (cues, cut, run) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  const d = path.join(dir, "job");
  try {
    const url = await damaged(dir, cues);
    const buf = fs.readFileSync(url);
    const key = `hole-${cut}-${cues.join("-")}`;
    const job = jit.jobFor(d, jit.cutOf(await jit.tableFor(key, media.rangeOf(buf), buf.length), cut));
    await run((k) => jit.ensureSegment(d, job, { url, extra: [], fmt: null, vtagHvc1: false, audio: 0 }, k), job);
    assert.equal(job.broken, null);
    assert.equal(jit.declinedReason(key), null);
  } finally {
    J.dropJob(d);
    await media.remove(dir);
    J.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
  }
};
for (const [cut, k, cues] of [["k", 13, [9, 10, 11, 12, 13]], [null, 4, [9, 12]], [null, 6, [6, 9, 12, 15, 18]]]) {
  test(`a jump into a damaged stretch longer than one piece (cut ${cut}, piece ${k}) is served, and the film is not given up`, { skip: media.skip }, () => inDamaged(cues, cut, async (ask) => {
    assert.ok(await ask(k), "at the first asking");
    assert.ok(await ask(k + 1), "and the film goes on");
  }));
}

test("one damaged place that seven producers meet, one after the other, is one place", { skip: media.skip }, () => inDamaged([21], null, async (ask, job) => {
  for (const k of [6, 5, 4, 3, 2, 1, 0]) { // back, and back again
    assert.ok(await ask(k), `piece ${k}`);
    while (job.runs.size) await new Promise((r) => setTimeout(r, 20));
  }
}));
