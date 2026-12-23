// WHICH EPISODE COMES NEXT: one answer for every client (GET /api/next-episode,
// routes/nextep.js). Not "the next file on disk": with E1-E4 and E8 downloaded, E8
// does not follow E4.
//   1. The catalogue's episode list (Cinemeta), without specials, decides. No
//      episode after this one there, or not aired yet → nothing.
//   2. It is ON DISK → a library episode: it may start by itself. It is not →
//      still the answer, as a `stream` episode: offered, never started.
//   3. The catalogue cannot say: a library episode falls back to the next file
//      on disk; a streamed one has no answer.
//   The file RIGHT AFTER this one (same season, number + 1) is trusted without
//   asking the catalogue at all. A second copy of this episode is not after it, and
//   after a file that holds two episodes comes the third.
// decide() is pure; nextFor() fetches what it needs and calls it.

const flatReal = (seasons) =>
  (seasons || [])
    .filter((s) => Number(s.number) > 0) // specials are not "next"
    .flatMap((s) => s.episodes || [])
    .filter((e) => e && Number.isFinite(Number(e.season)) && Number.isFinite(Number(e.episode)));

// The last episode in a library file: "S01E01E02" and "S01E01-02" hold two (the same
// names media/dlfallback.js takes for a double one).
const DOUBLE = /s\d{1,2}[\s._-]*e(\d{1,3})((?:(?:-?e\d{1,3}|-\d{2,3})(?![\dp]|bit))+)/i;
const lastIn = (e) => {
  const first = Number(e.episode);
  const m = DOUBLE.exec(e.fileName || "");
  const last = m && Number(m[1]) === first ? Number(/\d+$/.exec(m[2])[0]) : first;
  return last > first && last - first < 4 ? last : first;
};

// Is the episode after flat[i] out? What is only announced stands in the catalogue without
// a date. So do some episodes of old shows, with later ones that are out, and every one of
// a few shows: there a date says nothing.
const nextIsOut = (flat, i, now) => {
  const { released } = flat[i + 1];
  if (released) return !(Date.parse(released) > now);
  return !flat[i].released || flat.slice(i + 2).some((e) => Date.parse(e.released) <= now);
};

const sameEp = (a, b) => !!a && !!b && Number(a.season) === Number(b.season) && Number(a.episode) === Number(b.episode);

const asLibrary = (e, show) => ({
  kind: "library",
  id: e.id,
  showId: (show && show.id) || e.showId || null,
  season: Number(e.season),
  episode: Number(e.episode),
  title: e.title || null,
});
const asStream = (e, imdbId) => ({
  kind: "stream",
  imdbId,
  season: Number(e.season),
  episode: Number(e.episode),
  title: e.title || null,
  released: e.released || null,
});

