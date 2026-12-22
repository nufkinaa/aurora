// The sound a stream carries (src/media/sound.js, streaming round 3 —
// elia: "we should never sacrifice sound quality"): the film's own channels
// for a device that asks (&snd=mc), 192k per pair, never under 192k; and the
// rate every BANDWIDTH counts. With ffmpeg on the machine, the copy of a 5.1
// film really comes out 5.1 at that rate, and stereo where nothing asked.
//   node --test test/sound.test.js
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");

const sound = require("../src/media/sound");
const ladder = require("../src/media/ladder");
const remux = require("../src/media/remux");
const jit = require("../src/media/jit");
const L = ladder._internals;
const J = jit._internals;

test("plan: a soundbar that takes Dolby Digital gets the film's channels as Dolby Digital 640k; a stereo film stays AAC", () => {
  const p = sound.plan({ channels: 8, layout: "7.1", want: sound.wantFromQuery("dd") });
  assert.deepEqual([p.ch, p.kbps, p.tag, p.codec], [6, 640, "-sd6", "ac3"]);
  assert.deepEqual(sound.args(p), ["-c:a", "ac3", "-ac", "6", "-ar", "48000", "-b:a", "640k"]);
  assert.equal(sound.plan({ channels: 2, want: "dd" }).tag, "");
  assert.equal(sound.wantFromQuery("x"), null);
});

test("plan: 5.1 stays 5.1 at 192k per pair of full-range channels; stereo is what it always was", () => {
  assert.deepEqual(sound.plan({ channels: 6, layout: "5.1(side)", want: "mc" }), { ch: 6, kbps: 480, tag: "-s6", why: "the film's own 6 channels, 480k" });
  assert.equal(sound.plan({ channels: 6, want: "mc" }).kbps, 480, "5.1 with no layout stated: five full-range channels + the LFE");
  const seven = sound.plan({ channels: 8, layout: "7.1", want: "mc" });
  assert.deepEqual([seven.ch, seven.kbps, seven.tag], [6, 480, "-s6"], "7.1 → 5.1 (AAC's widely decoded maximum), never below it");
  assert.deepEqual([sound.plan({ channels: 3, layout: "2.1", want: "mc" }).ch, sound.plan({ channels: 3, layout: "2.1", want: "mc" }).kbps], [3, 192]);
  assert.equal(sound.plan({ channels: 4, layout: "quad", want: "mc" }).kbps, 384);
  // stereo: no ask, a two-channel (or mono) film, or a device that outputs two
  for (const p of [sound.plan({ channels: 6 }), sound.plan({ channels: 2, want: "mc" }), sound.plan({ channels: 1, want: "mc" }), sound.plan({ channels: 6, want: "mc", maxChannels: 2 }), sound.plan({})]) {
    assert.deepEqual([p.ch, p.kbps, p.tag], [2, 192, ""]);
  }
  assert.deepEqual(sound.args(sound.plan({ channels: 6, want: "mc" })), ["-c:a", "aac", "-aac_coder", "fast", "-ac", "6", "-b:a", "480k"]);
  assert.deepEqual(sound.args(sound.plan({})), ["-c:a", "aac", "-ac", "2", "-b:a", "192k"], "the stereo arguments every stream always had");
  assert.equal(sound.wantFromQuery("mc"), "mc");
  for (const v of [undefined, "", "1", "6", "MC", "mc "]) assert.equal(sound.wantFromQuery(v), null);
  assert.deepEqual(sound.trackOf({ audioStreams: [{ channels: 2 }, { channels: 6, layout: "5.1" }] }, 1), { channels: 6, layout: "5.1" });
  assert.deepEqual(sound.trackOf(null, 0), { channels: 2, layout: null }, "unprobed: stereo");
});

