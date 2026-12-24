// What Aurora KNOWS about a title: one record per title the server meets (genres,
// keywords, people, franchise, language, ratings, plot, and TMDB's own "recommended"
// / "similar" neighbours, the frontier the index grows along).
//   full record   one TMDB detail call with everything appended (a film by its
//                 IMDb id; a series needs one /find first)
//   lite record   built from a catalogue card with NO network, and upgraded when
//                 a call lands
// Every record is in memory (the ranker walks them all) and on disk as a row of its
// own (lib/rowstore.js). Records refresh after REFRESH_MS, a few a day. Readers
// (get/all) are sync and memory-only; ensure() is the background door, never on a
// request path.
const fs = require("fs");
const path = require("path");
const config = require("../../config");
const { JsonStore, beforeFlushAll } = require("../../lib/jsonstore");
const { RowStore } = require("../../lib/rowstore");
const tmdb = require("./tmdb");
const certification = require("../certification");
const { canonGenres } = require("./taxonomy");
const { prizeOf } = require("./fact");
const slices = require("../../lib/slices");
const scores = require("../scores");

const V = 1; // record shape version
const REFRESH_MS = 45 * 24 * 3600 * 1000;
const MISS_MS = 7 * 24 * 3600 * 1000;
// Bound on the index: about 1.5 KB a record on disk and 11 KB in memory once its
// vectors are built, so 5,000 titles is ~7.5 MB on disk and ~58 MB of heap. Beyond
// it the least-voted titles nobody has touched go first (prune()).
const MAX_TITLES = 5000;
const SAVE_MS = 20 * 1000;

// tm: "movie:123" -> imdbId (worked out from the titles); miss, lists: what
// TMDB does not have, and small cached lists — a small JSON file of their own
const blank = () => ({ v: V, titles: {}, tm: {}, miss: {}, lists: {} });
let store = null;
let opening = null; // the generator that is reading it
const again = (e) => { opening = null; throw e; }; // (one that threw starts over the next time)
const open = () => {
  if (!store) { try { slices.finish((opening = opening || opener())); } catch (e) { again(e); } }
  return store;
};
// The same a few ms at a time, before anybody needs it.
const openSoon = async () => { if (!store) await slices.slowly((opening = opening || opener())).catch(again); };
const opener = function* () {
  const OLD = path.join(config.CACHE_DIR, "recs-titles.json");
  const rows = new RowStore("recs-titles", {
    dir: config.CACHE_DIR, version: V, keepBytes: 0,
    legacy: { file: OLD, rows: (d) => (d.v === V ? d.titles : null) },
  });
  const side = new JsonStore(path.join(config.CACHE_DIR, "recs-lists.json"), { miss: {}, lists: {} });
  if (!Object.keys(side.data.miss).length && !Object.keys(side.data.lists).length) {
    try { const old = JSON.parse(fs.readFileSync(OLD, "utf8")); side.data = { miss: old.miss || {}, lists: old.lists || {} }; side.save({ within: SAVE_MS }); } catch {}
  }
  for (const [key, at] of Object.entries(side.data.miss)) if (Date.now() - at >= MISS_MS) delete side.data.miss[key];
  const data = { v: V, titles: {}, tm: {}, miss: side.data.miss, lists: side.data.lists };
  for (const id of [...rows.keys()]) {
    const rec = rows.get(id, { keep: false });
    if (!rec) continue;
    data.titles[id] = rated(rec);
    if (rec.tm) data.tm[`${rec.k}:${rec.tm}`] = id;
    yield;
  }
  store = { data, rows, changed: new Set(), side };
};

// Bumped whenever a record is added or replaced — feature caches key on it.
let version = 1;
const stamp = () => version;

let saveTimer = null;
const saveSoon = (id = null) => {
  if (!store || !store.rows) return;
  if (id) store.changed.add(id); else store.side.save({ within: SAVE_MS });
  if (saveTimer || !id) return;
  saveTimer = setTimeout(flush, SAVE_MS);
  saveTimer.unref?.();
};
const flush = () => {
  if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
  if (!store || !store.rows) return;
  for (const id of store.changed) { const rec = store.data.titles[id]; if (rec) store.rows.set(id, rec); else store.rows.delete(id); }
  store.changed.clear();
  store.rows.flush();
};
beforeFlushAll(() => flush());

