// The page itself out of the device's copy (public/sw.js keptPage): opened again it waits for
// nobody, and nobody is ever left on an old version for longer than one visit. Run in a sandbox:
// the worker's own handlers, a stub cache and a stub server that can be updated.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "public", "sw.js"), "utf8");
const DAY = 24 * 3600 * 1000;

// A server at `site.now`: its page, its manifest and its files all say which update they are of.
const setup = ({ now = 1, copied = 1, age = 60e3, stamped = true, search = "" } = {}) => {
  const site = { now, up: true, broken: false, silent: false, asked: [], lost: null };
  const handlers = {}, store = new Map(), told = [];
  const page = (n) => `<html>page ${n}</html>`;
  const at = (k) => { const u = typeof k === "string" ? k : k.url; return u.replace("https://aurora.test", ""); };
  if (copied) {
    store.set("/", new Response(page(copied), { headers: { date: new Date(Date.now() - age).toUTCString() } }));
    store.set("/js/a.js", new Response(`code ${copied}`));
    store.get("/js/a.js").from = `https://aurora.test/js/a.js?v=${copied}`;
    store.set("/js/b.js", new Response(`more ${copied}`));
    if (stamped) store.set("/__shell-version", new Response(`v${copied}`));
  }
  const fetch = async (req) => {
    const u = at(req);
    site.asked.push(u);
    if (site.silent) await new Promise((r) => { site.speak = r; });
    if (!site.up) throw new TypeError("Failed to fetch");
    if (u.startsWith("/sw-manifest.json")) return new Response(JSON.stringify({ version: `v${site.now}`, files: ["/", { url: "/js/a.js", from: `/js/a.js?v=${site.now}` }, { url: "/js/b.js", from: `/js/b.js?v=${site.now}` }] }));
    if (u === "/api/refused") return new Response('{"error":"No sources today."}', { status: 502, headers: { "content-type": "application/json; charset=utf-8" } });
    if (site.broken) return new Response("bad gateway", { status: 502 });
    if (site.lost === u || (/[?]v=/.test(u) && !u.endsWith(`?v=${site.now}`))) return new Response("Not found", { status: 404 });
    const body = u === "/" ? page(site.now) : `${u.startsWith("/js/b") ? "more" : "code"} ${site.now}`;
    return new Response(body, { headers: { date: new Date().toUTCString() } });
  };
  const again = (hit) => { const c = hit.clone(); if (hit.from) Object.defineProperty(c, "url", { value: hit.from }); return c; };
  const cache = {
    match: async (k, o) => { const u = at(k); const hit = store.get(u) || (o && o.ignoreSearch ? store.get(u.split("?")[0]) : null); return hit && again(hit); },
    put: async (k, res) => { store.set(at(k), res); },
    keys: async () => [], delete: async () => true,
  };
  // (fifty seconds of the worker's are one here)
  const began = Date.now();
  class Fast extends Date { static now() { return began + (Date.now() - began) * 50; } }
  const sandbox = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: "https://aurora.test", search }, registration: {}, clients: { get: async (id) => ({ postMessage: (m) => told.push([id, m.type]) }) } },
    caches: { match: cache.match, open: async () => cache, keys: async () => [], delete: async () => true },
    fetch, location: { origin: "https://aurora.test" },
    URL, Request: class { constructor(u, o = {}) { this.url = new URL(u, "https://aurora.test").href; Object.assign(this, o); } },
    Response, Headers, Date: Fast, Promise, JSON, console, setTimeout: (fn, ms) => setTimeout(fn, ms / 50), clearTimeout, TextEncoder, crypto: globalThis.crypto,
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: "sw.js" });
  // -> what is on the screen; `behind()` settles once the worker has nothing left to do for it
  const open = async ({ reload = false, preload = true, url = "https://aurora.test/" } = {}) => {
    let answer = null;
    const waits = [];
    handlers.fetch({
      request: { url, method: "GET", mode: "navigate", cache: reload ? "no-cache" : "default", headers: new Headers() },
      preloadResponse: preload ? fetch(url) : Promise.resolve(undefined),
      resultingClientId: "tab", respondWith: (p) => { answer = p; }, waitUntil: (p) => waits.push(p),
    });
    const res = await answer;
    return { said: await res.text(), behind: () => Promise.all(waits) };
  };
  const file = async (p) => { let answer; handlers.fetch({ request: { url: `https://aurora.test${p}`, method: "GET", mode: "cors", headers: new Headers() }, respondWith: (x) => { answer = x; }, waitUntil: () => {} }); const r = await answer; return [r.status, await r.text()]; };
  const ping = async () => { const waits = []; handlers.message({ data: { type: "precache" }, waitUntil: (p) => waits.push(p) }); await Promise.all(waits); };
  // an address opened that is not the site: does the worker have a hand in it?
  const visit = async (p) => {
    let answer = null;
    const waits = [];
    handlers.fetch({ request: { url: `https://aurora.test${p}`, method: "GET", mode: "navigate", cache: "default", headers: new Headers() }, preloadResponse: Promise.resolve(undefined), respondWith: (x) => { answer = x; }, waitUntil: (x) => waits.push(x) });
    if (answer) await answer;
    await Promise.all(waits);
    await new Promise((r) => setTimeout(r, 0));
  };
  // a question to the server -> [status, kept by this device?, the words]
  const ask = async (p) => { let answer; const waits = []; handlers.fetch({ request: { url: `https://aurora.test${p}`, method: "GET", mode: "cors", headers: new Headers() }, respondWith: (x) => { answer = x; }, waitUntil: (x) => waits.push(x) }); const r = await answer; return [r.status, r.headers.get("x-kept") === "1", await r.text(), () => Promise.all(waits)]; };
  const anew = () => handlers.message({ data: { type: "anew" }, waitUntil: () => {} });
  return { site, store, told, open, page, file, ask, ping, visit, anew, text: (k) => store.get(k).clone().text() };
};

