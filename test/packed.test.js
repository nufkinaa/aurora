// A film served with a small index where a start needs it (src/media/packed.js: vmp4.js for
// an MP4, vmkv.js for a Matroska file): what the apps ask for with ?pk=1.
//  • the served bytes are the same film: every packet of every track, its time and its
//    bytes, for MP4s written every way ffmpeg writes them, and for Matroska files;
//  • a player that jumps finds, at the byte the head names, a whole picture of that second
//    and the sound of the same second;
//  • any range of it is that slice;
//  • what is refused, and that a disk that fails is an error and not another film.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const { Sink } = require("./support/sink");
const media = require("./support/media");
const packed = require("../src/media/packed");
const diskread = require("../src/lib/diskread");
const vmp4 = require("../src/media/vmp4");
const vmkv = require("../src/media/vmkv");
const { readsPacked } = require("../src/lib/tvkeys")._internals;
const { plans } = packed._internals;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-packed-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const planOf = (file) => (/mkv$/.test(file) ? vmkv : vmp4).build(media.rangeOf(fs.readFileSync(file)), fs.statSync(file).size);
const slice = async (file, plan, start = 0, end = plan.size - 1) => {
  const out = new Sink();
  const got = new Promise((ok, no) => out.on("finish", () => ok(out.bytes())).on("error", no));
  packed.pipe(file, plan, start, end, out, (e) => out.destroy(e));
  return got;
};
const packetsOf = async (file) => (await media.probe(["-show_entries", "packet=stream_index,codec_type,pts_time,dts_time,size,flags,data_hash", "-show_data_hash", "crc32", "-of", "csv=p=0", file]))
  .split(/\r?\n/).filter(Boolean).map((l) => {
    const [type, stream, pts, dts, size, flags, hash] = l.split(",");
    return { type, stream, pts: +(+pts).toFixed(4), dts: +(+dts).toFixed(4), size, key: /K/.test(flags), hash };
  });
const byStream = (list) => Object.groupBy(list, (p) => p.stream);

const picture = media.picture(20, "160x90", "24", "testsrc2");
const AAC = ["-c:a", "aac", "-b:a", "64k"];
const FILMS = {
  "B-frames behind an edit list, two sounds, the index in front": ["front.mp4", [...picture, ...media.tone(20, 440), ...media.tone(20, 880), "-map", "0:v", "-map", "1:a", "-map", "2:a", ...media.x264(48, 3), ...AAC, "-movflags", "+faststart"]],
  "the index at the end": ["tail.mp4", [...picture, ...media.tone(20), ...media.x264(60, 2), "-c:a", "ac3"]],
  "signed offsets, no edit list": ["signed.mp4", [...picture, ...media.tone(20), ...media.x264(48, 3), ...AAC, "-movflags", "+negative_cts_offsets", "-use_editlist", "0"]],
  "no B-frames, whole pictures at odd times": ["odd.mp4", [...picture, ...media.tone(20), ...media.x264(9999, 0), "-force_key_frames", "0,0.5,3.25,4,9.5,17", ...AAC]],
  "the sound begins later than the picture": ["late.mp4", [...picture, "-itsoffset", "0.7", ...media.tone(19), "-map", "0:v", "-map", "1:a", ...media.x264(48, 2), ...AAC]],
  "frames of uneven length": ["uneven.mp4", [...media.picture(20, "160x90", "24000/1001", "testsrc2"), ...media.tone(20), "-vf", "select='not(eq(mod(n\\,7)\\,3))'", "-fps_mode", "vfr", ...media.x264(40, 2), ...AAC]],
  "lines inside the film": ["lines.mp4", [...picture, ...media.tone(20), "-i", "s.srt", "-map", "0:v", "-map", "1:a", "-map", "2:s", ...media.x264(48, 2), ...AAC, "-c:s", "mov_text"], { "s.srt": "1\n00:00:01,000 --> 00:00:03,000\none\n\n2\n00:00:09,000 --> 00:00:11,500\ntwo\n" }],
  "Matroska, whole pictures at odd times, two sounds and lines": media.irregular(),
  "Matroska, the index in front already": ["cues.mkv", [...picture, ...media.tone(20), ...media.x264(48, 2), ...media.AC3, "-reserve_index_space", "20000"]],
};

