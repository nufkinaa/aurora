// media/artahead.js: pictures fetched before anybody asks for them have an allowance of their own,
// and everybody's Home is not made in one go.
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
