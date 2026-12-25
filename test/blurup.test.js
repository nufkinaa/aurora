// lib/blurup.js: which picture addresses an answer carries, what the server
// can make a placeholder for, and that a client which did not ask is left alone.
"use strict";
const test = require("node:test");
const assert = require("node:assert");
const blur = require("../src/lib/blurup");
const { collect, mayHave, fileOf, mem } = blur._internals;

test("collect finds cover / poster / backdrop at any depth, once each", () => {
  const out = new Set();
  collect({ rows: [{ items: [{ cover: "/img/a1", backdrop: "https://x.example/b.jpg", title: "T" }, { cover: "/img/a1", poster: "/img/meta/p.jpg" }] }], hero: { backdrop: "" } }, out);
  assert.deepEqual([...out], ["/img/a1", "https://x.example/b.jpg", "/img/meta/p.jpg"]);
});

test("a placeholder is made of this server's own pictures and of those it may fetch, from the file on this disk", async (t) => {
  for (const u of ["/img/abc123", "/img/meta/x.jpg", "/img/still/abc", "/img/poster/tt0111161?type=movie&t=A%20film&y=1994", "https://images.metahub.space/poster/small/tt1/img"]) assert.ok(mayHave(u), u);
  for (const u of ["http://insecure.example/x.jpg", "https://elsewhere.example/x.jpg", "data:image/png;base64,AAAA", "/img/../config.json"]) assert.ok(!mayHave(u), u);

  const extart = require("../src/lib/extart");
  const scanner = require("../src/media/scanner");
  const drives = require("../src/lib/drives");
  const here = "https://images.metahub.space/poster/small/tt1/img", away = "https://images.metahub.space/poster/small/tt2/img";
  t.mock.method(extart, "has", (u) => u === here);
  const fetched = t.mock.method(extart, "get", async (u) => extart.fileOf(u));
  assert.equal(await fileOf(here), extart.fileOf(here));
  assert.equal(fetched.mock.callCount(), 0);
  assert.equal(await fileOf(away), extart.fileOf(away));
  assert.equal(fetched.mock.callCount(), 1);

  t.mock.method(scanner, "resolve", (id) => ({ abc123: { kind: "image", path: "poster.jpg" }, film: { kind: "video", path: "film.mkv" } })[id] || null);
  assert.equal(await fileOf("/img/abc123"), "poster.jpg");
  assert.equal(await fileOf("/img/film"), null, "a film is no cover");
  assert.equal(await fileOf("/img/gone"), null);
  t.mock.method(drives, "isDown", () => true);
  assert.equal(await fileOf("/img/abc123"), null, "its drive does not answer");
});

test("one step of ffmpeg makes it: 16 wide, from a big picture and from a poster", { skip: !require("../src/config").FFMPEG }, async (t) => {
  const { execFileSync } = require("child_process");
  const config = require("../src/config");
  const dir = require("fs").mkdtempSync(require("path").join(require("os").tmpdir(), "aurora-blur-"));
  const spawned = t.mock.method(require("../src/lib/spawner"), "run");
  for (const [size, tall] of [["1920x1080", 10], ["300x450", 24]]) {
    const f = require("path").join(dir, `${size}.jpg`);
    execFileSync(config.FFMPEG, ["-v", "error", "-f", "lavfi", "-i", `testsrc=size=${size}`, "-frames:v", "1", f], { windowsHide: true });
    const b = await blur._internals.shrink(f);
    assert.equal(b.toString("latin1", 8, 15), "WEBPVP8");
    assert.deepEqual([b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff], [16, tall]);
  }
  assert.equal(spawned.mock.callCount(), 2);
});

test("the folder of placeholders keeps to its number; what answers carry now stays", async (t) => {
  const fs = require("fs"), path = require("path");
  const { cap, DIR, make } = blur._internals;
  const was = { ...cap };
  t.after(() => { Object.assign(cap, was); for (const n of fs.readdirSync(DIR)) fs.unlinkSync(path.join(DIR, n)); });
  for (let i = 0; i < 40; i++) { const f = path.join(DIR, `old${i}.b64`); fs.writeFileSync(f, "x"); fs.utimesSync(f, 1, i); }
  Object.assign(cap, { max: 20, down: 10, every: 1 });
  t.mock.method(require("../src/lib/extart"), "has", () => true);
  t.mock.method(require("../src/lib/spawner"), "run", async () => ({ code: 0, stdout: Buffer.alloc(100) }));
  await make("https://images.metahub.space/poster/small/tt5/img");
  for (let i = 0; i < 100 && fs.readdirSync(DIR).length > cap.down; i++) await new Promise((r) => setTimeout(r, 20));
  assert.equal(fs.readdirSync(DIR).length, 10);
  assert.ok(fs.readdirSync(DIR).some((n) => !n.startsWith("old")));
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