for (const [what, film] of Object.entries(FILMS)) {
  test(`the same film: ${what}`, { skip: media.skip }, async () => {
    const file = typeof film === "string" ? film : media.film(...film);
    const plan = await planOf(file);
    const { t: times, at: places } = plan.places;
    const name = path.basename(file);
    const whole = await slice(file, plan);
    assert.equal(whole.length, plan.size);
    assert.ok(plan.head.length < 6000, `a small head (${plan.head.length})`);
    const out = path.join(tmp, name);
    fs.writeFileSync(out, whole);
    const [was, now] = [byStream(await packetsOf(file)), byStream(await packetsOf(out))];
    assert.deepEqual(Object.keys(now), Object.keys(was));
    for (const s of Object.keys(was)) {
      const film = (p) => [p.dts, p.pts, p.size, p.key, p.hash];
      // (ffmpeg leaves out the empty line that ends a track of lines, when an edit list says so)
      const same = was[s][0].type === "subtitle" ? now[s].slice(0, was[s].length) : now[s];
      assert.deepEqual(same.map(film), was[s].map(film), `track ${s}`);
    }

    // a jump: the head, and the film from a place the head names
    for (let k = 0; k < times.length; k++) {
      const jump = path.join(tmp, `jump-${name}`);
      fs.writeFileSync(jump, Buffer.concat([onlyHead(plan.head), whole.subarray(places[k])]));
      const got = await packetsOf(jump);
      const key = got.find((p) => p.type === "video" && p.key && Math.abs(p.pts - times[k]) < 0.002);
      assert.ok(key, `a whole picture at ${times[k]}`);
      const sound = got.filter((p) => p.type === "audio");
      const first = was[sound[0].stream].find((p) => p.type === "audio");
      assert.ok(sound[0].pts <= Math.max(times[k], first.pts) + 0.002, `its sound from ${sound[0].pts} on`);
    }
  });
}
// (without the list of places, which does not fit what follows here: only for the reader above)
const onlyHead = (head) => {
  const sidx = head.lastIndexOf("sidx", undefined, "latin1");
  return sidx > 0 ? head.subarray(0, sidx - 4) : head.subarray(0, head.lastIndexOf(Buffer.from([0x1c, 0x53, 0xbb, 0x6b])));
};

// ExoPlayer (media3 1.8) reads a fragment's runs by rules of its own: the flags a run gives for its
// first sample count in the fragment's first run alone. After a jump it throws film away until a
// sample flagged as a whole picture comes, so one that is not flagged ITS way never starts.
const exoReads = (moof) => {
  const inside = function* (b) {
    for (let p = 0; p < b.length; p += b.readUInt32BE(p)) yield [b.toString("latin1", p + 4, p + 8), b.subarray(p + 8, p + b.readUInt32BE(p))];
  };
  const tracks = {};
  for (const [name, traf] of inside(moof.subarray(8))) {
    if (name !== "traf") continue;
    let samples; let usual; let dts;
    for (const [n, b] of inside(traf)) {
      if (n === "tfhd") {
        assert.equal(b.readUInt32BE(0), 0x020028);
        usual = { dur: b.readUInt32BE(8), flags: b.readUInt32BE(12) };
        samples = tracks[b.readUInt32BE(4)] = [];
      } else if (n === "tfdt") dts = Number(b.readBigUInt64BE(4));
      else if (n === "trun") {
        const has = b.readUInt32BE(0);
        let p = 12;
        const firstFlags = has & 4 ? b.readUInt32BE((p += 4) - 4) : null;
        for (let i = 0; i < b.readUInt32BE(4); i++) {
          const next = (bit) => (has & bit ? b.readUInt32BE((p += 4) - 4) : null);
          const dur = next(0x100) ?? usual.dur;
          next(0x200);
          const flags = next(0x400) ?? (samples.length === 0 && firstFlags != null ? firstFlags : usual.flags);
          samples.push({ pts: dts + (next(0x800) ?? 0), key: !((flags >> 16) & 1) });
          dts += dur;
        }
        assert.equal(p, b.length);
      }
    }
  }
  return tracks;
};

for (const [what, film] of Object.entries(FILMS).filter(([, f]) => Array.isArray(f) && /mp4$/.test(f[0]))) {
  test(`every stretch has its whole picture where ExoPlayer looks for it: ${what}`, { skip: media.skip }, async () => {
    const file = media.film(...film);
    const plan = await planOf(file);
    const keys = byStream(await packetsOf(file))[0].filter((p) => p.key).map((p) => p.pts);
    let found = 0;
    for (let k = 0; k < plan.places.t.length; k++) {
      const moof = plan.pack.subarray(plan.packAt[k], plan.packAt[k + 1] - 8);
      const [picture] = Object.values(exoReads(moof));
      assert.ok(picture.some((s) => s.key), `stretch ${k}`);
      found += picture.filter((s) => s.key).length;
    }
    assert.equal(found, keys.length);
  });
}

