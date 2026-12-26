// Dolby Vision profile 5 re-encodes (src/media/dv5.js, asked by tonemap.js): the
// picture is IPT-PQ-C2 and stretched, scene by scene, by curves that travel in the
// file's RPUs. What is pinned here: those curves are read right and kept; the filters
// put the right one on every picture, from the start and after a seek; and the colours
// that come out are the ones today's HDR10 chain makes of the same light.
//
// The way IN (light → IPT → codes → RPU) is written out below on its own, from the
// published definitions, and shares nothing with the code it tests.
const { test, before, after } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { execFileSync, spawnSync } = require("child_process");

const config = require("../src/config");
const tonemap = require("../src/media/tonemap");
const dv5 = require("../src/media/dv5");
const { parseRpu, curveAt, tableOf, collector, iptToSdr, lutText, FLAT, POINTS, io } = dv5._internals;

const cacheBefore = config.CACHE_DIR;
let dir;
before(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora dv5, it's [a] test;"));
  config.CACHE_DIR = dir;
});
after(() => { config.CACHE_DIR = cacheBefore; fs.rmSync(dir, { recursive: true, force: true }); });
const silent = async (fn) => { const log = console.log; console.log = () => {}; try { return await fn(); } finally { console.log = log; } };

// ---- the way in ----
const mat = (m, v) => m.map((r) => r[0] * v[0] + r[1] * v[1] + r[2] * v[2]);
const pq = (nits) => {
  const y = Math.pow(Math.max(0, nits) / 10000, 2610 / 16384);
  return Math.pow((3424 / 4096 + (2413 / 128) * y) / (1 + (2392 / 128) * y), 2523 / 32);
};
const XYZ = [[0.636958, 0.144617, 0.168881], [0.2627, 0.677998, 0.059302], [0, 0.028073, 1.060985]]; // BT.2020
const HPE = [[0.38971, 0.68898, -0.07868], [-0.22981, 1.1834, 0.04641], [0, 0, 1]];
const WHITE = mat(XYZ, [1, 1, 1]);
const lmsOf = (rgb) => {
  const lms = mat(HPE, mat(XYZ, rgb)).map((x, i) => x / mat(HPE, WHITE)[i]);
  return [0, 1, 2].map((i) => 0.94 * lms[i] + 0.02 * (lms[0] + lms[1] + lms[2])); // 2 % crosstalk
};
const iptOf = (rgb) => {
  const [i, p, t] = mat([[0.4, 0.4, 0.2], [4.455, -4.851, 0.396], [0.8056, 0.3572, -1.1628]], lmsOf(rgb).map(pq));
  return [i, p + 0.5, t + 0.5];
};
// what the encoder does with a plane: the code whose curve gives the value back
const codeFor = (pieces, value) => {
  let best = 0;
  for (let c = 0; c < 1024; c++) if (Math.abs(apply(pieces, c) - value) < Math.abs(apply(pieces, best) - value)) best = c;
  return best;
};
const apply = (pieces, code) => {
  const [, c] = pieces.filter(([from]) => code >= from).pop();
  return c.reduce((sum, k, i) => sum + k * Math.pow(code / 1023, i), 0);
};
// { curves: [[[pivot code, [c0, c1, c2?]], …] × 3], … } → an RPU NAL
const rpuNal = ({ curves, maxPq = 3079, cll = 1000, matrix = [8192, 799, 1681, 8192, -933, 1091, 8192, 267, -5545], mmr = false, reuse = false }) => {
  const bits = [];
  const u = (v, n) => { for (let i = n - 1; i >= 0; i--) bits.push(Math.floor((v < 0 ? v + 2 ** n : v) / 2 ** i) % 2); };
  const ue = (v) => { const n = Math.floor(Math.log2(v + 1)); u(0, n); u(v + 1, n + 1); };
  const se = (v) => ue(v > 0 ? 2 * v - 1 : -2 * v);
  const align = () => { while (bits.length % 8) bits.push(0); };
  u(25, 8); u(2, 6); u(18, 11); u(0, 8);
  u(1, 1); u(0, 1); u(0, 2); ue(23); u(1, 2); u(1, 1); ue(2); ue(2); ue(4); u(0, 5); u(1, 1); // 10 bits, no residual
  u(1, 1);
  u(reuse ? 1 : 0, 1); ue(0);
  if (!reuse) {
    ue(0); ue(0);
    for (const pieces of curves) {
      const pivots = [...pieces.map(([at]) => at), 1023];
      ue(pivots.length - 2);
      pivots.forEach((p, i) => u(p - (i ? pivots[i - 1] : 0), 10));
    }
    ue(0); ue(0);
    for (const pieces of curves) {
      for (const [, c] of pieces) {
        ue(mmr ? 1 : 0);
        ue(c.length - 2);
        if (c.length === 2) u(0, 1);
        for (const k of c) { const n = Math.round(k * 2 ** 23); se(Math.floor(n / 2 ** 23)); u(n - Math.floor(n / 2 ** 23) * 2 ** 23, 23); }
      }
    }
  }
  ue(0); ue(0); ue(0);
  for (const v of matrix) u(v, 16);
  for (const v of [0, 1 << 27, 1 << 27]) u(v, 32);
  for (const v of [17081, -349, -349, -349, 17081, -349, -349, -349, 17081]) u(v, 16);
  u(65535, 16); u(0, 32); u(0, 32); u(12, 5); u(2, 2); u(0, 2); u(1, 2); u(7, 12); u(maxPq, 12); u(42, 10);
  ue(2); align();
  ue(5); u(1, 8); u(0, 12); u(maxPq, 12); u(1500, 12); u(0, 4);
  ue(8); u(6, 8); u(1000, 16); u(50, 16); u(cll, 16); u(200, 16);
  align(); u(0, 32); u(0x80, 8); // (a checksum nobody here reads)
  const out = [0x7c, 0x01];
  let zeros = 0;
  for (let i = 0; i < bits.length; i += 8) {
    const byte = parseInt(bits.slice(i, i + 8).join(""), 2);
    if (zeros >= 2 && byte <= 3) { out.push(3); zeros = 0; }
    out.push(byte);
    zeros = byte === 0 ? zeros + 1 : 0;
  }
  return Buffer.from(out);
};
const SCENES = [
  { curves: [[[0, [0.01, 0.55]], [512, [-0.02, 0.6, 0.02]]], [[0, [0.15, 0.7]]], [[0, [0.2, 0.6]]]] },
  { curves: [[[0, [0.0, 0.8]]], [[0, [-0.1, 1.2]]], [[0, [-0.05, 1.1]]]] },
];

