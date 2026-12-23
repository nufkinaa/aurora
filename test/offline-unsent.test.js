// What a browser keeps while there is no server and carries on with later (public/js/offline.js):
// the minutes watched on a saved copy, and a save that was under way. The real module, over a
// database and a server of the test's own.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const stores = { items: new Map(), progress: new Map() };
class IDBRequest { constructor(result) { this.result = result; } }
const objectStore = (name) => ({
  getAll: () => new IDBRequest([...stores[name].values()]),
  get: (k) => new IDBRequest(stores[name].get(k)),
  put: (v) => { stores[name].set(name === "items" ? v.id : v.itemId, v); return new IDBRequest(); },
  delete: (k) => { stores[name].delete(k); return new IDBRequest(); },
});
const db = { transaction: () => { const t = { objectStore }; setImmediate(() => t.oncomplete()); return t; } };
const asked = [];
let answer = null; // (url, body) -> [status, body]
const kept = new Map();
const globals = {
  IDBRequest,
  indexedDB: { open: () => { const r = { result: db }; setImmediate(() => r.onsuccess()); return r; } },
  localStorage: { getItem: (k) => (kept.has(k) ? kept.get(k) : null), setItem: (k, v) => { kept.set(k, String(v)); }, removeItem: (k) => { kept.delete(k); } },
  caches: { open: async () => ({ keys: async () => [], match: async () => undefined }) },
  window: { isSecureContext: true, caches: 1, indexedDB: 1, addEventListener: () => {}, dispatchEvent: () => true },
  navigator: { onLine: true, serviceWorker: {} },
  fetch: async (url, init = {}) => {
    asked.push(String(url));
    const [status, body] = answer(String(url), init.body ? JSON.parse(init.body) : null);
    return new Response(typeof body === "string" ? body : JSON.stringify(body), { status, headers: { "content-type": typeof body === "string" ? "text/html" : "application/json" } });
  },
};
for (const [k, value] of Object.entries(globals)) Object.defineProperty(globalThis, k, { value, configurable: true, writable: true });
const FILM = { id: "film", title: "Film" };
kept.set("aurora-offline-jobs", JSON.stringify([{ id: "film", title: "Film", item: FILM, quality: "720", audio: 0, state: "saving", at: 1 }]));
const load = () => import(pathToFileURL(path.join(__dirname, "..", "public", "js", "offline.js")).href);

test("minutes watched with no server: a row the server refuses does not keep everybody else's back", async () => {
  const offline = await load();
  await offline.queueProgress("locked", "a", 100, 1000);
  await offline.queueProgress("gone", "b", 100, 1000);
  await offline.queueProgress("dana", "c", 300, 1000);
  answer = (url) => (/locked/.test(url) ? [401, { error: "locked" }] : /gone/.test(url) ? [404, { error: "Not found" }] : [200, { ok: true }]);
  assert.equal(await offline.flushProgress(), 1);
  assert.deepEqual([...stores.progress.keys()], ["a", "b"], "Dana's are sent, the others wait for who may send them");
  // nobody there: one question, and all of them wait
  await offline.queueProgress("dana", "c", 400, 1000);
  for (const no of [[502, ""], [503, { error: "offline" }], [429, { error: "Slow down" }]]) {
    asked.length = 0;
    answer = () => no;
    assert.equal(await offline.flushProgress(), 0);
    assert.equal(asked.length, 1, String(no[0]));
  }
  assert.equal(stores.progress.size, 3);
});

test("a save that carries on while Aurora starts again behind its proxy waits for it, and has not failed", async (t) => {
  const offline = await load();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  answer = (url) => (/\/options\//.test(url) ? [200, { options: [{ quality: "720", sizeBytes: 1000 }], audio: [] }] : [502, ""]);
  let done = false;
  offline.retryJob("film").catch((e) => e).then(() => { done = true; });
  for (let i = 0; i < 400 && !done; i++) { await new Promise(setImmediate); t.mock.timers.tick(1000); }
  const job = offline.jobFor("film");
  assert.deepEqual([done, job.state, job.why], [true, "paused", "offline"]);
});