test("opened again, the page comes from the device, and the server is asked behind it", async () => {
  const w = setup();
  const v = await w.open();
  assert.equal(v.said, w.page(1));
  await v.behind();
  assert.deepEqual(w.site.asked, ["/"], "one question, the one the browser had on its way already");
  assert.deepEqual(w.told, []);
});

test("an update: the open page is told, the copy is whole again, and the next visit has it", async () => {
  for (const preload of [true, false]) {
    const w = setup({ now: 2 });
    const v = await w.open({ preload });
    assert.equal(v.said, w.page(1));
    await v.behind();
    assert.deepEqual(w.told, [["tab", "newer"]]);
    assert.equal(await w.text("/"), w.page(2));
    assert.equal(await w.text("/js/a.js"), "code 2");
    assert.equal(await w.text("/__shell-version"), "v2");
    assert.equal((await w.open({ preload })).said, w.page(2), "one visit behind, never two");
  }
});

test("asked to load again, the page is the server's; so it is for a copy with holes, a week-old one, and none", async () => {
  assert.equal((await setup({ now: 2 }).open({ reload: true })).said, "<html>page 2</html>");
  assert.equal((await setup({ now: 2, stamped: false }).open()).said, "<html>page 2</html>");
  assert.equal((await setup({ now: 2, age: 8 * DAY }).open()).said, "<html>page 2</html>");
  assert.equal((await setup({ now: 2, copied: 0 }).open()).said, "<html>page 2</html>");
  assert.equal((await setup({ now: 2, age: -2 * DAY }).open()).said, "<html>page 2</html>", "(a clock that was wrong)");
  assert.equal((await setup({ now: 2 }).open({ url: "https://aurora.test/admin" })).said, "code 2", "another page is not this one");
});

test("a browser that does not say it loads again (Safari): the page says so before, and gets the server's", async () => {
  const w = setup({ now: 2 });
  w.anew();
  assert.equal((await w.open()).said, w.page(2));
  // (no server there: the copy still)
  const off = setup();
  off.site.up = false;
  off.anew();
  assert.equal((await off.open({ preload: false })).said, off.page(1));
});

test("no server, or one in trouble: the copy, and it stays as it is", async () => {
  for (const trouble of ["up", "broken"]) {
    const w = setup({ now: 2 });
    w.site[trouble] = trouble === "broken";
    const v = await w.open({ preload: trouble === "broken" });
    assert.equal(v.said, w.page(1));
    await v.behind();
    assert.equal(await w.text("/"), w.page(1));
    assert.deepEqual(w.told, []);
  }
});

test("who is signed in and whose lists: with nobody there the kept answer, which says that it is one", async () => {
  const w = setup();
  const said = async (p) => (await w.ask(p)).slice(0, 3);
  assert.deepEqual(await said("/api/me"), [200, false, "code 1"]);
  await new Promise((r) => setTimeout(r, 5)); // (it is written down)
  w.site.up = false;
  assert.deepEqual(await said("/api/me"), [200, true, "code 1"]);
  assert.deepEqual(await said("/api/profiles"), [503, false, '{"error":"offline"}'], "never asked before: nothing to give");
});

