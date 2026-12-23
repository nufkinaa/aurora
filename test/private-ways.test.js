// What one person can do or hear that is not theirs, asked of the real routes and the real queue
// (private folder, fake download engine, no network: test/support/home.js).
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const http = require("http");
const path = require("path");
const crypto = require("crypto");
const home = require("./support/home");
const makeEngine = require("./support/fake-engine");

let H, S, D, base, engine, downloads, profiles;
let T = Date.now();
const until = async (fn, what) => {
  for (const end = Date.now() + 15000; ; await new Promise((r) => setTimeout(r, 15))) {
    if (fn()) return;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
  }
};
const post = async (url, body, headers = {}) => {
  const r = await fetch(base + url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const jobOf = (id) => downloads.rawJobs().find((j) => j.id === id);
let n = 0;
const film = (over = {}) => {
  const infoHash = crypto.createHash("sha1").update(`film ${++n}`).digest("hex");
  engine.define(infoHash);
  return { infoHash, fileIdx: 0, type: "movie", imdbId: `tt77${String(n).padStart(5, "0")}`, title: `Private Film ${n}`, year: 2020, quality: "1080p", sizeBytes: 200000, ...over };
};

before(async () => {
  H = home();
  S = H.S;
  downloads = S("media/downloads");
  profiles = S("profiles");
  D = downloads._internals;
  engine = makeEngine({ staging: H.staging, fileProgress: S("media/aria2").fileProgress, speed: 1000, people: 3, length: 200000, keepBytes: true });
  D.setEngine(engine);
  D.seams.auto = false;
  D.seams.probe = async () => null;
  D.seams.clock = () => T;
  D.seams.load = () => ({ watching: 0, streams: 0 });
  D.seams.findSources = async () => { throw new Error("no second sources in this test"); };
  base = await H.listen("routes/downloads");
});

// ---------- the poster sent along with a download ----------

const landed = async (fields) => {
  const { body } = await post("/api/downloads", fields);
  assert.ok(body.job, JSON.stringify(body));
  await until(() => D.active.has(body.job.id), "the download");
  engine.finish(fields.infoHash);
  T += 1000;
  await D.poll();
  await until(() => ["done", "error"].includes(jobOf(body.job.id).status), "the copy into the library");
  assert.equal(jobOf(body.job.id).status, "done", jobOf(body.job.id).error);
  return path.join(path.dirname(jobOf(body.job.id).destPath), "cover.jpg");
};

test("a download's poster is no way to have the server ask an address of the house and show the answer", async () => {
  let asked = 0;
  const router = http.createServer((req, res) => { asked++; res.end("the router's own page"); });
  await new Promise((r) => router.listen(0, "127.0.0.1", r));
  const cover = await landed(film({ poster: `http://127.0.0.1:${router.address().port}/status` }));
  router.close();
  assert.equal(asked, 0, "nobody asked it");
  assert.equal(fs.existsSync(cover), false, "and nothing of it lies in the library");
});

test("the catalogue's poster is the title's cover, as it was", async () => {
  const poster = "https://image.tmdb.org/t/p/w342/private-ways.jpg";
  const was = global.fetch;
  global.fetch = (url, ...rest) => (String(url) === poster ? Promise.resolve(new Response("a picture")) : was(url, ...rest));
  const cover = await landed(film({ poster }));
  global.fetch = was;
  assert.equal(fs.readFileSync(cover, "utf8"), "a picture");
});
