// The well-known titles (src/media/wellknown.js): the catalogue's popularity
// list kept on disk for the search. The fetching is stubbed; nothing here
// touches the network or the real file.
const test = require("node:test");
const assert = require("node:assert/strict");
const wk = require("../src/media/wellknown");
const { fromMeta, useStore } = wk._internals;

const meta = (i, type) => ({ id: `tt${String(1000000 + i)}`, name: `${type} ${i}`, poster: "https://p/x.jpg", releaseInfo: "2001–2005", imdbRating: "7.5", genres: ["Drama", "Crime"], cast: ["A One", "B Two", "C Three", "D Four", "E Five"], director: ["Dee Rector"] });
const memory = (data = { v: 1, at: 0, tried: 0, titles: [] }) => {
  const s = { data, saves: 0, save() { this.saves++; } };
  useStore(s);
  return s;
};
const pages = (perType) => async (type, skip) => {
  const n = perType[type] || 0;
  return Array.from({ length: Math.max(0, Math.min(50, n - skip)) }, (_, i) => meta((type === "movie" ? 0 : 500000) + skip + i, type));
};

test("a catalogue entry becomes a compact card with its place in the list", () => {
  assert.deepEqual(fromMeta(meta(7, "movie"), "movie", 42), {
    imdbId: "tt1000007", type: "movie", title: "movie 7", year: 2001, poster: "https://p/x.jpg", rating: 7.5,
    genres: ["Drama", "Crime"], cast: ["A One", "B Two", "C Three", "D Four"], director: ["Dee Rector"], k: 42,
  });
  assert.equal(fromMeta(meta(7, "series"), "series", 0).type, "show");
  assert.equal(fromMeta({ id: "kitsu:1", name: "x", poster: "p" }, "movie", 0), null, "no IMDb id: nothing the app can open");
  assert.equal(fromMeta({ id: "tt1", name: "x" }, "movie", 0), null, "no poster");
});

test("refresh keeps both lists in the catalogue's order, and the stamp changes when they do", async () => {
  const s = memory();
  assert.equal(wk.due(), true);
  const before = wk.stamp();
  const n = await wk.refresh({ pause: 0, depth: { movie: 300, series: 200 }, fetchPage: pages({ movie: 260, series: 500 }) });
  assert.equal(n, 460, "260 films (the list ended), then the first 200 series");
  const all = wk.all();
  assert.deepEqual([all[0].title, all[0].k, all[259].k, all[260].type, all[260].k, all[459].k], ["movie 0", 0, 259, "show", 0, 199]);
  assert.notEqual(wk.stamp(), before);
  assert.equal(wk.due(), false, "fresh for a week");
  assert.ok(s.saves >= 1);
});

test("a round that comes back thin (offline, the catalogue down) never replaces a good file, and is not retried at once", async () => {
  const s = memory();
  await wk.refresh({ pause: 0, depth: { movie: 300, series: 200 }, fetchPage: pages({ movie: 300, series: 200 }) });
  const at = s.data.at;
  s.data.at = Date.now() - 8 * 24 * 3600 * 1000; // a week old: due again
  s.data.tried = 0;
  assert.equal(wk.due(), true);
  const n = await wk.refresh({ pause: 0, depth: { movie: 300, series: 200 }, fetchPage: async () => { throw new Error("offline"); } });
  assert.equal(n, 500, "the old list stands");
  assert.ok(s.data.at < at);
  assert.equal(wk.due(), false, "tried just now: not again for a few hours");
  // an empty store offline: nothing, and no crash
  memory();
  assert.equal(await wk.refresh({ pause: 0, fetchPage: async () => [] }), 0);
  assert.deepEqual(wk.all(), []);
});

test("the catalogue going away half way through a round: the other list is renewed, this one stands and is asked for again the same day", async () => {
  const depth = { movie: 300, series: 200 };
  const s = memory();
  await wk.refresh({ pause: 0, depth, fetchPage: pages({ movie: 300, series: 200 }) });
  const shows = () => wk.all().filter((t) => t.type === "show").length;
  assert.equal(shows(), 200);
  const due = () => { s.data.at = Date.now() - 8 * 24 * 3600 * 1000; s.data.tried = 0; };
  due();
  const breaks = (type, from) => async (t, skip) => { if (t === type && skip >= from) throw new Error("cinemeta 503"); return pages({ movie: 300, series: 200 })(t, skip); };
  const before = wk.stamp();
  await wk.refresh({ pause: 0, depth, fetchPage: breaks("series", 0) });
  assert.equal(shows(), 200, "every series is still suggested");
  assert.equal(wk.all().length, 500);
  assert.notEqual(wk.stamp(), before, "the films are the new ones");
  assert.equal(wk.due(), false);
  assert.equal(wk.due(Date.now() + 7 * 3600 * 1000), true, "asked again later the same day, not in a week");
  // broken off after the first pages: the same
  due();
  await wk.refresh({ pause: 0, depth, fetchPage: breaks("series", 150) });
  assert.equal(shows(), 200);
  // a first round that breaks off is better than nothing, and not the week's answer
  const first = memory();
  await wk.refresh({ pause: 0, depth, fetchPage: breaks("series", 50) });
  assert.equal(wk.all().length, 350);
  assert.equal(wk.due(Date.now() + 7 * 3600 * 1000), true);
  first.data.tried = 0;
  await wk.refresh({ pause: 0, depth, fetchPage: pages({ movie: 300, series: 200 }) });
  assert.equal(wk.all().length, 500);
  assert.equal(wk.due(Date.now() + 24 * 3600 * 1000), false);
});

test("no internet when the server starts: asked again the same day, not only the next", async (t) => {
  require("./support/clock")(t, 60 * 1000);
  const s = memory();
  const real = global.fetch;
  let asked = 0;
  global.fetch = async () => { asked++; throw new TypeError("fetch failed", { cause: { code: "ENOTFOUND" } }); };
  t.after(() => { global.fetch = real; });
  wk.start();
  const hours = (n) => new Promise((r) => setTimeout(r, n * 3600 * 1000));
  await hours(1);
  const first = s.data.tried;
  assert.ok(asked > 0 && first, "a few minutes after the start");
  await hours(8);
  assert.ok(s.data.tried > first, "and once more before the day is over");
});
