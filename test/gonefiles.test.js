// lib/gonefiles.js: what is remembered about deleted files is forgotten two
// weeks later — never because a drive is away.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const { sweep, KEEP_MS } = require("../src/lib/gonefiles");
const { isUnder } = require("../src/lib/libroots");

const DAY = 24 * 3600 * 1000;
const world = ({ files, away = [], roots = ["/m", "/s"] }) => ({
  stat: async (p) => { if (!files.includes(p)) throw Object.assign(new Error("no"), { code: "ENOENT" }); },
  roots: { roots: () => roots.map((dir) => ({ dir })), missing: () => away.map((dir) => ({ dir })), isUnder },
});
const fileOf = (k) => k;

test("a file gone for two weeks is forgotten; one that came back is not", async () => {
  const entries = { "/m/a.srt": {}, "/m/b.srt": {}, "/m/c.srt": {} };
  let now = 1e12;
  let r = await sweep(entries, fileOf, { now, ...world({ files: ["/m/a.srt"] }) });
  assert.equal(r.gone, 2);
  assert.equal(Object.keys(entries).length, 3, "not at once");
  now += 5 * DAY;
  await sweep(entries, fileOf, { now, ...world({ files: ["/m/a.srt", "/m/c.srt"] }) });
  assert.equal(entries["/m/c.srt"].gone, undefined, "it is back");
  now += KEEP_MS;
  r = await sweep(entries, fileOf, { now, ...world({ files: ["/m/a.srt"] }) });
  assert.deepEqual(r.forgotten, ["/m/b.srt"]);
  assert.deepEqual(Object.keys(entries), ["/m/a.srt", "/m/c.srt"]);
});

test("a drive that does not answer is not asked, and the round goes on", async () => {
  const entries = { "/s/1.srt": { gone: 1 }, "/s/2.srt": {}, "/m/a.srt": {}, "/m/b.srt": { gone: 1 } };
  const w = world({ files: ["/m/a.srt"], away: ["/s"] });
  const stat = (p) => (p.startsWith("/s/") ? new Promise(() => {}) : w.stat(p));
  const r = await Promise.race([sweep(entries, fileOf, { now: 1e12, ...w, stat }), new Promise((done) => setTimeout(done, 300))]);
  assert.ok(r, "it waits for ever");
  assert.deepEqual(Object.keys(entries), ["/s/1.srt", "/s/2.srt", "/m/a.srt"]);
});

test("a folder that cannot be read, or shows none of its files, says nothing", async () => {
  const old = { gone: 1 };
  const entries = { "/m/a.srt": {}, "/m/b.srt": { ...old }, "/s/x.srt": { ...old } };
  await sweep(entries, fileOf, { now: 1e12, ...world({ files: ["/m/a.srt"], away: ["/s"] }) });
  assert.ok(entries["/s/x.srt"], "the drive is away");
  assert.equal(entries["/m/b.srt"], undefined);
  await sweep(entries, fileOf, { now: 1e12, ...world({ files: ["/m/a.srt"] }) });
  assert.ok(entries["/s/x.srt"], "an empty mount point");
});
