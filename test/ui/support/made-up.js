// A made-up household to press everything in (press.js): a small library that plays, a
// catalogue with pictures (made-up-catalogue.js), a show with episodes that are not here, a
// series of films, people who send each other titles, a child, one with a passcode, a TV.
"use strict";
const path = require("path");
const cat = require("../../../tools/install-page/catalogue");
const person = require("./person-seed");
const wrapped = require("./wrapped-seed");
const { SimTV } = require("./sim-tv");

const SAGA = {
  id: "test-saga", name: "Test Saga", the: true, priority: 10, sources: ["made up"],
  entries: [
    { imdbId: "tt9000001", tmdbId: 9000001, type: "movie", title: "Test Film One", year: 2020, date: "2020-01-10" },
    { imdbId: "tt9000002", tmdbId: 9000002, type: "movie", title: "Test Film Two", year: 2021, date: "2021-03-01" },
    { imdbId: "tt9000004", tmdbId: 9000004, type: "movie", title: "Test Film Three", year: 2022, date: "2022-05-01" },
  ],
  story: ["tt9000002", "tt9000001", "tt9000004"],
};

// for suite({ server }): what the instance is born with
const server = () => {
  const people = person.seed();
  return {
    preload: [path.join(__dirname, "made-up-catalogue.js"), path.join(__dirname, "group-ai-stub.js")],
    env: { UI_GROUP_AI_STUB: "1" },
    config: { onlineMetadata: true },
    seed: {
      ...wrapped.seed({ rich: "Wren" }, { field: { Avi: 150, Noa: 60 } }),
      ...people,
      "franchises/test-saga.json": SAGA,
      "cache/discover.json": cat.discoverSeed(),
    },
  };
};

const year = (m) => parseInt(m.releaseInfo, 10);
const asStream = (m) => ({ imdbId: m.id, type: m.type === "series" ? "show" : "movie", title: m.name, poster: m.poster, year: year(m) });

// for suite({ setup }): the others of the house
const setup = async (srv) => {
  await fetch(srv.url).then((r) => r.text()); // (a server that has just started writes its first page once, on a full machine for long)
  const { api, profiles } = srv;
  profiles.Avi = await api.createProfile("Avi", { open: true });
  profiles.Noa = await api.createProfile("Noa"); // (with a password)
  profiles.Wren = await api.createProfile("Wren", { open: true });
  profiles.kid = await api.createProfile("Kiddo", { open: true, kids: { maxAge: 7 } });
  // (what is popular in the house: not only with those who come and go)
  for (const p of [profiles.Avi, profiles.Wren]) for (const x of [srv.lib.e1, srv.lib.film1]) await api.setProgress(p, x.id, (x.duration || 45) - 1, x.duration || 45);
};

// Somebody who has been here a while. A new one whenever a press has changed something.
let n = 0;
const livedIn = async (srv, { tv = false, friend = true } = {}) => {
  const { api, lib, profiles } = srv;
  const p = await api.createProfile(`Dana ${(++n).toString(36)}${Date.now().toString(36).slice(-3)}`, { open: true });
  const h = await api.as(p);
  const say = (what, body) => api.ok("POST", `/api/profiles/${p.id}/${what}`, body, h);
  await api.setProgress(p, lib.film1.id, 20, lib.film1.duration || 60);
  await api.setProgress(p, lib.e2.id, 15, lib.e2.duration || 45);
  await api.setProgress(p, lib.film2.id, 59, lib.film2.duration || 60); // (seen to its end)
  await say("watchlist", { itemId: lib.film1.id });
  await say("watchlist", { itemId: lib.show.id });
  for (const m of [...cat.CATALOGUE.movie.slice(4, 9), ...cat.CATALOGUE.series.slice(2, 5)]) await say("watchlist", { add: true, stream: asStream(m) });
  await say("watchlist", { stream: { imdbId: "tt8200001", type: "show", title: "Night Harbour", year: 2024 } });
  await say("preferences", { likedGenres: ["Drama", "Sci-Fi", "Mystery"] });
  if (friend) { // (nobody may send more than twelve in an hour)
    srv.sent = (srv.sent || 0) + 1;
    const from = srv.sent <= 12 ? profiles.Avi : profiles.Wren;
    await api.ok("POST", `/api/profiles/${from.id}/recommend`, { to: [p.id], note: "The ending!", title: asStream(cat.CATALOGUE.movie[10]) }, await api.as(from));
  }
  p.gone = async () => { if (p.tv) await p.tv.stop(); await api.call("DELETE", `/api/admin/profiles/${p.id}`, undefined, api.admin).catch(() => {}); };
  if (tv) { p.tv = new SimTV({ url: srv.url, profile: p, name: "Living room TV" }); await p.tv.start(); }
  return p;
};

