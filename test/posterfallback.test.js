// The backup poster chain: which sources are tried, in what order, and that
// the last-resort title search only accepts the right title.
const test = require("node:test");
const assert = require("node:assert");
const { candidates } = require("../src/media/posterfallback")._internals;

const collect = async (q, fetchJson) => {
  const out = [];
  for await (const u of candidates(q, fetchJson)) out.push(u);
  return out;
};

test("a show: the image host first, then Cinemeta's own record, then TVMaze by IMDb id", async () => {
  const urls = await collect({ imdbId: "tt123", type: "show", title: "Silo" }, async (url) => {
    if (url.includes("cinemeta")) return { meta: { poster: "https://example.org/cinemeta-poster.jpg" } };
    if (url.includes("tvmaze")) return { image: { original: "https://static.tvmaze.com/x.jpg" } };
    return null;
  });
  assert.equal(urls[0], "https://images.metahub.space/poster/medium/tt123/img");
  assert.equal(urls[1], "https://example.org/cinemeta-poster.jpg");
  assert.equal(urls[2], "https://static.tvmaze.com/x.jpg");
});

test("a film never asks TVMaze, and the title search only takes the same title and year", async () => {
  const asked = [];
  const urls = await collect({ imdbId: "tt9", type: "movie", title: "Arrival", year: 2016 }, async (url) => {
    asked.push(url);
    if (url.includes("itunes")) {
      return { results: [
        { trackName: "Arrival of the Dead", releaseDate: "2016-01-01", artworkUrl100: "https://a/100x100bb.jpg" },
        { trackName: "Arrival", releaseDate: "1996-01-01", artworkUrl100: "https://b/100x100bb.jpg" },
        { trackName: "Arrival", releaseDate: "2016-11-11", artworkUrl100: "https://c/100x100bb.jpg" },
      ] };
    }
    return null;
  });
  assert.ok(!asked.some((u) => u.includes("tvmaze")));
  assert.equal(urls[urls.length - 1], "https://c/600x900bb.jpg", "the right film, at poster size");
});

test("the title search never takes another title: a name in Hebrew, and a name another one begins with", async () => {
  const search = (results) => async (url) => (url.includes("itunes") ? { results } : null);
  const last = async (q, results) => (await collect({ imdbId: "tt7", ...q }, search(results))).slice(1);
  const other = { artistName: "Some Other Show", collectionName: "Some Other Show, Season 1", artworkUrl100: "https://a/100x100bb.jpg" };
  assert.deepEqual(await last({ type: "show", title: "שטיסל" }, [other]), []);
  assert.deepEqual(await last({ type: "movie", title: "ביקור התזמורת" }, [{ trackName: "ואלס עם באשיר", artworkUrl100: "https://a/100x100bb.jpg" }]), []);
  assert.deepEqual(await last({ type: "show", title: "שטיסל" }, [other, { artistName: "שטיסל", collectionName: "שטיסל, עונה 1", artworkUrl100: "https://b/100x100bb.jpg" }]), ["https://b/600x900bb.jpg"]);
  const space = { artistName: "Lost in Space", collectionName: "Lost in Space, Season 1", artworkUrl100: "https://a/100x100bb.jpg" };
  assert.deepEqual(await last({ type: "show", title: "Lost" }, [space]), []);
  assert.deepEqual(await last({ type: "show", title: "Lost" }, [space, { artistName: "ABC", collectionName: "Lost, Season 2", artworkUrl100: "https://b/100x100bb.jpg" }]), ["https://b/600x900bb.jpg"]);
});

test("the phone app says \"series\": its backup poster is looked for among the shows", async (t) => {
  const express = require("express");
  const fallback = require("../src/media/posterfallback");
  const asked = t.mock.method(fallback, "resolve", () => Promise.resolve(null));
  const app = express();
  app.use(require("../src/routes/stream"));
  const server = await new Promise((r) => { const s = app.listen(0, "127.0.0.1", () => r(s)); });
  t.after(() => { server.closeAllConnections(); server.close(); });
  for (const type of ["series", "show", "movie", ""]) await fetch(`http://127.0.0.1:${server.address().port}/img/poster/tt0000042?type=${type}`);
  assert.deepEqual(asked.mock.calls.map((c) => c.arguments[0].type), ["show", "show", "movie", "movie"]);
});