// ---- without ffmpeg ----

test("an RPU is read: the curves of the three planes, profile 5's own matrices, the film's peak", () => {
  const got = parseRpu(rpuNal(SCENES[0]));
  assert.equal(got.ipt, true);
  assert.equal(got.peak, 10); // MaxCLL 1000
  assert.deepEqual(got.curves.map((c) => c.length), [2, 1, 1]);
  for (const [k, pieces] of SCENES[0].curves.entries()) {
    for (const code of [0, 100, 511, 513, 900, 1023]) {
      assert.ok(Math.abs(curveAt(got.curves[k], code / 1023) - apply(pieces, code)) < 1e-6, `plane ${k}, code ${code}`);
    }
  }
  // no light level stated: the mastering display's (4000 nits)
  assert.equal(parseRpu(rpuNal({ ...SCENES[0], cll: 0, maxPq: 3696 })).peak, 40);
  // "as before": the mapping an earlier one carried
  const state = {};
  const first = parseRpu(rpuNal(SCENES[1]), state);
  assert.equal(parseRpu(rpuNal({ reuse: true }), state).curves, first.curves);
  // other colours, and curves no 1D table can hold, are said and not guessed at
  assert.equal(parseRpu(rpuNal({ ...SCENES[0], matrix: [9574, 0, 13802, 9574, -1540, -5348, 9574, 17610, 0] })).ipt, false);
  assert.throws(() => parseRpu(rpuNal({ ...SCENES[0], mmr: true })), (e) => e.unmappable === true);
  assert.throws(() => parseRpu(rpuNal(SCENES[0]).subarray(0, 40)), (e) => !e.unmappable);
});

