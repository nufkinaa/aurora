// Is a film actually watchable at home yet? Cinemeta's `released` / `releaseInfo` is
// the THEATRICAL date, so a film that opened in cinemas last week reads as released.
//
// TMDB's release_dates endpoint tags every date with a type: the question is whether
// a digital, physical or TV release has passed. Without a tmdbApiKey every lookup is
// "unknown" and callers fall back to the year.
const path = require("path");
const config = require("../config");
const torrent = require("./torrent");
const { JsonStore } = require("../lib/jsonstore");

// TMDB release types. 1 Premiere, 2 Theatrical (limited), 3 Theatrical,
// 4 Digital, 5 Physical, 6 TV.
const HOME_TYPES = new Set([4, 5, 6]);
const THEATRICAL_TYPES = new Set([2, 3]);
// A festival or a red carpet, often months before the cinemas: it says that a film is not at
// home yet, never since when it is in cinemas.
const PREMIERE_TYPES = new Set([1]);

const store = new JsonStore(path.join(config.CACHE_DIR, "availability.json"), {
  v: 1,
  titles: {},
});
if (!store.data.titles) store.data.titles = {};

// A "yes, it's out" verdict never expires: a release cannot un-happen. A "not yet"
// has to: today's theatrical-only film is next month's digital release.
const PENDING_TTL = 12 * 3600 * 1000;
// Until it has been asked again it stands: that comes behind somebody's Home, hours later.
const LAST_KNOWN = 7 * 24 * 3600 * 1000;
// How many real releases make a film effectively out. More than one, because a
// single mislabelled torrent should not flip a verdict; low, because a film that has
// genuinely leaked has dozens.
const ENOUGH_STREAMS = 3;
// Anything older is out on something by now. Only titles from this year and last are
// ambiguous, and worth asking TMDB about.
const AMBIGUOUS_YEARS = 2;
// A cold cache would otherwise ask about every recent title in one go. The
// verdicts persist, so this only bites on the very first warm.
const MAX_LOOKUPS_PER_PASS = 80;
const CONCURRENCY = 6;

// Earliest date of any release whose type is in `types`, as a timestamp.
const earliest = (results, types) => {
  let best = null;
  for (const entry of results || []) {
    for (const r of entry.release_dates || []) {
      if (!types.has(r.type)) continue;
      const t = Date.parse(r.release_date);
      if (!Number.isFinite(t)) continue;
      if (best === null || t < best) best = t;
    }
  }
  return best;
};

// The verdict for one film, straight from TMDB. `home` is null (not false) when
// we could not find out, so callers can tell "not released" apart from "no idea".
const lookup = async (imdbId, now) => {
  // (a film's IMDb number does as TMDB's own; 404: not a film TMDB knows)
  const res = await require("../lib/upstream").fetch(
    `https://api.themoviedb.org/3/movie/${imdbId}?api_key=${config.TMDB_KEY}&append_to_response=release_dates`, { timeoutMs: 8000 },
  );
  if (res.status === 404) return { home: null, homeAt: null, theatricalAt: null };
  if (!res.ok) throw new Error(`tmdb ${res.status}`);
  const { results } = (await res.json()).release_dates || {};
  const homeAt = earliest(results, HOME_TYPES);
  const theatricalAt = earliest(results, THEATRICAL_TYPES);
  const dated = homeAt !== null || theatricalAt !== null || earliest(results, PREMIERE_TYPES) !== null;
  const home = dated ? homeAt !== null && homeAt <= now : null;
  return { home, homeAt, theatricalAt };
};

// Does this film actually have watchable releases out there? TMDB's digital date is
// when the STUDIO sells it: a film can have a full page of 1080p sources weeks
// before, and "upcoming" is the wrong word for a film you can press play on.
//
// CAMs are excluded: a camcorder rip is what a film still IN cinemas has. Packs too:
// a boxset listing is not evidence about this one film.
const hasRealStreams = async (imdbId) => {
  const { streams } = await torrent.getSources("movie", imdbId);
  return (streams || []).filter((s) => !s.cam && !s.pack).length >= ENOUGH_STREAMS;
};

// Out on something we can play, by either route.
const isAvailable = (entry) => !!entry && (entry.home === true || entry.streamed === true);

