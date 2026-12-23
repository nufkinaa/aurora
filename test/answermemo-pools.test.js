// lib/answermemo.js (perf-server 2026-11-10): a large kept answer is
// compressed on the thread pool, not on the event loop — the SAME bytes as
// the synchronous compression it replaces, made once however many requests
// wait for it — and pools are separate sets with their own bounds.
const test = require("node:test");
const assert = require("node:assert/strict");
const zlib = require("zlib");
const memo = require("../src/lib/answermemo");

const fakeReq = (headers = {}, method = "GET") => ({ method, headers });
const fakeRes = () => {
  let done;
  const finished = new Promise((r) => { done = r; });
  const res = {
    statusCode: 200, headers: {}, body: undefined, headersSent: false, writableEnded: false, destroyed: false, finished,
    setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    getHeader(k) { return this.headers[k.toLowerCase()]; },
    removeHeader(k) { delete this.headers[k.toLowerCase()]; },
    end(b) { this.body = b === undefined ? null : b; this.writableEnded = true; this.headersSent = true; done(); },
    send(b) { this.sentThroughExpress = b; this.end(b); },
  };
  return res;
};
// ~600 KB of JSON shaped like a Home answer
const bigBody = () => JSON.stringify({ rows: Array.from({ length: 4000 }, (_, i) => ({ id: `id${i}`, title: `Title number ${i}`, cover: `/img/${(i * 7919).toString(16)}`, genres: ["Drama", "Comedy"], year: 1990 + (i % 30), synopsis: `A story about ${i} things and the people around them.` })) });
const BR = (raw) => zlib.brotliCompressSync(raw, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 6, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length } });

test("a large answer: compressed off the event loop, to exactly the bytes the synchronous compression made", async () => {
  memo.clear();
  const body = bigBody();
  assert.ok(Buffer.byteLength(body) > memo._internals.SYNC_MAX);
  const first = fakeRes();
  assert.equal(memo.begin(fakeReq({ "accept-encoding": "gzip, deflate, br" }), first, { key: "big", stamp: "1" }), false);
  first.send(body);
  assert.equal(first.writableEnded, false, "send() returned before the compression: the loop was not held for it");
  // two more ask meanwhile: they wait for the same compression
  const second = fakeRes();
  const third = fakeRes();
  assert.equal(memo.begin(fakeReq({ "accept-encoding": "br" }), second, { key: "big", stamp: "1" }), true);
  assert.equal(memo.begin(fakeReq({ "accept-encoding": "br" }), third, { key: "big", stamp: "1" }), true);
  const entry = memo._internals.entries.get("big");
  assert.ok(entry.brWait, "one compression in flight, shared");
  await Promise.all([first.finished, second.finished, third.finished]);
  const raw = Buffer.from(body, "utf8");
  for (const r of [first, second, third]) {
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers["content-encoding"], "br");
    assert.ok(Buffer.compare(r.body, BR(raw)) === 0, "the same bytes as brotliCompressSync with the same parameters");
    assert.equal(r.headers["content-length"], r.body.length);
    assert.match(r.headers.etag, /^"[A-Za-z0-9_-]{22}-br"$/);
  }
  // later requests take the made form at once
  const later = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "br" }), later, { key: "big", stamp: "1" });
  assert.equal(later.writableEnded, true, "ready: sent in place");
  // gzip: the same as gzipSync
  const gz = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "gzip" }), gz, { key: "big", stamp: "1" });
  await gz.finished;
  assert.ok(Buffer.compare(gz.body, zlib.gzipSync(raw)) === 0);
  assert.equal(gz.headers["content-encoding"], "gzip");
  // a client that has it: 304 at once, nothing compressed
  const inm = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "br", "if-none-match": later.headers.etag }), inm, { key: "big", stamp: "1" });
  assert.equal(inm.statusCode, 304);
  // uncompressed: the raw bytes, its own validator
  const plain = fakeRes();
  memo.begin(fakeReq({}), plain, { key: "big", stamp: "1" });
  assert.equal(plain.body.toString("utf8"), body);
  assert.equal(plain.headers["content-encoding"], undefined);
});

test("a small answer is still compressed in place", () => {
  memo.clear();
  const body = JSON.stringify({ rows: "abcdefgh".repeat(2000) });
  const r = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "br" }), r, { key: "small", stamp: "1" });
  r.send(body);
  assert.equal(r.writableEnded, true);
  assert.equal(zlib.brotliDecompressSync(r.body).toString("utf8"), body);
});