test("a film's curves: in the order the pictures are shown, one entry per change, cut between two pictures", () => {
  const [a, b] = SCENES.map((s) => parseRpu(rpuNal(s)).curves);
  const again = parseRpu(rpuNal(SCENES[0])).curves; // the same curves, read again
  const seen = collector();
  // stored 0 3 1 2 | 4 7 5 6 (B-frames); the scene changes on picture 5
  for (const [t, dts, c] of [[0, -2, a], [3, -1, a], [1, 0, again], [2, 1, a], [4, 2, a], [7, 3, b], [5, 4, b], [6, 5, b]]) seen.add(t, dts, c);
  seen.flush();
  assert.equal(seen.frames(), 8);
  assert.deepEqual(seen.cuts.map((c) => c.t), [0, 4.5]);
  // the tables undo the shift of 10-bit codes into 16 (a code v arrives as v × 64)
  const t = tableOf(b);
  const at = (512 * 64) / 65535 * (POINTS - 1);
  const k = Math.floor(at);
  const v = t[k * 3] + (t[(k + 1) * 3] - t[k * 3]) * (at - k);
  assert.ok(Math.abs(v - apply(SCENES[1].curves[0], 512)) < 1e-4);
});

test("the 3D table: greys stay grey, black is black, and light comes back as the hable curve has it", async () => {
  for (const nits of [0.05, 1, 18, 100, 600]) {
    const [r, g, b] = iptToSdr(...iptOf([nits, nits, nits]), 10);
    assert.ok(Math.abs(r - g) < 0.002 && Math.abs(b - g) < 0.002, `${nits} nits: ${r} ${g} ${b}`);
  }
  assert.ok(Math.abs(iptToSdr(...iptOf([1000, 1000, 1000]), 10)[1] - 1) < 0.002);
  assert.ok(Math.abs(iptToSdr(0, 0.5, 0.5, 10)[1]) < 0.001);
  const lines = (await lutText(10, 5)).trim().split("\n");
  assert.equal(lines[1], "LUT_3D_SIZE 5");
  assert.equal(lines.length, 2 + 125);
  // red moves fastest, then green, then blue: R = T, G = I, B = P
  const row = lines[2 + 2 * 25 + 3 * 5 + 1].split(" ").map(Number);
  iptToSdr(0.75, 0.5, 0.25, 10).forEach((x, i) => assert.ok(Math.abs(Math.min(2, Math.max(-1, x)) - row[i]) < 1e-4));
});

const FAST = { ok: true, mpps: 235, dv5: { ok: true, speed: 0.9 } };
const P5 = { transfer: "smpte2084", primaries: "bt2020", matrix: "bt2020nc", width: 3840, height: 2160, fps: 24, dv: { profile: 5, compat: 0 } };
const FILM = { film: { first: "/c/0.cube", cmd: "/c/curves.cmd", peak: 10 }, lut: "/c/sdr.cube" };

test("decide: profile 5 gets its own chain, whatever its colour tags say", () => {
  assert.equal(tonemap.hdrKind(P5), "dv5");
  // most of these files carry no transfer tag at all, or a full-range one
  for (const tags of [{}, { transfer: null, primaries: null, matrix: null }, { matrix: "ipt-c2", range: "pc" }, { dv: { profile: 5, compat: null } }]) {
    const d = tonemap.decide({ ...P5, ...tags, scale: "scale=-2:720", outHeight: 720, dv5: FILM, available: FAST });
    assert.equal(d.why, "ok");
    assert.match(d.vf, /^setparams=[^,]+,scale=-2:720,format=yuv444p16le,mergeplanes=[^,]+,sendcmd=f='\/c\/curves\.cmd',lut1d=file='\/c\/0\.cube',lut3d=file='\/c\/sdr\.cube':interp=tetrahedral,zscale=[^,]+:r=tv,format=yuv420p$/);
    assert.doesNotMatch(d.vf, /hable|setpts/);
  }
  assert.equal(tonemap.hdrKind({ ...P5, dv: { profile: 5, compat: 2 } }), null); // no such thing: not guessed at
  assert.equal(tonemap.hdrKind({ transfer: null, dv: { profile: 8, compat: 1 } }), null);
  // a film with one set of curves needs no commands
  assert.doesNotMatch(tonemap.decide({ ...P5, dv5: { ...FILM, film: { ...FILM.film, cmd: null } }, available: FAST, from: 60 }).vf, /sendcmd|setpts/);
});

test("decide: a job that starts at -ss is brought to the film's own clock and back", () => {
  const vf = (o) => tonemap.decide({ ...P5, dv5: FILM, available: FAST, ...o }).vf;
  assert.match(vf({ from: 90 }), /,setpts=PTS\+trunc\(90\.000000\/TB\),sendcmd=[^,]+,lut1d=[^,]+,setpts=PTS-trunc\(90\.000000\/TB\),lut3d=/);
  assert.match(vf({ from: 90, start: 1.5 }), /PTS\+trunc\(91\.500000\/TB\)/);
  assert.doesNotMatch(vf({ from: 0 }), /setpts/);
  assert.doesNotMatch(vf({ start: 1.5 }), /setpts/); // -copyts: it keeps the file's clock
});