const isFresh = (entry, now) => {
  if (!entry) return false;
  if (isAvailable(entry)) return true;
  // A verdict without a `streamed` field: the sources did not answer, and "not out yet"
  // is precisely what they overturn: ask again.
  if (entry.streamed === undefined) return false;
  return now - (entry.at || 0) < PENDING_TTL;
};

// Everything older is out by definition (but for one known not to be: the film waited for on New Year's
// Eve is not out because the year is), and a title with no year at all is unknowable.
const isAmbiguous = (item, now) => {
  if (!item || item.type === "show" || !item.imdbId) return false;
  if (!item.year) return false;
  if (item.year >= new Date(now).getFullYear() - (AMBIGUOUS_YEARS - 1)) return true;
  const entry = store.data.titles[item.imdbId];
  return !!entry && !isAvailable(entry) && !noEvidence(entry);
};

// The verdict as it was last known, or null if we never successfully looked this title
// up (or a "not yet" is over a week old). On the day TMDB named, the film is out.
const cached = (imdbId, now = Date.now()) => {
  const entry = store.data.titles[imdbId];
  if (!isAvailable(entry) && !(now - (entry && entry.at) < LAST_KNOWN)) return null;
  return entry.home === false && entry.homeAt && entry.homeAt <= now ? { ...entry, home: true } : entry;
};

// TMDB does not know the film or lists no release of any kind, and nobody has looked for
// sources (or they did not answer): an absence of evidence. Counted as available, never
// as coming.
// isReleased is generous throughout: hiding a title on the strength of a failed
// lookup is worse than showing one film a week early.
const noEvidence = (entry) => entry.home === null && entry.streamed == null;

const isReleased = (item, now = Date.now()) => {
  if (!item) return false;
  if (!isAmbiguous(item, now)) return true;
  const entry = cached(item.imdbId, now);
  if (!entry) return true;
  return isAvailable(entry) || noEvidence(entry);
};

// NOT just !isReleased: "upcoming" is a positive claim that needs evidence. A title
// nobody has managed to look up belongs in neither row.
const isUpcoming = (item, now = Date.now()) => {
  if (!isAmbiguous(item, now)) return false;
  const entry = cached(item.imdbId, now);
  if (!entry || isAvailable(entry) || noEvidence(entry)) return false;
  return true;
};

// Fill in the cache for whichever pool items are still ambiguous. Called from the
// background warm, never from a request path.
const warm = async (items, now = Date.now(), max = MAX_LOOKUPS_PER_PASS) => {
  if (!config.TMDB_KEY) return;
  const seen = new Set();
  const todo = [];
  for (const item of items || []) {
    if (!isAmbiguous(item, now) || seen.has(item.imdbId)) continue;
    seen.add(item.imdbId);
    if (!isFresh(store.data.titles[item.imdbId], now)) todo.push(item.imdbId);
    if (todo.length >= max) break;
  }
  if (!todo.length) return;

  let dirty = false;
  for (let i = 0; i < todo.length; i += CONCURRENCY) {
    const batch = todo.slice(i, i + CONCURRENCY);
    await Promise.all(
      batch.map(async (imdbId) => {
        try {
          const verdict = await lookup(imdbId, now);
          // Worth asking the sources only when TMDB has not settled it: a film with a home
          // release needs no probe, and one whose cinema run has not started has nothing but
          // CAMs. That keeps this a handful of probes.
          const notInCinemasYet = verdict.theatricalAt && verdict.theatricalAt > now;
          // "torrents": false — the source list is never asked; the verdict is
          // TMDB's alone, exactly as for a film that was not worth probing.
          const worthProbing = verdict.home !== true && !notInCinemasYet && require("../lib/torrentgate").enabled();
          const streamed = worthProbing ? await hasRealStreams(imdbId).catch(() => undefined) : null;
          store.data.titles[imdbId] = { ...verdict, streamed, at: now };
          dirty = true;
        } catch {
          // Leave it uncached: isReleased() treats unknown as available, so a
          // TMDB hiccup shows the title rather than hiding it.
        }
      }),
    );
  }
  if (dirty) store.save();
};

module.exports = {
  stamp: () => store.rev, // moves when a verdict is learned (lib/answermemo.js keys on it)
  isReleased,
  isUpcoming,
  isAmbiguous,
  warm,
  cached,
  _internals: {
    earliest,
    hasRealStreams,
    isAvailable,
    HOME_TYPES,
    THEATRICAL_TYPES,
    PENDING_TTL,
    ENOUGH_STREAMS,
  },
};
