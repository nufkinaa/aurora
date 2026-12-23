// lib/imgvariant.js: the width ladder (including the TV card steps) and the
// pre-blurred variant the TV's billboard asks for instead of blurring on the
// box. The blur is checked against a port of the filter Android ran
// (Fresco's blur_filter.cpp), on pixels decoded back out of the variant.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync } = require("child_process");
const config = require("../src/config");
const iv = require("../src/lib/imgvariant");

// An ask that must come back with the variant waits for the encode however
// long a loaded machine takes (ffmpeg's own 20 s timeout bounds it): with the
// default wait (0.4 s) a slow encode hands back the original or the
// nearest size instead -- the last test's subject, not these.
const MADE = 60000;
// The encoder probe (webp or jpeg) answers asynchronously at load, within its
// own 8 s timeout: wait for the answer instead of a fixed 1.5 s.
let probed = null;
const probeLanded = () =>
  probed ||
  (probed = (async () => {
    const t0 = Date.now();
    while (!iv.hasWebp() && Date.now() - t0 < 10000) await new Promise((r) => setTimeout(r, 50));
  })());
// An encode still running (an ask that did not wait for it) holds the source
// open: on Windows the temp folder cannot go until it is done.
const cleanUp = async (dir) => {
  await Promise.allSettled([...iv._internals.inflight.values()]);
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
};

test("the ladder snaps up, never down, and knows the TV card widths", () => {
  assert.deepEqual(iv.LADDER, [256, 360, 480, 640, 800, 960, 1280, 1600, 1920]);
  assert.equal(iv.snap(176), 256);
  assert.equal(iv.snap(248), 256); // a TV's poster, 124 dp x 2
  assert.equal(iv.snap(352), 360); // its wide card, 176 dp x 2
  assert.equal(iv.snap(400), 480); // a poster on a sharp screen
  assert.equal(iv.snap(1280), 1280);
  assert.equal(iv.snap(1281), 1600); // the website's hero on a desktop monitor
  assert.equal(iv.snap(1920), 1920);
  assert.equal(iv.snap(1921), null); // wider than any source: the original
  assert.equal(iv.snap(10), null);
  assert.equal(iv.snap("x"), null);
});

test("blur radius is 1..8 source pixels, anything else is no blur", () => {
  assert.equal(iv.blurOf("1"), 1);
  assert.equal(iv.blurOf(2), 2);
  assert.equal(iv.blurOf("8"), 8);
  assert.equal(iv.blurOf("9"), 0);
  assert.equal(iv.blurOf("0"), 0);
  assert.equal(iv.blurOf(undefined), 0);
  assert.equal(iv.blurOf("abc"), 0);
});

test("fmt is webp or nothing", () => {
  assert.equal(iv.fmtOf("webp"), "webp");
  assert.equal(iv.fmtOf("WEBP"), "webp");
  assert.equal(iv.fmtOf(" webp "), "webp");
  for (const bad of ["jpg", "jpeg", "avif", "png", "", "1", "webp2", undefined, null, 1, true, ["webp"], { fmt: "webp" }])
    assert.equal(iv.fmtOf(bad), "", `fmt ${JSON.stringify(bad)} is ignored`);
});

test("no width and no blur: no variant (the original is served)", async () => {
  assert.equal(await iv.variant(__filename, undefined), null);
  assert.equal(await iv.variant(__filename, "nope", { blur: "0" }), null);
  // fmt alone asks for nothing
  assert.equal(await iv.variant(__filename, undefined, { fmt: "webp" }), null);
  assert.equal(await iv.variant(__filename, "nope", { blur: "0", fmt: "webp" }), null);
});

// ---- the real encode (skipped where ffmpeg is missing) ----------------------

// Fresco's NativeBlurFilter.iterativeBoxBlur, transcribed: per iteration a
// horizontal then a vertical (2r+1) box, edges clamped, each pass rounded
// with the same division table.
const frescoBlur = (px, w, h, iterations, r) => {
  const d = 2 * r + 1;
  const div = (s) => Math.floor((s + r) / d);
  let a = Float64Array.from(px);
  const pass = (horizontal) => {
    const out = new Float64Array(a.length);
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          let s = 0;
          for (let k = -r; k <= r; k++) {
            const xx = horizontal ? Math.min(w - 1, Math.max(0, x + k)) : x;
            const yy = horizontal ? y : Math.min(h - 1, Math.max(0, y + k));
            s += a[(yy * w + xx) * 3 + c];
          }
          out[(y * w + x) * 3 + c] = div(s);
        }
    a = out;
  };
  for (let i = 0; i < iterations; i++) {
    pass(true);
    pass(false);
  }
  return a;
};
const rgbOf = (file, w, h) =>
  execFileSync(config.FFMPEG, ["-v", "error", "-i", file, "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", `${w}x${h}`, "-"], {
    windowsHide: true,
    maxBuffer: 64 * 1024 * 1024,
  });

