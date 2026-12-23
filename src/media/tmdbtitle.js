// Everything TMDB says about one title, in one answer. A title's page needs its cast, its
// neighbours, its keywords and its series, and each of them used to ask TMDB for its own
// part, one after the other. Whoever comes first asks for all of it; the others wait for
// the same call, or find it kept (lib/upstream.js) for ten minutes.
"use strict";
const config = require("../config");
const lazy = require("../lib/lazy");
const titleindex = lazy(require, "./recs/titleindex");
const upstream = lazy(require, "../lib/upstream");

const KEEP_MS = 10 * 60 * 1000;

/** kind: "movie" | "tv". A film is asked for by its IMDb id, so nothing has to be looked up
 *  first; a series only has its TMDB id. Throws as upstream.json does. */
const full = async (kind, { imdbId = null, tmdbId = null }, how = {}) => {
  const ids = [kind === "movie" ? imdbId : null, tmdbId].filter(Boolean);
  for (const [i, id] of ids.entries()) {
    try {
      return await upstream().json(`https://api.themoviedb.org/3/${kind}/${id}?api_key=${config.TMDB_KEY}${titleindex()._internals.APPEND[kind]}`, { timeoutMs: 8000, ttlMs: KEEP_MS, ...how });
    } catch (e) {
      if (!(e && e.status === 404) || i === ids.length - 1) throw e;
    }
  }
  throw Object.assign(new Error("tmdb 404"), { status: 404 });
};

module.exports = { full };
