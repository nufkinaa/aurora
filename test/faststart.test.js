// An MP4 with its index at the end, SERVED with the index in front
// (src/media/faststart.js). Nothing on disk changes; what goes down the wire
// has to be a correct MP4 of the same film, byte range by byte range.
//  • the layout and the rewritten offsets, on hand-made files;
//  • every case that is refused (served as it is on disk);
//  • the real thing, when ffmpeg is on the machine: ffprobe and ffmpeg read
//    the served bytes as the same film, packet for packet;
//  • ranges: any slice of the served file is that slice.
//      node --test test/faststart.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { Sink } = require("./support/sink");
const { execFile } = require("child_process");

const config = require("../src/config");
const media = require("./support/media");
const faststart = require("../src/media/faststart");
const F = faststart._internals;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-faststart-"));
test.after(() => fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));

const u32 = (...n) => { const b = Buffer.alloc(4 * n.length); n.forEach((v, i) => b.writeUInt32BE(v >>> 0, i * 4)); return b; };
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64BE(BigInt(n), 0); return b; };
const box = (type, ...payload) => {
  const body = Buffer.concat(payload);
  const head = Buffer.alloc(8);
  head.writeUInt32BE(body.length + 8, 0);
  head.write(type, 4, "latin1");
  return Buffer.concat([head, body]);
};
const full = (type, ...payload) => box(type, Buffer.from([0, 0, 0, 0]), ...payload);
const stbl = (...tables) => box("trak", box("mdia", box("minf", box("stbl", ...tables))));
const FTYP = box("ftyp", Buffer.from("isom\0\0\0\0isom"));
const write = (name, ...parts) => {
  const f = path.join(tmp, name);
  fs.writeFileSync(f, Buffer.concat(parts));
  return f;
};
const plan = (file) => F.build(file, fs.statSync(file).size);
// the whole file as it is served
const served = (file, p) => {
  const disk = fs.readFileSync(file);
  return Buffer.concat(faststart.pieces(p, 0, p.size - 1).map((x) => (x.buf ? x.buf.subarray(x.from, x.to + 1) : disk.subarray(x.from, x.to + 1))));
};

test("the index moves in front of the film, and every chunk offset moves with the film", async () => {
  const mdat = box("mdat", Buffer.alloc(5000, 7));
  const moov = box("moov", box("mvhd", Buffer.alloc(20)), stbl(full("stco", u32(3, 60, 1060, 2060))), stbl(full("co64", u32(2), u64(3060), u64(4060))));
  const file = write("tail.mp4", FTYP, box("free"), mdat, moov);
  const p = await plan(file);
  assert.ok(p, "a file with its index at the end has a plan");
  const out = served(file, p);
  assert.equal(out.length, fs.statSync(file).size, "the same length");
  // ftyp, then the index, then what was between them
  assert.equal(out.toString("latin1", 4, 8), "ftyp");
  assert.equal(out.toString("latin1", FTYP.length + 4, FTYP.length + 8), "moov");
  assert.equal(out.toString("latin1", FTYP.length + moov.length + 4, FTYP.length + moov.length + 8), "free");
  assert.equal(out.toString("latin1", FTYP.length + moov.length + 8 + 4, FTYP.length + moov.length + 8 + 8), "mdat");
  // the film's bytes are the film's bytes, moved by the index's size
  const disk = fs.readFileSync(file);
  assert.ok(out.subarray(FTYP.length + moov.length).equals(disk.subarray(FTYP.length, disk.length - moov.length)));
  // every offset points at the same byte of film it pointed at before
  const servedMoov = out.subarray(FTYP.length, FTYP.length + moov.length);
  const at = servedMoov.indexOf(Buffer.from("stco")) + 4 + 4;
  assert.deepEqual([0, 1, 2].map((i) => servedMoov.readUInt32BE(at + 4 + i * 4)), [60, 1060, 2060].map((v) => v + moov.length));
  const at64 = servedMoov.indexOf(Buffer.from("co64")) + 4 + 4;
  assert.deepEqual([0, 1].map((i) => Number(servedMoov.readBigUInt64BE(at64 + 4 + i * 8))), [3060, 4060].map((v) => v + moov.length));
  // …and the file on disk was not touched
  assert.ok(fs.readFileSync(file).equals(disk));
});