test("blur=N matches Android's blurRadius postprocessor and is cached under its own name", { skip: !config.FFMPEG }, async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "imgvariant-"));
  const W = 160;
  const H = 90;
  const src = path.join(tmp, "src.png");
  // a sharp, busy picture: the worst case for a blur to get wrong
  execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", `testsrc2=size=${W}x${H}:rate=1`, "-frames:v", "1", src], {
    windowsHide: true,
  });
  const made = [];
  // the encoder probe (webp or jpeg) answers asynchronously at load; let it
  // land so both asks below name the same file
  await probeLanded();
  try {
    const orig = rgbOf(src, W, H);
    for (const r of [1, 2]) {
      const out = await iv.variant(src, undefined, { blur: String(r), maxWaitMs: MADE });
      assert.ok(out, "a blurred variant was made");
      made.push(out);
      assert.match(path.basename(out), new RegExp(`-wfull-b${r}\\.jpg$`));
      const want = frescoBlur(orig, W, H, 2, r);
      const got = rgbOf(out, W, H);
      let sum = 0;
      let unblurred = 0;
      for (let i = 0; i < got.length; i++) {
        sum += Math.abs(got[i] - want[i]);
        unblurred += Math.abs(orig[i] - want[i]);
      }
      const mean = sum / got.length;
      // a 4:4:4 JPEG at q 2 on top of an at-most-one-level filter difference
      assert.ok(mean < 1.5, `mean error ${mean.toFixed(2)} against Fresco's blur (r=${r})`);
      assert.ok(unblurred / got.length > mean * 2, "and it really is blurred");
      // the second ask is the cached file
      assert.equal(await iv.variant(src, undefined, { blur: r }), out);
    }
    // width + blur: its own file, the width honoured
    const both = await iv.variant(src, 100, { blur: 1, maxWaitMs: MADE });
    made.push(both);
    assert.match(path.basename(both), /-w256-b1\.jpg$/); // 100 → 256, never wider than the source
    // the unblurred variant keeps the name it always had
    const plain = await iv.variant(src, 100, { maxWaitMs: MADE });
    made.push(plain);
    const st = fs.statSync(src);
    const key = crypto.createHash("md5").update(`${src}|${st.mtimeMs}|${st.size}|256`).digest("hex");
    assert.match(path.basename(plain), new RegExp(`^${key}-w256\\.(webp|jpg)$`));
  } finally {
    for (const f of made) {
      try {
        fs.unlinkSync(f);
      } catch {}
    }
    await cleanUp(tmp);
  }
});

// What a file really is and how big, read back through ffmpeg ("webp 240x136").
const probe = (file) => {
  const r = require("child_process").spawnSync(config.FFMPEG, ["-hide_banner", "-i", file], { windowsHide: true, encoding: "utf8" });
  const m = /Video: (\w+)[^\n]*?, (\d+)x(\d+)/.exec(r.stderr || "");
  return m ? `${m[1]} ${m[2]}x${m[3]}` : "?";
};

