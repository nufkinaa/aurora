// Pictures from the catalogue's hosts, here before anybody asks for them. The first
// person to see one used to wait for its host (250 ms and more), then for the size
// their screen wants (up to 400 ms).
//
//   answer(body)  an answer with pictures in it leaves: they are fetched now, not when
//                 the screen has drawn itself and asks
//   title(id)     a title page is asked for: the picture behind it and its drawn name
//                 have a known address, so they are fetched beside its words; and so is
//                 what the rest of the page is made of (under)
//   episodes(..)  a series' words leave: the pictures of the episodes its page opens at
//   pass()        a minute after a start, then twice an hour: what Home shows each
//                 person who opened it lately, and the first page of each Movies and
//                 Shows list, with the words of the titles that lead Home
//
// Sizes: what this house's screens asked for in the last two weeks (`asked`), nothing
// else. What is fetched for somebody comes out of an allowance of its own (lib/ratelimit.js
// "ahead"): past it, it waits until the screen asks. The pass makes one picture at a time and none while a film is being converted.
"use strict";
const path = require("path");
const config = require("../config");
const extart = require("../lib/extart");
const imgvariant = require("../lib/imgvariant");
const { JsonStore } = require("../lib/jsonstore");
const { BoundedMap } = require("../lib/caches");
const lazy = require("../lib/lazy");
const admission = lazy(require, "../lib/admission");
const ratelimit = lazy(require, "../lib/ratelimit");
const logoink = lazy(require, "../lib/logoink");
const cpuwork = lazy(require, "./cpuwork");
const discover = lazy(require, "./discover");
const calendar = lazy(require, "./calendar");
const xray = lazy(require, "./xray");
const similar = lazy(require, "./similar");
const trailers = lazy(require, "./trailers");

const START_MS = 60 * 1000;
const EVERY_MS = 30 * 60 * 1000;
const KEEP_DAYS = 14;
const SIZES = 4; // of one kind of picture, at most
const PER_ANSWER = 60;
const PER_ROW = 8;
const PAGES = [["movie", "trending"], ["show", "trending"], ["movie", "top"], ["show", "top"], ["movie", "new"], ["show", "new"]];

// sizes: { poster: { "360|0||1": [day last asked, times] } }, homes: { profileId: day }
const store = new JsonStore(path.join(config.CACHE_DIR, "art-ahead.json"), { sizes: {}, homes: {} }, { kind: "cache" });
const today = () => Math.floor(Date.now() / 86400000);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms).unref());

const kindOf = (url) =>
  logoink().isLogo(url) ? "logo"
    : /\/background\/|\/t\/p\/(original|w1280|w1920)/.test(url) ? "backdrop"
      : /episodes\.metahub/.test(url) ? "still" : "poster";

// ---------- the sizes screens ask for ----------
const lastOf = new BoundedMap({ max: 500, ttlMs: 24 * 3600 * 1000, name: "picture sizes per screen" }); // client -> { kind: how }
const asked = (url, q, opts) => {
  const how = { w: imgvariant.snap(q.w) || 0, blur: imgvariant.blurOf(q.blur), fmt: imgvariant.fmtOf(q.fmt), avif: !!opts.avif };
  if (!how.w && !how.blur) return;
  const kind = kindOf(url);
  if (opts.client != null) lastOf.set(String(opts.client), { ...lastOf.get(String(opts.client)), [kind]: how });
  const key = `${how.w}|${how.blur}|${how.fmt}|${how.avif ? 1 : 0}`;
  const sizes = store.data.sizes[kind] || (store.data.sizes[kind] = {});
  const row = sizes[key] || (sizes[key] = [0, 0]);
  row[1]++;
  if (row[0] !== today()) { row[0] = today(); store.save(); }
};
const sizesOf = (kind) =>
  Object.entries(store.data.sizes[kind] || {})
    .filter(([, [day]]) => today() - day <= KEEP_DAYS)
    .sort((a, b) => b[1][1] - a[1][1])
    .slice(0, SIZES)
    .map(([key]) => { const [w, blur, fmt, avif] = key.split("|"); return { w: +w, blur: +blur, fmt, avif: avif === "1" }; });

// One size of a picture, on this disk: made before, or fetched (if it `may` be) and made now.
const size = async (url, w, opts, how, may = null) => {
  const made = await extart.sizeOf(url, w, opts);
  if (made) return made;
  if (!extart.has(url)) {
    if (may && !may()) return null;
    await extart.get(url, how);
  }
  return (await extart.makeSize(url, w, opts)).sized;
};

