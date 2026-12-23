// A film that is known not to be out at home yet, over the turn of the year (src/media/availability.js):
// it had its festival in 2025, comes to the cinemas for Christmas 2026 and home on 10 January 2027.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");

const H = require("./support/home")({ tmdbApiKey: "none" });
const EVE = Date.parse("2026-12-31T20:00:00Z");
const DAY = 86400000;
const entry = (over) => ({ home: false, homeAt: Date.parse("2027-01-10T00:00:00Z"), theatricalAt: Date.parse("2026-12-18T00:00:00Z"), streamed: false, at: EVE, ...over });
fs.writeFileSync(path.join(H.root, "data", "cache", "availability.json"), JSON.stringify({ v: 1, titles: {
  tt1: entry(),
  tt2: entry({ home: true, homeAt: EVE - 90 * DAY }),
  tt3: entry({ home: null, homeAt: null, theatricalAt: null, streamed: null }),
} }));
const availability = H.S("media/availability");
const film = (imdbId, year = 2025) => ({ imdbId, type: "movie", year });

test("what is not out on New Year's Eve is not out on New Year's Day", () => {
  for (const now of [EVE, EVE + 6 * 3600000]) {
    assert.equal(availability.isReleased(film("tt1"), now), false, new Date(now).toISOString());
    assert.equal(availability.isUpcoming(film("tt1"), now), true, new Date(now).toISOString());
    assert.equal(availability.isReleased(film("tt2"), now), true);
    assert.equal(availability.isReleased(film("tt3"), now), true, "nobody knows: it counts as out");
  }
});

test("its date is asked for again in the new year; an old film is still not asked about", async () => {
  const now = EVE + 2 * DAY;
  assert.equal(availability.isAmbiguous(film("tt1"), now), true);
  for (const id of ["tt2", "tt3", "tt4"]) assert.equal(availability.isAmbiguous(film(id), now), false, id);
});
