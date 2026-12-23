// media/backdrop.js: a small background is swapped for TMDB's full HD one, a big one never.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { isOne, betterThan, widthOf } = require("../src/media/backdrop");

const URL_ = "https://images.metahub.space/background/medium/tt1757678/img";
const jpeg = (w) => Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 17, 8, 4, 56, w >> 8, w & 255, 3, 0, 0, 0, 0]);
const found = (kind) => async () => ({ movie_results: [], tv_results: [], [kind]: [{ backdrop_path: "/a.jpg" }] });

test("only metahub's background of a title is one", () => {
  assert.equal(isOne(URL_), true);
  assert.equal(isOne("https://images.metahub.space/poster/medium/tt1757678/img"), false);
  assert.equal(isOne("https://image.tmdb.org/t/p/w1280/a.jpg"), false);
});

test("the width comes from the picture itself", () => {
  assert.equal(widthOf(jpeg(1280)), 1280);
  assert.equal(widthOf(jpeg(1920)), 1920);
  const webp = Buffer.alloc(40);
  webp.write("RIFF....WEBPVP8 ", "latin1");
  webp.writeUInt16LE(1280, 26);
  assert.equal(widthOf(webp), 1280);
  assert.equal(widthOf(Buffer.from("RIFF....WEBP")), null);
});

test("a small one is swapped, for a film and for a show; a full one or an unknown title is kept", async () => {
  const full = "https://image.tmdb.org/t/p/w1920_and_h1080_bestv2/a.jpg";
  assert.equal(await betterThan(URL_, jpeg(1280), found("movie_results")), full);
  assert.equal(await betterThan(URL_, jpeg(1279), found("tv_results")), full);
  assert.equal(await betterThan(URL_, jpeg(1920), () => assert.fail("nothing to ask")), null);
  const large = "https://images.metahub.space/background/large/tt1757678/img";
  assert.equal(await betterThan(URL_, jpeg(1280), async () => ({})), large, "TMDB has none: metahub's large one");
  assert.equal(await betterThan(URL_, jpeg(1280), async () => { throw new Error("away"); }), large);
  assert.equal(await betterThan(large, jpeg(1280), async () => ({})), null, "that one is small too: kept");
});