// cur        { season, episode, id? }   the episode that is playing
// libFlat    the show's episodes ON DISK, in order ([] / null for a streamed show)
// show       the library show ({ id }) or null
// real       the catalogue's seasons ([{ number, episodes: [{ season, episode, title, released }] }]),
//            null when it could not be asked
// imdbId     the series' id (null: nothing to ask the catalogue by)
// findOwned  (season, episode) → a library episode or null: not in `libFlat`, the show lies in two folders
// → { next: {kind:"library"|"stream", …} | null, why, soon? }   soon: the next one, not out yet
const decide = ({ cur, libFlat = null, show = null, real = null, imdbId = null, findOwned = null, now = Date.now() }) => {
  const lib = Array.isArray(libFlat) ? libFlat : [];
  const i = cur && cur.id ? lib.findIndex((e) => e.id === cur.id) : lib.findIndex((e) => sameEp(e, cur));
  const onDisk = i >= 0;
  const file = onDisk ? lib[i] : cur;
  if (!file || !Number.isFinite(Number(file.season)) || !Number.isFinite(Number(file.episode))) {
    return { next: onDisk && lib[i + 1] ? asLibrary(lib[i + 1], show) : null, why: "no-number" };
  }
  const here = { season: Number(file.season), episode: lastIn(file) };
  const inHere = (e) => Number(e.season) === here.season && Number(e.episode) >= Number(file.episode) && Number(e.episode) <= here.episode;
  const nextFile = onDisk ? lib.slice(i + 1).find((e) => !inHere(e)) || null : null;
  // (5, first half) the file right after this one: trusted as it is
  if (nextFile && Number(nextFile.season) === Number(here.season) && Number(nextFile.episode) === Number(here.episode) + 1) {
    return { next: asLibrary(nextFile, show), why: "adjacent" };
  }
  const fallback = (why) => ({ next: onDisk && nextFile ? asLibrary(nextFile, show) : null, why });
  if (!imdbId) return fallback("no-id");
  if (!real) return fallback("no-catalogue");
  const all = flatReal(real);
  const j = all.findIndex((e) => sameEp(e, here));
  if (j < 0) return fallback("unknown-episode");
  const want = all[j + 1];
  if (!want) return { next: null, why: "series-end" };
  const owned = lib.find((e) => sameEp(e, want)) || (findOwned ? findOwned(Number(want.season), Number(want.episode)) : null);
  if (owned && owned.id) return { next: asLibrary({ ...owned, title: owned.title || want.title }, owned.showId ? null : show), why: "owned" };
  if (!nextIsOut(all, j, now)) return { next: null, why: "not-aired", soon: asStream(want, imdbId) };
  return { next: asStream(want, imdbId), why: "not-owned" };
};

// The same, with the lookups done: by library episode id, or by a streamed
// episode's identity ({ imdbId, season, episode, title?, year? }).
const nextFor = async (q, deps = {}) => {
  const scanner = deps.scanner || require("./scanner");
  const identity = deps.identity || require("./identity");
  const discover = deps.discover || require("./discover");
  const now = deps.now || Date.now();
  const metaOf = async (imdbId) => {
    try {
      const meta = await discover.meta("series", imdbId);
      return (meta && meta.seasons) || null;
    } catch {
      return null; // no catalogue right now: what the library has
    }
  };

  const owner = (about) => (season, episode) => identity.findLibraryPlayable({ ...about, type: "show", season, episode });

  if (q.id) {
    identity.ensureStamped();
    const ep = scanner.findById(q.id);
    if (!ep || !ep.showId) return { next: null, why: "not-an-episode" };
    const show = scanner.findById(ep.showId);
    if (!show) return { next: null, why: "no-show" };
    const libFlat = (show.seasons || []).flatMap((s) => s.episodes || []);
    // the cheap answer first — no catalogue lookup when the next file is the next episode
    const quick = decide({ cur: ep, libFlat, show, real: null, imdbId: null, now });
    if (quick.why === "adjacent" || quick.why === "no-number") return quick;
    const imdbId = show.imdbId || identity.imdbIdFor(show) || null;
    const real = imdbId ? await metaOf(imdbId) : null;
    return decide({ cur: ep, libFlat, show, real, imdbId, findOwned: owner({ imdbId }), now });
  }

  const imdbId = /^tt\d{4,12}$/.test(String(q.imdbId || "")) ? String(q.imdbId) : null;
  const season = parseInt(q.season, 10);
  const episode = parseInt(q.episode, 10);
  if (!imdbId || !Number.isFinite(season) || !Number.isFinite(episode)) return { next: null, why: "bad-request" };
  const real = await metaOf(imdbId);
  const findOwned = owner({ imdbId, title: q.title ? String(q.title).slice(0, 200) : null, year: parseInt(q.year, 10) || null });
  return decide({ cur: { season, episode }, libFlat: null, show: null, real, imdbId, findOwned, now });
};

module.exports = { decide, nextFor, lastIn, nextIsOut, _internals: { flatReal, sameEp } };
