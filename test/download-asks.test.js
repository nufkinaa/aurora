// What becomes of a request: which title it is, whose folder it lands in, what an
// admin's yes and no do to it, and what comes into the library beside the film.
//
// Private server and fake download engine: test/support/home.js, fake-engine.js.
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let S, H, downloads, D, config, scanner;
let engine;
let T = Date.now();
let sources = {};
const MIN = 60 * 1000;

const HASH = (c) => String(c).repeat(40).slice(0, 40);
const flush = async (n = 8) => { for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r)); };
const until = async (fn, what, ms = 15000) => {
  const end = Date.now() + ms;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 15));
  }
};

before(() => {
  H = home();
  S = H.S;
  config = S("config");
  downloads = S("media/downloads");
  scanner = S("media/scanner");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3 });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null;
  D.seams.clock = () => T;
  D.seams.wall = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async (job) => ({ imdbId: job.imdbId, streams: sources[job.imdbId] || [] });
  config.DOWNLOAD_RACE = false;
});

const reset = async () => {
  for (const j of downloads.rawJobs()) downloads.remove(j.id);
  await flush();
  engine.reset();
  D.store.data.length = 0;
  sources = {};
  config.DOWNLOAD_MIN_FREE_PERCENT = 0;
  T += 24 * 3600e3;
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
let n = 0;
const film = (hash, over = {}) => ({ infoHash: hash, fileIdx: 0, type: "movie", imdbId: `tt77${String(++n).padStart(5, "0")}`, title: `Asked Film ${n}`, year: 2020, quality: "1080p", sizeBytes: 100000, seeders: 50, profile: "aaaaaaaaaaaa", ...over });
const episode = (hash, over = {}) => film(hash, { type: "show", imdbId: "tt7700999", title: "Asked Show", year: 2019, season: 1, episode: 2, ...over });
const ask = async (fields) => {
  const r = downloads.create(fields);
  assert.ok(r.job && !r.error && !r.alreadyAvailable, JSON.stringify(r).slice(0, 300));
  await flush();
  return r.job.id;
};
const land = async (hash, id) => {
  engine.finish(hash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(id).status), "the copy into the library");
  await flush();
  assert.equal(jobOf(id).status, "done", jobOf(id).error || "");
  return jobOf(id);
};
const run = async (seconds, step = 10) => {
  for (let s = 0; s < seconds; s += step) { T += step * 1000; await D.poll(); await flush(); }
};
const inLibrary = (...at) => path.join(config.LIBRARIES.movies[0], ...at);
const put = (file, text = "x") => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

// ====================================================================

test("another film of the same name is no film that is here: the Dune of 1984 comes although 2021's is in the library", async () => {
  await reset();
  put(inLibrary("Dune (2021)", "Dune (2021).mkv"));
  scanner.scan();
  const [A, B] = ["a", "b"].map(HASH);
  engine.define(A);
  engine.define(B);
  const id = await ask(film(A, { title: "Dune", year: 1984, imdbId: "tt0087182" }));
  assert.equal(jobOf(id).status, "downloading");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 2021, imdbId: "tt1160419" })).alreadyAvailable, "the one that is here is not fetched again");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 2022, imdbId: "tt1160419" })).alreadyAvailable, "nor when two lists are a year apart about it");
  S("media/imdb").remember("Dune", "movie", 2021, "tt1160419");
  assert.ok(downloads.create(film(B, { title: "Dune", year: 1999, imdbId: "tt1160419" })).alreadyAvailable, "the id says it is the same, whatever the year");
});