// Titles that must never be pruned whatever their vote count: what profiles
// have watched, the library, the catalogue being browsed. Set by the engine; until
// it has, nothing is pruned.
let keepIds = null;
const setKeep = (ids) => { keepIds = new Set(ids); };
const keepSet = () => keepIds || new Set();

// tests and the evaluation harness: an in-memory store, never the disk
const useMemory = (data = null) => {
  store = { data: data || blank() };
  version++;
  return store;
};

const pair = (x) => [x.id, x.name];
const yearOf = (d) => parseInt(String(d || "").slice(0, 4), 10) || null;
const IMG = "https://image.tmdb.org/t/p";

// A TMDB detail payload (with the appends below) -> a full record. `extra.genres`:
// the catalogue's own genre names, which are IMDb's and finer than TMDB's for series
// ("Sci-Fi & Fantasy" is one bucket there), merged in when we have them.
const fromTmdb = (raw, kind, extra = {}) => {
  const imdbId = extra.imdbId || (raw.external_ids && raw.external_ids.imdb_id) || raw.imdb_id || null;
  if (!imdbId || !/^tt\d{4,12}$/.test(imdbId)) return null;
  const crew = (raw.credits && raw.credits.crew) || [];
  const cast = ((raw.credits && raw.credits.cast) || []).slice().sort((a, b) => (a.order ?? 99) - (b.order ?? 99));
  const uniq = (list) => {
    const seen = new Set();
    return list.filter((p) => p && p.id && !seen.has(p.id) && seen.add(p.id));
  };
  const kws = raw.keywords ? raw.keywords.keywords || raw.keywords.results || [] : [];
  const ratingsPayload = kind === "tv"
    ? raw.content_ratings && raw.content_ratings.results
    : raw.release_dates && raw.release_dates.results;
  const certKind = kind === "tv" ? "show" : "movie";
  const ids = (list) => ((list && list.results) || []).filter((r) => r && r.id && r.poster_path).map((r) => r.id).slice(0, 20);
  const rec = {
    id: imdbId,
    tm: raw.id,
    k: kind,
    title: raw.title || raw.name || "",
    year: yearOf(raw.release_date || raw.first_air_date),
    rel: raw.release_date || raw.first_air_date || null,
    st: raw.status || null,
    g: canonGenres([...(extra.genres || []), ...(raw.genres || []).map((g) => g.name)]),
    gid: (raw.genres || []).map((g) => g.id),
    kw: kws.filter((k) => k && k.id && k.name).map((k) => [k.id, String(k.name).trim().toLowerCase()]).slice(0, 40),
    dir: uniq(crew.filter((c) => c.job === "Director")).slice(0, 2).map(pair),
    wr: uniq(crew.filter((c) => /^(Screenplay|Writer|Novel|Story)$/.test(c.job || ""))).slice(0, 3).map(pair),
    cre: uniq(raw.created_by || []).slice(0, 3).map(pair),
    cast: uniq(cast).slice(0, 8).map(pair),
    col: raw.belongs_to_collection && raw.belongs_to_collection.id ? pair(raw.belongs_to_collection) : null,
    net: kind === "tv" && raw.networks && raw.networks[0] ? pair(raw.networks[0]) : null,
    lang: raw.original_language || null,
    cc: (raw.origin_country || (raw.production_countries || []).map((c) => c.iso_3166_1) || []).slice(0, 3),
    rt: kind === "movie" ? raw.runtime || null : (raw.episode_run_time && raw.episode_run_time[0]) || (raw.last_episode_to_air && raw.last_episode_to_air.runtime) || null,
    eps: kind === "tv" ? raw.number_of_episodes || null : null,
    age: ratingsPayload ? certification.strictestAge(ratingsPayload, certKind) : null,
    cert: ratingsPayload ? certification.pickCertificate(ratingsPayload, certKind) : null,
    va: raw.vote_average || 0,
    vc: raw.vote_count || 0,
    pop: raw.popularity || 0,
    poster: raw.poster_path ? `${IMG}/w342${raw.poster_path}` : extra.poster || null,
    backdrop: raw.backdrop_path ? `${IMG}/w780${raw.backdrop_path}` : extra.backdrop || null,
    ov: String(raw.overview || extra.synopsis || "").slice(0, 600),
    recs: ids(raw.recommendations),
    sim: ids(raw.similar),
    at: Date.now(),
  };
  if (raw.adult) rec.adult = true;
  if (rec.age == null) delete rec.age;
  if (!rec.cert) delete rec.cert;
  return rec;
};

