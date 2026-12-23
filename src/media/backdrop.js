// The picture behind a title. metahub's is usually the better one, but where it has only a small
// copy (1280 wide) that copy often has the film's name printed in it, and the page draws the name
// too. TMDB's own is full HD and without letters, so a small one is swapped for it; where TMDB has
// none, for metahub's large copy. Every device asks for the one address ("medium"), so a title has
// one picture everywhere.
"use strict";

const lazy = require("../lib/lazy");
const tmdb = require("./recs/tmdb");
const titleindex = lazy(require, "./recs/titleindex");

const ONE = /^https:\/\/images\.metahub\.space\/background\/\w+\/(tt\d{5,10})\/img$/;
const FULL = 1900;
const isOne = (url) => ONE.test(url);

/** The width a JPEG or a plain WebP says it has, or null. */
const widthOf = (b) => {
  if (b.length > 30 && b.toString("latin1", 8, 16) === "WEBPVP8 ") return b.readUInt16LE(26) & 0x3fff;
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length && b[i] === 0xff; i += 2 + b.readUInt16BE(i + 2)) {
    const m = b[i + 1];
    if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return b.readUInt16BE(i + 7);
  }
  return null;
};

const find = (id, get) => get(`find/${id}`, "&external_source=imdb_id");
/** What the recommender keeps of TMDB's answer about a title: a `get`, or null. */
const kept = (id) => {
  const t = titleindex().get(id);
  const path = t && !t.lite && (/^https:\/\/image\.tmdb\.org\/t\/p\/\w+(\/[\w.-]+)$/.exec(t.backdrop || "") || [])[1];
  return path ? async () => ({ movie_results: [{ backdrop_path: path }] }) : null;
};
/** The question to TMDB, asked now: a `get` for betterThan that already has its answer on the way. */
const finder = (url) => {
  if (!tmdb.hasKey()) return undefined;
  const id = ONE.exec(url)[1];
  const known = kept(id);
  if (known) return known;
  const p = find(id, tmdb.getNow);
  p.catch(() => {});
  return () => p;
};

/** The address of a better picture than `buf`, which came from `url`; null = keep it. */
const betterThan = async (url, buf, get = null) => {
  const id = (ONE.exec(url) || [])[1];
  const wide = id && widthOf(buf);
  if (!wide || wide >= FULL) return null;
  const large = url.replace(/\/background\/\w+\//, "/background/large/");
  const own = large === url ? null : large;
  if (!get && !tmdb.hasKey()) return own;
  const found = await find(id, get || kept(id) || tmdb.get).catch(() => ({}));
  const t = [...(found.movie_results || []), ...(found.tv_results || [])][0];
  return t && t.backdrop_path ? `https://image.tmdb.org/t/p/w1920_and_h1080_bestv2${t.backdrop_path}` : own;
};

module.exports = { isOne, betterThan, finder, widthOf };
