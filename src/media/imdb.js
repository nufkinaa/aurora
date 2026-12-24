// Resolve a library title to its IMDb id. The scanner never records one, but episode
// lists, sources and subtitle providers are all keyed by it.
//
// Answers are cached on disk forever: they cannot change, and the detail page asks on every view.
const path = require("path");
const config = require("../config");
const discover = require("./discover");
const { JsonStore } = require("../lib/jsonstore");
const { wordsOf: norm, nameKey } = require("../lib/util");

// Two names, compared: without accents ("Shogun" is Shōgun). The keys below keep the names as they are.
const { plainLetters } = require("../lib/util");
const plain = (s) => norm(plainLetters(s));

const store = new JsonStore(path.join(config.DATA_DIR, "imdb-map.json"), {});
const NEGATIVE_TTL = 7 * 24 * 3600 * 1000; // retry "no match" after a week

// The one spelling of a cache key: resolve() writes it, cachedIdFor() and
// remember() read/write it — a drift between them silently loses every id.
const keyFor = (type, title, year) =>
  `${type === "show" ? "show" : "movie"}|${nameKey(title, " ")}|${year || ""}`;

// Bumped on every write, so callers that memoize over the cache (the library
// listing) know when a remembered or resolved id has changed the answer.
let version = 0;

// The IMDb id for a title, or null. `type` is "movie" or "show".
const resolve = async (title, type, year) => {
  const clean = String(title || "").trim();
  if (!clean) return null;
  const kind = type === "show" ? "show" : "movie";
  const key = keyFor(kind, clean, year);

  const hit = store.data[key];
  if (hit && hit.custom) return null; // someone's own video (markCustom)
  // (one with a Hebrew name, added when all of those had one key: online.js has its mark)
  if (!/[a-z]/i.test(clean) && require("./online").isCustom(kind, clean)) return null;
  if (hit && (hit.imdbId || Date.now() - (hit.at || 0) < NEGATIVE_TTL)) {
    return hit.imdbId || null;
  }

  let imdbId = null;
  try {
    const results = await discover.search(clean);
    if (results && results.degraded) return null; // Cinemeta failed or was slow: not "no match"
    const want = plain(clean);
    // (a name without a Latin letter compares with nothing: every title would begin with it)
    const pool = want ? (kind === "show" ? results.shows : results.movies).filter((m) => m.imdbId) : [];
    const exact = pool.filter((m) => plain(m.title) === want);
    // Folder names carry extra words ("Avatar Movie" for Avatar), so a candidate whose
    // title is a prefix of ours counts too, but only with the year agreeing: that keeps
    // "Alien" off "Alien Romulus".
    const loose = pool.filter(
      (m) => plain(m.title).startsWith(want) ||
        (year && m.year && Math.abs(m.year - year) <= 1 && want.startsWith(plain(m.title)))
    );
    const ranked = (exact.length ? exact : loose).sort((a, b) => {
      if (!year) return 0;
      return Math.abs((a.year || 0) - year) - Math.abs((b.year || 0) - year);
    });
    const best = ranked[0];
    // A year that disagrees by more than a year is a different title.
    if (best && (!year || !best.year || Math.abs(best.year - year) <= 1)) imdbId = best.imdbId;
    if (!imdbId && results.partial && results.partial.includes(kind)) return null; // (a stand-in did not answer: not "no match" either)
  } catch {
    // Provider down — don't cache that as "no match".
    return null;
  }

  // The same answer again (or the same "no match") is not a change: everything built
  // over this cache rebuilds when the version moves.
  const changed = !hit || (hit.imdbId || null) !== imdbId;
  store.data[key] = { imdbId, at: Date.now() };
  if (changed && (imdbId || (hit && hit.imdbId))) version++;
  store.save();
  return imdbId;
};

// What a previous resolve() stored, or null. Never touches the network, so identity
// matching can run inside request handlers.
const cachedIdFor = (title, type, year) => {
  const hit = store.data[keyFor(type, title, year)];
  return (hit && hit.imdbId) || null;
};

// Seed the cache with an id we KNOW: a finished download carries the one the viewer
// picked. Filed under exactly the (title, year) the scanner will read off the
// folder. A year-less key would also claim a same-titled older film in a year-less
// folder (Dune 1984 answering for Dune 2021).
const remember = (title, type, year, imdbId) => {
  const clean = String(title || "").trim();
  if (!clean || !/^tt\d+$/.test(String(imdbId || ""))) return;
  const key = keyFor(type, clean, year);
  const hit = store.data[key];
  if (hit && hit.imdbId === imdbId) return;
  store.data[key] = { imdbId, at: Date.now() };
  version++;
  store.save();
};

// Someone's own video (admin "Add your own file", media/uploads.js): never
// matched to a catalogue title by name.
const markCustom = (title, type, year) => {
  const clean = String(title || "").trim();
  if (!clean) return;
  store.data[keyFor(type, clean, year)] = { imdbId: null, custom: true, at: Date.now() };
  version++;
  store.save();
};

const notCustom = (title, type, year) => {
  const key = keyFor(type, String(title || "").trim(), year);
  if (!(store.data[key] || {}).custom) return;
  delete store.data[key];
  store.save();
};

module.exports = { resolve, cachedIdFor, remember, markCustom, notCustom, version: () => version, _internals: { norm, keyFor } };