test("blur + fmt=webp: a WebP of its own beside the untouched JPEG; a bad fmt is the JPEG", { skip: !config.FFMPEG }, async (t) => {
  // the encoder probe answers asynchronously at load
  await probeLanded();
  if (!iv.hasWebp()) return t.skip("this ffmpeg has no libwebp");
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "imgvariant-fmt-"));
  const src = path.join(tmp, "src.png");
  execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=640x360:rate=1", "-frames:v", "1", src], {
    windowsHide: true,
  });
  const made = new Set();
  const ask = async (w, opts) => {
    const out = await iv.variant(src, w, { maxWaitMs: MADE, ...opts });
    if (out) made.add(out);
    return out;
  };
  try {
    const st = fs.statSync(src);
    const md5 = (s) => crypto.createHash("md5").update(s).digest("hex");
    const base = `${src}|${st.mtimeMs}|${st.size}`;

    // DEFAULT UNCHANGED: no fmt → the JPEG, under the key and name it always had
    const jpg = await ask(480, { blur: 2 });
    assert.equal(path.basename(jpg), `${md5(`${base}|480|b2`)}-w480-b2.jpg`);
    assert.equal(probe(jpg), "mjpeg 480x270");

    // fmt=webp → a .webp, the asked width, its own key
    const webp = await ask(480, { blur: 2, fmt: "webp" });
    assert.ok(webp, "a blurred webp variant was made");
    assert.equal(path.basename(webp), `${md5(`${base}|480|b2|webp`)}-w480-b2.webp`);
    assert.notEqual(webp, jpg);
    assert.notEqual(path.basename(webp).split("-")[0], path.basename(jpg).split("-")[0], "the cache key is distinct");
    assert.equal(probe(webp), "webp 480x270");
    assert.ok(fs.statSync(webp).size < fs.statSync(jpg).size, "and it is the smaller file");
    // cached: the second ask is the same file, and the JPEG is still its own
    assert.equal(await ask(480, { blur: "2", fmt: "WEBP" }), webp);
    assert.equal(await ask(480, { blur: 2 }), jpg);

    // the same picture: the WebP against the JPEG, pixel for pixel
    const a = rgbOf(jpg, 480, 270);
    const b = rgbOf(webp, 480, 270);
    let sum = 0;
    for (let i = 0; i < a.length; i++) sum += Math.abs(a[i] - b[i]);
    // (testsrc2 is the worst case for 4:2:0 — saturated one-pixel colour edges)
    assert.ok(sum / a.length < 6, `mean difference ${(sum / a.length).toFixed(2)} between the WebP and the JPEG`);

    // no width: blurred at the source's own size
    const full = await ask(undefined, { blur: 1, fmt: "webp" });
    assert.match(path.basename(full), /-wfull-b1\.webp$/);
    assert.equal(probe(full), "webp 640x360");
    // never wider than the source
    assert.equal(probe(await ask(1280, { blur: 1, fmt: "webp" })), "webp 640x360");

    // BAD fmt IGNORED: exactly the JPEG an ask without fmt gets
    for (const bad of ["jpg", "avif", "", "webp;rm", ["webp"], 1]) assert.equal(await ask(480, { blur: 2, fmt: bad }), jpg);

    // fmt without blur changes nothing: the unblurred variant, its old name
    const plain = await ask(480);
    assert.equal(path.basename(plain), `${md5(`${base}|480`)}-w480.webp`);
    assert.equal(await ask(480, { fmt: "webp" }), plain);
    assert.equal(await ask(480, { fmt: "nope" }), plain);
  } finally {
    for (const f of made) {
      try {
        fs.unlinkSync(f);
      } catch {}
    }
    await cleanUp(tmp);
  }
});

// The fast path (server round, 2026-10-18): a variant found once is sent
// straight away for TRUST_MS — no stat of the source, no hash, no stat of the
// variant — and a sweep forgets it.
test("a variant found once is answered without a filesystem call for the trust window", { skip: !config.FFMPEG }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivfast-"));
  try {
    const src = path.join(dir, "poster.jpg");
    execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=600x900:rate=1:duration=1", "-frames:v", "1", src]);
    const first = await iv.variant(src, 256, { maxWaitMs: MADE });
    assert.ok(first && fs.existsSync(first));
    const real = fs.statSync;
    let stats = 0;
    fs.statSync = (...a) => { stats++; return real(...a); };
    let again;
    try { again = await iv.variant(src, 256); } finally { fs.statSync = real; }
    assert.equal(again, first);
    assert.equal(stats, 0, "no stat inside the window");
    // another width is its own entry
    const other = await iv.variant(src, 480, { maxWaitMs: MADE });
    assert.notEqual(other, first);
    // after the window: looked at again (the same file, found on disk)
    for (const e of iv._internals.fast.values()) e.at -= iv.TRUST_MS + 1;
    stats = 0;
    fs.statSync = (...a) => { stats++; return real(...a); };
    try { assert.equal(await iv.variant(src, 256), first); } finally { fs.statSync = real; }
    assert.ok(stats >= 2);
    iv.forget();
    assert.equal(iv._internals.fast.size, 0);
  } finally {
    await cleanUp(dir);
  }
});

test("a plain dark picture, a few hundred bytes small, is made once and not at every look", { skip: !config.FFMPEG }, async (t) => {
  await probeLanded();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivdark-"));
  try {
    const src = path.join(dir, "dark.jpg");
    execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=0x080a10:size=600x900:rate=1:duration=1", "-frames:v", "1", src]);
    const runs = t.mock.method(require("../src/lib/spawner"), "run");
    const made = await iv.variant(src, 256, { maxWaitMs: MADE });
    assert.ok(fs.statSync(made).size < 512, `${fs.statSync(made).size} bytes`);
    iv.forget();
    assert.equal(await iv.variant(src, 256, { maxWaitMs: MADE }), made);
    assert.equal(runs.mock.callCount(), 1);
  } finally {
    await cleanUp(dir);
  }
});

test("a size that could not be made: the original goes out for a minute only, not for a week", { skip: !config.FFMPEG }, async (t) => {
  await probeLanded();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivfail-"));
  try {
    const src = path.join(dir, "poster.jpg");
    fs.writeFileSync(src, "x".repeat(4096));
    // (a machine so busy that ffmpeg did not end in time)
    const runs = t.mock.method(require("../src/lib/spawner"), "run", async () => ({ code: null, timedOut: true, stdout: Buffer.alloc(0), stderr: "" }));
    for (const when of ["the one who asked first", "whoever asks in the minutes after it"]) {
      const how = { maxWaitMs: MADE };
      assert.equal(await iv.variant(src, 256, how), null);
      assert.equal(how.shed, true, when);
    }
    assert.equal(runs.mock.callCount(), 1);
  } finally {
    await cleanUp(dir);
  }
});

