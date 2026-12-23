// FRANCHISE ORDER for one person: what routes/franchises.js and Home's "Next for
// you" hand to the clients. The rules are logic.js's; this file gathers what they
// need:
//   · the franchises: the curated list (index.js) first, a TMDB collection
//     (tmdb.js) for a film the list does not cover;
//   · what this person has watched, by IMDb id, from wherever it was played;
//   · what the server holds: identity.findLibraryFor (by IMDb id, then by title
//     and year, never a copy whose own IMDb id says it is another film);
//   · the order the person chose per franchise (profiles.franchiseOrderOf).
// Every word a client shows comes from here, so the three say the same.
"use strict";
const lazy = require("../../lib/lazy");
const franchises = require("./index");
const logic = require("./logic");
const tmdb = require("./tmdb");
const { isDone, STARTED_S } = require("../continuerow");

// (what this file reads, behind one switch the tests can swap)
const D = {
  profiles: lazy(require, "../../profiles"),
  identity: lazy(require, "../identity"),
  discover: lazy(require, "../discover"),
  availability: lazy(require, "../availability"),
  catalogue: () => franchises.catalogue(),
  tmdb: () => tmdb,
};
const DEFAULTS = { ...D };
const profilesLib = () => D.profiles();
const identity = () => D.identity();
const discover = () => D.discover();

const metahubPoster = (imdbId) => `https://images.metahub.space/poster/small/${imdbId}/img`;

// ---------- the person ----------
// Seen and started are what Continue Watching calls so (a stop in the end credits is
// seen, one in the first seconds is nothing).
// Read where it lies, never written: for a person with thousands of episodes behind
// them, a copy of it all was most of what this file cost each Home.
const personOf = (profileId, now = Date.now()) => {
  if (!profileId) return { stateOf: () => null, lastAt: () => 0, titles: {} };
  let said = {}; // everything the profile has said and seen
  try {
    profilesLib().getTitleRow(profileId, ""); // (what was played from the library is filed under its title by this)
    said = profilesLib().stateOf(profileId);
  } catch {}
  const titles = said.titles || {}; // "tt123" and "tt123:1:4" -> row
  let shows = null; // imdbId -> { done, any, updatedAt }: only once a series is asked about
  // (where the credits start is asked for only when that could settle it)
  const creditsAt = (r, imdbId, season = null, episode = null) =>
    (!r.finished && r.position > r.duration * 0.6 ? profilesLib().streamCreditsAt({ imdbId, season, episode }, r) : null);
  const filmDone = (imdbId) => isDone(titles[imdbId], { creditsAt: creditsAt(titles[imdbId], imdbId) });
  const showOf = (imdbId) => {
    if (!shows) {
      shows = new Map();
      for (const key in titles) {
        const cut = key.indexOf(":");
        if (cut < 0) continue;
        const row = titles[key];
        const id = key.slice(0, cut);
        const s = shows.get(id) || { done: 0, any: false, updatedAt: 0 };
        if (isDone(row, { episode: true, creditsAt: creditsAt(row, id, ...key.slice(cut + 1).split(":").map(Number)) })) s.done++;
        if (row.finished || row.position > STARTED_S) s.any = true;
        s.updatedAt = Math.max(s.updatedAt, row.updatedAt || 0);
        shows.set(id, s);
      }
    }
    return shows.get(imdbId);
  };
  const stateOf = (e) => {
    if (e.type !== "series") {
      const r = titles[e.imdbId];
      if (!r) return null;
      if (filmDone(e.imdbId)) return "watched";
      return r.position > STARTED_S ? "started" : null;
    }
    const s = showOf(e.imdbId);
    if (!s || !s.any) return null;
    // every aired episode finished (the catalogue's list, cache only) = watched
    let aired = 0;
    try {
      const meta = discover().metaCached("series", e.imdbId);
      for (const se of (meta && meta.seasons) || []) {
        for (const ep of se.episodes || []) if (!ep.released || Date.parse(ep.released) <= now) aired++;
      }
    } catch {}
    return aired && s.done >= aired ? "watched" : "started";
  };
  const lastAt = (e) => ((e.type === "series" ? showOf(e.imdbId) : titles[e.imdbId]) || {}).updatedAt || 0;
  return { stateOf, lastAt, titles, said, filmDone };
};

const orderFor = (profileId, fr) => {
  if (!profileId) return "release";
  try {
    return logic.orderName(fr, profilesLib().franchiseOrderOf(profileId, fr.id));
  } catch {
    return "release";
  }
};