test("decide: the same three rules (it runs here, it is fast enough, it can be switched off)", () => {
  const d = (o) => tonemap.decide({ ...P5, dv5: FILM, available: FAST, ...o });
  assert.equal(d({ available: { ok: true, mpps: 235 } }).why, "unsupported"); // not tried yet, or missing filters
  assert.equal(d({ available: { ok: true, mpps: 235, dv5: { ok: false } } }).why, "unsupported");
  assert.equal(d({ dv5: null }).why, "dolby-vision-base"); // its RPU says other colours
  assert.equal(d({ dv5: null }).vf, null);
  // the speed gate goes by this chain's own speed
  assert.ok(d({}).speed < tonemap.decide({ ...P5, dv: null, available: FAST }).speed);
  assert.equal(d({ available: { ...FAST, dv5: { ok: true, speed: 0.3 } } }).why, "too-slow");
  assert.equal(d({ available: { ...FAST, dv5: { ok: true, speed: 0.3 } }, force: true }).why, "ok");
  try {
    process.env.AURORA_TONEMAP = "0";
    assert.equal(d({}).why, "off");
  } finally { delete process.env.AURORA_TONEMAP; }
  // a job that died in the new filters is one that died in its filters
  assert.equal(tonemap.veto({ ...P5 }, "[Parsed_lut1d_4 @ 0x1] Unable to open 0.cube"), true);
});

// ffmpeg's side of readCurves, played by hand
const fakeReader = (scenes, { shifted = false } = {}) => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.kill = () => { child.emit("close", null); };
  const nals = scenes.map((s) => (Buffer.isBuffer(s) ? s : Buffer.concat([Buffer.from([0, 0, 0, 1]), rpuNal(s)])));
  child.send = (from, to) => {
    let lines = from === 0 ? `#tb 0: 1/1000\n0,          0,          0,       40,     9000, ${"a".repeat(32)}\n` : "";
    nals.slice(from, to).forEach((n, i) => { const t = (from + i + (shifted ? 1 : 0)) * 40; lines += `0, ${t}, ${t}, 40, ${n.length}, 0x0badf00d\n`; });
    child.stderr.emit("data", lines.slice(0, 50)); // (it does not arrive line by line)
    child.stdout.emit("data", Buffer.concat(nals.slice(from, to)));
    child.stderr.emit("data", lines.slice(50));
  };
  return child;
};
const withReader = async (child, fn) => {
  const spawn = io.spawn;
  let spawns = 0;
  io.spawn = () => { spawns++; return child; };
  try { return await silent(() => fn(() => spawns)); } finally { io.spawn = spawn; }
};
const listening = async (child) => { while (!child.stdout.listenerCount("data")) await new Promise((r) => setTimeout(r, 2)); }; // (on a busy machine: not at once)
let made = 0;
const filmFile = () => { const p = path.join(dir, `film ${++made}.mkv`); fs.writeFileSync(p, `film ${made}`); return p; };
const TEN = [0, 0, 0, 0, 1, 1, 1, 0, 0, 0].map((k) => SCENES[k]);

test("a stream does not wait for the whole film: it starts with what is read, and the rest is there next time", async () => {
  const file = filmFile();
  const child = fakeReader(TEN);
  await withReader(child, async (spawns) => {
    const first = dv5.curvesOf(file, { waitMs: 300 });
    await listening(child);
    child.send(0, 6);
    const early = await first;
    assert.equal(early.early, true);
    assert.equal(fs.readFileSync(early.cmd, "utf8").trim().split("\n").length, 2);
    // the next segment's request does not wait again
    assert.deepEqual(await dv5.curvesOf(file, { waitMs: 60000 }), early);
    child.send(6, 10);
    child.emit("close", 0);
    let whole;
    for (let i = 0; i < 200; i++) { // (it is being written)
      await new Promise((r) => setTimeout(r, 50));
      if (!(whole = await dv5.curvesOf(file, { waitMs: 60000 })).early) break;
    }
    assert.equal(whole.early, undefined);
    assert.notEqual(path.dirname(whole.cmd), path.dirname(early.cmd));
    const lines = fs.readFileSync(whole.cmd, "utf8").trim().split("\n");
    assert.deepEqual(lines.map((l) => l.split(" ")[0]), ["0.000000-0.140000", "0.140000-0.260000", "0.260000"]);
    assert.match(lines[2], /0\.cube/); // the first scene's table again, not a third one
    assert.equal(spawns(), 1);
  });
});

