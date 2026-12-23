// The picture behind a title. metahub's is usually the better one, but where it has only a small
// copy (1280 wide) that copy often has the film's name printed in it, and the page draws the name
// too. TMDB's own is full HD and without letters, so a small one is swapped for it; where TMDB has
// none, for metahub's large copy. Every device asks for the one address ("medium"), so a title has
// one picture everywhere.
"use strict";

const tmdb = require("./recs/tmdb");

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
/** The question to TMDB, asked now: a `get` for betterThan that already has its answer on the way. */
const finder = (url) => {
  if (!tmdb.hasKey()) return undefined;
  const p = find(ONE.exec(url)[1], tmdb.get);
  p.catch(() => {});
  return () => p;
};

/** The address of a better picture than `buf`, which came from `url`; null = keep it. */
const betterThan = async (url, buf, get = tmdb.get) => {
  const id = (ONE.exec(url) || [])[1];
  const wide = id && widthOf(buf);
  if (!wide || wide >= FULL) return null;
  const large = url.replace(/\/background\/\w+\//, "/background/large/");
  const own = large === url ? null : large;
  if (get === tmdb.get && !tmdb.hasKey()) return own;
  const found = await find(id, get).catch(() => ({}));
  const t = [...(found.movie_results || []), ...(found.tv_results || [])][0];
  return t && t.backdrop_path ? `https://image.tmdb.org/t/p/w1920_and_h1080_bestv2${t.backdrop_path}` : own;
};

module.exports = { isOne, betterThan, finder, widthOf };
