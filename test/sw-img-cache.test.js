// The service worker's poster cache (public/sw.js) keeps a picture for a
// week — except an answer the server marked short-lived: the WebP sent while
// the AVIF is still being made (max-age=300) and the original sent while the
// variant queue was full (max-age=60). Kept for the week, the better picture
// would not have been asked for again for a week. Run here in a sandbox with
// the worker's own fetch handler, a stub cache and a stub network.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const SRC = fs.readFileSync(path.join(__dirname, "..", "public", "sw.js"), "utf8");

const worker = ({ online = true, proxyOnly = false } = {}) => {
  const handlers = {};
  const store = new Map(); // url -> Response
  const beside = new Map(); // the same, of the cache that holds the copies on this device
  const cacheOf = (map) => ({ put: async (req, res) => { map.set(typeof req === "string" ? req : req.url, res); }, keys: async () => [...map.keys()].map((url) => ({ url })), match: async (k) => map.get(k.url || k), delete: async (k) => map.delete(k.url || k) });
  const net = [];
  const dropped = [];
  const sandbox = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: "https://aurora.test" }, registration: {}, clients: {} },
    caches: {
      match: async (req) => store.get(typeof req === "string" ? req : req.url),
      open: async (name) => cacheOf(name === "aurora-media" ? beside : store),
      keys: async () => [],
      delete: async (name) => { dropped.push(name); return true; },
    },
    fetch: async (req) => { net.push(req.url); if (!online) throw new TypeError("Failed to fetch"); if (proxyOnly) return new Response("", { status: 502 }); return new Response("fresh", { status: 200, headers: { "content-type": "image/avif", date: new Date().toUTCString(), "cache-control": "public, max-age=604800" } }); },
    location: { origin: "https://aurora.test" },
    URL, Request, Response, Headers, Date, Promise, JSON, console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto,
  };
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: "sw.js" });
  const ask = async (url, more = {}) => {
    let answer = null;
    const req = more.request || new Request(url);
    handlers.fetch({ ...more, request: req, respondWith: (p) => { answer = p; }, waitUntil: () => {} });
    if (more.late) more.late(); // (what happens before the server has answered)
    assert.ok(answer, `the worker answers ${url}`);
    const res = await answer;
    return { res, text: await res.clone().text() };
  };
  const pass = (url) => handlers.fetch({ request: new Request(url, { method: "POST" }), respondWith: () => assert.fail("the server answers it"), waitUntil: () => {} });
  return { store, beside, net, ask, pass, dropped };
};
const cached = (ageS, cacheControl) =>
  new Response("cached", { status: 200, headers: { "content-type": "image/webp", date: new Date(Date.now() - ageS * 1000).toUTCString(), ...(cacheControl ? { "cache-control": cacheControl } : {}) } });

test("a week-long poster is served from the cache for the week", async () => {
  const w = worker();
  const url = "https://aurora.test/img/ext?u=x&w=480";
  w.store.set(url, cached(3 * 24 * 3600, "public, max-age=604800"));
  const { text } = await w.ask(url);
  assert.equal(text, "cached");
  assert.deepEqual(w.net, []);
  // (and one with no Cache-Control at all: the week, as before)
  w.store.set(url, cached(3 * 24 * 3600, null));
  assert.equal((await w.ask(url)).text, "cached");
  // older than the week: asked again
  w.store.set(url, cached(8 * 24 * 3600, "public, max-age=604800"));
  assert.equal((await w.ask(url)).text, "fresh");
  assert.equal(w.net.length, 1);
});

test("a picture kept with a copy on this device is there at once, on any line; an old one is asked for behind it", async () => {
  const url = "https://aurora.test/img/ext?u=x&w=480";
  const w = worker();
  w.beside.set(url, cached(3 * 24 * 3600, "public, max-age=604800"));
  assert.equal((await w.ask(url)).text, "cached");
  assert.deepEqual(w.net, []);
  w.beside.set(url, cached(8 * 24 * 3600, "public, max-age=604800"));
  assert.equal((await w.ask(url)).text, "cached");
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(w.net.length, 1);
  assert.equal(await w.beside.get(url).clone().text(), "fresh", "the next time");
  const away = worker({ online: false });
  away.beside.set("https://aurora.test/img/ext?u=x&w=960", cached(60, null));
  assert.equal((await away.ask(url)).text, "cached", "in another size");
});

