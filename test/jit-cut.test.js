// The finer cuts of a film (jit.cutOf): the pieces an Apple player and a film that is being
// converted are given are short, so the first one is there soon. A piece must still start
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
const media = require("./support/media");
const J = jit._internals;

const entryOf = (cues, durationSec, key = "x") => ({ key, cues, durationSec, table: J.buildTable({ cues: cues.map((t) => ({ t })), durationSec }) });
const whole = (t, durationSec) => t.every((s, k) => Math.abs((k + 1 < t.length ? t[k + 1].start : durationSec) - (s.start + s.dur)) < 1e-9);

test("which playlist gets which cut", () => {
  const e = entryOf([0, 3, 7, 12], 15);
  assert.equal(jit.cutFor(e, { fmt: "fmp4" }), "k", "a copy for Apple's player");
  assert.equal(jit.cutFor(e, { fmt: "fmp4", encoded: true }), "g");
  assert.equal(jit.cutFor(e, { encoded: true }), "g", "a film being converted, for any player");
  assert.equal(jit.cutFor(e, {}), null, "hls.js plays a copy's segment while it arrives");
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

test("a film that broke a finer cut gets the ordinary one", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-cut-"));
  J.setDeclinedFile(path.join(dir, "declined.json"));
  try {
    const e = entryOf([0, 3, 7, 12], 15, "cutfix");
    J.decline(jit.jobFor(path.join(dir, "a"), jit.cutOf(e, "k")).key, "test");
    assert.equal(jit.cutFor(e, { fmt: "fmp4" }), null);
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
