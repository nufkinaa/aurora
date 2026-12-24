"use strict";
// A route that fails after its first await is answered (lib/answered.js).
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const express = require("express");

let server = null, base = "", said = [];
const usual = console.error;
before(async () => {
  assert.equal(require("../src/lib/answered").install(), true, "express is the one it was written for");
  assert.equal(require("../src/lib/answered").install(), true, "twice does no harm");
  const app = express(), r = express.Router();
  const later = () => new Promise((ok) => setImmediate(ok));
  r.get("/late/:name", async (req, res) => { res.setHeader("Cache-Control", "public, max-age=86400"); await later(); req.query.q.trim().no.such; });
  r.get("/fine", async (req, res) => { await later(); res.json({ ok: true }); });
  r.get("/answered", async (req, res) => { res.json({ ok: true }); await later(); throw new Error("after the answer"); });
  r.get("/begun", async (req, res) => { res.write("one "); setTimeout(() => res.end("two"), 60); await later(); throw new Error("beside a film"); });
  // two whose answer comes from elsewhere: a file already on its way, and whoever was asked next
  r.get("/file", async (req, res) => { require("fs").createReadStream(__filename).pipe(res); throw new Error("beside a file"); });
  r.get("/passed", async (req, res, next) => { next(); await later(); throw new Error("after passing it on"); });
  r.get("/passed", (req, res) => { setTimeout(() => res.json({ ok: true }), 60); });
  r.get("/nothing", async () => { await later(); return Promise.reject(undefined); });
  r.get("/at-once", () => { throw new Error("at once"); });
  app.use("/api", r);
  app.use((err, req, res, next) => res.status(418).json({ error: err.message }));
  server = http.createServer(app).listen(0, "127.0.0.1");
  await new Promise((ok) => server.once("listening", ok));
  base = `http://127.0.0.1:${server.address().port}/api`;
  console.error = (...a) => said.push(a.join(" "));
});
after(() => { console.error = usual; server.close(); server.closeAllConnections(); });
const get = async (p) => { said = []; const r = await fetch(base + p, { signal: AbortSignal.timeout(3000) }); return { status: r.status, text: await r.text(), cache: r.headers.get("cache-control") }; };

test("who asked is told at once, in words, and nothing keeps that answer", async () => {
  const r = await get("/late/Somebody?q[]=a&q[]=b");
  assert.equal(r.status, 500);
  assert.match(JSON.parse(r.text).error, /Try again/);
  assert.equal(r.cache, "no-store");
});
test("the log says which route, and not what stood in the address", async () => {
  await get("/late/Somebody?q[]=secret");
  assert.equal(said.length, 1);
  assert.match(said[0], /^\[unhandledRejection\] GET \/api\/late\/:name: TypeError/);
  assert.doesNotMatch(said[0].split("\n")[0], /Somebody|secret/);
});
test("one that fails with nothing at all is answered too", async () => assert.equal((await get("/nothing")).status, 500));
test("a route that is well is left alone, and one that throws at once goes the usual way", async () => {
  assert.deepEqual(JSON.parse((await get("/fine")).text), { ok: true });
  assert.equal(said.length, 0);
  assert.equal((await get("/at-once")).status, 418);
});
test("an answer that was given stands, and one that has begun goes on to its end", async () => {
  const a = await get("/answered");
  assert.equal(a.status, 200); assert.deepEqual(JSON.parse(a.text), { ok: true });
  const b = await get("/begun");
  assert.equal(b.status, 200); assert.equal(b.text, "one two");
});
test("a file on its way arrives, and what was passed on is answered by whoever took it", async () => {
  const a = await get("/file");
  assert.equal(a.status, 200); assert.equal(a.text, require("fs").readFileSync(__filename, "utf8")); assert.equal(said.length, 1);
  const b = await get("/passed");
  assert.equal(b.status, 200); assert.deepEqual(JSON.parse(b.text), { ok: true }); assert.equal(said.length, 1);
});
test("asked for the head alone, it says so without a body", async () => {
  const r = await fetch(base + "/late/x", { method: "HEAD", signal: AbortSignal.timeout(3000) });
  assert.equal(r.status, 500); assert.equal(await r.text(), "");
});
test("the server puts it in place", () => {
  const s = require("fs").readFileSync(require("path").join(__dirname, "..", "server.js"), "utf8");
  assert.ok(s.indexOf('lib/answered").install()') > 0 && s.indexOf('lib/answered").install()') < s.indexOf("realtime.attach(server)"));
});