test("one picture of a film does not wait for its curves, nor is it kept without them", async () => {
  const file = filmFile();
  const child = fakeReader(TEN);
  await withReader(child, async (spawns) => {
    const reading = dv5.curvesOf(file);
    const at = await dv5.curvesHere(file);
    assert.equal(at.early, true);
    assert.equal(at.cmd, null);
    await listening(child);
    child.send(0, 10);
    child.emit("close", 0);
    await reading;
    const then = await dv5.curvesHere(file);
    assert.equal(then.early, undefined);
    assert.ok(then.cmd);
    assert.equal(spawns(), 1);
  });
});

test("a season's pictures at once: its films are read one after another", async () => {
  const children = [];
  const spawn = io.spawn;
  io.spawn = () => { const c = fakeReader(TEN); children.push(c); return c; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await silent(async () => {
      for (const f of [filmFile(), filmFile(), filmFile()]) await dv5.curvesHere(f);
      for (let n = 1; n <= 3; n++) {
        for (let i = 0; i < 200 && children.length < n; i++) await wait(10);
        await wait(20);
        assert.equal(children.length, n);
        children[n - 1].send(0, 10);
        children[n - 1].emit("close", 0);
      }
      await wait(50);
    });
  } finally { io.spawn = spawn; }
});

test("Play while a film that just came in is being read quietly: the film is read once, for the stream, and both have its curves", async () => {
  const children = [];
  const spawn = io.spawn;
  io.spawn = () => { const c = fakeReader(TEN); children.push(c); return c; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const readers = async (n) => { for (let i = 0; i < 400 && !(children.length === n && children[n - 1].stdout.listenerCount("data")); i++) await wait(5); };
  try {
    await silent(async () => {
      const file = filmFile();
      const next = filmFile();
      const quiet = dv5.curvesOf(file, { quiet: true });
      await readers(1);
      children[0].send(0, 5);
      let ended = false;
      children[0].on("close", () => { ended = true; });
      const waiting = dv5.curvesOf(next, { quiet: true }); // (the next episode, in the line behind it)
      const stream = dv5.curvesOf(file, { waitMs: 60000 });
      await readers(2);
      assert.equal(ended, true, "the quiet read stops");
      // the line goes on: the next film's turn, with the stream's own read still under way
      await readers(3);
      const nextStream = dv5.curvesOf(next, { waitMs: 60000 });
      await readers(4);
      for (const c of children.slice(1)) { c.send(0, 10); c.emit("close", 0); }
      const [a, b, c, d] = await Promise.all([quiet, stream, waiting, nextStream]);
      assert.ok(b.cmd);
      assert.deepEqual(a, b);
      assert.deepEqual(c, d);
      assert.equal(children.length, 4);
      assert.ok((await dv5.curvesOf(file, { quiet: true })).cmd);
      assert.equal(children.length, 4);
    });
  } finally { io.spawn = spawn; }
});

test("…and it starts with what the quiet read had found, when that is more than its own first seconds gave", async () => {
  const children = [];
  const spawn = io.spawn;
  io.spawn = () => { const c = fakeReader(TEN); children.push(c); return c; };
  const listening = async (n) => { for (let i = 0; i < 400 && !(children.length === n && children[n - 1].stdout.listenerCount("data")); i++) await new Promise((r) => setTimeout(r, 5)); };
  try {
    await silent(async () => {
      const file = filmFile();
      const quiet = dv5.curvesOf(file, { quiet: true });
      await listening(1);
      children[0].send(0, 8);
      const early = await dv5.curvesOf(file, { waitMs: 40 });
      assert.equal(early.early, true);
      assert.equal(fs.readFileSync(early.cmd, "utf8").trim().split("\n").length, 3);
      await listening(2);
      children[1].send(0, 10); children[1].emit("close", 0);
      assert.equal((await quiet).early, undefined);
    });
  } finally { io.spawn = spawn; }
});

test("Play while a film waits in the quiet line: its turn is not one more reading of it", async () => {
  const children = [];
  const spawn = io.spawn;
  io.spawn = () => { const c = fakeReader(TEN); children.push(c); return c; };
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    await silent(async () => {
      const first = dv5.curvesOf(filmFile(), { quiet: true });
      while (children.length < 1) await wait(5); // (it has its turn: asked for together, the disk may answer the second one first)
      await listening(children[0]);
      const file = filmFile();
      const quiet = dv5.curvesOf(file, { quiet: true });
      await wait(30); // (in the line)
      const stream = dv5.curvesOf(file, { waitMs: 60000 });
      while (children.length < 2) await wait(5);
      await listening(children[1]);
      children[0].send(0, 10); children[0].emit("close", 0); // the line comes to it while the stream still reads
      await first;
      await wait(60);
      assert.equal(children.length, 2);
      children[1].send(0, 10); children[1].emit("close", 0);
      assert.deepEqual(await quiet, await stream);
    });
  } finally { io.spawn = spawn; }
});

