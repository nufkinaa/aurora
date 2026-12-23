// public/js/aim.js: which part of a wide picture a tall window shows. The apps' PictureSense.kt has the same,
// and PictureSenseTest.kt the same made-up pictures with the same answers: change one, change both.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");

const W = 384, H = 216;
const rgba = (f) => {
  const px = new Uint8ClampedArray(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) px.set([...f(x, y), 255], (y * W + x) * 4);
  return px;
};
const NIGHT = [16, 16, 24];
const person = (from, to) => (x, y) => x >= from && x <= to && y >= 32 && y <= 186;
const face = (x, y) => (((x >> 2) * 7 + (y >> 2) * 13) % 5 < 2 ? [120, 70, 55] : [216, 160, 136]);
const coat = (x, y) => (((x >> 2) * 5 + (y >> 2) * 3) % 7 < 3 ? [30, 60, 120] : [70, 110, 190]);
const wall = (x, y) => [150, 122, 98].map((c) => c + (((x >> 2) * 3 + (y >> 2) * 5) % 4));
// the same light and dark, sharp or softened over 48 pixels
const sharp = (x) => { const v = Math.floor(x / 24) % 2 ? 150 : 60; return [v, v, v]; };
const soft = (x) => { const k = x % 48, v = 60 + Math.round((90 * (k < 24 ? k : 48 - k)) / 24); return [v, v, v]; };

test("a wide picture shows what it is of", async () => {
  const { aimAt } = await import("../public/js/aim.js");
  const at = (f, seen = 0.36) => Math.round(aimAt(rgba(f), W, H, seen) * 1000) / 1000;
  const right = person(264, 323), left = person(48, 107), mid = person(168, 227);
  assert.deepEqual({
    plain: at(() => NIGHT),
    faceRight: at((x, y) => (right(x, y) ? face(x, y) : NIGHT)),
    faceLeft: at((x, y) => (left(x, y) ? face(x, y) : NIGHT)),
    turned: at((x, y) => (right(x, y) ? face(x, y) : NIGHT), 0.6),
    // a wall the colour of skin, and somebody in blue before it (it showed the wall, "East of Eden")
    wall: at((x, y) => (mid(x, y) ? coat(x, y) : wall(x, y))),
    wallRight: at((x, y) => (right(x, y) ? coat(x, y) : wall(x, y))),
    // two of them, at both ends: one of them, not the nothing in the middle
    both: at((x, y) => (left(x, y) || person(276, 335)(x, y) ? coat(x, y) : NIGHT)),
    // the side that is in focus
    focus: at((x) => (x < 192 ? soft(x) : sharp(x))),
  }, { plain: 0.5, faceRight: 0.745, faceLeft: 0.224, turned: 0.698, wall: 0.5, wallRight: 0.734, both: 0.766, focus: 0.703 });
});