// A catalogue / library card -> a lite record. No network.
const fromCard = (item) => {
  if (!item || !item.imdbId || !/^tt\d{4,12}$/.test(item.imdbId)) return null;
  return {
    id: item.imdbId,
    k: item.type === "show" || item.type === "series" ? "tv" : "movie",
    title: item.title || "",
    year: item.year || null,
    g: canonGenres(item.genres || []),
    kw: [], dir: [], wr: [], cre: [], cast: [], col: null, cc: [],
    va: typeof item.rating === "number" ? item.rating : 0,
    vc: 0,
    pop: 0,
    poster: item.poster || (typeof item.cover === "string" && /^https?:/.test(item.cover) ? item.cover : null),
    backdrop: item.backdrop || null,
    ov: String(item.synopsis || "").slice(0, 600),
    lite: true,
    at: Date.now(),
  };
};

// TMDB files a series under two genres at once ("Sci-Fi & Fantasy", "Action & Adventure").
// Where the catalogue's card names one half, the other is not its genre: `g` without it.
const LUMPS = { 10759: ["Action", "Adventure"], 10765: ["Sci-Fi", "Fantasy"] };
const unlumped = (g, card, gid = []) => {
  const not = gid.flatMap((id) => {
    const said = (LUMPS[id] || []).filter((x) => card.includes(x));
    return said.length === 1 && g.includes(said[0]) ? LUMPS[id].filter((x) => x !== said[0]) : [];
  });
  return g.filter((x) => !not.includes(x));
};

// `va` is what people give it: the score it has everywhere (scores.js) where that is known, else TMDB's.
const rated = (rec) => { rec.va = scores.known(rec.k, rec.id) || rec.va; return rec; };

const put = (rec) => {
  if (!rec || !rec.id) return null;
  const s = open();
  const cur = s.data.titles[rec.id];
  // a lite record never replaces a full one
  if (cur && !cur.lite && rec.lite) return cur;
  // genres learned from a catalogue card survive the upgrade to a full record
  if (cur && cur.g && cur.g.length && !rec.lite) {
    rec.g = canonGenres([...cur.g, ...rec.g]);
    if (cur.cg) { rec.cg = 1; rec.g = unlumped(rec.g, cur.g, rec.gid); }
  }
  if (cur && !rec.poster) rec.poster = cur.poster;
  if (cur && !rec.backdrop) rec.backdrop = cur.backdrop;
  if (cur && cur.aw) rec.aw = cur.aw; // (TMDB says nothing of prizes)
  s.data.titles[rec.id] = rated(rec);
  if (rec.tm) s.data.tm[`${rec.k}:${rec.tm}`] = rec.id;
  version++;
  saveSoon(rec.id);
  if (!cur || cur.va !== rec.va) scores.moved(rec.k, rec.id);
  return rec;
};

