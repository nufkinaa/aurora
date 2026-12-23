// lib/logoink.js: a drawn name that comes in black or dark blue is made readable on the night, and its empty margin cut off, once.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../src/config");
const { readable, forget, isLogo, inkOf, cropOf, WHITE, LIGHTER, PART } = require("../src/lib/logoink");

const ink = (...rgba) => inkOf(Buffer.concat(Array(50).fill(Buffer.from(rgba))));
test("black turns white, dark blue lighter; white, gold and a deep red stay", () => {
  assert.equal(ink(10, 10, 12, 255), WHITE);
  assert.equal(ink(20, 50, 170, 255), LIGHTER);
  for (const c of [[255, 255, 255], [190, 150, 60], [225, 25, 30]]) assert.equal(ink(...c, 255), null, String(c));
  assert.equal(ink(10, 10, 12, 60), null, "nearly see-through: nothing to judge");
});

test("half white, half black: the black half turns white; an outline or a plate behind the letters stays", () => {
  const pic = (at) => { const b = Buffer.alloc(100 * 40 * 4); for (let y = 0; y < 40; y++) for (let x = 0; x < 100; x++) { const c = at(x, y); if (c != null) b.set([c, c, c, 255], (y * 100 + x) * 4); } return b; };
  const letters = (x) => x % 10 < 6;
  assert.equal(inkOf(pic((x) => (letters(x) ? (x < 60 ? 255 : 8) : null)), 100), PART);
  assert.equal(inkOf(pic((x) => (letters(x) ? 255 : 8)), 100), null, "on a black plate");
  assert.equal(inkOf(pic((x) => (letters(x) ? 255 : x % 10 < 8 ? 8 : null)), 100), null, "with a black shadow");
  assert.equal(inkOf(pic((x) => (letters(x) ? (x < 90 ? 255 : 8) : null)), 100), null, "a little of it");
});

test("an empty margin is cut off; a drawing that fills its picture is left alone", () => {
  const pic = (w, h, on) => { const b = Buffer.alloc(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y)) b[(y * w + x) * 4 + 3] = 255; return b; };
  assert.equal(cropOf(pic(100, 40, () => true), 100), null);
  assert.equal(cropOf(pic(100, 40, () => false), 100), null, "nothing is drawn");
  assert.equal(cropOf(pic(100, 40, (x, y) => x >= 21 && x < 79 && y >= 11 && y < 29), 100), "crop=w=iw*0.6000:h=ih*0.5000:x=iw*0.2000:y=ih*0.2500");
});

test("only a title's drawn name is looked at", () => {
  assert.equal(isLogo("https://images.metahub.space/logo/medium/tt11280740/img"), true);
  assert.equal(isLogo("https://images.metahub.space/background/medium/tt11280740/img"), false);
});

test("a dark name ffmpeg could not look at just now is looked at again, and kept by no screen meanwhile", async (t) => {
  const extart = require("../src/lib/extart");
  const { judged } = require("../src/lib/logoink");
  const url = "https://images.metahub.space/logo/medium/tt4242424/img";
  const file = extart.fileOf(url);
  fs.writeFileSync(file, Buffer.alloc(2000, 1));
  t.after(() => { for (const f of [file, `${file}.ink`]) fs.rmSync(f, { force: true }); forget(file); });
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const had = config.FFMPEG;
  config.FFMPEG = had || "ffmpeg";
  t.after(() => { config.FFMPEG = had; });
  let busy = true;
  t.mock.method(require("../src/lib/spawner"), "run", async (_cmd, args) => {
    if (busy) return { code: null, timedOut: true, stdout: Buffer.alloc(0), stderr: "" };
    const out = args[args.length - 1];
    if (out !== "-") fs.writeFileSync(out, "white");
    return { code: 0, stdout: Buffer.concat(Array(240 * 40).fill(Buffer.from([10, 10, 12, 255]))), stderr: "" };
  });
  const opts = {};
  assert.equal((await extart.makeSize(url, null, opts)).file, file);
  assert.equal(opts.shed, true);
  busy = false;
  t.mock.timers.tick(10 * 60 * 1000);
  const later = {};
  assert.equal((await extart.makeSize(url, null, later)).file, `${file}.ink`);
  assert.equal(later.shed, undefined);
  assert.ok(judged(file));
});

test("the readable one is made beside the picture, once, and what is see-through stays so", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ink-"));
  const draw = (name, color, box = "x=40:y=20:w=120:h=40") => {
    const f = path.join(dir, name);
    execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", `color=c=black@0:s=200x80,format=rgba,drawbox=${box}:color=${color}:t=fill:replace=1`, "-frames:v", "1", "-f", "image2", "-c:v", "png", f], { windowsHide: true });
    return f;
  };
  const pixel = (f, x, y) => [...execFileSync(config.FFMPEG, ["-v", "error", "-i", f, "-vf", `crop=1:1:${x}:${y},format=rgba`, "-f", "rawvideo", "-"], { windowsHide: true })];
  const size = (f) => execFileSync(config.FFPROBE, ["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", f], { windowsHide: true }).toString().trim().split(",").map(Number);
  const near = ([w, h], W, H) => assert.ok(w >= W && w <= W + 3 && h >= H && h <= H + 3, `${w} x ${h}, not ${W} x ${H}`);
  try {
    const black = draw("a.img", "0x0a0a0a", "x=0:y=0:w=120:h=80");
    const out = await readable(black);
    assert.equal(out, `${black}.ink`);
    assert.deepEqual(pixel(out, 60, 40), [255, 255, 255, 255]);
    near(size(out), 120, 80);
    assert.equal(await readable(black), out);
    const mid = await readable(draw("c.img", "white"));
    near(size(mid), 120, 40); // its margin is gone
    const white = draw("b.img", "white", "x=0:y=0:w=200:h=80");
    assert.equal(await readable(white), white);
    // swept from the disk and fetched again later: looked at again
    fs.unlinkSync(out);
    forget(out);
    assert.equal(await readable(black), out);
    assert.ok(fs.existsSync(out));
    assert.equal(fs.statSync(`${white}.ink`).size, 0, "looked at once");
    assert.equal(await readable(path.join(dir, "gone.img")), path.join(dir, "gone.img"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
});