test("the copy producer: 5.1 for a plan that keeps it, today's stereo for the stereo plan and for none", () => {
  const run = { fmt: null, pdir: "P" };
  const base = { url: "in.mkv", extra: [], fmt: null, vtagHvc1: false };
  const none = J.producerArgs(run, base, 100);
  const stereo = J.producerArgs(run, { ...base, sound: sound.plan({}) }, 100);
  assert.deepEqual(stereo, none, "a library stream with no ask is byte-for-byte the command it always was");
  const mc = J.producerArgs(run, { ...base, sound: sound.plan({ channels: 6, want: "mc" }) }, 100);
  assert.deepEqual(mc.slice(mc.indexOf("-c:a"), mc.indexOf("-af")), ["-c:a", "aac", "-aac_coder", "fast", "-ac", "6", "-b:a", "480k"]);
  assert.deepEqual(mc.slice(mc.indexOf("-af")), none.slice(none.indexOf("-af")), "the same level (+4 dB, limiter) and muxing");
  // an encoded rung in stereo: 192k, never the old 96k / 128k (elia 2026-11-29)
  const enc = { videoArgs: ["-c:v", "libx264"], audioRate: "96k" };
  const e = J.producerArgs(run, { ...base, enc, sound: sound.plan({}) }, null);
  assert.deepEqual(e.slice(e.indexOf("-c:a"), e.indexOf("-af")), ["-c:a", "aac", "-ac", "2", "-b:a", "192k"]);
  // …and with the film's own 5.1: the plan's rate on every rung
  const e6 = J.producerArgs(run, { ...base, enc, sound: sound.plan({ channels: 6, want: "mc" }) }, null);
  assert.deepEqual(e6.slice(e6.indexOf("-c:a"), e6.indexOf("-af")), ["-c:a", "aac", "-aac_coder", "fast", "-ac", "6", "-b:a", "480k"]);
  // (the torrent side passes no plan: as it always was)
  const t = J.producerArgs(run, { ...base, enc }, null);
  assert.deepEqual(t.slice(t.indexOf("-c:a"), t.indexOf("-af")), ["-c:a", "aac", "-ac", "2", "-b:a", "96k"]);
});

test("BANDWIDTH counts the sound that is sent", () => {
  const RATE = { avg: 2_000_000, peak: 9_000_000 };
  const mc = sound.plan({ channels: 6, want: "mc" });
  assert.equal(L.copyBandwidth(RATE, 0, mc.kbps).avg, Math.ceil((2_000_000 + 480_000) * L.MUX_OVERHEAD));
  assert.deepEqual(L.copyBandwidth(RATE, 0, 192), L.copyBandwidth(RATE), "stereo: as before");
  assert.equal(L.rateFor("h264-480", 480, mc).audio, 480);
  assert.equal(L.rateFor("h264-720", 720, sound.plan({})).audio, 192, "the lighter rungs no longer go under 192k");
  assert.equal(L.rateFor("h264-480", 480, sound.plan({})).audio, 192);
  // …and their BANDWIDTH counts it
  const st = ladder.describe({ facts: { codec: "h264", profile: "High", level: 41, width: 1920, height: 800, fps: 24 }, rate: { avg: 2_000_000, peak: 9_000_000 }, sound: sound.plan({}) });
  assert.equal(st.find((r) => r.name === "h264-480").average, Math.ceil((1000 + 192) * 1000 * L.ENC_OVERHEAD));
  assert.equal(L.rateFor("h264-720", 720, mc).audio, 480);
  assert.equal(L.rateFor("h264-480", 480).audio, 96, "without a plan (the torrent side) as it was");
  const facts = { codec: "h264", profile: "High", level: 41, width: 1920, height: 800, fps: 24 };
  const rungs = ladder.describe({ facts, rate: RATE, sound: mc });
  assert.equal(rungs[0].average, Math.ceil((2_000_000 + 480_000) * L.MUX_OVERHEAD));
  assert.equal(rungs.find((r) => r.name === "h264-720").average, Math.ceil((2200 + 480) * 1000 * L.ENC_OVERHEAD));
});

test("the film's own channels get their own cache folders; stereo keeps the ones it had", () => {
  assert.equal(ladder.dirName("k", "copy", null, 0, ""), "k");
  assert.equal(ladder.dirName("k", "copy", null, 0), "k");
  assert.equal(ladder.dirName("k", "h264-720", "fmp4", 2, "-s6"), "k-h264-720-f4-a2-s6");
  assert.equal(ladder.dirName("k", "copy", null, 0, "../x"), "k", "only a real tag is put in a folder name");
  assert.equal(remux.dirName("id", 5, "copy", 0, null, 0, "-s6"), "id-5-s6");
  assert.ok(remux._internals.validDir("id-5-s6"));
  assert.equal(remux.dirName("id", 5, "copy", 30, null, 1, "-sd6"), "id-5-copy-30-a1-sd6");
  assert.ok(remux._internals.validDir("id-5-copy-30-a1-sd6"));
  assert.equal(remux.dirName("id", 5, "copy", 0, null, 0), "id-5");
  assert.ok(remux._internals.validDir("id-5-h264-720-30-f4-a1-s6"));
  assert.ok(remux._internals.validDir("id-5"));
  assert.ok(!remux._internals.validDir("id-5-s9"));
});

