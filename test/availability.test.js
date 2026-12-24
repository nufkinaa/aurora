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

test("a festival premiere is not the day a film came to cinemas", async () => {
  const { statusOf } = require("../src/media/releasestatus");
  const note = (f) => statusOf({ avail: availability.cached(f.imdbId, NOW), now: NOW }).note;
  const words = (days) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }).format(NOW + days * DAY);
  // Cannes in May, in cinemas since last week
  const running = film();
  world({ dates: [[1, -210], [3, -7]] });
  await availability.warm([running], NOW);
  assert.equal(note(running), `In cinemas since ${words(-7)}`);
  // Cannes in May, in cinemas in three weeks: nothing to look for among the sources yet
  const coming = film();
  let looked = 0;
  world({ dates: [[1, -210], [3, 21]], sources: () => { looked++; return []; } });
  await availability.warm([coming], NOW);
  assert.equal(note(coming), `In cinemas from ${words(21)}`);
  assert.equal(looked, 0);
  // seen at a festival only: not at home yet, and no day to name
  const shown = film();
  world({ dates: [[1, -30]] });
  await availability.warm([shown], NOW);
  assert.equal(availability.isUpcoming(shown, NOW), true);
  assert.deepEqual(statusOf({ avail: availability.cached(shown.imdbId, NOW), now: NOW }), { state: "not-out", line: "Not out to watch at home yet", note: null });
});

test("a film that is only in cinemas stays under Coming soon until it has been asked about again", async () => {
  const f = film();
  world({ dates: [[3, -5], [4, 40]] });
  await availability.warm([f], NOW);
  // asked at eight in the evening; Home is opened at nine the next morning
  for (const later of [11 * HOUR, 13 * HOUR, 2 * DAY]) {
    assert.equal(availability.isUpcoming(f, NOW + later), true, `${later / HOUR} h later`);
    assert.equal(availability.isReleased(f, NOW + later), false, `${later / HOUR} h later: not among the new films`);
  }
  await availability.warm([f], NOW + 13 * HOUR);
  assert.equal(asked.length, 2, "and it is asked about again as before");
  assert.equal(availability.isUpcoming(f, NOW + 30 * DAY), false, "what was known a month ago says nothing");
});

test("on the day a film comes out it is out, though TMDB was asked the evening before", async () => {
  const { statusOf } = require("../src/media/releasestatus");
  const f = film();
  world({ dates: [[3, -30], [4, 1 / 6]] }); // out at midnight, four hours from now
  await availability.warm([f], NOW);
  assert.equal(availability.isUpcoming(f, NOW), true);
  assert.equal(statusOf({ avail: availability.cached(f.imdbId, NOW), now: NOW }).line, "Not out to watch at home yet");
  const morning = NOW + 11 * HOUR;
  assert.equal(availability.isReleased(f, morning), true);
  assert.equal(availability.isUpcoming(f, morning), false);
  assert.equal(statusOf({ avail: availability.cached(f.imdbId, morning), now: morning }), null, "not 'Not out to watch at home yet, out to stream since 23 Dec'");
});

test("a film nobody has a date for is not under Coming soon while its sources do not answer, or are off", async () => {
  for (const dates of [null, []]) { // TMDB does not know it; knows it, without any date
    const f = film();
    world({ dates, sources: () => { throw new Error("timeout"); } });
    await availability.warm([f], NOW);
    assert.deepEqual([availability.isReleased(f, NOW), availability.isUpcoming(f, NOW)], [true, false]);
    // the sources answer again: asked at the next round, not half a day later
    world({ dates });
    await availability.warm([f], NOW + 60 * 1000);
    assert.equal(availability.isUpcoming(f, NOW), true, "looked, and there is none");
  }
  gate.enabled = () => false;
  const f = film();
  world({ dates: [] });
  await availability.warm([f], NOW);
  assert.deepEqual([availability.isReleased(f, NOW), availability.isUpcoming(f, NOW)], [true, false]);
});

test("the calendar asks again about a film whose dates are half a day old, a few at a time", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: NOW });
  const { warmFew } = require("../src/media/calendar")._internals;
  const films = [film(), film(), film()];
  const mods = { discover: {}, collections: { learn: async () => {} }, availability };
  world({ dates: [[3, -5], [4, 40]] });
  await availability.warm(films, NOW - 13 * HOUR);
  asked = [];
  await warmFew(films, mods, [], 2);
  assert.equal(asked.length, 2);
  await warmFew(films, mods, [], 2);
  assert.equal(asked.length, 3, "the third at the next visit, the first two are fresh");
});