// Cards we merely SAW (catalogue pages, the library): each gets at least a lite
// record, with its catalogue genres. Sync, no network: cheap enough for the request
// path.
const noteCards = (items) => {
  const s = open();
  let changed = 0;
  for (const item of items || []) {
    if (!item || !item.imdbId) continue;
    const cur = s.data.titles[item.imdbId];
    if (cur) {
      const card = canonGenres(item.genres);
      if (!card.length) continue;
      const had = cur.g || [];
      const g = unlumped(cur.cg ? had : canonGenres([...card, ...had]), card, cur.gid);
      if (cur.cg && g.length === had.length) continue;
      // (another record, not the same one changed: vectors and themes are kept per record)
      s.data.titles[cur.id] = { ...cur, cg: 1, g };
      saveSoon(cur.id);
      // (10765, TMDB's lumped genre, weighs more once a card has confirmed it: features.js)
      if (g.join("|") !== had.join("|") || (cur.gid || []).includes(10765)) changed++;
      continue;
    }
    const rec = fromCard(item);
    if (rec) {
      if ((item.genres || []).length) rec.cg = 1;
      s.data.titles[rec.id] = rated(rec);
      saveSoon(rec.id);
      changed++;
    }
  }
  if (changed) version++;
  return changed;
};

const get = (imdbId) => open().data.titles[imdbId] || null;
const isOpen = () => !!store;
// (the same without reading the index first: null until it is in memory)
const peek = (imdbId) => (store && store.data.titles[imdbId]) || null;
// What it has won, as the source of its page says it (discover.js has it at hand whenever somebody
// opens one). Its vector does not hold this, so the version stays.
const noteAwards = (imdbId, said) => {
  const rec = peek(imdbId);
  const aw = rec && prizeOf(said);
  if (!aw || rec.aw === aw) return;
  rec.aw = aw;
  saveSoon(rec.id);
};
// …and its score: the same goes for that.
const noteScore = (type, imdbId, score) => {
  const rec = peek(imdbId);
  if (rec && (rec.k === "tv") === (type === "show")) rec.va = score;
};
const byTmdb = (kind, tmdbId) => {
  const id = open().data.tm[`${kind}:${tmdbId}`];
  return id ? open().data.titles[id] || null : null;
};
const all = () => Object.values(open().data.titles);
const size = () => Object.keys(open().data.titles).length;

const APPEND = {
  movie: "&append_to_response=keywords,credits,external_ids,release_dates,recommendations,similar",
  tv: "&append_to_response=keywords,credits,external_ids,content_ratings,recommendations,similar",
};

const stale = (rec, now = Date.now()) => !rec || !!rec.lite || now - (rec.at || 0) > REFRESH_MS;
// (per kind: an id that is no film may well be a series)
const missKey = (want, kind) => `${kind}:${want.imdbId || want.tmdbId}`;
const missed = (key, now = Date.now()) => {
  const at = open().data.miss[key];
  return !!at && now - at < MISS_MS;
};
const noteMiss = (key) => { open().data.miss[key] = Date.now(); saveSoon(); };

// One title, by whichever id we hold. Costs 1 call, or 2 for a series known only by
// its IMDb id (/find first).
//   want: { imdbId?, tmdbId?, kind: "movie"|"tv", genres?, poster?, backdrop?, synopsis? }
// Returns the record, or null when TMDB has nothing (remembered for a week).
const fetchOne = async (want) => {
  const kind = want.kind === "tv" ? "tv" : "movie";
  const key = missKey(want, kind);
  let id = want.tmdbId || null;
  if (!id && want.imdbId) {
    const known = get(want.imdbId);
    if (known && known.tm) id = known.tm;
  }
  if (!id && want.imdbId && kind === "tv") {
    const found = await tmdb.get(`find/${want.imdbId}`, "&external_source=imdb_id");
    const hit = (found.tv_results || [])[0];
    if (!hit) { noteMiss(key); return null; }
    id = hit.id;
  }
  let raw;
  try {
    // a film's detail endpoint accepts the IMDb id directly
    raw = await tmdb.get(`${kind}/${id || want.imdbId}`, APPEND[kind]);
  } catch (err) {
    if (err.status === 404) { noteMiss(key); return null; }
    throw err;
  }
  const rec = fromTmdb(raw, kind, want);
  if (!rec) { noteMiss(key); return null; }
  // the kids gate's long-lived rating store learns from this call too
  try {
    if (rec.age != null || rec.cert) {
      require("../discover").noteCertificate({
        imdbId: rec.id, certificate: rec.cert || null, kidsAge: rec.age ?? null,
        type: kind === "tv" ? "show" : "movie", title: rec.title, year: rec.year,
      });
    }
  } catch {}
  return put(rec);
};