// Whose page it is (pages.js): one of the others, or a new one.
const child = async ({ api }) => {
  const p = await api.createProfile(`Kiddo ${(++n).toString(36)}`, { open: true });
  await api.ok("POST", `/api/profiles/${p.id}/child-mode`, { maxAge: 7, newPasscode: "2468" }, await api.as(p));
  p.gone = async () => { await api.call("DELETE", `/api/admin/profiles/${p.id}`, undefined, api.admin).catch(() => {}); };
  return p;
};
const personOf = (srv, { as = "", friend = false } = {}) => async () => (as === "kid" ? child(srv) : as ? { ...srv.profiles[as], gone: async () => {} } : livedIn(srv, { tv: true, friend }));

// What the pages ask of the outside through the server and what no test may start for real:
// the copies there are, and the downloads.
const H = (c) => String(c).repeat(40);
const copy = (c, over = {}) => ({
  infoHash: H(c), fileIdx: 0, filename: "Some.Film.2024.1080p.mkv", release: "Some.Film.2024.1080p.WEB-DL", provider: "test", quality: "1080p", qualityLabel: "1080p", tags: [], cam: false, prerelease: null,
  hardsub: false, badge: null, warning: null, dubbed: false, seeders: 40, sizeString: "2.0 GB", sizeBytes: 2e9, languages: ["EN"], pack: false, ...over,
});
const at = () => new Date().toISOString();
const job = (id, title, over = {}) => ({
  id: id.repeat(12), infoHash: H(id), fileIdx: 0, imdbId: "tt9100001", title, label: title, type: "movie", season: null, episode: null, quality: "1080p", sizeBytes: 4e9,
  poster: null, provider: null, status: "downloading", phase: "downloading", copyProgress: null, progress: 0.12, downloadSpeed: 2100000, peers: 4, error: null, at: at(), approvedAt: at(),
  doneAt: null, holdReason: null, autoApproved: true, seenAt: null, smart: false, resolvedAt: null, libraryId: null, race: null, raceNote: null, mine: true, ...over,
});
const queue = (lib) => [
  job("a", "Quick Film", { etaSec: 125 }),
  job("b", "Searching Film", { progress: 0, phase: "starting", peers: 0 }),
  job("c", "Lost Film", { status: "error", error: "not found", resolvedAt: at() }),
  job("d", "Test Film One", { status: "done", phase: null, progress: 1, doneAt: at(), libraryId: lib.film1.id }),
];
const outside = async (page, { jobs = () => [] } = {}) => {
  const streams = [copy("a", { recommended: true }), copy("b", { quality: "2160p", qualityLabel: "4K", seeders: 12, sizeString: "14 GB", sizeBytes: 14e9 }), copy("c", { cam: true, seeders: 90 })];
  await page.route(/\/api\/torrents\/sources\?/, (r) => r.fulfill({ json: { imdbId: null, streams, release: { state: "good", line: null, note: null } } }));
  await page.route(/\/api\/replace\/[^/]+\/sources\?/, (r) => r.fulfill({ json: { streams, note: null, current: null } }));
  await page.route((url) => /^\/api\/replace\/[^/]+$/.test(url.pathname), (r) => (r.request().method() === "POST" ? r.fulfill({ json: { id: "r1", status: "approved", job: null } }) : r.fallback()));
  await page.route((url) => url.pathname === "/api/downloads", (r) => {
    if (r.request().method() !== "POST") return r.fulfill({ json: jobs() });
    const b = r.request().postDataJSON() || {};
    return r.fulfill({ json: { job: job("e", b.title || "A film", { status: "approved", phase: null, progress: 0, imdbId: b.imdbId, season: b.season ?? null, episode: b.episode ?? null }) } });
  });
  await page.route(/\/api\/downloads\/[^/]+\/[a-z-]+$/, (r) => (r.request().method() === "GET" ? r.fallback() : r.fulfill({ json: { ok: true, removed: true } })));
};

// (this server has no key to ask who somebody is: the sheet says that nothing more is known)
const allow = [/^503 \/api\/person\//, /^502 \/img\/ext\?/]; // (a picture from the world outside, which this server has not)
const passing = /^(Dana|Kiddo) \w/; // (the people of one test: they come and go)

module.exports = { allow, passing, server, setup, livedIn, personOf, outside, queue, cat };