test("a line that is there and carries nothing (Wi-Fi on a plane): a start waits a few seconds, not half a minute; a late answer is kept for the next time", async () => {
  const w = setup();
  for (const p of ["/api/me", "/api/profiles", "/api/home"]) await w.ask(p);
  await new Promise((r) => setTimeout(r, 5));
  w.site.silent = true;
  w.site.now = 2;
  let answered = false;
  w.ask("/api/me").then(() => { answered = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(answered, false, "in an app that runs, an old answer would be a wrong one");
  assert.deepEqual(await w.file("/js/a.js?v=1"), [200, "code 1"], "but the player's code, asked for by a press on Play, is the same code");
  assert.equal((await w.open()).said, w.page(1));
  assert.deepEqual(await w.file("/js/a.js?v=1"), [200, "code 1"], "its code too, when the browser no longer has it");
  let mixed = false;
  w.file("/js/a.js?v=2").then(() => { mixed = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(mixed, false, "never the code of another version");
  const me = await w.ask("/api/me");
  assert.deepEqual(me.slice(0, 3), [200, true, "code 1"]);
  const speak = w.site.speak;
  assert.deepEqual((await w.ask("/api/profiles")).slice(0, 3), [200, true, "code 1"]);
  let home = false;
  w.ask("/api/home").then(() => { home = true; });
  await new Promise((r) => setTimeout(r, 150));
  assert.equal(home, false, "Home, once the app runs, has its own patience");
  w.site.silent = false;
  speak();
  await me[3]();
  await new Promise((r) => setTimeout(r, 5));
  assert.equal(await w.text("/api/me"), "code 2");
  assert.deepEqual((await w.ask("/api/me")).slice(0, 3), [200, false, "code 2"], "and it is asked again as ever");
});

test("the proxy says that nobody is there, while Aurora starts again: as with no connection", async () => {
  for (const preload of [true, false]) {
    const w = setup({ now: 2 });
    w.site.broken = true;
    assert.equal((await w.open({ reload: true, preload })).said, w.page(1), "loaded again: the copy, not the proxy's empty page");
    assert.deepEqual(await w.file("/js/a.js?v=1"), [200, "code 1"]);
    w.store.set("/api/profiles", new Response('[{"id":"dana"}]'));
    assert.deepEqual(await w.file("/api/profiles"), [200, '[{"id":"dana"}]'], "the last answer");
    assert.deepEqual(await w.file("/api/search?q=x"), [503, '{"error":"offline"}']);
    assert.deepEqual(await w.file("/api/refused"), [502, '{"error":"No sources today."}'], "a no in Aurora's own words is one");
  }
});

test("the copy is one version, whole: a file that does not come leaves it as it was, and until then the pages are the server's", async () => {
  const w = setup({ now: 2 });
  w.site.lost = "/js/b.js?v=2";
  await (await w.open()).behind();
  const all = async () => [await w.text("/"), await w.text("/js/a.js"), await w.text("/js/b.js"), await w.text("/__shell-version")];
  assert.deepEqual(await all(), [w.page(1), "code 1", "more 1", "v1"], "no part of the new one");
  const v = await w.open();
  assert.equal(v.said, w.page(2), "known to be old: not shown a second time");
  await v.behind();
  assert.deepEqual(await all(), [w.page(1), "code 1", "more 1", "v1"], "a page without its files is not put into it either");
  w.site.lost = null;
  await w.ping();
  assert.deepEqual(await all(), [w.page(2), "code 2", "more 2", "v2"]);
  w.site.asked.length = 0;
  assert.equal((await w.open()).said, w.page(2));
  w.site.up = false;
  assert.equal((await w.open({ preload: false })).said, w.page(2), "and it is shown at once again");
});

test("hls.js, half a megabyte that nothing plays without a server, is not written into the copy with every film", async () => {
  const w = setup();
  assert.equal((await w.file("/js/vendor/hls.min.js?v=1"))[0], 200);
  assert.equal((await w.file("/js/other.js?v=1"))[0], 200);
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(w.store.has("/js/other.js"), "a file outside the copy is kept beside it");
  assert.ok(!w.store.has("/js/vendor/hls.min.js"));
});

test("an open page of the version before still gets its own code, never another day's", async () => {
  const w = setup({ now: 2 });
  assert.deepEqual(await w.file("/js/a.js?v=1"), [200, "code 1"], "the server has it no more, the copy has");
  await w.ping();
  assert.deepEqual(await w.file("/js/a.js?v=1"), [404, "Not found"], "a clean no: the page loads itself anew (js/router.js)");
  assert.deepEqual(await w.file("/js/a.js?v=2"), [200, "code 2"]);
});

test("a browser without import maps has a worker of its own name: it asks for the modules one by one", async () => {
  const w = setup({ now: 2, search: "?modules" });
  await w.ping();
  assert.equal(w.site.asked[0], "/sw-manifest.json?modules=1");
  const usual = setup({ now: 2 });
  await usual.ping();
  assert.equal(usual.site.asked[0], "/sw-manifest.json");
});

test("an app's file (some 50 MB) fetched in the browser is not kept a second time in the device's copy of the site", async () => {
  const w = setup();
  const before = [...w.store.keys()];
  for (const p of ["/download", "/download/phone", "/download/tv/latest", "/aurora-tv.apk"]) await w.visit(p);
  assert.deepEqual([...w.store.keys()], before);
  await w.visit("/install");
  assert.ok(w.store.has("/install") || [...w.store.keys()].length > before.length, "a page still is");
});
