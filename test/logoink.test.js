// lib/logoink.js: a drawn name that comes in black or dark blue is made readable on the night, once.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const config = require("../src/config");
const { readable, forget, isLogo, inkOf, WHITE, LIGHTER } = require("../src/lib/logoink");

const ink = (...rgba) => inkOf(Buffer.concat(Array(50).fill(Buffer.from(rgba))));
test("black turns white, dark blue lighter; white, gold and a deep red stay", () => {
  assert.equal(ink(10, 10, 12, 255), WHITE);
  assert.equal(ink(20, 50, 170, 255), LIGHTER);
  for (const c of [[255, 255, 255], [190, 150, 60], [225, 25, 30]]) assert.equal(ink(...c, 255), null, String(c));
  assert.equal(ink(10, 10, 12, 60), null, "nearly see-through: nothing to judge");
});

test("only a title's drawn name is looked at", () => {
  assert.equal(isLogo("https://images.metahub.space/logo/medium/tt11280740/img"), true);
  assert.equal(isLogo("https://images.metahub.space/background/medium/tt11280740/img"), false);
});

test("the readable one is made beside the picture, once, and what is see-through stays so", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-ink-"));
  const draw = (name, color) => {
    const f = path.join(dir, name);
    execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", `color=c=black@0:s=200x80,format=rgba,drawbox=x=40:y=20:w=120:h=40:color=${color}:t=fill:replace=1`, "-frames:v", "1", "-f", "image2", "-c:v", "png", f], { windowsHide: true });
    return f;
  };
  const pixel = (f, x, y) => [...execFileSync(config.FFMPEG, ["-v", "error", "-i", f, "-vf", `crop=1:1:${x}:${y},format=rgba`, "-f", "rawvideo", "-"], { windowsHide: true })];
  try {
    const black = draw("a.img", "0x0a0a0a");
    const out = await readable(black);
    assert.equal(out, `${black}.ink`);
    assert.deepEqual([pixel(out, 100, 40), pixel(out, 5, 5)[3]], [[255, 255, 255, 255], 0]);
    assert.equal(await readable(black), out);
    const white = draw("b.img", "white");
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