// ---------- the server's copy ----------
// → the library item (movie or show) for an entry, or null
const onServerOf = () => {
  try { identity().ensureStamped(); } catch {}
  const memo = new Map();
  return (e) => {
    if (memo.has(e.imdbId)) return memo.get(e.imdbId);
    let item = null;
    try {
      item = identity().findLibraryFor({ imdbId: e.imdbId, type: e.type === "series" ? "show" : "movie", title: e.title, year: e.year });
      // a title match whose own IMDb id is another film is not this one
      if (item) {
        const own = identity().imdbIdFor(item) || item.imdbId || null;
        if (own && own !== e.imdbId) item = null;
      }
    } catch {
      item = null;
    }
    memo.set(e.imdbId, item);
    return item;
  };
};

// Is there anything to play: a copy here, or out at home by now (a film that is only in
// cinemas is not: media/availability.js). `ask`: whose release somebody should look up
// behind the answer.
const athomeOf = (onServer, ask) => (e) => {
  if (onServer(e)) return true;
  const t = { imdbId: e.imdbId, type: e.type === "series" ? "show" : "movie", year: e.year };
  ask.push(t);
  return D.availability().isReleased(t);
};
const lookUp = (ask) => { if (ask.length) D.availability().warm(ask).catch(() => {}); };

// ---------- which franchises a title is in ----------
// A curated franchise with the films that came out since the lists were checked, as far
// as the TMDB collections it covers are known here: last, in both orders.
const grown = (fr) => {
  const listed = new Set(fr.entries.map((e) => e.imdbId));
  const { date } = fr.entries[fr.entries.length - 1];
  const more = fr.tmdbCollections
    .flatMap((c) => (D.tmdb().cached(c) || { entries: [] }).entries)
    .filter((e) => e.date > franchises.CHECKED && e.date > date && !listed.has(e.imdbId))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (!more.length) return fr;
  const orders = {};
  for (const [k, list] of Object.entries(fr.orders)) orders[k] = [...list, ...more];
  return { ...fr, entries: orders.release, orders };
};

// Curated first (best priority first); for a film the curated list does not have, the
// curated franchise that covers its TMDB collection, or else that collection.
const curatedFor = (imdbId) => (D.catalogue().byTitle.get(imdbId) || []).map(grown);
const byCollection = (coll, imdbId) => {
  if (!coll) return [];
  const fr = D.catalogue().byTmdbCollection.get(coll.tmdbCollection);
  return [fr && grown(fr), coll].filter((x) => x && x.entries.some((e) => e.imdbId === imdbId)).slice(0, 1);
};
const franchisesFor = async (imdbId, { tmdbHint = null, type = "movie" } = {}) => {
  const curated = curatedFor(imdbId);
  if (curated.length || type === "series") return curated;
  return byCollection(await D.tmdb().forTitle(imdbId, { tmdbHint }), imdbId);
};

const byId = async (id, { network = true } = {}) => {
  const m = /^tmdb-(\d{1,9})$/.exec(String(id || ""));
  if (m) return D.tmdb().collection(m[1], { network });
  const fr = D.catalogue().byId.get(String(id || ""));
  return fr ? grown(fr) : null;
};

// ---------- the answers ----------

// The title page's line. → { franchise: line | null, others: [line…] }
const forTitle = async (imdbId, profileId, opts = {}) => {
  const frs = await franchisesFor(imdbId, opts);
  const lines = frs.map((fr) => logic.lineFor(fr, imdbId, orderFor(profileId, fr))).filter(Boolean);
  return { franchise: lines[0] || null, others: lines.slice(1) };
};

const cardOf = (e, onServer, extra = {}) => {
  const lib = onServer(e);
  let poster = e.poster || null;
  if (!poster) {
    try {
      const meta = discover().metaCached(e.type === "series" ? "series" : "movie", e.imdbId);
      poster = (meta && meta.poster) || null;
    } catch {}
  }
  if (!poster) poster = metahubPoster(e.imdbId);
  return {
    imdbId: e.imdbId,
    type: e.type === "series" ? "show" : "movie",
    title: e.title,
    year: e.year || null,
    date: e.date || null,
    poster,
    cover: (lib && lib.cover) || poster,
    optional: !!e.optional,
    ...(e.note ? { note: e.note } : {}),
    onServer: lib ? { id: lib.id, type: lib.type === "show" ? "show" : "movie" } : null,
    ...extra,
  };
};