test("refused (served as it is): the index already in front, not last, missing, too big to move, or a file that is not this simple", async () => {
  const mdat = box("mdat", Buffer.alloc(300, 7));
  const moov = box("moov", stbl(full("stco", u32(1, 60))));
  assert.equal(await plan(write("front.mp4", FTYP, moov, mdat)), null, "already in front");
  assert.equal(await plan(write("middle.mp4", FTYP, mdat, moov, box("free"))), null, "something follows the index");
  assert.equal(await plan(write("nomoov.mp4", FTYP, mdat)), null);
  assert.equal(await plan(write("nomdat.mp4", FTYP, moov)), null);
  assert.equal(await plan(write("twomoov.mp4", FTYP, mdat, moov, moov)), null);
  assert.equal(await plan(write("noftyp.mp4", mdat, moov)), null);
  assert.equal(await plan(write("frag.mp4", FTYP, box("moof", Buffer.alloc(8)), mdat, moov)), null, "fragmented");
  assert.equal(await plan(write("mvex.mp4", FTYP, mdat, box("moov", box("mvex", Buffer.alloc(8)), stbl(full("stco", u32(1, 60)))))), null, "a fragmented file's index");
  assert.equal(await plan(write("saio.mp4", FTYP, mdat, box("moov", stbl(full("stco", u32(1, 60)), full("saio", u32(1, 99)))))), null, "offsets this code does not rewrite");
  assert.equal(await plan(write("junk.mp4", Buffer.alloc(4096, 0x41))), null);
  assert.equal(await plan(write("trailing.mp4", FTYP, mdat, moov, Buffer.from([1, 2, 3]))), null, "bytes after the last box");
  assert.equal(await plan(write("empty.mp4", Buffer.alloc(0))), null);
  // a 32-bit offset that the move would push past 4 GB
  assert.equal(await plan(write("edge.mp4", FTYP, mdat, box("moov", stbl(full("stco", u32(1, 0xfffffff0)))))), null);
  // a table that claims more entries than it holds
  assert.equal(await plan(write("lie.mp4", FTYP, mdat, box("moov", stbl(full("stco", u32(500, 60)))))), null);
});

test("planFor: built once however many ask, remembered per file, only for MP4-like names, and read again when the file changes", async () => {
  F.plans.clear();
  const mdat = box("mdat", Buffer.alloc(4000, 7));
  const moov = box("moov", stbl(full("stco", u32(2, 60, 2000))), box("udta", Buffer.alloc(200000, 1)));
  const f = write("keep.mp4", FTYP, mdat, moov);
  // three viewers press Play on it at once: one look at the file
  let ticks = 0;
  let t; // (not a timer: a small file is read within its millisecond)
  (function tick() { t = setImmediate(() => { ticks++; tick(); }); })();
  const [a, b, c] = await Promise.all([1, 2, 3].map(() => faststart.planFor(f, fs.statSync(f))));
  clearImmediate(t);
  assert.ok(a && a === b && b === c, "one plan for all three");
  assert.ok(ticks >= 1, "the event loop ran while the index was read");
  assert.equal(await faststart.planFor(f, fs.statSync(f)), a, "kept");
  const mkv = write("film.mkv", FTYP, mdat, moov);
  assert.equal(await faststart.planFor(mkv, fs.statSync(mkv)), null, "not by its name");
  // the file is replaced: its plan is rebuilt
  fs.writeFileSync(f, Buffer.concat([FTYP, moov, mdat]));
  fs.utimesSync(f, new Date(), new Date(Date.now() + 5000));
  assert.equal(await faststart.planFor(f, fs.statSync(f)), null, "now its index is in front");
});

test("planFor: no more than a handful of patched indexes are held at once", async () => {
  F.plans.clear();
  const mdat = box("mdat", Buffer.alloc(100, 7));
  const moov = box("moov", stbl(full("stco", u32(1, 60))));
  for (let i = 0; i < F.KEEP + 4; i++) {
    const f = write(`many${i}.mp4`, FTYP, mdat, moov);
    assert.ok(await faststart.planFor(f, fs.statSync(f)));
  }
  assert.equal([...F.plans.values()].filter((v) => v.plan).length, F.KEEP);
});

const collect = (file, p, start, end) =>
  new Promise((resolve, reject) => {
    const res = new Sink();
    res.on("finish", () => resolve(res.bytes()));
    faststart.pipe(file, p, start, end, res, reject);
  });