test("a client gone while its answer was being compressed is simply not written to", async () => {
  memo.clear();
  const body = bigBody();
  const a = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "br" }), a, { key: "gone", stamp: "1" });
  a.destroyed = true;
  a.send(body);
  const b = fakeRes();
  memo.begin(fakeReq({ "accept-encoding": "br" }), b, { key: "gone", stamp: "1" });
  await b.finished;
  assert.equal(a.body, undefined, "nothing written to the closed response");
  assert.equal(zlib.brotliDecompressSync(b.body).toString("utf8"), body);
});

test("an answer too old to be sent to anybody leaves the memory; one that is kept ready stays", () => {
  const pool = memo.pool({ name: "leaves" });
  const now = Date.now();
  const ask = (key, make) => { const res = fakeRes(); if (!pool.begin(fakeReq(), res, { key, stamp: "1", make })) res.send(`"${key}"`); };
  ask("a grown-up's", () => '"made ahead"');
  for (let i = 0; i < 12; i++) ask(`child ${i}`);
  const { entries, put } = pool._internals;
  assert.equal(entries.size, 13);
  put("somebody's", "1", "{}", now + pool.MAX_AGE_MS + 1000);
  assert.deepEqual([...entries.keys()], ["a grown-up's", "somebody's"]);
  memo.pools.delete(pool);
});

test("pools: separate entries, their own bound and age; recheck only answers from its own pool", () => {
  memo.clear();
  const p = memo.pool({ name: "test pool", maxEntries: 3, maxAgeMs: 1000 });
  assert.ok(memo.pools.has(p));
  const prime = (pl, key) => { const r = fakeRes(); pl.begin(fakeReq(), r, { key, stamp: "s" }); r.send('{"k":"' + key + '"}'); };
  for (const k of ["a", "b", "c", "d"]) prime(p, k);
  assert.equal(p._internals.entries.size, 3, "bounded");
  assert.equal(p._internals.entries.has("a"), false, "the oldest went first");
  assert.equal(memo._internals.entries.size, 0, "the main pool is untouched");
  assert.equal(p.begin(fakeReq(), fakeRes(), { key: "d", stamp: "s" }), true);
  assert.equal(memo.begin(fakeReq(), fakeRes(), { key: "d", stamp: "s" }), false, "not shared across pools");
  p._internals.entries.get("d").at = Date.now() - 1001;
  assert.equal(p.begin(fakeReq(), fakeRes(), { key: "d", stamp: "s" }), false, "its own age");
  // a request that began in the main pool is not answered by another pool's recheck
  prime(p, "x");
  const r = fakeRes();
  memo.begin(fakeReq(), r, { key: "x", stamp: "s" });
  assert.equal(p.recheck(fakeReq(), r), false);
  p.clear();
  memo.pools.delete(p);
});

test("kept ready: sixty-three people with two devices each, and children beside them: every one is made again once, not one after the other for ever", async () => {
  const pool = memo.pool({ name: "room" });
  let made = 0;
  const ask = (key, make) => { const res = fakeRes(); if (!pool.begin(fakeReq(), res, { key, stamp: "1", make })) res.send(`"${key}"`); };
  for (let i = 0; i < 126; i++) ask(`home ${i}`, () => { made++; return '"made ahead"'; });
  for (let i = 0; i < 10; i++) ask(`child ${i}`, null);
  const start = Date.now() + memo.SETTLE_MS;
  for (let at = 0; at < 20 * 60 * 1000; at += 3000) {
    if (at % 60000 === 0) ask(`child ${at / 60000 + 10}`, null);
    pool._internals.look(start + at);
    await pool._internals.made();
  }
  assert.equal(made, 126);
});

test("kept ready: an answer that is made a little at a time holds nobody up, and one whose parts moved on the way is made again", async () => {
  const pool = memo.pool({ name: "steps" });
  let stamp = "1";
  let go = null;
  const res = fakeRes();
  pool.begin(fakeReq(), res, { key: "home", stamp: () => stamp, make: () => new Promise((r) => { go = r; }) });
  res.send('"first"');
  const { look, made, entries } = pool._internals;
  const t = Date.now() + memo.SETTLE_MS;
  assert.equal(look(t), "home");
  assert.equal(look(t), null, "one at a time");
  stamp = "2"; // she rated something while it was being made
  go('"half old"');
  await made();
  assert.ok(![...entries.values()].some((e) => String(e.raw) === '"half old"'));
  assert.equal(look(t + 3000), null, "she may not be done");
  assert.equal(look(t + 3000 + memo.SETTLE_MS), "home");
  go('"new"');
  await made();
  const later = fakeRes();
  assert.equal(pool.begin(fakeReq(), later, { key: "home", stamp: () => stamp }), true);
  assert.equal(String(later.body), '"new"');
});
