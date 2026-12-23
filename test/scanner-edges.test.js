// The library as it is met in houses: several disks with the same folders on them, a
// drive that fails while it is read, files that are still being copied, names nobody
// planned for.
"use strict";
const { test, beforeEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const H = require("./support/home")();
const scanner = H.S("media/scanner");
const metadata = H.S("media/metadata");
const idpins = H.S("media/idpins");

const { movies, shows } = H;
const put = (...p) => {
  const f = path.join(...p);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, path.basename(f));
  return f;
};
const empty = (dir) => { for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n), { recursive: true, force: true }); };
const film = (title) => scanner.index.movies.find((m) => m.title === title);
const show = (title) => scanner.index.shows.find((s) => s.title === title);
const numbers = (s) => s.seasons.flatMap((x) => x.episodes.map((e) => `${e.season}x${e.episode} ${e.title}`));
const second = path.join(H.root, "disk2", "movies");
const secondShows = path.join(H.root, "disk2", "shows");

beforeEach(() => {
  H.config.LIBRARIES.movies = [movies];
  H.config.LIBRARIES.shows = [shows];
  for (const d of [movies, shows, second, secondShows]) { fs.mkdirSync(d, { recursive: true }); empty(d); }
  scanner.scan();
});

// While fn runs, reading `dir` fails the way a drive does that stopped answering
const failing = async (dir, code, fn) => {
  const real = fs.readdirSync;
  fs.readdirSync = (d, ...a) => { if (String(d) === dir) throw Object.assign(new Error(code), { code }); return real(d, ...a); };
  try { return await fn(); } finally { fs.readdirSync = real; }
};

test("a drive that fails in the middle of the walk deletes nothing: the titles stay, their ids and lengths too", async () => {
  const f = put(movies, "Alpha (2001)", "Alpha (2001).mkv");
  put(movies, "Beta (2002)", "Beta (2002).mkv");
  put(shows, "Gamma", "Season 1", "Gamma S01E01.mkv");
  metadata._store.data[f] = { v: 6, mtime: 1, duration: 5400, subtitleStreams: [], audioStreams: [] };
  idpins.pin(f, "0123456789ab", path.join(movies, "Alpha (2001)", "old.mkv"), Date.now() - 2 * 3600e3); // a replaced copy keeps the title's id
  scanner.scan();
  assert.equal(film("Alpha").id, "0123456789ab");
  for (const [dir, code] of [[path.dirname(f), "EIO"], [movies, "ETIMEDOUT"], [path.join(shows, "Gamma", "Season 1"), "EIO"]]) {
    await failing(dir, code, () => { put(movies, `New ${code} (2003)`, "n.mkv"); scanner.scan(); });
    assert.deepEqual([film("Alpha")?.id, !!film("Beta"), show("Gamma")?.episodeCount], ["0123456789ab", true, 1], `${code} on ${dir}`);
    assert.equal(film("Alpha").duration, 5400);
  }
  scanner.scan();
  assert.ok(film("New EIO") && film("New ETIMEDOUT"), "readable again: read again");
  // a folder that is really gone is gone
  fs.rmSync(path.dirname(f), { recursive: true });
  scanner.scan();
  assert.equal(film("Alpha"), undefined);
});
