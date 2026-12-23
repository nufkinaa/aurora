// lib/blurup.js: which picture addresses an answer carries, what the server
// can make a placeholder for, and that a client which did not ask is left alone.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const blur = require("../src/lib/blurup");
const { collect, localUrl, mem } = blur._internals;

test("collect finds cover / poster / backdrop at any depth, once each", () => {
  const out = new Set();
  collect({ rows: [{ items: [{ cover: "/img/a1", backdrop: "https://x.example/b.jpg", title: "T" }, { cover: "/img/a1", poster: "/img/meta/p.jpg" }] }], hero: { backdrop: "" } }, out);
  assert.deepEqual([...out], ["/img/a1", "https://x.example/b.jpg", "/img/meta/p.jpg"]);
});

test("localUrl maps a picture to this server's own image routes", () => {
  assert.equal(localUrl("/img/abc123"), "/img/abc123?w=240");
  assert.equal(localUrl("/img/meta/x.jpg"), "/img/meta/x.jpg?w=240");
  assert.equal(localUrl("/img/still/abc?t=4"), "/img/still/abc?t=4");
  assert.match(localUrl("https://images.metahub.space/poster/small/tt1/img"), /^\/img\/ext\?u=https%3A%2F%2Fimages\.metahub\.space.*&w=240$/);
  assert.equal(localUrl("http://insecure.example/x.jpg"), null);
  assert.equal(localUrl("data:image/png;base64,AAAA"), null);
});

test("annotate returns only what is already known", () => {
  mem.set("/img/known1", "data:image/webp;base64,AAAA");
  const map = blur.annotate({ items: [{ cover: "/img/known1" }, { cover: "data:nope" }] });
  assert.deepEqual(map, { "/img/known1": "data:image/webp;base64,AAAA" });
  assert.equal(blur.annotate({ items: [{ title: "no pictures" }] }), null);
});

test("the middleware leaves a client that did not ask, arrays, and non-GETs alone", () => {
  mem.set("/img/known2", "data:image/webp;base64,BBBB");
  const run = (req, body) => {
    let sent;
    const res = { statusCode: 200, json: (b) => { sent = b; } };
    blur.middleware({ method: "GET", path: "/api/home", get: () => undefined, ...req }, res, () => {});
    res.json(body);
    return sent;
  };
  const body = { items: [{ cover: "/img/known2" }] };
  assert.equal(run({}, body)._blur, undefined);
  assert.deepEqual(run({ get: (h) => (h === "X-Blur" ? "1" : undefined) }, body)._blur, { "/img/known2": "data:image/webp;base64,BBBB" });
  assert.equal(body._blur, undefined, "the route's own object is not mutated");
  assert.equal(run({ method: "POST", get: () => "1" }, body)._blur, undefined);
  assert.equal(run({ path: "/api/admin/people", get: () => "1" }, body)._blur, undefined);
  assert.ok(Array.isArray(run({ get: () => "1" }, [{ cover: "/img/known2" }])));
});

// Only what a screen draws first is made (2026-10-18, server round): an
// answer naming thousands of pictures queued every one of them, and a film's
// backdrop (its still, cut from the video) was made just for a placeholder.
test("annotate asks for the first MAX_PER_RESPONSE pictures only; the rest are looked up in memory", () => {
  const { queued, MAX_PER_RESPONSE } = blur._internals;
  queued.clear();
  mem.set("/img/late-known", "data:image/webp;base64,CCCC");
  const items = Array.from({ length: MAX_PER_RESPONSE * 3 }, (_, i) => ({ cover: `/img/lazy${i}` }));
  items.push({ cover: "/img/late-known" });
  const map = blur.annotate({ items });
  // asked for: the first MAX_PER_RESPONSE, in order; none past them
  assert.equal(queued.size, MAX_PER_RESPONSE);
  assert.ok(queued.has("/img/lazy0") && queued.has(`/img/lazy${MAX_PER_RESPONSE - 1}`));
  assert.ok(!queued.has(`/img/lazy${MAX_PER_RESPONSE}`));
  // …but a placeholder already in memory still rides along, wherever it is
  assert.deepEqual(map, { "/img/late-known": "data:image/webp;base64,CCCC" });
  queued.clear();
});

test("a film's still is not made for its placeholder: no /img/still/ is queued until the still exists", () => {
  const { queued, stillMade } = blur._internals;
  queued.clear();
  assert.equal(stillMade("/img/still/0123456789ab"), false, "an id the library does not know");
  assert.equal(blur.get("/img/still/0123456789ab"), null);
  assert.equal(queued.has("/img/still/0123456789ab"), false);
  // other pictures are not held back by this
  assert.equal(stillMade("/img/abc"), true);
  assert.equal(stillMade("https://images.metahub.space/poster/small/tt1/img"), true);
  // known placeholders are answered as before
  mem.set("/img/still/feedfacecafe", "data:image/webp;base64,DDDD");
  assert.equal(blur.get("/img/still/feedfacecafe"), "data:image/webp;base64,DDDD");
  queued.clear();
});

test("the folder keeps to so many: those not wanted for longest go, one that a screen was sent stays", async (t) => {
  const fs = require("fs");
  const path = require("path");
  const crypto = require("crypto");
  const { make } = blur._internals;
  const cap = blur._internals.cap || {}; // (before there was one: nothing ever went)
  const dir = path.join(require("../src/config").CACHE_DIR, "blur");
  const fileOf = (u) => path.join(dir, crypto.createHash("md5").update(u).digest("hex") + ".b64");
  const until = async (ok) => { for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 20)); };
  for (const n of fs.readdirSync(dir)) fs.rmSync(path.join(dir, n));
  const was = { ...cap };
  t.after(() => Object.assign(cap, was));
  Object.assign(cap, { max: 11, down: 11, every: 10 });
  t.mock.method(globalThis, "fetch", async () => new Response(Buffer.alloc(100), { status: 200 }));
  t.mock.method(require("../src/lib/spawner"), "run", async () => ({ code: 0, stdout: Buffer.alloc(60, 1) }));
  const config = require("../src/config");
  const ffmpeg = config.FFMPEG;
  config.FFMPEG = "ffmpeg";
  t.after(() => { config.FFMPEG = ffmpeg; });
  // made long ago: one that a screen is sent again today, one that nobody wanted since
  const long = new Date(Date.now() - 90 * 86400000);
  for (const u of ["/img/wanted", "/img/forgotten"]) {
    fs.writeFileSync(fileOf(u), "data:image/webp;base64,AAAA");
    fs.utimesSync(fileOf(u), long, long);
  }
  blur.get("/img/wanted");
  await until(() => fs.statSync(fileOf("/img/wanted")).mtimeMs > long.getTime() + 1000);
  for (let i = 0; i < 10; i++) { await make(`/img/new${i}`); await until(() => fs.existsSync(fileOf(`/img/new${i}`))); await new Promise((r) => setTimeout(r, 15)); }
  await until(() => fs.readdirSync(dir).length <= 11);
  assert.equal(fs.readdirSync(dir).length, 11);
  assert.equal(fs.existsSync(fileOf("/img/forgotten")), false);
  assert.equal(fs.existsSync(fileOf("/img/wanted")), true);
});
