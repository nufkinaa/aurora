// The addresses of a film's pieces (routes/stream.js, jit): what a player is told when the film,
// the disk or the player itself is not as it was when the list was made.
"use strict";
const { test, before, after, afterEach } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const express = require("express");

const config = require("../src/config");
const scanner = require("../src/media/scanner");
const jit = require("../src/media/jit");
const media = require("./support/media");
const until = require("./support/until");
const J = jit._internals;
const { skip } = media;

const real = { resolve: scanner.resolve, cache: config.CACHE_DIR, tableFor: jit.tableFor, open: fs.promises.open };
let tmp, server, port, closed, n = 0;
before(async () => {
  if (skip) return;
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitroute-"));
  config.CACHE_DIR = path.join(tmp, "cache");
  fs.mkdirSync(config.CACHE_DIR);
  scanner.resolve = (id) => (/^film\d+$/.test(id) ? { kind: "video", path: path.join(tmp, `${id}.mkv`) } : null);
  const app = express();
  app.use((req, res, next) => { res.on("close", () => { closed = req.url; }); next(); });
  app.use(require("../src/routes/stream"));
  server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  port = server.address().port;
});
afterEach(() => {
  jit.tableFor = real.tableFor;
  fs.promises.open = real.open;
  for (const d of [...J.jobs.keys()]) { const j = J.jobs.get(d); j.producers = j.producers.filter((r) => r.pdir); J.dropJob(d); }
});
after(async () => {
  if (skip) return;
  scanner.resolve = real.resolve;
  config.CACHE_DIR = real.cache;
  await new Promise((r) => server.close(r));
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 });
});

const newFilm = () => {
  const id = `film${++n}`;
  fs.copyFileSync(media.steady(), path.join(tmp, `${id}.mkv`));
  return id;
};
const get = (id, name) => new Promise((resolve, reject) => {
  http.get({ port, agent: false, path: `/stream/transcode/${id}/jit/${name}` }, (res) => {
    const parts = [];
    res.on("data", (d) => parts.push(d));
    res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(parts).toString("latin1") }));
  }).on("error", reject);
});
const pieces = async (id) => (await get(id, "index.m3u8")).text.split("\n").filter((l) => l.startsWith("seg"));

test("who leaves while the film's index is still being read: nothing is made for them", { skip }, async () => {
  const id = newFilm();
  let go, asked;
  const reading = new Promise((r) => { asked = r; });
  jit.tableFor = async (...a) => { asked(); await new Promise((r) => { go = r; }); return real.tableFor(...a); };
  const req = http.get({ port, agent: false, path: `/stream/transcode/${id}/jit/seg00005.ts` });
  req.on("error", () => {});
  await reading;
  req.destroy();
  await until(() => closed && closed.includes(id), "the server has seen them go");
  jit.tableFor = real.tableFor;
  go();
  await new Promise((r) => setTimeout(r, 300));
  assert.deepEqual([...J.jobs.keys()], []);
});

test("an index that cannot be read just now is no film without one: 503 (a player leaves the stream for good at a 404)", { skip }, async () => {
  const id = newFilm();
  fs.promises.open = async (f, ...a) => { if (String(f).includes(id)) throw Object.assign(new Error("EBUSY"), { code: "EBUSY" }); return real.open.call(fs.promises, f, ...a); };
  const r = await get(id, "seg00003.ts");
  assert.equal(r.status, 503);
  assert.ok(Number(r.headers["retry-after"]) > 0);
  fs.promises.open = real.open;
  assert.equal((await get(id, "seg00003.ts")).status, 200);
});

test("the film is replaced while somebody is in it: no piece of another place in the new one", { skip }, async () => {
  const id = newFilm();
  const file = path.join(tmp, `${id}.mkv`);
  const list = await pieces(id);
  assert.equal((await get(id, list[3])).status, 200);
  const later = new Date(Date.now() + 5000);
  fs.utimesSync(file, later, later);
  assert.equal((await get(id, list[4])).status, 200, "only touched: it plays on");
  fs.copyFileSync(media.minute(), `${file}.new`);
  await until(() => { try { fs.renameSync(`${file}.new`, file); return true; } catch { return false; } }, "Windows lets go of it (nobody reads it any more)");
  assert.equal((await get(id, list[5])).status, 404);
  assert.equal((await get(id, (await pieces(id))[5])).status, 200, "opened again, it plays");
});
