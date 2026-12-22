// TMDB COLLECTIONS as franchises ("The Matrix Collection"), for the films the
// curated list (./list) does not cover. Without a TMDB key every answer is "none"
// and nothing is asked.
//
// similar.collection() already reads the film's belongs_to_collection; the
// collection itself (its parts in release order, with IMDb ids) is cached here for a
// week, the title → collection answer for four, an empty answer a day.
//
// The shape is the curated one (index.js build()), so logic.js serves both:
//   { id: "tmdb-<collectionId>", name, the: false, priority: 0, source: "tmdb",
//     tmdbCollection, orders: { release: [entry…] }, sources }
// Films not out yet are not in it: there is nothing to play. The calendar asks for
// them with latestOf().
"use strict";
const path = require("path");
const config = require("../../config");
const { JsonStore } = require("../../lib/jsonstore");

const COLL_TTL = 7 * 24 * 3600 * 1000;
const TITLE_TTL = 28 * 24 * 3600 * 1000;
const MISS_TTL = 24 * 3600 * 1000;

let store = null;
let storeFile = null; // (tests: a store of their own)
const db = () =>
  store ||
  (store = new JsonStore(storeFile || path.join(config.CACHE_DIR, "franchise-tmdb.json"), {
    v: 1,
    titles: {}, // imdbId -> { coll: <id>|null, at }
    colls: {}, // id -> { name, parts: [entry…], soon: [entry…] (not out yet), at }
  }));
const SAVE_WITHIN_MS = 60 * 1000;

// "The Matrix Collection" → "The Matrix"; "Toy Story - Coleção" stays as it is
const cleanName = (name) => String(name || "").replace(/\s+(?:Collection|Saga|Series)$/i, "").trim() || String(name || "");

const asFranchise = (collId, hit) =>
  hit && Array.isArray(hit.parts) && hit.parts.length > 1
    ? {
        id: `tmdb-${collId}`,
        name: cleanName(hit.name),
        the: false,
        priority: 0,
        source: "tmdb",
        tmdbCollection: Number(collId),
        entries: hit.parts,
        orders: { release: hit.parts },
        sources: [`https://www.themoviedb.org/collection/${collId}`],
      }
    : null;

const today = () => new Date().toISOString().slice(0, 10);

// One collection by id, fetched when it is not cached (or is old). → franchise | null
const collection = async (collId, { network = true } = {}) => {
  const id = parseInt(collId, 10);
  if (!(id > 0)) return null;
  const hit = db().data.colls[id];
  if (hit && ((hit.soon && Date.now() - hit.at < COLL_TTL) || !network || !config.TMDB_KEY)) return asFranchise(id, hit);
  if (!network || !config.TMDB_KEY) return null;
  const similar = require("../similar");
  try {
    const data = await similar.tmdb(`collection/${id}`);
    const now = today();
    const parts = (data.parts || [])
      .filter((m) => m && m.release_date)
      .sort((a, b) => a.release_date.localeCompare(b.release_date))
      .map((m) => ({
        tmdbId: m.id,
        type: "movie",
        title: m.title || m.name || "",
        year: parseInt(m.release_date.slice(0, 4), 10) || null,
        date: m.release_date,
        poster: m.poster_path ? `https://image.tmdb.org/t/p/w342${m.poster_path}` : null,
        optional: false,
      }));
    const withIds = (await similar.addImdbIds(parts, "movie")).map(({ imdbId, ...rest }) => ({ imdbId, ...rest }));
    db().data.colls[id] = { name: data.name || "", parts: withIds.filter((m) => m.date <= now), soon: withIds.filter((m) => m.date > now), at: Date.now() };
    db().save({ within: SAVE_WITHIN_MS });
    return asFranchise(id, db().data.colls[id]);
  } catch {
    return hit ? asFranchise(id, hit) : null; // an old answer beats none
  }
};

