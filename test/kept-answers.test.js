// How long an answer may be kept by whoever asked: "it is not there" never as long as the thing
// itself. (A browser and the TV app's own request cache go by the Cache-Control header alone.)
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();
const { skip, minute } = require("./support/media");

let base, id, file;
const { S } = H;
before(async () => {
  file = path.join(H.movies, "Night Harbour (2020)", "Night Harbour (2020).mkv");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  if (skip) fs.writeFileSync(file, Buffer.alloc(4096, 1)); else fs.copyFileSync(minute(), file);
  S("media/scanner").scan();
  id = S("media/scanner").idForPath(file);
  base = await H.listen("routes/api", "routes/stream");
});

test("a preview sheet that is gone is asked for again; one that is there is kept", async () => {
  const sprites = S("media/scrubsprites");
  const I = sprites._internals;
  const dir = path.join(H.root, "sheets");
  I.deps.dir = dir;
  const own = path.join(dir, I.keyOf(file, Math.floor(fs.statSync(file).mtimeMs)));
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(own, "index.json"), JSON.stringify({ v: sprites.V, interval: 10, w: 160, h: 90, cols: 10, rows: 10, count: 150, sheets: 2 }));
  fs.writeFileSync(path.join(own, "0.jpg"), Buffer.alloc(2000, 7));
  const { sheets } = await (await fetch(`${base}/api/scrub/${id}`)).json();
  assert.equal(sheets.length, 2);
  const there = await fetch(base + sheets[0]);
  assert.equal(there.status, 200);
  assert.match(there.headers.get("cache-control"), /max-age=31536000, immutable/);
  const gone = await fetch(base + sheets[1]);
  assert.equal(gone.status, 404);
  assert.doesNotMatch(gone.headers.get("cache-control") || "", /max-age=[1-9]|immutable/);
});

test("a film's whole pictures: kept for an hour when they are known, asked for again when they are not", { skip }, async () => {
  const ask = async (what) => { const r = await fetch(`${base}/api/tv/keyframes/${what}`); return { keys: (await r.json()).keys, kept: r.headers.get("cache-control") }; };
  const known = await ask(id);
  assert.ok(known.keys.length > 10);
  assert.equal(known.kept, "private, max-age=3600");
  // its drive does not answer for a moment (waking, or a cable)
  const drives = S("lib/drives");
  const was = drives.isDown;
  drives.isDown = (p) => p === file;
  try {
    const none = await ask(id);
    assert.equal(none.keys, null);
    assert.equal(none.kept, "no-store");
  } finally { drives.isDown = was; }
});