// ---------- for somebody who is about to ask ----------
// Who that is: `client`, whose screen's sizes are known, and `may`, one of their allowance.
const from = (req) => {
  if (!req._ahead) {
    const who = ratelimit().clientOf(req);
    req._ahead = { client: String(admission().heavy.clientKey(req)), may: () => ratelimit().take("ahead", req, who).ok };
  }
  return req._ahead;
};
// What stands under a title's words: who is in it, and TMDB's one answer about it, which its
// "More like this" and its series are made from. And its trailer, for a screen that asks for
// trailers (a TV: it starts one by itself after a while).
const trailersFor = new BoundedMap({ max: 500, ttlMs: 7 * 24 * 3600 * 1000, name: "screens that play trailers" });
const under = async (type, id, client) => {
  if (client && trailersFor.get(client)) trailers().trailerFor({ imdbId: id, type }).catch(() => {});
  await Promise.allSettled([
    xray().get({ type, imdbId: id }),
    config.TMDB_KEY && !similar().known(type, id) ? similar().title(type, id) : null,
  ]);
};
const start = (url, { client, may }, soon) => {
  if (!extart.extAllowed(url) || extart.failed(url)) return;
  const how = (lastOf.get(client) || {})[kindOf(url)];
  if (how) size(url, how.w, { ...how, client, ahead: !soon }, {}, may).catch(() => {});
  else if (!extart.has(url) && may()) extart.get(url).catch(() => {});
};
const title = (type, id, req) => {
  if (!/^tt\d+$/.test(id)) return;
  const who = from(req);
  if (who.may()) under(type === "series" || type === "show" ? "series" : "movie", id, who.client).catch(() => {});
  start(`https://images.metahub.space/background/medium/${id}/img`, who, true);
  start(`https://images.metahub.space/logo/medium/${id}/img`, who, true);
};
// A series' words leave: the pictures of the episodes its page opens at, from the last one the
// person has seen (`seen(season, episode)`), else the first ones.
const EPISODES = 8;
const episodes = (meta, req, seen) => {
  const all = meta.seasons.flatMap((s) => s.episodes);
  const at = all.findLastIndex((e) => seen(e.season, e.episode));
  for (const e of all.slice(Math.max(0, at)).slice(0, EPISODES)) if (e.thumbnail) start(e.thumbnail, from(req));
};
// Every list of titles in an answer: the picture each card draws, in the order they stand in.
// (the calendar's are days, each with its items)
const days = (list) => (Array.isArray(list) ? list.flatMap((d) => (d && d.items) || []) : null);
const lists = (body) => [body.items, body.results, days(body.upcoming), days(body.recent), ...(Array.isArray(body.rows) ? body.rows.map((r) => r && r.items) : [])].filter(Array.isArray);
const cardOf = (i) => i && (i.cover || i.poster);
const answer = (body, who) => {
  for (const i of (Array.isArray(body.hero) ? body.hero : []).slice(0, 3)) if (i) start(i.backdrop, who, true);
  let n = 0;
  for (const list of lists(body)) for (const i of list.slice(0, body.rows ? PER_ROW : PER_ANSWER)) {
    if (n++ >= PER_ANSWER) return;
    start(cardOf(i), who);
  }
};
const LISTS = /^\/api\/(home|catalog|search|popular|person\/|discover\/(similar|search|trending)|profiles\/[\w-]+\/(calendar|watchlist))/;
const middleware = (req, res, next) => {
  if (req.method !== "GET" || !LISTS.test(req.path)) return next();
  const json = res.json.bind(res);
  res.json = (body) => {
    const sent = json(body);
    if (body && typeof body === "object" && res.statusCode === 200) {
      const who = from(req);
      setImmediate(() => { try { answer(body, who); } catch {} });
    }
    return sent;
  };
  next();
};

// ---------- before anybody is there ----------
let composeHome = null; // (profileId) => { hero, rows }, or a promise of it: routes/api.js
const homes = new Map(); // profileId -> the stamp its Home was looked through under
const months = new Map(); // profileId -> the day its calendar was
const opened = (profileId) => {
  if (!profileId || store.data.homes[profileId] === today()) return;
  store.data.homes[profileId] = today();
  store.save();
};