test("the WebP kept while the AVIF was made is asked again after its five minutes", async () => {
  const w = worker();
  const url = "https://aurora.test/img/12ab?w=360";
  w.store.set(url, cached(120, "public, max-age=300"));
  assert.equal((await w.ask(url)).text, "cached", "within the five minutes: the cached WebP");
  assert.deepEqual(w.net, []);
  w.store.set(url, cached(301, "public, max-age=300"));
  assert.equal((await w.ask(url)).text, "fresh", "past them: the server is asked (and has the AVIF)");
  assert.equal(w.net.length, 1);
  // the stand-in sent while the variant queue was full: a minute
  w.store.set(url, cached(61, "public, max-age=60"));
  assert.equal((await w.ask(url)).text, "fresh");
  // a day-long library cover keeps the week it always had here
  w.store.set(url, cached(2 * 24 * 3600, "public, max-age=86400"));
  assert.equal((await w.ask(url)).text, "cached");
});

test("while Aurora starts again behind its proxy, a poster past its week is still the picture", async () => {
  const w = worker({ proxyOnly: true });
  const url = "https://aurora.test/img/ext?u=x&w=480";
  w.store.set(url, cached(8 * 24 * 3600, "public, max-age=604800"));
  const { res, text } = await w.ask(url);
  assert.deepEqual([res.status, text], [200, "cached"]);
});

test("no connection: a poster kept in one size answers for another, and never for another picture", async () => {
  const w = worker({ online: false });
  const here = "https://aurora.test";
  w.store.set(`${here}/img/12ab`, cached(60, "public, max-age=604800"));
  w.store.set(`${here}/img/ext?u=https%3A%2F%2Fpics%2Fdune.jpg&w=480`, cached(60, "public, max-age=604800"));
  assert.equal((await w.ask(`${here}/img/12ab?w=360`)).text, "cached", "a library cover");
  assert.equal((await w.ask(`${here}/img/ext?u=https%3A%2F%2Fpics%2Fdune.jpg&w=240`)).text, "cached", "a picture from outside");
  assert.equal((await w.ask(`${here}/img/ext?u=https%3A%2F%2Fpics%2Fheat.jpg&w=240`)).res.type, "error", "another film's: no picture");
  assert.equal((await w.ask(`${here}/img/99ff?w=360`)).res.type, "error");
});

test("a file of the app that the kept copy has is the copy's own business; another one is kept for the day there is no server", async () => {
  const w = worker();
  w.store.set("/__shell-files", new Response(JSON.stringify(["/js/a.js"])));
  await w.ask("https://aurora.test/js/a.js?v=1");
  await w.ask("https://aurora.test/js/b.js?v=1");
  await new Promise((r) => setTimeout(r, 5));
  assert.ok(!w.store.has("/js/a.js"));
  assert.ok(w.store.has("/js/b.js"));
});

test("the page is answered with what the browser asked for while the worker was starting", async () => {
  const w = worker();
  const request = { url: "https://aurora.test/", method: "GET", mode: "navigate", headers: new Headers() };
  const { text } = await w.ask(request.url, { request, preloadResponse: Promise.resolve(new Response("early")) });
  assert.equal(text, "early");
  assert.deepEqual(w.net, [], "not asked twice");
  const off = worker({ online: false });
  off.store.set("https://aurora.test/", new Response("kept page"));
  assert.equal((await off.ask(request.url, { request, preloadResponse: Promise.reject(new TypeError("no line")) })).text, "kept page");
});

test("signing out, and entering or leaving a child's profile, drops the answers kept for when there is no connection", () => {
  const w = worker();
  w.pass("https://aurora.test/api/profiles/d/progress");
  assert.deepEqual(w.dropped, []);
  for (const p of ["auth/logout", "kids/enter", "kids/exit"]) w.pass(`https://aurora.test/api/${p}`);
  assert.deepEqual(w.dropped, Array(3).fill("aurora-api-v1"));
});

test("an answer that was on its way while somebody signed out is not kept after them", async () => {
  const w = worker();
  const url = "https://aurora.test/api/home?profile=d";
  const kept = async () => { await new Promise((r) => setTimeout(r, 5)); return w.store.has(url); };
  await w.ask(url, { late: () => w.pass("https://aurora.test/api/auth/logout") });
  assert.equal(await kept(), false);
  await w.ask(url);
  assert.equal(await kept(), true, "the next person's is");
});
