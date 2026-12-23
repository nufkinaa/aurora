// The admin page when Aurora is down (public/admin/core.js): it says so, also at the web
// address, where a proxy answers for a server that is not there (Caddy: 502 and nothing else).
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const src = (name) => fs.readFileSync(path.join(__dirname, "..", "public", "admin", name), "utf8");
const asModule = (code) => import(`data:text/javascript,${encodeURIComponent(code)}`);

test("the proxy says that nobody is there: Aurora is not answering, until it does", async (t) => {
  const core = await asModule(`const FACES = [], FACES_V = "1", addEventListener = () => {};\n${src("core.js").replace(/^import .*facelist.*$/m, "")}`);
  const real = global.fetch;
  t.after(() => { global.fetch = real; });
  const seen = [];
  core.line.watch = () => seen.push(!!core.line.down);
  const said = async (res, more) => {
    global.fetch = async () => { if (!res) throw new TypeError("Failed to fetch"); return res; };
    return core.call("/api/admin/home", more).then((d) => d.status || d, (e) => [e.message, e.status]);
  };
  const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json; charset=utf-8" } });
  assert.deepEqual(await said(json(200, { version: "1" })), { version: "1" });
  assert.deepEqual(await said(new Response("", { status: 502 })), ["Aurora is not answering.", 0]);
  assert.deepEqual(await said(null), ["Aurora is not answering.", 0]);
  assert.deepEqual(seen, [true]);
  assert.deepEqual(await said(json(200, {})), {});
  assert.deepEqual(seen, [true, false]);
  // Aurora's own words are an answer, and so is a picture it does not have
  assert.deepEqual(await said(json(503, { error: "The disk is full." })), ["The disk is full.", 503]);
  assert.equal(await said(new Response("artwork unavailable", { status: 502 }), { raw: true }), 502);
  assert.deepEqual(seen, [true, false]);
});
