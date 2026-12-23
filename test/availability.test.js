// Is a film out to watch at home (media/availability.js): what is asked of TMDB and of the source
// list, and what a verdict says as time goes by.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../src/config");
const upstream = require("../src/lib/upstream");
const gate = require("../src/lib/torrentgate");
const torrent = require("../src/media/torrent");
const availability = require("../src/media/availability");

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;
const NOW = Date.parse("2026-12-22T20:00:00Z");
const at = (days) => new Date(NOW + days * DAY).toISOString();
const real = { fetch: global.fetch, key: config.TMDB_KEY, enabled: gate.enabled, getSources: torrent.getSources };
let asked = [];
let n = 0;
const film = () => ({ type: "movie", imdbId: `tt88000${String(++n).padStart(2, "0")}`, year: 2026 });
// TMDB's release dates for the next film ([type, day]…; null: it does not know the film), and its sources
const world = ({ dates = [], sources = () => [] } = {}) => {
  asked = [];
  global.fetch = async (url) => {
    asked.push(String(url));
    const body = { id: 1, release_dates: { results: [{ iso_3166_1: "US", release_dates: (dates || []).map(([type, day]) => ({ type, release_date: at(day) })) }] } };
    return new Response(JSON.stringify(dates ? body : {}), { status: dates ? 200 : 404 });
  };
  torrent.getSources = async () => ({ streams: await sources() });
};
test.beforeEach(() => { config.TMDB_KEY = "k"; gate.enabled = () => true; upstream._internals._reset(); });
test.after(() => { global.fetch = real.fetch; config.TMDB_KEY = real.key; gate.enabled = real.enabled; torrent.getSources = real.getSources; });

test("a film costs TMDB one question", async () => {
  const f = film();
  world({ dates: [[3, -20], [4, 30]] });
  await availability.warm([f], NOW);
  assert.equal(asked.length, 1);
  assert.deepEqual([availability.isReleased(f, NOW), availability.isUpcoming(f, NOW)], [false, true]);
  assert.equal(availability.cached(f.imdbId, NOW).homeAt, Date.parse(at(30)));
  await availability.warm([f], NOW + HOUR);
  assert.equal(asked.length, 1, "and none while the answer is fresh");
  const unknown = film();
  world({ dates: null });
  await availability.warm([unknown], NOW);
  assert.equal(availability.cached(unknown.imdbId, NOW).home, null);
});
