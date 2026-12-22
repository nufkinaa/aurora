// Warm what the detail page needs for titles ON DISK, ahead of anyone
// opening them: the IMDb id (so a library title is recognised as the same
// title everywhere, and lists its other versions), and the Cinemeta metadata
// (backdrop, cast, episode titles) that used to cost the page a 5-10 second
// wait the first time. Runs after every scan, one title at a time with a
// breath between requests, and skips anything already cached — so a settled
// library costs nothing and a new download costs two requests.
const scanner = require("./scanner");
const imdb = require("./imdb");
const discover = require("./discover");
const online = require("./online");
const which = require("./whichfilm");
const tmdb = require("./recs/tmdb");

const SPACING_MS = 400;
// How old a title on disk's metadata may get before the warmer asks again.
// (It was every 12 hours — the meta cache's freshness — after every rescan:
// each title on disk asked about twice a day, and a title Cinemeta did not
// answer, six times an hour.)
const WARM_EVERY_MS = 7 * 24 * 3600 * 1000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A film whose file is much longer or shorter than the film it was taken for, one nobody knew by
// its name, and one whose words are another film's: which one it is, once per start and length.
const asked = new Map(); // title -> minutes
const settle = async (item, imdbId) => {
  const minutes = Math.round((item.duration || 0) / 60);
  if (minutes < 40 || asked.get(item.title) === minutes || online.isCustom("movie", item.title)) return imdbId;
  const meta = imdbId && await discover.meta("movie", imdbId).catch(() => null);
  if (imdbId && !meta) return imdbId;
  const long = meta && which.minutesOf(meta.runtime);
  const other = !imdbId || (long && which.far(minutes, long));
  const words = online.get("movie", item.title);
  const mixed = meta && words && words.year && meta.year && Math.abs(words.year - meta.year) > 1;
  asked.set(item.title, minutes);
  if (!other && !mixed) return imdbId;
  const year = item.yearGuessed ? null : item.year;
  const film = other ? await which.find({ title: item.title, year, minutes }) : await which.byImdb(imdbId);
  if (!film || (film.imdb_id === imdbId && !mixed)) return imdbId;
  // (under the year that was guessed too: it is asked with that until the next scan)
  for (const y of new Set([year, item.year])) imdb.remember(item.title, "movie", y, film.imdb_id);
  await online.adopt(item.title, film);
  console.log(`[warm] library: "${item.title}" is ${film.title} (${film.imdb_id})`);
  return film.imdb_id;
};

let running = false;
let again = false; // a scan landed while a pass was running

const pass = async () => {
  let ids = 0;
  let metas = 0;
  for (const item of scanner.allItems()) {
    const type = item.type === "show" ? "show" : "movie";
    // (a year the scanner only guessed is not the cache's key — identity.js)
    let imdbId =
      imdb.cachedIdFor(item.title, type, item.year) ||
      (item.yearGuessed ? imdb.cachedIdFor(item.title, type, null) : null);
    if (!imdbId) {
      // resolve() caches misses for a week, so an unknown title is asked
      // about once, not on every scan.
      imdbId = await imdb.resolve(item.title, type, item.year).catch(() => null);
      ids++;
      await sleep(SPACING_MS);
    }
    if (type === "movie" && tmdb.hasKey()) imdbId = await settle(item, imdbId).catch(() => imdbId);
    if (!imdbId) continue;
    // once a week per title on disk (a title page that is opened refreshes
    // its own answer after 12 hours: discover.js, stale while revalidate);
    // one Cinemeta would not answer waits out its back-off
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