test("the master playlist: &snd=mc rides every variant when the film's own channels are sent", async () => {
  const facts = { codec: "h264", profile: "High", level: 41, width: 1920, height: 800, fps: 24, otherBps: 0 };
  L.seedFacts("snd-k", facts);
  const fakeJit = { encodeDeclined: () => false, encodeRoom: () => true, encodeCount: () => 0 };
  const mc = await ladder.master({ rate: { avg: 2_000_000, peak: 9_000_000 } }, { key: "snd-k", input: "x.mkv", jit: fakeJit, sound: sound.plan({ channels: 6, want: "mc" }) });
  const lines = mc.text.split("\n").filter((l) => l.startsWith("index.m3u8"));
  // the copy, plus the encoded rungs where there is an ffmpeg (CI's runner has none: 1.15.50 failed master there)
  assert.ok(lines.length >= (require("../src/config").FFMPEG ? 2 : 1), `variants: ${lines.length}`);
  for (const l of lines) assert.match(l, /&snd=mc/);
  const st = await ladder.master({ rate: { avg: 2_000_000, peak: 9_000_000 } }, { key: "snd-k", input: "x.mkv", jit: fakeJit, sound: sound.plan({}) });
  assert.ok(!/snd=/.test(st.text), "stereo: the variants it always had");
});

test("remux: the job's sound is read from the library's probe", () => {
  const meta = require("../src/media/metadata");
  const p = path.join(os.tmpdir(), "snd-remux-film.mkv");
  meta._store.data[p] = { audioStreams: [{ channels: 6, layout: "5.1(side)" }, { channels: 2 }] };
  try {
    assert.equal(remux.soundOf(p, 0, "mc").tag, "-s6");
    assert.equal(remux.soundOf(p, 1, "mc").tag, "", "the second track is stereo");
    assert.equal(remux.soundOf(p, 0, null).tag, "", "nothing asked: stereo");
    assert.equal(remux.soundOf("nowhere.mkv", 0, "mc").tag, "", "unprobed: stereo");
  } finally {
    delete meta._store.data[p];
  }
});

const ffmpegOk = (() => {
  try { execFileSync(require("../src/config").FFMPEG || "ffmpeg", ["-version"], { stdio: "ignore" }); return true; } catch { return false; }
})();
test("with ffmpeg: a 5.1 film's copy comes out 5.1 at 480k; the stereo plan stereo at 192k", { skip: !ffmpegOk && "no ffmpeg here" }, () => {
  const ff = require("../src/config").FFMPEG || "ffmpeg";
  const fp = require("../src/config").FFPROBE || "ffprobe";
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "snd-"));
  try {
    const src = path.join(dir, "in.mkv");
    execFileSync(ff, ["-v", "error", "-f", "lavfi", "-i", "testsrc2=s=320x180:r=24:d=4", "-f", "lavfi", "-i", "sine=f=440:d=4,aformat=channel_layouts=5.1(side)",
      "-c:v", "libx264", "-preset", "ultrafast", "-g", "24", "-c:a", "ac3", "-b:a", "384k", "-shortest", src]);
    const out = (p, name) => {
      const f = path.join(dir, name);
      execFileSync(ff, ["-v", "error", "-i", src, "-map", "0:v:0", "-map", "0:a:0", "-c:v", "copy", ...sound.args(p), "-af", "volume=4dB,alimiter=limit=0.7:level=disabled:latency=true", "-f", "mpegts", f]);
      return JSON.parse(execFileSync(fp, ["-v", "error", "-select_streams", "a", "-show_entries", "stream=codec_name,channels,channel_layout", "-of", "json", f], { encoding: "utf8" })).streams[0];
    };
    const mc = out(sound.plan({ channels: 6, layout: "5.1(side)", want: "mc" }), "mc.ts");
    assert.equal(mc.codec_name, "aac");
    assert.equal(mc.channels, 6);
    const st = out(sound.plan({}), "st.ts");
    assert.equal(st.channels, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