test("RPUs one picture late (an old mkvmerge) are put back where they belong", async () => {
  const child = fakeReader(TEN, { shifted: true });
  const film = await withReader(child, () => {
    const p = dv5.curvesOf(filmFile());
    listening(child).then(() => { child.send(0, 10); child.emit("close", 0); });
    return p;
  });
  assert.deepEqual(fs.readFileSync(film.cmd, "utf8").trim().split("\n").map((l) => l.split(" ")[0]), ["0.000000-0.140000", "0.140000-0.260000", "0.260000"]);
});

test("what cannot be mapped is remembered; what could not be read is asked again later", async () => {
  const odd = filmFile();
  const other = fakeReader([{ ...SCENES[0], matrix: [9574, 0, 13802, 9574, -1540, -5348, 9574, 17610, 0] }]);
  await withReader(other, async (spawns) => {
    const p = dv5.curvesOf(odd);
    listening(other).then(() => other.send(0, 1));
    assert.equal(await p, null);
    assert.equal(await dv5.curvesOf(odd), null);
    assert.equal(spawns(), 1);
  });
  // a file with no RPU in it at all still gets the right colours, without the curves
  const bare = fakeReader([]);
  const film = await withReader(bare, () => {
    const p = dv5.curvesOf(filmFile());
    listening(bare).then(() => bare.emit("close", 0));
    return p;
  });
  assert.equal(film.cmd, null);
  // a damaged one keeps the scene's curves
  const hurt = fakeReader([SCENES[1], Buffer.from([0, 0, 0, 1, 0x7c, 1, 25, 8, 9, 9, 9]), SCENES[1]]);
  const kept = await withReader(hurt, () => {
    const p = dv5.curvesOf(filmFile());
    listening(hurt).then(() => { hurt.send(0, 3); hurt.emit("close", 0); });
    return p;
  });
  assert.equal(kept.cmd, null);
  assert.equal(kept.peak, 10);
  // killed half-way: nothing is kept, and not every segment asks again
  const gone = filmFile();
  const killed = fakeReader(TEN);
  await withReader(killed, async (spawns) => {
    const p = dv5.curvesOf(gone);
    listening(killed).then(() => { killed.send(0, 5); killed.kill(); });
    await assert.rejects(p, /exited/);
    await assert.rejects(dv5.curvesOf(gone), /a moment ago/);
    assert.equal(spawns(), 1);
  });
});

test("the film's drive drops out half way: ffmpeg calls it a success, but the curves of half a film are not kept", async () => {
  const child = fakeReader(TEN);
  await withReader(child, async () => {
    const p = dv5.curvesOf(filmFile());
    const cut = (async () => {
      while (!child.stdout.listenerCount("data")) await new Promise((r) => setTimeout(r, 2));
      child.send(0, 5);
      child.stderr.emit("data", "Error demuxing input file 0: Input/output error\nfilm.mkv: Input/output error\n"); // (ffmpeg 6, word for word)
      child.emit("close", 0);
    })();
    await assert.rejects(p, /exited/);
    await cut;
  });
});

test("a virus scanner reads the new tables when their folder is to get its name (Windows): the film is not read again for it", async () => {
  const child = fakeReader(TEN);
  const { rename } = fs.promises;
  let held = 2;
  fs.promises.rename = async (from, to) => {
    if (/\.part$/.test(from) && fs.statSync(from).isDirectory() && held-- > 0) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
    return rename(from, to);
  };
  try {
    await withReader(child, async (spawns) => {
      const p = dv5.curvesOf(filmFile());
      while (!child.stdout.listenerCount("data")) await new Promise((r) => setTimeout(r, 2));
      child.send(0, 10);
      child.emit("close", 0);
      const film = await p;
      assert.ok(fs.existsSync(film.cmd));
      assert.ok(held < 0);
      assert.equal(spawns(), 1);
    });
  } finally { fs.promises.rename = rename; }
});