test("the folder of sizes was deleted while the server runs: they are made again, not only after a restart", { skip: !config.FFMPEG }, async () => {
  await probeLanded();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivgone-"));
  try {
    const src = path.join(dir, "poster.jpg");
    execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=600x900:rate=1:duration=1", "-frames:v", "1", src]);
    await Promise.allSettled([...iv._internals.inflight.values()]);
    fs.rmSync(iv.DIR, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    iv.forget();
    const made = await iv.variant(src, 256, { maxWaitMs: MADE });
    assert.ok(made && fs.existsSync(made));
  } finally {
    await cleanUp(dir);
  }
});

test("right after a start, before ffmpeg has said what it can do: sizes on the disk are sent, and a drawn name is not put on a black box", { skip: !config.FFMPEG }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivstart-"));
  const at = require.resolve("../src/lib/imgvariant");
  const real = require.cache[at];
  const asked = [];
  t.mock.method(require("child_process"), "execFile", (cmd, args, o, cb) => { asked.push({ what: args[1], cb }); });
  const started = () => { delete require.cache[at]; return require(at); };
  try {
    const src = path.join(dir, "name.png");
    execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=600x240:rate=1:duration=1,format=rgba,colorchannelmixer=aa=0.5", "-frames:v", "1", src]);
    const now = started();
    const how = { maxWaitMs: 50 };
    assert.equal(await now.variant(src, 256, how), null);
    assert.equal(how.shed, true, "the original, for a minute only");
    assert.equal(now._internals.inflight.size, 0, "nothing is made of it yet");
    // (the machine was too busy for an answer in time)
    asked.find((a) => a.what === "-encoders").cb(Object.assign(new Error("timed out"), { killed: true }));
    const again = asked.filter((a) => a.what === "-encoders");
    assert.equal(again.length, 2);
    const waits = now.variant(src, 256, { maxWaitMs: MADE });
    setTimeout(() => again[1].cb(null, " V....D libwebp              libwebp WebP image"), 20);
    const made = await waits;
    assert.match(made, /\.webp$/);
    // the next start
    assert.equal(await started().variant(src, 256, { maxWaitMs: 50 }), made);
  } finally {
    require.cache[at] = real;
    await cleanUp(dir);
  }
});

// Waiting is bounded by time too (server round, 2026-10-18): a request whose
// variant is not made in time gets the nearest size already made, or the
// original, at once — marked shed — and the variant is still made, once.
test("a variant not made in time: the original (or the nearest size) at once, shed; made in the background for next time", { skip: !config.FFMPEG }, async () => {
  await probeLanded(); // (the answer changes the name a variant gets)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ivwait-"));
  try {
    const src = path.join(dir, "poster.jpg");
    execFileSync(config.FFMPEG, ["-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=size=600x900:rate=1:duration=1", "-frames:v", "1", src]);
    iv.forget();
    // no size of it made yet, and no time to wait: the original
    const o1 = {};
    const t0 = Date.now();
    assert.equal(await iv.variant(src, 256, { ...o1, maxWaitMs: 0 }), null);
    const o2 = { maxWaitMs: 0 };
    assert.equal(await iv.variant(src, 256, o2), null);
    assert.equal(o2.shed, true, "marked: the route caches it for a minute only");
    assert.ok(Date.now() - t0 < 1000, "at once");
    // the encode went on, once: the next ask (with time) finds it made
    assert.ok(iv._internals.inflight.size <= 1);
    const made = await iv.variant(src, 256, { maxWaitMs: MADE });
    assert.ok(made && fs.existsSync(made) && /-w256\./.test(made));
    // another width, no time to wait: the nearest size already made
    const o3 = { maxWaitMs: 0 };
    assert.equal(await iv.variant(src, 480, o3), made, "the 256 stands in for the 480 meanwhile");
    assert.equal(o3.shed, true);
    const made480 = await iv.variant(src, 480, { maxWaitMs: MADE });
    assert.ok(/-w480\./.test(made480));
    // and a smaller one prefers the size that still covers its box
    assert.equal(iv._internals.nearest(src, 352, 0, ""), made480);
    assert.equal(iv._internals.nearest(src, 1280, 0, ""), made480, "nothing bigger: the biggest there is");
    assert.ok(iv._internals.waitStats.waited >= 3);
  } finally {
    iv.forget();
    await cleanUp(dir);
  }
});
