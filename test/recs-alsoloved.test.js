// "People who loved this also loved …" (src/media/recs/alsoloved.js, made by
// tools/alsoloved/build.js): the file from ratings to lists, and what it may
// and may not do to a list. Synthetic ratings, no real data.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const also = require("../src/media/recs/alsoloved");
const build = require("../tools/alsoloved/build");

const tt = (n) => `tt${String(n).padStart(7, "0")}`;
let dir;
let file; // decoded
// Films 1–10 are loved by one half of 400 people, 11–20 by the other; each
// half gives the other's films 2 stars. Film 21 has too few ratings to count.
test.before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-alsoloved-"));
  const lines = ["userId,movieId,rating,timestamp"];
  for (let u = 1; u <= 400; u++) {
    for (let m = 1; m <= 20; m++) {
      if (m > 1 && (u * 7 + m * 3) % 11 === 0) continue; // nobody has seen everything
      const mine = (m <= 10) === (u % 2 === 0);
      lines.push(`${u},${m},${mine ? (m % 2 ? "4.5" : "5.0") : "2.0"},${1500000000 + u}`);
    }
    if (u < 9) lines.push(`${u},21,5.0,1500000000`);
  }
  fs.writeFileSync(path.join(dir, "ratings.csv"), lines.join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "links.csv"), "movieId,imdbId,tmdbId\n" + Array.from({ length: 21 }, (_, i) => `${i + 1},${String(i + 1).padStart(7, "0")},${i + 1}`).join("\n") + "\n");
  const ratings = await build.readRatings(path.join(dir, "ratings.csv"));
  assert.equal(ratings.users, 400);
  assert.equal(ratings.film.length, lines.length - 1);
  assert.deepEqual([...ratings.half.subarray(0, 3)], [4, 4, 4], "2.0 stars = four halves");
  fs.writeFileSync(path.join(dir, "alsoloved.bin"), build.make(ratings, build.readLinks(path.join(dir, "links.csv"))));
  file = also.format.decode(fs.readFileSync(path.join(dir, "alsoloved.bin")));
});
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const neighbours = (n) => {
  const f = file.at.get(n);
  return [...file.near.subarray(f * file.K, (f + 1) * file.K)].filter((x) => x !== also.format.NONE).map((x) => [...file.at].find(([, i]) => i === x)[0]);
};

test("the file: a film's neighbours are the ones the same people loved", () => {
  assert.equal(file.head.films, 20);
  assert.ok(!file.at.has(21), "a handful of ratings is not enough");
  assert.deepEqual(neighbours(3).sort((a, b) => a - b), [1, 2, 4, 5, 6, 7, 8, 9, 10]);
  assert.ok(neighbours(14).every((n) => n > 10));
});

// a list as rank.scoreAll leaves it: 20 known films (the wrong half first),
// with a series and a new film among them
const listOf = (ids) => ids.map((id, i) => ({ id, score: 1 - i / 100, nearest: [] }));
const LIST = listOf([tt(15), tt(9001), tt(16), tt(17), tt(9002), tt(18), tt(19), tt(20), tt(4), tt(5), tt(6), tt(7), tt(8), tt(9), tt(10)]);
const liked = (ids, eff = 2) => ids.map((id) => ({ id, eff, title: `Film ${Number(id.slice(2))}` }));

test("films loved by people of the same taste move up; what the file has never heard of stays where it was", () => {
  const out = also.reorder(LIST, { pos: liked([tt(1), tt(2), tt(3)]), neg: [] }, file);
  assert.deepEqual(out.map((s) => s.id).sort(), LIST.map((s) => s.id).sort(), "the same titles");
  assert.deepEqual(out.map((s) => s.score), LIST.map((s) => s.score), "the places keep their scores: every rule after this sees the same numbers");
  assert.equal(out[1], LIST[1]);
  assert.equal(out[4], LIST[4]);
  const first = (l) => l.filter((s) => Number(s.id.slice(2)) < 100).slice(0, 7).filter((s) => Number(s.id.slice(2)) <= 10).length;
  assert.ok(first(out) >= first(LIST) + 3, `${first(LIST)} -> ${first(out)} of the right half among the first 7`);
  const why = out.find((s) => s.alsoLoved);
  assert.match(why.alsoLoved, /^People who loved Film [123] also loved this$/);
  assert.ok(Number(why.id.slice(2)) <= 10);
});

test("a film only changes places with films about as famous", () => {
  // the file's films are in order of fame; bands are 1/64, 1/64, 1/32 … 1/2
  const F = 256;
  const K = 1;
  const data = also.format.decode(also.format.encode({
    films: Uint32Array.from({ length: F }, (_, i) => i + 1), loud: new Float32Array(F).fill(1),
    near: Uint16Array.from({ length: F }, (_, i) => F - 1 - i), sim: new Uint8Array(F).fill(200), pub: Uint8Array.from({ length: F }, (_, i) => (i * 37) % 256), meta: {},
  }));
  const list = listOf(Array.from({ length: F - 3 }, (_, i) => tt(((i * 101) % (F - 3)) + 4)));
  const out = also.reorder(list, { pos: liked([tt(1), tt(2), tt(3)]), neg: [] }, data);
  assert.notDeepEqual(out.map((s) => s.id), list.map((s) => s.id));
  const rank = new Map([...list].map((s) => Number(s.id.slice(2))).sort((a, b) => a - b).map((n, i) => [tt(n), i]));
  const band = (s) => Math.max(0, Math.floor(Math.log2((rank.get(s.id) * 64) / list.length)) + 1);
  assert.deepEqual(out.map(band), list.map(band));
  assert.equal(K, data.K);
});

test("nothing to go by: the very same list", () => {
  const model = { pos: liked([tt(1), tt(2), tt(3)]), neg: [] };
  assert.equal(also.reorder(LIST, model, null), LIST, "no file");
  assert.equal(also.reorder(LIST, { pos: liked([tt(1), tt(2), tt(9001)]), neg: [] }, file), LIST, "two films it knows are too few");
  assert.equal(also.reorder([], model, file).length, 0);
});

test("somebody known mostly by their series hears less of it", () => {
  const moved = (pos) => also.reorder(LIST, { pos, neg: [] }, file).filter((s, i) => s.id !== LIST[i].id).length;
  const films = liked([tt(1), tt(2), tt(3)], 1);
  assert.ok(moved([...films, ...liked([tt(9003), tt(9004), tt(9005)], 30)]) < moved(films));
});

test("the file on the server: missing, broken, new", async () => {
  const at = path.join(dir, "live.bin");
  await also.refresh(at);
  assert.equal(also.ready(), false);
  const warn = console.warn;
  const said = [];
  console.warn = (m) => said.push(m);
  try {
    fs.writeFileSync(at, fs.readFileSync(path.join(dir, "alsoloved.bin")).subarray(0, 500));
    await also.refresh(at);
    await also.refresh(at);
    assert.equal(also.ready(), false);
    assert.equal(said.length, 1, "said once");
  } finally { console.warn = warn; }
  fs.copyFileSync(path.join(dir, "alsoloved.bin"), at);
  assert.equal(await also.refresh(at), true);
  assert.equal(also.status().films, 20);
  assert.equal(await also.refresh(at), false, "not read again");
  fs.rmSync(at);
  await also.refresh(at);
  assert.equal(also.ready(), false, "taken away: off");
});