// The collection a film belongs to: its id, or null. Cache first; with
// network, what the title page's shelves already learned, else one TMDB ask.
const collectionIdFor = async (imdbId, { tmdbHint = null, network = true } = {}) => {
  const hit = db().data.titles[imdbId];
  if (hit && (Date.now() - hit.at < (hit.coll ? TITLE_TTL : MISS_TTL) || !network || !config.TMDB_KEY)) return hit.coll || null;
  if (!network || !config.TMDB_KEY) return null;
  const similar = require("../similar");
  let coll = null;
  let known = false;
  try {
    const shelves = await similar.collection("movie", imdbId, tmdbHint);
    if (shelves && shelves.collection && shelves.collection.id) {
      coll = shelves.collection.id;
      known = true;
    }
  } catch {}
  if (!known) {
    try {
      const tmdbId = tmdbHint || (await similar._internals.tmdbIdFor(imdbId, "movie"));
      if (tmdbId) {
        const movie = await similar.tmdb(`movie/${tmdbId}`);
        coll = (movie.belongs_to_collection && movie.belongs_to_collection.id) || null;
        known = true;
      }
    } catch {}
  }
  if (!known) return hit ? hit.coll || null : null; // could not ask: nothing remembered
  db().data.titles[imdbId] = { coll, at: Date.now() };
  db().save({ within: SAVE_WITHIN_MS });
  return coll;
};

// Sync, cache only: the collection of a film as far as this server knows.
const cachedFor = (imdbId) => {
  if (!store && !config.TMDB_KEY) return null; // (no key: the store was never needed)
  const t = db().data.titles[imdbId];
  if (!t || !t.coll) return null;
  return asFranchise(t.coll, db().data.colls[t.coll]);
};

// THE CALENDAR'S (media/calendar.js): sequels and prequels of what somebody watched.
// The films of `imdbId`'s collection that came out in the last LATEST_MS (their date at
// home may still be ahead) or are still to come. Sync, cache only.
const LATEST_MS = 400 * 24 * 3600 * 1000;
const latestOf = (imdbId, now = Date.now()) => {
  if (!store && !config.TMDB_KEY) return [];
  const t = db().data.titles[imdbId];
  const c = t && t.coll && db().data.colls[t.coll];
  if (!c) return [];
  const of = (c.parts || []).find((m) => m.imdbId === imdbId);
  return [...(c.parts || []), ...(c.soon || [])]
    .filter((m) => m.imdbId !== imdbId && now - Date.parse(m.date) < LATEST_MS)
    .map((m) => ({ ...m, after: of ? of.title : "" }));
};
// Which collection each film belongs to (asked again after four weeks: a film gets a
// sequel), and those collections (weekly). One small question each, three at a time.
const learn = async (imdbIds, { max = 1500, now = Date.now() } = {}) => {
  if (!config.TMDB_KEY) return 0;
  const { tmdb } = require("../similar");
  const { titles, colls } = db().data;
  const each = async (list, fn) => { const q = [...list]; await Promise.all([1, 2, 3].map(async () => { while (q.length) await fn(q.shift()).catch(() => {}); })); };
  const ask = [...new Set(imdbIds)].filter((id) => !titles[id] || now - titles[id].at >= TITLE_TTL).slice(0, max);
  await each(ask, async (id) => {
    // (an IMDb id does for a film; one TMDB does not know is not asked about every day)
    const m = await tmdb(`movie/${id}`).catch((e) => { if (/ 404$/.test(e.message)) return {}; throw e; });
    titles[id] = { coll: (m.belongs_to_collection && m.belongs_to_collection.id) || null, at: now };
  });
  await each(new Set(imdbIds.map((id) => titles[id] && titles[id].coll).filter((c) => c && !(colls[c] && colls[c].soon && now - colls[c].at < COLL_TTL))), (c) => collection(c));
  if (ask.length) db().save({ within: SAVE_WITHIN_MS });
  return ask.length;
};

const forTitle = async (imdbId, opts = {}) => {
  const id = await collectionIdFor(imdbId, opts);
  return id ? collection(id, opts) : null;
};

module.exports = { forTitle, collection, cachedFor, latestOf, learn, cleanName, _internals: { db, asFranchise, useFile: (f) => { storeFile = f; store = null; } } };
