// Addresses of the website's own code on a real (private) server: what is not there is a 404, never
// the page; and a year's licence goes only with the version that is in the address.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const media = require("./support/media");

test("code that is not there is a 404; \"immutable\" only under its own version", { skip: media.skip, timeout: 120000 }, async () => {
  const srv = await require("../scripts/ui-test-server").start({ waitForLibrary: false });
  try {
    const get = async (p) => { const r = await fetch(srv.url + p); return { status: r.status, cache: r.headers.get("cache-control"), text: await r.text() }; };
    for (const p of ["/js/nope.js", "/js/screens/nope.js?v=0123456789", "/js/nope.pack.js", "/js/boot.pack.js?v=0123456789", "/css/nope.css"]) {
      const r = await get(p);
      assert.equal(r.status, 404, p);
      assert.ok(!/<html/i.test(r.text), p);
    }
    const page = (await get("/some/old/link")).text;
    assert.match(page, /<main id="app">/, "any other address is the page");
    const sheet = /\/css\/aurora\.css\?v=\w+/.exec(page)[0];
    assert.match((await get(sheet)).cache, /immutable/);
    assert.equal((await get("/css/aurora.css?v=0123456789")).cache, "no-cache");
    assert.equal((await get("/css/n/base.css?v=0123456789")).cache, "no-cache");
    assert.match((await get(`/css/n/base.css?v=${require("../src/lib/assetver").versionFor(require("path").join(__dirname, "..", "public", "css", "n", "base.css"))}`)).cache, /immutable/);
  } finally { await srv.stop(); }
});