// Bring a list of wanted titles up to full records, at most `budget` DETAIL calls (a
// series' /find is not counted). Three at a time behind tmdb.js's global pacing.
// Never throws; a dead network just returns what it managed.
const ensure = async (wants, { budget = 100, concurrency = 3, refresh = false } = {}) => {
  const out = { asked: 0, got: 0, missed: 0, failed: 0, skipped: 0 };
  if (!tmdb.hasKey()) return { ...out, skipped: (wants || []).length, noKey: true };
  const now = Date.now();
  const seen = new Set();
  const queue = [];
  for (const w of wants || []) {
    if (!w) continue;
    const kind = w.kind === "tv" ? "tv" : "movie";
    const key = w.imdbId || (w.tmdbId ? `${kind}:${w.tmdbId}` : null);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    const cur = w.imdbId ? get(w.imdbId) : byTmdb(kind, w.tmdbId);
    if (cur && !cur.lite && !(refresh && stale(cur, now))) continue;
    if (missed(missKey(w, kind), now)) { out.skipped++; continue; }
    queue.push({ ...w, kind });
    if (queue.length >= budget) break;
  }
  let fails = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, queue.length) }, async () => {
      while (queue.length) {
        if (fails >= 8) return; // TMDB is down: stop asking
        const w = queue.shift();
        out.asked++;
        try {
          const rec = await fetchOne(w);
          if (rec) out.got++;
          else out.missed++;
        } catch {
          out.failed++;
          fails++;
        }
      }
    }),
  );
  prune();
  if (out.asked) flush(); // a round of learning is on disk when it ends
  return out;
};

// Keep the file bounded: beyond MAX_TITLES the least-voted, oldest go first. A library and
// a catalogue that fill it by themselves leave a fifth of it, on top, to what was found
// along people's taste: nothing new could ever be suggested otherwise.
const prune = (keep = keepIds, max = MAX_TITLES) => {
  const s = open();
  const ids = Object.keys(s.data.titles);
  if (!keep || ids.length <= max) return 0;
  const others = ids.filter((id) => !keep.has(id)).map((id) => s.data.titles[id]);
  const room = Math.max(max - (ids.length - others.length), max / 5);
  const victims = others
    .sort((a, b) => (a.vc || 0) - (b.vc || 0) || (a.at || 0) - (b.at || 0))
    .slice(0, Math.max(0, others.length - room));
  if (!victims.length) return 0;
  for (const r of victims) {
    delete s.data.titles[r.id];
    // (found by its TMDB number, it is not looked up again the next day only to go again)
    if (r.tm) { delete s.data.tm[`${r.k}:${r.tm}`]; noteMiss(`${r.k}:${r.tm}`); }
    saveSoon(r.id);
  }
  version++;
  return victims.length;
};

// Small cached lists (a director's films, a keyword query's results): TMDB
// ids only, refreshed weekly. `load` does the network call.
const LIST_MS = 7 * 24 * 3600 * 1000;
const cachedList = async (key, load) => {
  const s = open();
  const hit = s.data.lists[key];
  if (hit && Date.now() - hit.at < LIST_MS) return hit.ids;
  const ids = await load();
  s.data.lists[key] = { at: Date.now(), ids };
  const keys = Object.keys(s.data.lists);
  if (keys.length > 600) for (const k of keys.slice(0, keys.length - 600)) delete s.data.lists[k];
  saveSoon();
  return ids;
};

module.exports = {
  openSoon, isOpen, get, peek, byTmdb, all, size, stamp, put, noteCards, noteAwards, noteScore, ensure, cachedList, stale, flush, prune, setKeep, keepSet,
  _internals: { fromTmdb, fromCard, useMemory, open, V, REFRESH_MS, MAX_TITLES, APPEND },
};