test("ranges: any slice of the served file is that slice — across the seams too", async () => {
  const film = Buffer.alloc(40000);
  for (let i = 0; i < film.length; i++) film[i] = (i * 31 + 7) & 0xff;
  const moov = box("moov", box("mvhd", Buffer.alloc(300, 3)), stbl(full("stco", u32(2, 60, 20000))));
  const file = write("ranges.mp4", FTYP, box("free"), box("mdat", film), moov);
  const p = await plan(file);
  const whole = served(file, p);
  const size = whole.length;
  assert.ok((await collect(file, p, 0, size - 1)).equals(whole), "the whole file");
  const seams = [FTYP.length, FTYP.length + moov.length];
  const cases = [[0, 0], [0, 15], [size - 1, size - 1], [size - 100, size - 1], [5, size - 6]];
  for (const s of seams) cases.push([s - 3, s + 3], [s, s], [s - 1, s - 1], [s, s + 50], [0, s - 1], [s, size - 1]);
  cases.push([FTYP.length + 10, FTYP.length + moov.length - 10], [FTYP.length + moov.length + 1000, FTYP.length + moov.length + 30000]);
  for (const [a, b] of cases) {
    const got = await collect(file, p, a, b);
    assert.equal(got.length, b - a + 1, `bytes ${a}-${b}: the length asked for`);
    assert.ok(got.equals(whole.subarray(a, b + 1)), `bytes ${a}-${b}`);
  }
});

test("a client that goes away stops the read", async () => {
  const moov = box("moov", stbl(full("stco", u32(1, 60))));
  const file = write("gone.mp4", FTYP, box("mdat", Buffer.alloc(4 * 1024 * 1024, 5)), moov);
  const p = await plan(file);
  const res = new Sink({ highWaterMark: 1024 });
  let got = 0;
  res.on("data", (c) => { got += c.length; if (got > 100000) res.destroy(); });
  faststart.pipe(file, p, 0, p.size - 1, res, () => {});
  await new Promise((r) => res.on("close", r));
  await new Promise((r) => setTimeout(r, 100));
  assert.ok(got < p.size, "the rest was never read");
});

// ---------- the name of the picture ----------
// hvcC with the parameter sets named: [kind, bytes] each
const hvcC = (...sets) => box("hvcC", Buffer.alloc(22, 1), Buffer.from([sets.length]), ...sets.map(([kind, n]) => Buffer.concat([Buffer.from([kind, 0, 1, n >> 8, n & 255]), Buffer.alloc(n, 9)])));
const SETS = [[32, 24], [33, 41], [34, 7]];
const stsd = (name, conf, count = 1) => full("stsd", u32(count), box(name, Buffer.alloc(78, 2), conf));
const film = (name, conf, count) => box("moov", box("mvhd", Buffer.alloc(20)), stbl(full("stts", u32(0)), stsd(name, conf, count), full("stco", u32(1, 60))));

test("HEVC called hev1 goes out as hvc1, which Apple's players take: four bytes and nothing else, wherever the index is", async () => {
  const mdat = box("mdat", Buffer.from("hev1"), Buffer.alloc(3000, 7)); // (the same four letters in the film stay)
  const front = write("name-front.mp4", FTYP, box("free"), film("hev1", hvcC(...SETS)), mdat);
  const p = await plan(front);
  assert.ok(p && p.name, "the index is in front: only the name is another");
  const disk = fs.readFileSync(front);
  const want = Buffer.from(disk);
  want.write("hvc1", disk.indexOf("hev1"), "latin1");
  assert.ok(served(front, p).equals(want), "four bytes, and the rest as on disk");
  const at = disk.indexOf("hev1");
  for (const [a, b] of [[0, 0], [at - 2, at + 1], [at + 1, at + 2], [at + 3, at + 4], [at + 4, disk.length - 1], [0, at], [disk.length - 1, disk.length - 1]]) {
    assert.ok((await collect(front, p, a, b)).equals(want.subarray(a, b + 1)), `bytes ${a}-${b}`);
  }
  const tail = write("name-tail.mp4", FTYP, mdat, film("hev1", hvcC(...SETS)));
  const out = served(tail, await plan(tail));
  const index = out.subarray(FTYP.length, FTYP.length + film("hev1", hvcC(...SETS)).length);
  assert.ok(index.includes("hvc1") && !index.includes("hev1"), "an index moved to the front says it too");
  const dv = write("name-dv.mp4", FTYP, film("dvhe", hvcC(...SETS)), mdat);
  assert.equal(String((await plan(dv)).name), "dvh1", "Dolby Vision has two names as well");
});