test("no curves in the table: the code is the value", () => {
  const t = tableOf(FLAT);
  assert.equal(t[0], 0);
  assert.equal(t[t.length - 1], 1);
});

// ---- with ffmpeg ----
// Six patches in two scenes, stored twice: as HDR10 codes, and as IPT codes under each
// scene's own curves in a real HEVC file with an RPU on every picture. Both through the
// chains the server uses; the same SDR picture must come out.
const PATCHES = [[100, 100, 100], [2, 2, 2], [62, 44, 34], [150, 20, 8], [30, 120, 20], [12, 25, 160]]; // nits, BT.2020
const SIZE = 64;
const W = PATCHES.length * SIZE;
const FRAMES = 12; // of each scene, at 24 a second
const tenBit = (planes) => Buffer.concat(planes.map((codes, k) => {
  const w = k ? SIZE / 2 : SIZE;
  const row = Buffer.alloc(W * (k ? 1 : 2));
  codes.forEach((c, i) => { for (let x = 0; x < w; x++) row.writeUInt16LE(c, (i * w + x) * 2); });
  return Buffer.concat(Array(w).fill(row));
}));
const hdr10Codes = () => {
  const out = [[], [], []];
  for (const p of PATCHES) {
    const [r, g, b] = p.map(pq);
    const y = 0.2627 * r + 0.678 * g + 0.0593 * b;
    out[0].push(Math.round(64 + 876 * y));
    out[1].push(Math.round(512 + (896 * (b - y)) / 1.8814));
    out[2].push(Math.round(512 + (896 * (r - y)) / 1.4746));
  }
  return out;
};
const iptCodes = ({ curves }) => {
  const ipt = PATCHES.map(iptOf);
  return curves.map((pieces, k) => ipt.map((v) => codeFor(pieces, v[k])));
};
const ff = (args, input) => execFileSync(config.FFMPEG, ["-v", "error", "-y", ...args], { input, maxBuffer: 1 << 28, windowsHide: true, stdio: ["pipe", "pipe", "pipe"] });
const has = (what, names) => {
  if (!config.ffmpegAvailable) return false;
  const out = String(spawnSync(config.FFMPEG, ["-hide_banner", what], { windowsHide: true, maxBuffer: 1 << 24 }).stdout);
  return names.every((n) => new RegExp(`^\\s*\\S+\\s+${n}\\s`, "m").test(out));
};
const skip = (!has("-filters", [...dv5.FILTERS, "tonemap"]) && "this ffmpeg lacks a filter") || (!has("-encoders", ["libx265"]) && "no libx265 here");
// the film, its RPUs at the end of each picture as profile 5 has them (or, `shifted`,
// at the head of the next one)
const makeFilm = (file, { shifted = false } = {}) => {
  const raw = Buffer.concat(SCENES.flatMap((s) => Array(FRAMES).fill(tenBit(iptCodes(s)))));
  const hevc = ff(["-f", "rawvideo", "-pix_fmt", "yuv420p10le", "-s", `${W}x${SIZE}`, "-r", "24", "-i", "-",
    "-c:v", "libx265", "-preset", "ultrafast", "-x265-params", "log-level=none:qp=4:bframes=0:keyint=6:min-keyint=6:aud=1", "-f", "hevc", "-"], raw);
  const AUD = Buffer.from([0, 0, 0, 1, 0x46, 0x01]);
  const starts = [];
  for (let i = hevc.indexOf(AUD); i >= 0; i = hevc.indexOf(AUD, i + 1)) starts.push(i);
  assert.equal(starts.length, FRAMES * SCENES.length);
  const rpus = SCENES.map((s) => Buffer.concat([Buffer.from([0, 0, 0, 1]), rpuNal(s)]));
  const rpu = (n) => rpus[Math.floor(n / FRAMES)];
  const out = starts.flatMap((s, n) => {
    const unit = hevc.subarray(s, starts[n + 1]);
    if (!shifted) return [unit, rpu(n)];
    return n ? [unit.subarray(0, 7), rpu(n - 1), unit.subarray(7)] : [unit];
  });
  ff(["-fflags", "+genpts", "-r", "24", "-f", "hevc", "-i", "-", "-c", "copy", "-output_ts_offset", "3", file], Buffer.concat(out));
};
const middle = (picture, k) => { // the centre of patch k in a yuv420p frame, as a screen shows it
  const y = picture[(SIZE / 2) * W + k * SIZE + SIZE / 2];
  const at = W * SIZE + (SIZE / 4) * (W / 2) + k * (SIZE / 2) + SIZE / 4;
  const [l, u, v] = [(y - 16) / 219, (picture[at] - 128) / 224, (picture[at + (W * SIZE) / 4] - 128) / 224];
  // (a colour outside BT.709 leaves zscale below black with AVX-512 and at black without: the same on a screen)
  return [l + 1.5748 * v, l - 0.1873 * u - 0.4681 * v, l + 1.8556 * u].map((x) => Math.round(255 * Math.min(1, Math.max(0, x))));
};
const pictures = (pre, vf, input) => {
  const out = ff([...pre, "-vf", vf, "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"], input);
  const size = (W * SIZE * 3) / 2;
  return Array.from({ length: out.length / size }, (_, i) => out.subarray(i * size, (i + 1) * size));
};

