// A title has one score, wherever it is shown: the one on its page (IMDb's, as Cinemeta has it).
// Every other source has a number of its own for the same title: by TMDB's, Teen Wolf had 8.4 on
// Home and 7.7 on its page.
//
//   note(type, id, score, { page })  what one of Cinemeta's lists says, or a page: a page's word
//                    stands until that page says another
//   known(type, id)  that, or null
//   scoreOf(item)    the score of anything with { type, imdbId }: the known one; else the one of the
//                    title index, TMDB's; else the item's own
//   scored(item)     the item with it (the very same item when it has it already)
//   onHome(who, items)  what stands on a person's Home now. homeRev(who) moves when the score of one
//                    of them does (that Home is out of date); those with no known score are asked
//                    about, one after the other: they have it the next time
//   libraryRev()     moves when the score of a title of the library does
//   seed()           once: what the pages and lists on file say
//
// A film and a series can have the same number at Cinemeta (tt0137523: Fight Club, and a Bugs Bunny
// collection): each kind for itself. No answer waits for anything here; all of it is in memory.
"use strict";
const config = require("../config");
const { RowStore } = require("../lib/rowstore");
const slices = require("../lib/slices");
const lazy = require("../lib/lazy");
const discover = lazy(require, "./discover");
const identity = lazy(require, "./identity");
const titleindex = lazy(require, "./recs/titleindex");
const wellknown = lazy(require, "./wellknown");

const VOTES = 25; // TMDB's number says something from here on (recs/index.js, recommendable)
const HOMES = 500;
const ASK_MS = 500; // between two titles
const ASK_MAX = 500;
const AGAIN_MS = 24 * 3600 * 1000; // a page that has no score yet

const rows = new RowStore("scores", { dir: config.CACHE_DIR, max: 40000, keepBytes: 0, note: (v) => v }); // "movie|tt…" -> { r: the score, p: 1 when its page said it }
const KINDS = { movie: "movie", show: "show", series: "show", tv: "show" };
const keyOf = (type, id) => (KINDS[type] && /^tt\d+$/.test(id || "") ? `${KINDS[type]}|${id}` : null);

const saysOf = (key) => { const row = key && rows.note(key); return (row && row.r) || null; };
const known = (type, id) => saysOf(keyOf(type, id));
const scoreOf = (item) => {
  const key = keyOf(item.type, item.imdbId);
  const own = item.rating || null;
  if (!key) return own;
  const rec = titleindex().peek(item.imdbId);
  const other = rec && rec.va && KINDS[rec.k] === KINDS[item.type] && (rec.lite || rec.vc >= VOTES);
  return saysOf(key) || (other ? Math.round(rec.va * 10) / 10 : own);
};
const scored = (item) => {
  if (!item) return item;
  const rating = scoreOf(item);
  return rating === (item.rating || null) ? item : { ...item, rating };
};

const note = (type, id, score, { page = false } = {}) => {
  const key = keyOf(type, id);
  const r = Number(score);
  if (!key || !(r > 0 && r <= 10)) return;
  const had = rows.note(key);
  if (had && ((had.p && !page) || (had.r === r && !had.p === !page))) return;
  rows.set(key, page ? { r, p: 1 } : { r });
  if (had && had.r === r) return;
  titleindex().noteScore(KINDS[type], id, r);
  moved(type, id);
};
// It has another score than before: whoever keeps it hears of it. (Told by the title index too, of TMDB's.)
let ofLibrary = 0;
const moved = (type, id) => {
  const key = keyOf(type, id);
  if (identity().noteScore(KINDS[type], id)) ofLibrary++;
  for (const home of homes.values()) if (home.shows.has(key)) home.rev++;
};
// (the title index is read a moment after a start)
const libraryRev = () => `${ofLibrary}${titleindex().isOpen() ? "" : "-"}`;

// ---------- what stands on Home ----------
const homes = new Map(); // whose -> { rev, shows: Set of keys }
const onHome = (who, items) => {
  const shows = new Set(items.map((i) => keyOf(i.type, i.imdbId)).filter(Boolean));
  const { rev = 0 } = homes.get(who) || {};
  homes.delete(who);
  homes.set(who, { rev, shows });
  if (homes.size > HOMES) homes.delete(homes.keys().next().value);
  for (const key of shows) if (!rows.has(key) && asking.size < ASK_MAX) asking.add(key);
  if (asking.size && !busy) ask();
};
const homeRev = (who) => (homes.get(who) || { rev: 0 }).rev;

const asking = new Set();
let busy = false;
const ask = async () => {
  busy = true;
  for (const key of asking) {
    await new Promise((r) => { setTimeout(r, ASK_MS).unref(); });
    const [kind, id] = key.split("|");
    const asked = (discover().metaAge(kind, id) ?? Infinity) < AGAIN_MS || discover().metaRecentlyFailed(kind, id);
    if (!asked) await discover().meta(kind, id).catch(() => null); // (it is noted there)
    asking.delete(key);
  }
  busy = false;
};

// ---------- once ----------
const SEEDED = "seeded";
const seed = async () => {
  if (rows.has(SEEDED)) return;
  let n = 0;
  await slices.slowly((function* () {
    const from = function* (list, page) {
      for (const t of list) note(t.type, t.imdbId, t.rating, { page });
      if (++n % 5 === 0) rows.flush(); // (in one go, thirteen thousand of them would hold everybody up)
      yield;
    };
    const wk = wellknown().all();
    for (let i = 0; i < wk.length; i += 50) yield* from(wk.slice(i, i + 50), false);
    for (const items of discover().listsOnFile()) yield* from(items, false);
    for (const { key } of discover().metaIndex()) yield* from([discover().metaOnFile(key)].filter(Boolean), true);
  })());
  rows.set(SEEDED, { at: Date.now() });
};

module.exports = { note, known, scoreOf, scored, moved, onHome, homeRev, libraryRev, seed, _internals: { rows, homes, asking } };
