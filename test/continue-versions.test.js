// Continue watching, for a film with two files whose IMDb id nobody knows (somebody's own
// video, a name no catalogue has): one film, one card, whichever file was played.
"use strict";
const { test, before, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const scanner = H.S("media/scanner");
const profiles = H.S("profiles");
const me = "p-dana";
let film;
before(() => {
  const dir = path.join(H.movies, "Our Summer (2023)");
  fs.mkdirSync(dir, { recursive: true });
  for (const n of ["Our Summer (2023) 1080p.mp4", "Our Summer (2023) 720p.mp4"]) fs.writeFileSync(path.join(dir, n), Buffer.alloc(1000, 1));
  profiles._internals.store.data.profiles.push({ id: me, name: "Dana", color: "#112233", avatar: "x" });
  scanner.scan();
  film = scanner.index.movies[0];
  assert.equal(film.copies.length, 1);
});
beforeEach(() => { for (const id of [film.id, film.copies[0]]) profiles.clearProgress(me, id); });
const row = () => profiles.continueWatching(me).map((c) => c.id);

test("begun in one file, gone on with in the other: one card, the one played last", () => {
  profiles.setProgress(me, film.copies[0], 600, 6000);
  profiles._internals.store.data.state[me].progress[film.copies[0]].updatedAt -= 60000;
  profiles.setProgress(me, film.id, 1500, 6000);
  assert.deepEqual(row(), [film.id]);
});

test("watched to the end in the other file: no card is left of the first", () => {
  profiles.setProgress(me, film.copies[0], 600, 6000);
  profiles._internals.store.data.state[me].progress[film.copies[0]].updatedAt -= 60000;
  profiles.setProgress(me, film.id, 5990, 6000);
  assert.deepEqual(row(), []);
});

test("taken off with the cross: it does not come back with the other file", () => {
  profiles.setProgress(me, film.copies[0], 600, 6000);
  profiles._internals.store.data.state[me].progress[film.copies[0]].updatedAt -= 60000;
  profiles.setProgress(me, film.id, 1500, 6000);
  profiles.clearProgress(me, film.id);
  assert.deepEqual(row(), []);
});