const quiet = async () => { while (cpuwork().viewer.busy() || imgvariant._internals.queue.length || imgvariant._internals.later.length) await sleep(5000); };
const led = new Set(); // titles that led somebody's Home since the start: their rows are made
const seen = new Set(); // made since the start, in every size asked for until then
const make = async (url) => {
  if (!extart.extAllowed(url) || extart.failed(url)) return false;
  const sizes = sizesOf(kindOf(url));
  const done = `${url} ${sizes.map((s) => Object.values(s).join()).join()}`;
  if (seen.has(done)) return false;
  let all = true;
  for (const how of sizes) {
    await quiet();
    const opts = { ...how, ahead: true, maxWaitMs: 60 * 1000 };
    if (!(await size(url, how.w, opts, { ahead: true })) || opts.shed) all = false;
  }
  if (!sizes.length && !extart.has(url)) { await quiet(); await extart.get(url, { ahead: true }); }
  if (all) { if (seen.size > 20000) seen.clear(); seen.add(done); }
  await sleep(30);
  return true;
};

// A size that was sent although it is two weeks old: the picture is fetched again and the
// size made again, one at a time.
const due = new Map(); // `${url}|${w}` -> what to make
let renewing = false;
const renew = (url, w, { blur, fmt }) => {
  if (due.size < 2000) due.set(`${url}|${w}|${blur}`, { url, w, blur, fmt });
  if (renewing) return;
  renewing = true;
  (async () => {
    for (const [key, d] of due) {
      due.delete(key);
      await quiet();
      if (extart.failed(d.url)) continue;
      try {
        if (extart.age(d.url) > imgvariant.RENEW_MS) await extart.get(d.url, { ahead: true });
        await extart.makeSize(d.url, d.w, { blur: d.blur, fmt: d.fmt, ahead: true, again: true, maxWaitMs: 60 * 1000 });
      } catch {}
      await sleep(200);
    }
  })().finally(() => { renewing = false; });
};

const pass = async () => {
  const urls = new Set();
  const words = new Map();
  for (const [id, day] of Object.entries(store.data.homes)) {
    if (today() - day > KEEP_DAYS) { delete store.data.homes[id]; continue; }
    const home = composeHome && await composeHome(id, homes);
    if (!home) continue;
    for (const i of home.hero) {
      if (i.backdrop) urls.add(i.backdrop);
      if (i.imdbId) { urls.add(`https://images.metahub.space/logo/medium/${i.imdbId}/img`); words.set(i.imdbId, i.type); }
    }
    for (const row of home.rows) for (const i of row.items.slice(0, PER_ROW)) if (cardOf(i)) urls.add(cardOf(i));
    await sleep(1000);
    if (months.get(id) === today()) continue;
    months.set(id, today());
    try { for (const list of lists(calendar().forProfile(id, {}))) for (const i of list) if (cardOf(i)) urls.add(cardOf(i)); } catch {}
    await sleep(1000);
  }
  for (const type of ["movie", "show"]) await discover().genres(type).catch(() => {});
  for (const [type, category] of PAGES) {
    const page = await discover().catalog({ type, category, fresh: true }).catch(() => null);
    for (const i of (page && page.items) || []) urls.add(cardOf(i));
  }
  // What leads Home is opened first: its words, and the rows under them.
  for (const [id, kind] of words) {
    if (discover().metaAge(kind, id) == null && !discover().metaRecentlyFailed(kind, id)) {
      await discover().meta(kind, id).catch(() => null);
      await sleep(400);
    }
    const type = kind === "movie" ? "movie" : "series";
    if (led.has(id) || !config.TMDB_KEY) continue;
    led.add(id);
    await under(type, id, null).catch(() => {});
    if (!similar().known(type, id)) await similar().similar(type, id).catch(() => null);
    await sleep(2000);
  }
  let made = 0;
  for (const url of urls) if (await make(url).catch(() => false)) made++;
  return made;
};

const init = ({ home }) => {
  composeHome = home;
  const run = () => pass().catch((e) => console.warn(`[pictures] ahead: ${e.message}`)).finally(() => setTimeout(run, EVERY_MS).unref());
  setTimeout(run, START_MS).unref();
};

module.exports = { middleware, title, episodes, playsTrailers: (client) => trailersFor.set(String(client), true), asked, opened, renew, init, pass, forget: () => seen.clear(), _internals: { store, sizesOf, kindOf, answer, lastOf, seen } };
