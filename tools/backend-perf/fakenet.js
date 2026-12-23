// Preloaded into the private instance (firsts.js): the outside world, made up. Cinemeta, TMDB and
// the picture hosts answer from here after a delay, so that what a first person waits for can be
// measured, over and over, without asking anybody.
//   EFF_NET_MS   one answer of a catalogue (default 250)
//   EFF_PIC_MS   one picture (default 250)
//   EFF_PICS     folder with poster.jpg, small.jpg (1280 wide), wide.jpg (1920), logo.png
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const NET = Number(process.env.EFF_NET_MS) || 250;
const PIC = Number(process.env.EFF_PIC_MS) || 250;
const pics = Object.fromEntries(["poster.jpg", "small.jpg", "wide.jpg", "logo.png"].map((n) => [n, fs.readFileSync(path.join(process.env.EFF_PICS, n))]));
const num = (s) => crypto.createHash("md5").update(String(s)).digest().readUInt32BE(0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const GENRES = ["Drama", "Comedy", "Action", "Thriller", "Crime", "Adventure", "Sci-Fi", "Romance"];
const HUB = "https://images.metahub.space";
const meta = (id, type, year) => ({
  id, type, name: `Title ${id}`, releaseInfo: String(year || 2010 + (num(id) % 14)), poster: `${HUB}/poster/small/${id}/img`, background: `${HUB}/background/medium/${id}/img`, logo: `${HUB}/logo/medium/${id}/img`,
  description: "A made-up title.", imdbRating: "7.1", genres: [GENRES[num(id) % 8], GENRES[(num(id) >> 4) % 8]], runtime: "112 min", cast: ["A B", "C D"], director: ["E F"], moviedb_id: 1000 + (num(id) % 900000),
  ...(type === "series" ? { videos: Array.from({ length: 20 }, (_, i) => ({ season: 1 + Math.floor(i / 10), episode: 1 + (i % 10), name: `Episode ${i}`, released: "2021-01-01T00:00:00.000Z", thumbnail: `https://episodes.metahub.space/${id}/1/${i}/w780.jpg` })) } : {}),
});
// TMDB, every title of it out of one neighbourhood of 240 (a real house knew 85 % of the neighbours of the titles it opened)
const WORDS = ["heist", "prison", "space travel", "small town", "detective", "revenge plot", "time loop", "road trip", "chess", "submarine", "haunted house", "boxing", "witness", "undercover", "volcano", "spy"];
const pick = (seed, n, of) => Array.from({ length: n }, (_, i) => num(`${seed}|${i}`) % of);
const listed = (id, tv) => ({
  id, [tv ? "name" : "title"]: `Film ${id}`, [tv ? "first_air_date" : "release_date"]: `${1990 + (id % 35)}-05-05`, genre_ids: [18, [35, 53, 80, 878][id % 4]], original_language: "en",
  poster_path: `/p${id}.jpg`, backdrop_path: `/b${id}.jpg`, overview: "A made-up film.", vote_average: 5 + (id % 40) / 10, vote_count: 300 + id, popularity: id % 90,
});
const near = (seed, tv) => ({ page: 1, results: [...new Set(pick(seed, 20, 240))].map((n) => listed(2000000 + n, tv)) });
const person = (n) => ({ id: 7000 + n, name: `Person ${n}`, profile_path: `/f${n}.jpg` });
const detail = (id, imdbId, tv) => ({
  ...listed(id, tv), genre_ids: undefined, genres: [{ id: 18, name: "Drama" }, { id: [35, 53, 80, 878][id % 4], name: "X" }], runtime: 90 + (id % 60), budget: 1e7, revenue: 5e7,
  belongs_to_collection: !tv && id % 3 === 0 ? { id: 100 + (id % 50), name: "Saga Collection" } : null, production_companies: [{ name: "Studio" }], networks: [{ id: 5, name: "Net" }], created_by: [person(id % 300)],
  credits: { cast: pick(`cast${id}`, 25, 3000).map((n) => ({ ...person(n), character: `Role ${n}` })), crew: [{ ...person(id % 300), job: "Director" }, { ...person(3000 + (id % 300)), job: "Writer" }] },
  keywords: { [tv ? "results" : "keywords"]: [...new Set(pick(`kw${id}`, 6, WORDS.length))].map((n) => ({ id: 900 + n, name: WORDS[n] })) }, external_ids: { imdb_id: imdbId },
  release_dates: { results: [{ iso_3166_1: "DE", release_dates: [{ certification: "12" }] }] }, content_ratings: { results: [{ iso_3166_1: "DE", rating: "12" }] },
  recommendations: near(`rec${id}`, tv), similar: near(`sim${id}`, tv),
});
const imdbOf = (id) => `tt60${String(id).padStart(7, "0")}`;
const tmdb = (p, q) => {
  let m = /^(movie|tv)\/(tt\d+|\d+)(?:\/(\w+))?$/.exec(p);
  if (m) {
    const own = m[2].startsWith("tt");
    const d = detail(own ? 1000 + (num(m[2]) % 900000) : Number(m[2]), own ? m[2] : imdbOf(m[2]), m[1] === "tv");
    if (!m[3]) return d;
    return m[3] === "external_ids" ? d.external_ids : d[m[3]] || { results: [] };
  }
  if ((m = /^find\/(tt\d+)$/.exec(p))) return { movie_results: [listed(1000 + (num(m[1]) % 900000))], tv_results: [listed(1000 + (num(m[1]) % 900000), true)] };
  if ((m = /^discover\/(movie|tv)$/.exec(p))) return near(q.toString().replace(/api_key=[^&]*/, ""), m[1] === "tv");
  if ((m = /^collection\/(\d+)$/.exec(p))) return { id: +m[1], name: "Saga Collection", parts: pick(`coll${m[1]}`, 4, 900).map((n) => listed(2000000 + n)) };
  if ((m = /^person\/(\d+)\/(movie|tv)_credits$/.exec(p))) return { crew: pick(`by${m[1]}`, 12, 900).map((n) => ({ ...listed(2000000 + n, m[2] === "tv"), job: m[2] === "tv" ? "Creator" : "Director" })) };
  if ((m = /^person\/(\d+)$/.exec(p))) {
    const n = Number(m[1]) - 7000;
    return { ...person(n), biography: "A made-up life.", known_for_department: "Acting", external_ids: { imdb_id: `nm${String(n).padStart(7, "0")}` }, images: { profiles: [{ file_path: `/f${n}.jpg`, width: 1000, height: 1500, vote_average: 5 }] },
      combined_credits: { cast: pick(`of${n}`, 30, 900).map((i) => ({ ...listed(2000000 + i), media_type: "movie", character: `Role ${i}`, credit_id: `c${i}`, order: i % 9 })), crew: [] } };
  }
  return { results: [] };
};
const counts = {};
global.__fakenet = counts;
const real = globalThis.fetch;
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url && url.url ? url.url : url));
  if (/^(127\.0\.0\.1|localhost|\[::1\])$/.test(u.hostname)) return real(url, init);
  counts[u.host] = (counts[u.host] || 0) + 1;
  const isPic = /metahub|image\.tmdb|tvmaze\.com$/.test(u.host) && u.host !== "api.tvmaze.com";
  const wait = (isPic ? PIC : NET) * (0.8 + 0.4 * ((num(u.href) % 1000) / 1000));
  await Promise.race([sleep(wait), new Promise((_, no) => { if (init.signal) init.signal.addEventListener("abort", () => no(init.signal.reason), { once: true }); })]);
  const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
  if (isPic) {
    const id = (/tt\d+/.exec(u.pathname) || [u.pathname])[0];
    const name = u.pathname.includes("/logo/") ? "logo.png" : u.pathname.includes("/background/medium/") ? (num(id) % 2 ? "small.jpg" : "wide.jpg") : /background|w1920|original/.test(u.pathname) ? "wide.jpg" : "poster.jpg";
    return new Response(pics[name], { status: 200, headers: { "content-type": name.endsWith("png") ? "image/png" : "image/jpeg", "content-length": String(pics[name].length) } });
  }
  if (u.host === "v3-cinemeta.strem.io") {
    if (u.pathname === "/manifest.json") return json({ catalogs: ["movie", "series"].map((type) => ({ type, id: "top", extra: [{ name: "genre", options: GENRES }] })) });
    let m = /^\/catalog\/(movie|series)\/(\w+)(?:\/(.*))?\.json$/.exec(u.pathname);
    if (m) {
      const q = new URLSearchParams(m[3] || "");
      const skip = Number(q.get("skip")) || 0;
      const g = q.get("genre") || "";
      return json({ metas: Array.from({ length: 50 }, (_, i) => meta(`tt5${String(num(`${m[1]}${m[2]}${g}`) % 900).padStart(3, "0")}${String(skip + i).padStart(4, "0")}`, m[1], /^\d{4}$/.test(g) ? g : null)) });
    }
    m = /^\/meta\/(movie|series)\/(tt\d+)\.json$/.exec(u.pathname);
    if (m) return json({ meta: meta(m[2], m[1]) });
    return json({ metas: [] });
  }
  if (u.host === "api.themoviedb.org") return json(tmdb(u.pathname.replace(/^\/3\//, ""), u.searchParams));
  // TVmaze, Wikidata and Apple: one answer each, in the shape the server reads
  if (u.host === "api.tvmaze.com") {
    if (u.pathname.startsWith("/lookup/")) return json({ id: num(u.search) % 90000, name: "Show", rating: { average: 7 }, network: { name: "Net" }, status: "Ended", premiered: "2015-01-01" });
    if (u.pathname.endsWith("/cast")) return json(pick(u.pathname, 12, 3000).map((n) => ({ person: { name: `Person ${n}`, image: { medium: "https://static.tvmaze.com/x.jpg" } }, character: { name: `Role ${n}` } })));
  }
  if (u.host === "www.wikidata.org") {
    if (u.searchParams.get("action") === "query") return json({ query: { search: [{ title: `Q${num(u.href) % 1e6}` }] } });
    const q = u.searchParams.get("ids");
    return json({ entities: { [q]: { claims: { P9586: [{ mainsnak: { datavalue: { value: `umc.cmc.${String(num(q)).padStart(12, "a")}` } } }] } } } });
  }
  if (u.host === "uts-api.itunes.apple.com") return json({ data: { playables: { a: { itunesMediaApiData: { movieClips: [{ title: "Trailer", hlsUrl: "https://play.itunes.apple.com/a.m3u8" }] } } } } });
  return json({}, 404);
};
