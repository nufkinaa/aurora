// Which film a file is. A folder's name alone is a guess: "Avatar Movie" was taken for Avatar,
// 162 minutes long; the file has 99 minutes and is Avatar Aang. So TMDB is asked by the name, and
// the film that is as long as the file is the one.
"use strict";

const tmdb = require("./recs/tmdb");
const { titleKey, plainLetters } = require("../lib/util");
const nameOf = (s) => titleKey(plainLetters(s)); // ("Amelie" is Amélie)

/** "162 min", "2h 42min" -> 162. */
const minutesOf = (text) => {
  const [, h, m] = /^(?:(\d+)\s*h\w*)?\s*(?:(\d+)\s*m?\w*)?$/i.exec(String(text || "").trim()) || [];
  return (Number(h) || 0) * 60 + (Number(m) || 0) || null;
};
const same = (file, film) => Math.abs(file - film) <= 3;
/** Too far apart to be the credits, a faster PAL copy or a longer cut of the same film? */
const far = (file, film) => Math.abs(file - film) > Math.max(10, film * 0.12);

// 2 = this name, 1 = this name with more behind it ("Avatar" -> "Avatar Aang: ..."), 0 = another.
const likeness = (r, want) => {
  const names = [r.title, r.original_title].map(nameOf).filter(Boolean);
  return names.includes(want) ? 2 : names.some((n) => n.startsWith(want + " ")) && r.vote_count >= 20 ? 1 : 0;
};

/** The film with this name (and year, when the folder has one) that is `minutes` long: TMDB's
 *  details of it, or null. */
const find = async ({ title, year = null, minutes }, get = tmdb.get) => {
  const names = [...new Set([title, title.replace(/\s+(the\s+)?(movie|film)$/i, "")])];
  for (const name of names) {
    const want = nameOf(name);
    if (!want) continue;
    const { results = [] } = await get("search/movie", `&query=${encodeURIComponent(name)}${year ? `&year=${year}` : ""}`);
    const known = results
      .map((r) => ({ r, like: likeness(r, want) }))
      .filter(({ r, like }) => like && (!year || Math.abs(parseInt(r.release_date, 10) - year) <= 1))
      .sort((a, b) => b.r.vote_count - a.r.vote_count);
    // (the eight best known, and of those a film with exactly this name first)
    for (const { r } of known.slice(0, 8).sort((a, b) => b.like - a.like)) {
      const d = await get(`movie/${r.id}`);
      if (d.imdb_id && d.runtime && same(minutes, d.runtime)) return d;
    }
  }
  return null;
};

const byImdb = async (imdbId, get = tmdb.get) => {
  const { movie_results: [r] = [] } = await get(`find/${imdbId}`, "&external_source=imdb_id");
  return r ? get(`movie/${r.id}`) : null;
};

module.exports = { find, byImdb, minutesOf, far };
