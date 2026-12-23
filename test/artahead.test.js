// media/artahead.js: pictures fetched before anybody asks for them have an allowance of their own.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const { S, listen } = require("./support/home")();
const artahead = S("media/artahead");
const extart = S("lib/extart");
const config = S("config");
const ratelimit = S("lib/ratelimit");

const alive = setInterval(() => {}, 1000); // (its pauses do not keep a process up)
after(() => clearInterval(alive));

test("one client cannot have pictures fetched without end by asking for lists and title pages; what it looks at itself it still gets", async (t) => {
  config.RATE_LIMITS = { groups: { ahead: { rate: 0.001, burst: 5 } } }; // (this machine's address: four times that)
  ratelimit._internals._reset();
  const fetched = new Set();
  t.mock.method(extart, "get", async (url) => { fetched.add(url); throw new Error("not in this test"); });
  let page = 0;
  const lists = express.Router();
  lists.use(artahead.middleware);
  lists.get("/api/catalog", (_req, res) => { page++; res.json({ items: Array.from({ length: 30 }, (_, i) => ({ poster: `https://images.metahub.space/poster/small/tt81${page}${String(i).padStart(3, "0")}/img` })) }); });
  const discover = S("media/discover");
  t.mock.method(discover, "meta", async () => ({ title: "x" }));
  t.mock.method(S("media/xray"), "get", async () => ({}));
  const base = await listen(lists, "routes/discover", "routes/stream");
  for (let i = 0; i < 4; i++) await (await fetch(`${base}/api/catalog`)).text();
  for (let i = 0; i < 10; i++) await (await fetch(`${base}/api/discover/meta/movie/tt810000${i}`)).text();
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(fetched.size, 20);
  const mine = "https://images.metahub.space/poster/small/tt8199999/img";
  await fetch(`${base}/img/ext?u=${encodeURIComponent(mine)}`);
  assert.ok(fetched.has(mine));
  delete config.RATE_LIMITS;
  ratelimit._internals._reset();
});

const HUB = "https://images.metahub.space";
const asks = (client, n, url, w) => { for (let i = 0; i < n; i++) artahead.asked(url(i), { w: String(w) }, { client }); };
// what is fetched ahead, as "width address"
const ahead = (t) => {
  const got = [];
  t.mock.method(extart, "failed", () => null);
  t.mock.method(extart, "sizeOf", async (url, w) => { got.push(`${w} ${url.replace(HUB, "")}`); return "there.webp"; });
  return got;
};

test("what is fetched ahead for a screen comes in the size that screen draws it at, whatever small pictures it asked for since", async (t) => {
  const got = ahead(t);
  // Home on a sharp desktop, then the faces on a title's page and Home's lying cards
  asks("desk", 40, (i) => `${HUB}/poster/small/tt1${i}/img`, 400);
  asks("desk", 1, () => `${HUB}/background/medium/tt5/img`, 1920);
  asks("desk", 8, (i) => `${HUB}/background/medium/tt6${i}/img`, 760);
  asks("desk", 15, (i) => `https://static.tvmaze.com/uploads/images/medium_portrait/${i}.jpg`, 208);
  const who = { client: "desk", may: () => true };
  artahead._internals.answer({
    hero: [{ imdbId: "tt100", backdrop: "/img/still/abc" }],
    rows: [{ id: "continue", items: [{ seriesKey: "imdb:tt200", cover: "/img/x" }] }, { id: "popular", items: [{ poster: `${HUB}/poster/small/tt300/img` }] }],
  }, who);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual(got, ["1920 /background/medium/tt100/img", "800 /background/medium/tt200/img", "480 /poster/small/tt300/img"]);
});

test("before anybody is there: the picture that leads Home and those of Continue Watching, also of the library's own titles", async (t) => {
  const got = ahead(t);
  const { store } = artahead._internals;
  store.data.sizes = {};
  asks("tv", 1, () => `${HUB}/background/medium/tt5/img`, 1280);
  asks("tv", 1, () => `${HUB}/background/medium/tt5/img`, 480);
  const discover = S("media/discover");
  t.mock.method(discover, "genres", async () => []);
  t.mock.method(discover, "catalog", async () => ({ items: [] }));
  t.mock.method(discover, "metaAge", () => 1);
  t.mock.method(S("media/calendar"), "forProfile", () => ({}));
  store.data.homes = {};
  artahead.opened("ann");
  artahead.init({ home: async () => ({ hero: [{ id: "f1", imdbId: "tt101", type: "movie", backdrop: "/img/still/f1" }], rows: [{ id: "continue", items: [{ seriesKey: "imdb:tt201", cover: "/img/y" }, { id: "e1", showId: "s1", backdrop: "/img/still/e1" }, { id: "e2", showId: "s2", backdrop: "/img/still/e2" }] }] }) });
  t.mock.method(extart, "has", () => true);
  // (the website draws an episode of the library with a frame of its own)
  t.mock.method(S("media/scanner"), "resolve", (id) => ({ kind: "video", path: `${id}.mkv` }));
  t.mock.method(S("media/stills"), "hasStill", (file) => file === "e2.mkv");
  const cut = t.mock.method(S("media/stills"), "getStill", async () => "x.jpg");
  await artahead.pass();
  assert.deepEqual(cut.mock.calls.map((c) => c.arguments[0]), ["e1.mkv"]);
  assert.deepEqual(got, ["1280 /background/medium/tt101/img", "480 /background/medium/tt201/img"]);
});