// The franchise page. → page | null
const page = async (id, profileId, wantOrder = null) => {
  const fr = await byId(id);
  if (!fr) return null;
  const saved = orderFor(profileId, fr);
  const order = logic.orderName(fr, wantOrder || saved);
  const person = personOf(profileId);
  const onServer = onServerOf();
  const list = logic.listOf(fr, order);
  const main = logic.mainOf(list);
  const entries = list.map((e) => {
    const i = main.indexOf(e);
    return cardOf(e, onServer, { position: i >= 0 ? i + 1 : null, state: person.stateOf(e) });
  });
  return {
    id: fr.id,
    name: fr.name,
    the: !!fr.the,
    source: fr.source || "curated",
    title: fr.name,
    summary: logic.summaryOf(fr, { onServer, stateOf: person.stateOf }),
    order,
    savedOrder: saved,
    orders: logic.ordersOf(fr),
    total: main.length,
    entries,
    sources: fr.sources || [],
  };
};

// The end card: what comes after this film in the person's order.
// → { next: { franchise: {id, name, the}, kicker, line, entry } | null }
const nextFor = async (imdbId, profileId, opts = {}) => {
  const frs = await franchisesFor(imdbId, opts);
  const onServer = onServerOf();
  const ask = [];
  const athome = athomeOf(onServer, ask);
  let next = null;
  for (const fr of frs) {
    const order = orderFor(profileId, fr);
    const n = logic.nextAfter(fr, imdbId, order);
    if (!n || !athome(n.entry)) continue;
    next = {
      franchise: { id: fr.id, name: fr.name, the: !!fr.the },
      order,
      kicker: logic.nextKicker(fr),
      position: n.position,
      total: n.total,
      entry: cardOf(n.entry, onServer, { position: n.position }),
    };
    break;
  }
  lookUp(ask);
  return { next };
};

// Home's "Next for you": cache only, no network (Home never waits).
// → [card…], most recently watched franchise first. A card is the library item when
// the server holds it, so it plays from its card like any other, else the catalogue
// title; it carries `franchise` (the row's small print).
const homeRow = (profileId, { limit = 12, used = null } = {}) => {
  if (!profileId) return [];
  const person = personOf(profileId);
  const seen = new Map();
  for (const imdbId in person.titles) {
    if (imdbId.includes(":") || !person.filmDone(imdbId)) continue;
    const listed = D.catalogue().byTitle.get(imdbId);
    for (const fr of listed || byCollection(D.tmdb().cachedFor(imdbId), imdbId)) seen.set(fr.id, fr);
  }
  if (!seen.size) return [];
  const onServer = onServerOf();
  const picks = [];
  const taken = new Set();
  // (a rating may be filed under the library's id)
  const { ratings = {}, likedTitles = [], dislikedTitles = [], dismissed = {} } = person.said;
  const answered = new Set([...Object.keys(ratings), ...[...likedTitles, ...dislikedTitles].flatMap((t) => [t.imdbId, t.id]).filter(Boolean)]);
  const spoken = (e) => answered.has(e.imdbId) || answered.has((onServer(e) || {}).id);
  // Begun and taken off Continue Watching with ✕ (its row went with it): not put back here.
  const stateOf = (e) => person.stateOf(e) || (dismissed[e.imdbId] && !spoken(e) ? "started" : null);
  const ask = [];
  const athome = athomeOf(onServer, ask);
  for (const known of seen.values()) {
    const fr = known.source === "curated" ? grown(known) : known;
    const c = logic.continueFor(fr, orderFor(profileId, fr), { stateOf, lastAt: person.lastAt, seen: spoken, athome });
    if (!c || taken.has(c.entry.imdbId) || (used && used.has(c.entry.imdbId))) continue;
    taken.add(c.entry.imdbId);
    picks.push({ fr, c });
  }
  lookUp(ask);
  // the franchise watched most recently first; a tie, the bigger one
  picks.sort((a, b) => b.c.at - a.c.at || b.fr.priority - a.fr.priority);
  const out = [];
  for (const { fr, c } of picks.slice(0, limit)) {
    const lib = onServer(c.entry);
    const small = { id: fr.id, name: fr.name, the: !!fr.the, position: c.position, total: c.total, line: `${logic.nextKicker(fr)} · ${c.position} of ${c.total}` };
    if (lib) out.push({ ...lib, franchise: small });
    else out.push({ ...cardOf(c.entry, onServer), source: "stream", franchise: small });
  }
  return out;
};

const setOrder = async (id, profileId, order) => {
  const fr = await byId(id, { network: false });
  if (!fr) return { error: "No such franchise", status: 404 };
  if (!logic.ordersOf(fr).some((o) => o.id === order)) return { error: "That order isn't one this franchise has", status: 400 };
  const saved = profilesLib().setFranchiseOrder(profileId, fr.id, order);
  if (!saved) return { error: "Couldn't save that", status: 400 };
  return { ok: true, order: saved };
};

module.exports = { forTitle, page, nextFor, homeRow, setOrder, _internals: { personOf, onServerOf, cardOf, orderFor, use: (o) => Object.assign(D, o), restore: () => Object.assign(D, DEFAULTS) } };