test("a poster that was found but could not be kept (a full disk) is looked for again in minutes, not in a week", async (t) => {
  const fallback = require("../src/media/posterfallback");
  const picture = Buffer.alloc(4096, 0x20);
  picture.set([0xff, 0xd8, 0xff, 0xe0]);
  t.mock.method(require("../src/lib/upstream"), "fetch", async (url) => (/metahub/.test(url) ? new Response(picture, { headers: { "content-type": "image/jpeg" } }) : new Response("", { status: 404 })));
  const full = t.mock.method(require("fs").promises, "writeFile", async () => { throw Object.assign(new Error("no space left on device"), { code: "ENOSPC" }); });
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const id = "tt0000077";
  assert.equal(await fallback.resolve({ imdbId: id, type: "movie", title: "X" }), null);
  full.mock.restore();
  assert.equal(fallback.known(id), true, "not at every look");
  t.mock.timers.tick(15 * 60 * 1000);
  const name = await fallback.resolve({ imdbId: id, type: "movie", title: "X" });
  assert.ok(name && require("../src/media/online").posterFile(name));
});

test("the house moved to another machine without its caches: the daily round brings its posters back", async (t) => {
  const { refresh, posterFile, _internals: { store } } = require("../src/media/online");
  const url = "https://static.tvmaze.com/uploads/moved.jpg";
  const picture = Buffer.alloc(4096, 0x20);
  picture.set([0xff, 0xd8, 0xff, 0xe0]);
  const asked = t.mock.method(require("../src/lib/upstream"), "fetch", async (u) => (u === url
    ? new Response(picture, { headers: { "content-type": "image/jpeg" } })
    : Response.json({ name: "Moved House", genres: [], summary: "", status: "Ended", image: { original: url } })));
  const poster = require("crypto").createHash("md5").update(url).digest("hex") + ".jpg";
  const show = { type: "show", title: "Moved House" };
  store.data["show|moved house"] = { matchedTitle: "Moved House", status: "Ended", poster, fetchedAt: Date.now() - 3600 * 1000 };
  assert.equal(posterFile(poster), null);
  await refresh([show]);
  assert.ok(posterFile(poster));
  const times = asked.mock.callCount();
  await refresh([show]);
  assert.equal(asked.mock.callCount(), times, "nothing is missing: not looked at again for a month");
});

test("a provider that throws is skipped, not fatal", async () => {
  const urls = await collect({ imdbId: "tt5", type: "show", title: "X" }, async () => { throw new Error("down"); });
  assert.deepEqual(urls, ["https://images.metahub.space/poster/medium/tt5/img"]);
});

test("a phone asked by the number alone and nothing was found: a TV that brings the name still finds one", async (t) => {
  const online = require("../src/media/online");
  const upstream = require("../src/lib/upstream");
  const { resolve, known } = require("../src/media/posterfallback");
  const asked = [];
  t.mock.method(upstream, "fetch", async (url) => {
    asked.push(url);
    return { ok: true, json: async () => (url.includes("itunes") ? { results: [{ trackName: "Arrival", releaseDate: "2016-11-11", artworkUrl100: "https://c/100x100bb.jpg" }] } : {}) };
  });
  t.mock.method(online, "cachePoster", async (url) => (url.includes("600x900") ? "arrival.jpg" : null));
  t.mock.method(online, "posterFile", (name) => `/posters/${name}`);
  const phone = { imdbId: "tt7770001", type: "movie", title: "" };
  assert.equal(await resolve(phone), null);
  const n = asked.length;
  assert.equal(await resolve(phone), null);
  assert.equal(asked.length, n, "the phone's own answer is kept");
  assert.equal(known("tt7770001", ""), true);
  assert.equal(known("tt7770001", "Arrival"), false);
  assert.equal(await resolve({ ...phone, title: "Arrival", year: 2016 }), "arrival.jpg");
});
