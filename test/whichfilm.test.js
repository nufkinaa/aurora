// media/whichfilm.js: the film on disk is the one that is as long as the file.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { find, minutesOf, far } = require("../src/media/whichfilm");

const FILMS = {
  1: { title: "Avatar", release_date: "2009-12-16", vote_count: 35000, runtime: 162, imdb_id: "tt0499549" },
  2: { title: "Avatar Aang: The Last Airbender", release_date: "2026-07-24", vote_count: 1500, runtime: 99, imdb_id: "tt18259538" },
  3: { title: "Dune", release_date: "2021-09-15", vote_count: 12000, runtime: 155, imdb_id: "tt1160419" },
  4: { title: "Dune", release_date: "1984-12-14", vote_count: 3000, runtime: 137, imdb_id: "tt0087182" },
  5: { title: "Avatar Spirits", release_date: "2010-01-01", vote_count: 3, runtime: 98, imdb_id: "tt1599280" },
  7: { title: "Amélie", original_title: "Le Fabuleux Destin d'Amélie Poulain", release_date: "2001-04-25", vote_count: 11000, runtime: 122, imdb_id: "tt0211915" },
  6: { title: "The Avatars", release_date: "2013-01-01", vote_count: 900, runtime: 99, imdb_id: "tt3" },
};
// TMDB as far as it is used here: a search finds every film with the first word in it.
const get = async (path, params) => {
  const id = (/^movie\/(\d+)$/.exec(path) || [])[1];
  if (id) return FILMS[id];
  const q = decodeURIComponent(/query=([^&]*)/.exec(params)[1]).toLowerCase();
  const year = (/&year=(\d+)/.exec(params) || [])[1];
  return { results: Object.entries(FILMS).filter(([, f]) => f.title.toLowerCase().replace("é", "e").includes(q) && (!year || f.release_date.startsWith(year))).map(([i, f]) => ({ ...f, id: Number(i) })) };
};
const idOf = async (q) => { const f = await find(q, get); return f && f.imdb_id; };

test("the length tells two films of one name apart", async () => {
  assert.equal(await idOf({ title: "Dune", minutes: 156 }), "tt1160419");
  assert.equal(await idOf({ title: "Dune", minutes: 136 }), "tt0087182");
  assert.equal(await idOf({ title: "Amelie", minutes: 122 }), "tt0211915", "(a folder has no accents)");
});

test('"Avatar Movie" of 99 minutes is Avatar Aang; of 162 it is Avatar', async () => {
  assert.equal(await idOf({ title: "Avatar Movie", minutes: 99 }), "tt18259538");
  assert.equal(await idOf({ title: "Avatar Movie", minutes: 162 }), "tt0499549");
});

test("no film of that length, or not of the folder's year: no answer", async () => {
  assert.equal(await idOf({ title: "Dune", minutes: 190 }), null);
  assert.equal(await idOf({ title: "Dune", year: 1984, minutes: 155 }), null);
  assert.equal(await idOf({ title: "איזה סרט", minutes: 100 }), null);
});

test("lengths as they are written, and how far apart is too far", () => {
  assert.equal(minutesOf("162 min"), 162);
  assert.equal(minutesOf("2h 42min"), 162);
  assert.equal(minutesOf("1h"), 60);
  assert.equal(minutesOf(""), null);
  assert.equal(far(99, 162), true);
  assert.equal(far(155, 162), false); // a PAL copy
});