test("any range is that slice of it, over the seams too", { skip: media.skip }, async () => {
  const file = media.film(...Object.values(FILMS)[0]);
  const plan = await planOf(file);
  const whole = await slice(file, plan);
  const seams = [0, plan.head.length, ...plan.starts, ...Array.from(plan.starts.subarray(0, -1), (s, k) => s + plan.packAt[k + 1] - plan.packAt[k])];
  const ranges = [[0, 0], [plan.size - 1, plan.size - 1]];
  for (const s of seams) for (const [a, b] of [[-1, 0], [0, 1], [-3, 4], [0, 200000], [1, 1]]) ranges.push([s + a, s + b]);
  for (let i = 0; i < 60; i++) {
    const a = Math.floor((plan.size * ((i * 37) % 61)) / 61);
    ranges.push([a, a + (i * 7919) % 400000]);
  }
  for (const [a, b] of ranges) {
    const start = Math.max(0, a);
    const end = Math.min(plan.size - 1, b);
    if (start > end) continue;
    assert.ok((await slice(file, plan, start, end)).equals(whole.subarray(start, end + 1)), `${start}-${end}`);
  }
});

test("a slow client is waited for, one that leaves ends the read", { skip: media.skip }, async () => {
  const file = media.film(...Object.values(FILMS)[0]);
  const plan = await planOf(file);
  assert.ok(plan.size > 200000, "a film of several reads");
  const dev = "packed-slow";
  const reads = () => diskread.stats()[dev].reads;
  const out = new Sink({ never: true });
  packed.pipe(file, plan, 0, plan.size - 1, out, () => {}, { read: 65536, gate: { dev, limit: 2 } });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(reads(), 2, "nobody reads: two pieces are held, no more");
  out.destroy();
  await new Promise((r) => setTimeout(r, 100));
  assert.equal(reads(), 2);
});

test("what a start reads: the head, and the places around its second", { skip: media.skip }, async () => {
  const plan = await planOf(media.film(...Object.values(FILMS)[0]));
  const r = readsPacked(plan, 9);
  assert.equal(r.size, plan.size);
  assert.equal(r.head, plan.head.length);
  assert.equal(r.index, null);
  assert.deepEqual(r.near.slice(0, 5).map((x) => x[0]), [0, 2, 4, 6, 8]);
  assert.deepEqual(r.near.map((x) => x[1]), Array.from(plan.starts.subarray(0, r.near.length)));
  assert.ok(r.rate > 0);
});

test("refused, the file is served as it is", { skip: media.skip }, async () => {
  const no = async (file, why) => assert.rejects(planOf(file), (e) => e.refused === true && why.test(e.message));
  const [, args] = Object.values(FILMS)[0];
  await no(media.film("pieces.mp4", [...args.slice(0, -2), "-movflags", "+frag_keyframe+empty_moov"]), /fragmented/);
  await no(media.film("pcm.mov", [...picture, ...media.tone(20), ...media.x264(48), "-c:a", "pcm_s16le"]), /sound/);
  await no(media.film("two.mp4", [...picture, ...picture, "-map", "0:v", "-map", "1:v", ...media.x264(48)]), /2 pictures/);
  const cut = path.join(tmp, "cut.mp4");
  const all = fs.readFileSync(media.film(...Object.values(FILMS)[0]));
  fs.writeFileSync(cut, all.subarray(0, all.length - 5000));
  await no(cut, /cut short|not an MP4/);
  await no(media.film("live.mkv", [...picture, ...media.x264(48), "-f", "matroska", "-live", "1"]), /no index/);
  // a list of whole pictures that names one long after the last (counted up to it, that was 5 s of a server standing still)
  const late = path.join(tmp, "late.mp4");
  const at = all.lastIndexOf("stss");
  all.writeUInt32BE(0x79000000, at + 12 + 4 * (all.readUInt32BE(at + 8) - 1));
  fs.writeFileSync(late, all);
  await no(late, /whole pictures/);
});

test("planFor: one answer for one file, read again when it changes; a disk that fails is an error and is asked again", { skip: media.skip }, async () => {
  const file = path.join(tmp, "kept.mp4");
  fs.copyFileSync(media.film(...Object.values(FILMS)[0]), file);
  const st = fs.statSync(file);
  const [a, b] = await Promise.all([packed.planFor(file, st), packed.planFor(file, st)]);
  assert.ok(a && a === b);
  assert.notEqual(await packed.planFor(file, { size: st.size, mtimeMs: st.mtimeMs + 1000 }), a);
  assert.equal(await packed.planFor(path.join(tmp, "a.avi"), st), null);
  const gone = path.join(tmp, "gone.mp4");
  await assert.rejects(packed.planFor(gone, st));
  assert.ok(![...plans.keys()].some((k) => k.startsWith(gone)));
  fs.writeFileSync(gone, "not a film at all, but long enough");
  assert.equal(await packed.planFor(gone, fs.statSync(gone)), null);
});
