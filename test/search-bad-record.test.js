// media/search.js: one damaged record in what the index is made of (the recommender's titles, the
// pages of titles kept on disk, the catalogue's list) costs that record, not every search.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const { S } = require("./support/home")();
const search = S("media/search");

test("a damaged record is passed over, and what stands behind it is found", async (t) => {
  const title = (id, name, over) => ({ id, k: "movie", title: name, year: 2001, poster: "https://x/p.jpg", vc: 900, va: 7, cast: [[1, "Ada Quill"]], dir: [], ...over });
  t.mock.method(S("media/recs/titleindex"), "all", () => [title("tt7000001", "Walnut Harbour"), title("tt7000002", "Broken Film", { cast: { a: 1 } }), title("tt7000003", "Marble Lantern")]);
  t.mock.method(S("media/wellknown"), "all", () => [{ imdbId: "tt7000004", type: "movie", title: { not: "words" }, poster: "x", k: 0 }, null, { imdbId: "tt7000005", type: "movie", title: "Velvet Quarry", year: 1999, poster: "https://x/q.jpg", k: 1 }]);
  t.mock.method(S("media/discover"), "metaIndex", () => [{ key: "movie|tt7000001", id: "tt7000001", at: 1 }, { key: "movie|tt7000003", id: "tt7000003", at: 1 }]);
  t.mock.method(S("media/discover"), "metaOnFile", (key) => {
    if (key.endsWith("1")) throw new Error("not JSON");
    return { title: "Marble Lantern", cast: ["Imogen Farrow"], genres: [], synopsis: "" };
  });
  const found = async (q) => (await search.search(q, { localOnly: true })).results.map((r) => r.title);
  assert.deepEqual((await found("walnut harbour")).slice(0, 1), ["Walnut Harbour"]);
  assert.deepEqual((await found("marble lantern")).slice(0, 1), ["Marble Lantern"]);
  assert.deepEqual((await found("velvet quarry")).slice(0, 1), ["Velvet Quarry"]);
  assert.ok((await found("imogen farrow")).includes("Marble Lantern"), "her page stands behind the damaged one");
});
