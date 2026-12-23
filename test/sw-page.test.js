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
const setup = ({ now = 1, copied = 1, age = 60e3, stamped = true } = {}) => {
  const site = { now, up: true, broken: false, asked: [] };
  const handlers = {}, store = new Map(), told = [];
  const page = (n) => `<html>page ${n}</html>`;
  const at = (k) => { const u = typeof k === "string" ? k : k.url; return u.replace("https://aurora.test", ""); };
  if (copied) {
    store.set("/", new Response(page(copied), { headers: { date: new Date(Date.now() - age).toUTCString() } }));
    store.set("/js/a.js", new Response(`code ${copied}`));
    if (stamped) store.set("/__shell-version", new Response(`v${copied}`));
  }
  const fetch = async (req) => {
    const u = at(req);
    site.asked.push(u);
    if (!site.up) throw new TypeError("Failed to fetch");
    if (u === "/sw-manifest.json") return new Response(JSON.stringify({ version: `v${site.now}`, files: ["/", { url: "/js/a.js", from: `/js/a.js?v=${site.now}` }] }));
    if (site.broken) return new Response("bad gateway", { status: 502 });
    const body = u === "/" ? page(site.now) : `code ${site.now}`;
    return new Response(body, { headers: { date: new Date().toUTCString() } });
  };
  const cache = {
    match: async (k, o) => { const u = at(k); const hit = store.get(u) || (o && o.ignoreSearch ? store.get(u.split("?")[0]) : null); return hit && hit.clone(); },
    put: async (k, res) => { store.set(at(k), res); },
    keys: async () => [], delete: async () => true,
  };
  const sandbox = {
    self: { addEventListener: (type, fn) => { handlers[type] = fn; }, location: { origin: "https://aurora.test" }, registration: {}, clients: { get: async (id) => ({ postMessage: (m) => told.push([id, m.type]) }) } },
    caches: { match: cache.match, open: async () => cache, keys: async () => [], delete: async () => true },
    fetch, location: { origin: "https://aurora.test" },
    URL, Request: class { constructor(u, o = {}) { this.url = new URL(u, "https://aurora.test").href; Object.assign(this, o); } },
    Response, Headers, Date, Promise, JSON, console, setTimeout, clearTimeout, TextEncoder, crypto: globalThis.crypto,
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
  return { site, store, told, open, page, text: (k) => store.get(k).clone().text() };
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
