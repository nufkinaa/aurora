// Fetches what the detail page needs for titles ON DISK before anyone opens them:
// the IMDb id (so a library title is recognised everywhere and lists its other
// versions) and Cinemeta's metadata, a wait of 5-10 seconds otherwise. Runs after
// every scan, one title at a time with a pause between requests, and skips what is
// cached.
const scanner = require("./scanner");
const imdb = require("./imdb");
const discover = require("./discover");
const online = require("./online");
const which = require("./whichfilm");
const tmdb = require("./recs/tmdb");

const SPACING_MS = 400;
// How old a title's metadata may get before it is asked for again. Titles on disk
// hardly change; a shorter time means the whole library asked about after every
// rescan.
const WARM_EVERY_MS = 7 * 24 * 3600 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A film whose file is much longer or shorter than the film it was taken for, one nobody knew by
// its name, and one whose words are another film's: which one it is, once per start and length.
const asked = new Map(); // library id -> minutes (a title alone would let two films of one name ask in turns, forever)
const settle = async (item, imdbId) => {
  const minutes = Math.round((item.duration || 0) / 60);
  if (minutes < 40 || asked.get(item.id) === minutes || online.isCustom("movie", item.title)) return imdbId;
  // (what is on file does: its length and year do not change with age)
  const meta = imdbId && (discover.metaOnFile(`movie|${imdbId}`) || await discover.meta("movie", imdbId).catch(() => null));
  if (imdbId && !meta) return imdbId;
  const long = meta && which.minutesOf(meta.runtime);
  const other = !imdbId || (long && which.far(minutes, long));
  const year = item.yearGuessed ? null : item.year;
  const words = online.get("movie", item.title, year);
  const mixed = meta && words && words.year && meta.year && Math.abs(words.year - meta.year) > 1;
  const film = other ? await which.find({ title: item.title, year, minutes }) : mixed ? await which.byImdb(imdbId) : null;
  asked.set(item.id, minutes); // (not when TMDB failed: the next scan asks again)
  if (!film || (film.imdb_id === imdbId && !mixed)) return imdbId;
  // (under the year that was guessed too: it is asked with that until the next scan)
  for (const y of new Set([year, item.year])) imdb.remember(item.title, "movie", y, film.imdb_id);
  const twin = scanner.allItems().some((x) => x !== item && x.type === "movie" && x.title === item.title);
  await online.adopt(item.title, film, twin ? year : null);
  console.log(`[warm] library: "${item.title}" is ${film.title} (${film.imdb_id})`);
  return film.imdb_id;
};

let running = false;
let again = false; // a scan landed while a pass was running

const pass = async () => {
  let ids = 0;
  let metas = 0;
  let n = 0;
  for (const item of scanner.allItems()) {
    if (++n % 25 === 0) await new Promise((r) => setImmediate(r)); // (a library that is all on file never waits by itself)
    const type = item.type === "show" ? "show" : "movie";
    // (a year the scanner only guessed is not the cache's key — identity.js)
    let imdbId =
      imdb.cachedIdFor(item.title, type, item.year) ||
      (item.yearGuessed ? imdb.cachedIdFor(item.title, type, null) : null);
    if (!imdbId) {
      // resolve() caches misses for a week, so an unknown title is asked
      // about once, not on every scan.
      imdbId = await imdb.resolve(item.title, type, item.year).catch(() => null);
      if (imdbId) ids++;
      await sleep(SPACING_MS);
    }
    if (type === "movie" && tmdb.hasKey()) imdbId = await settle(item, imdbId).catch(() => imdbId);
    if (!imdbId) continue;
    // a title page that is opened refreshes its own answer sooner (discover.js); one
    // Cinemeta would not answer waits out its back-off
    const age = discover.metaAge ? discover.metaAge(type, imdbId) : null;
    if ((age == null || age > WARM_EVERY_MS) && !(discover.metaRecentlyFailed && discover.metaRecentlyFailed(type, imdbId))) {
      await discover.meta(type, imdbId).catch(() => null);
      metas++;
      await sleep(SPACING_MS);
    }
  }
  if (ids || metas) console.log(`[warm] library: ${ids} ids resolved, ${metas} metadata fetched`);
};

const warm = async () => {
  if (running) {
    again = true;
    return;
  }
  running = true;
  try {
    do {
      again = false;
      await pass();
    } while (again);
  } catch (e) {
    console.warn("[warm] library warm failed:", e && e.message ? e.message : e);
  } finally {
    running = false;
  }
};

// Deferred a little so boot (and the scan itself) finishes first.
scanner.events.on("scanned", () => setTimeout(warm, 3000));

module.exports = { warm, _internals: { pass, settle, WARM_EVERY_MS } };
