// An answer that set out before a press here comes in after it (public/js/state.js, api.js): it knows
// nothing of the press, and must not take it off the screen again. It is asked for once more.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("path");
const { pathToFileURL } = require("url");

const load = (name) => import(pathToFileURL(path.join(__dirname, "..", "public", "js", name)).href);
const settle = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setImmediate(r)); };
// every request waits until the test answers it
const withServer = async (fn) => {
  const real = { fetch: global.fetch, window: global.window };
  const calls = [];
  global.window = { dispatchEvent: () => true };
  global.fetch = (url, init = {}) => new Promise((resolve) => {
    calls.push({ url: String(url).split("?")[0], method: init.method || "GET", say: async (body) => { resolve(new Response(JSON.stringify(body), { headers: { "content-type": "application/json" } })); await settle(); } });
  });
  try { await load("offline.js").catch(() => {}); await fn(calls); } finally { Object.assign(global, real); }
};

test("a title rated, judged or marked as watched while the history is on its way stays rated and marked", async () => {
  const { state, refreshProgress } = await load("state.js");
  const { api } = await load("api.js");
  const presses = {
    rate: [() => { state.ratings.tt1 = 5; return api.rate("p1", "tt1", 5); }, { ratings: { tt1: 5 } }, () => state.ratings.tt1 === 5],
    verdict: [() => { state.ratings.tt1 = 4; return api.verdict("p1", "tt1", "good"); }, { ratings: { tt1: 4 } }, () => state.ratings.tt1 === 4],
    watched: [() => { state.progress.x1 = { finished: true }; return api.markWatched("p1", { itemId: "x1", watched: true }); }, { progress: { x1: { finished: true } } }, () => !!state.progress.x1],
  };
  for (const [name, [press, after, there]] of Object.entries(presses)) await withServer(async (calls) => {
    Object.assign(state, { profile: { id: "p1" }, historyOf: "p1", progress: {}, ratings: {} });
    const read = refreshProgress();
    await settle();
    const [asked] = calls;
    assert.equal(asked.url, "/api/profiles/p1/state");
    press();
    await settle();
    await asked.say({ progress: {}, ratings: {} }); // (of before the press)
    assert.ok(there(), `${name}: still on the screen`);
    assert.equal(calls.length, 2, "not asked again before the press has arrived");
    await calls[1].say({ ok: true });
    assert.equal(calls.length, 3);
    await calls[2].say(after);
    for (let i = 0; i < 200 && calls.length < 4 && !(await Promise.race([read.then(() => true), settle()])); i++);
    assert.equal(await read, true);
    assert.ok(there(), `${name}: and in what the server says`);
    assert.equal(calls.length, 3, "and then no more");
  });
  state.profile = null;
});

test("Home, on its way when something is taken off it, is asked for again; so is one that starts right after", async () => {
  const { api } = await load("api.js");
  for (const press of [() => api.householdDismiss("p1", "tt1"), () => api.dismissUpNext("p1", "s1", "e1"), () => api.toggleWatchlist("p1", "x1", true)]) await withServer(async (calls) => {
    const read = api.home("p1");
    await settle();
    press();
    const second = api.home("p1");
    await settle();
    await calls[0].say({ rows: ["old"] });
    assert.deepEqual(calls.map((c) => c.method), ["GET", "POST"], "both wait for the write");
    await calls[1].say({ ok: true });
    assert.equal(calls.length, 3, "one question for the two of them");
    await calls[2].say({ rows: ["new"] });
    assert.deepEqual([await read, await second], [{ rows: ["new"] }, { rows: ["new"] }]);
  });
});

test("My List read right after a press has the press in it", async () => {
  const { api } = await load("api.js");
  await withServer(async (calls) => {
    api.toggleWatchlist("p2", "x1", true);
    const read = api.watchlist("p2");
    await settle();
    assert.deepEqual(calls.map((c) => c.method), ["POST"]);
    await calls[0].say({ ok: true });
    await calls[1].say({ items: [{ id: "x1" }] });
    assert.deepEqual(await read, { items: [{ id: "x1" }] });
  });
});

test("a title looked at ahead: what the server has on file is in hand when its page opens; what it has not is asked for then", async () => {
  const { api } = await load("api.js");
  for (const known of [true, false]) await withServer(async (calls) => {
    const id = known ? "tt0000001" : "tt0000002";
    const ahead = api.discoverMeta("movie", id, { low: true, ahead: true });
    await settle();
    await calls[0].say(known ? { title: "On file" } : null);
    await ahead;
    const page = api.discoverMeta("movie", id);
    await settle();
    assert.equal(calls.length, known ? 1 : 2);
    if (!known) await calls[1].say({ title: "Fetched" });
    assert.equal((await page).title, known ? "On file" : "Fetched");
  });
});

test("a page of Movies the catalogue did not give is a failure that can be tried again, not the end of the list", async () => {
  const { api } = await load("api.js");
  await withServer(async (calls) => {
    const ask = () => api.catalog({ type: "movie", category: "trending", page: 3 });
    const read = ask().then(() => "a page", () => "failed");
    await settle();
    await calls[0].say({ items: [], page: 3, hasMore: false, failed: true });
    assert.equal(await read, "failed");
    const again = ask();
    await settle();
    assert.equal(calls.length, 2, "Try again asks");
    await calls[1].say({ items: [{ imdbId: "tt1" }], page: 3, hasMore: true });
    assert.equal((await again).items.length, 1);
    await ask();
    assert.equal(calls.length, 2, "and that one is kept");
  });
});