test("a picture's name stays: already Apple's, another codec, or an index without the sets hvc1 promises", async () => {
  const mdat = box("mdat", Buffer.alloc(300, 7));
  assert.equal(await plan(write("hvc1.mp4", FTYP, film("hvc1", hvcC(...SETS)), mdat)), null);
  assert.equal(await plan(write("avc1.mp4", FTYP, film("avc1", box("avcC", Buffer.alloc(30))), mdat)), null);
  assert.equal(await plan(write("nosets.mp4", FTYP, film("hev1", hvcC()), mdat)), null, "the sets are in the film only");
  assert.equal(await plan(write("nopps.mp4", FTYP, film("hev1", hvcC([32, 24], [33, 41])), mdat)), null);
  assert.equal(await plan(write("two.mp4", FTYP, film("hev1", hvcC(...SETS), 2), mdat)), null, "two kinds of picture in one track");
  const cut = film("hev1", hvcC(...SETS));
  cut.writeUInt32BE(5000, cut.indexOf("hvcC") - 4);
  assert.equal(await plan(write("cut.mp4", FTYP, cut, mdat)), null, "a box longer than what holds it");
});

// ---------- the real thing ----------
const packets = (file) => media.probe(["-show_entries", "packet=stream_index,pts_time,dts_time,size,flags", "-of", "csv=p=0", file]);
const streamHash = (file) => new Promise((ok, no) => execFile(config.FFMPEG, ["-v", "error", "-i", file, "-map", "0", "-c", "copy", "-f", "md5", "-"], (e, out) => (e ? no(e) : ok(String(out).trim()))));
const topBoxes = (buf) => {
  const out = [];
  for (let pos = 0; pos + 8 <= buf.length && out.length < 8; ) {
    const size = buf.readUInt32BE(pos) === 1 ? Number(buf.readBigUInt64BE(pos + 8)) : buf.readUInt32BE(pos);
    out.push(buf.toString("latin1", pos + 4, pos + 8));
    if (size < 8) break;
    pos += size;
  }
  return out;
};

test("real ffmpeg: the served file is the same film — every packet, every byte of every stream — with its index in front", { skip: media.skip }, async () => {
  const AAC = ["-c:a", "aac", "-b:a", "64k"];
  const shapes = {
    "B-frames, sound": [...media.picture(20), ...media.tone(20), "-map", "0:v", "-map", "1:a", ...media.x264(48), ...AAC],
    "video only, no B-frames": [...media.picture(12, "160x90", "25"), ...media.x264(25, 0)],
    "two sound tracks": [...media.picture(10), ...media.tone(10, 330), ...media.tone(10, 660), "-map", "0:v", "-map", "1:a", "-map", "2:a", ...media.x264(250), ...AAC],
  };
  await Promise.all(Object.entries(shapes).map(async ([name, args], n) => {
    const file = media.film("film.mp4", args);
    assert.deepEqual(topBoxes(fs.readFileSync(file)).slice(-1), ["moov"], `${name}: ffmpeg wrote the index at the end`);
    const p = await plan(file);
    assert.ok(p, `${name}: a plan`);
    const out = path.join(tmp, `real${n}-served.mp4`);
    fs.writeFileSync(out, served(file, p));
    assert.deepEqual(topBoxes(fs.readFileSync(out)).slice(0, 2), ["ftyp", "moov"], `${name}: the index is in front`);
    assert.equal(await packets(out), await packets(file), `${name}: the same packets at the same times`);
    assert.equal(await streamHash(out), await streamHash(file), `${name}: the same bytes in every stream`);
  }));
});

test("a disk that does not answer once is an error, not another film: asked again, the plan is there", async () => {
  F.plans.clear();
  const f = write("asleep.mp4", FTYP, box("mdat", Buffer.alloc(300, 7)), box("moov", stbl(full("stco", u32(1, 60)))));
  const stat = fs.statSync(f);
  fs.renameSync(f, `${f}.away`);
  await assert.rejects(faststart.planFor(f, stat), { code: "ENOENT" });
  fs.renameSync(`${f}.away`, f);
  assert.ok(await faststart.planFor(f, stat));
});

test("real ffmpeg: an HEVC film called hev1 is read back as hvc1, the same film", { skip: media.skip }, async () => {
  const args = [...media.picture(6), "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=error", "-tag:v", "hev1"];
  for (const [n, extra] of [["end", []], ["front", ["-movflags", "+faststart"]]]) {
    const file = media.film(`hevc-${n}.mp4`, [...args, ...extra]);
    const tag = (f) => media.probe(["-select_streams", "v", "-show_entries", "stream=codec_tag_string", "-of", "csv=p=0", f]);
    assert.match(await tag(file), /hev1/);
    const p = await plan(file);
    const out = path.join(tmp, `hevc-${n}-served.mp4`);
    fs.writeFileSync(out, served(file, p));
    assert.match(await tag(out), /hvc1/, `index at the ${n}`);
    assert.equal(await packets(out), await packets(file));
    assert.equal(await streamHash(out), await streamHash(file));
  }
});