test("real ffmpeg: a profile 5 film comes out in the colours the HDR10 chain makes of the same light, seeks included", { skip }, async () => {
  const support = { ok: true, mpps: 235, dv5: { ok: true, speed: 1 } };
  const colours = { transfer: "smpte2084", primaries: "bt2020", matrix: "bt2020nc", force: true, scale: "scale=min(1920\\,iw):-2", available: support };
  const wanted = pictures(["-f", "rawvideo", "-pix_fmt", "yuv420p10le", "-s", `${W}x${SIZE}`, "-i", "-"], tonemap.decide(colours).vf, tenBit(hdr10Codes()))[0];
  const near = (picture, what) => PATCHES.forEach((_, k) => {
    const a = middle(wanted, k);
    const b = middle(picture, k);
    assert.ok(a.every((v, i) => Math.abs(v - b[i]) <= 6), `${what}, patch ${k}: ${b} for ${a}`);
  });
  for (const shifted of [false, true]) {
    const file = path.join(dir, `scenes ${shifted ? "late" : "own"}.mkv`);
    makeFilm(file, { shifted });
    const facts = { ...tonemap.parseProbe(await tonemap.probeJson(file)), dv: { profile: 5, compat: 0 } };
    assert.ok(Math.abs(facts.start - 3) < 0.1, `the file's clock begins at ${facts.start}`);
    const film = await silent(() => dv5.curvesOf(file));
    const tables = { film, lut: await dv5.lutFile(film.peak) };
    const vf = (from) => tonemap.decide({ ...colours, ...facts, dv5: tables, from }).vf;
    const name = shifted ? "RPUs one late" : "RPUs in place";
    const all = pictures(["-i", file], vf(0));
    assert.equal(all.length, FRAMES * SCENES.length);
    all.forEach((p, n) => near(p, `${name}, picture ${n}`)); // (both sides of the cut included)
    pictures(["-ss", "0.4", "-i", file], vf(0.4)).forEach((p, n) => near(p, `${name}, from 0.4 s, picture ${n}`));
    pictures(["-ss", "0.75", "-i", file, "-copyts"], vf(null)).forEach((p, n) => near(p, `${name}, from 0.75 s on the file's clock, picture ${n}`));
  }
  // …which the film's own codes, encoded as they are, do not
  const plain = pictures(["-i", path.join(dir, "scenes own.mkv")], "scale=min(1920\\,iw):-2")[0];
  assert.ok(PATCHES.some((_, k) => middle(plain, k).some((v, i) => Math.abs(v - middle(wanted, k)[i]) > 30)));
});

test("real ffmpeg: the rung of a film still being read says so (its segments get a folder of their own)", { skip }, async () => {
  const ladder = require("../src/media/ladder");
  await silent(async () => {
    await tonemap.probeSupport();
    assert.equal((await tonemap.probeDv5()).ok, true);
    const rung = { name: "h264", w: 384, h: 64 };
    const film = await dv5.plain();
    const lut = await dv5.lutFile(film.peak);
    const facts = { ...P5, width: 384, height: 64 };
    const enc = await ladder.encFor(rung, facts, { dv5: { film: { ...film, early: true }, lut } });
    assert.equal(enc.early, true);
    assert.match(enc.videoArgs.join(" "), /lut3d=/);
    assert.equal((await ladder.encFor(rung, facts, { dv5: { film, lut } })).early, false);
  });
});
