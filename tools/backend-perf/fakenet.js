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
  if (u.host === "api.themoviedb.org") {
    const p = u.pathname.replace(/^\/3\//, "");
    if (p.startsWith("find/")) return json({ movie_results: [{ id: num(p) % 900000, backdrop_path: `/${num(p)}.jpg`, title: "Title" }], tv_results: [] });
    const out = { id: 5, title: "Title", original_language: "en", genres: [], overview: "", results: [], credits: { cast: [], crew: [] }, keywords: { keywords: [], results: [] }, recommendations: { results: [] }, similar: { results: [] } };
    if (/release_dates$/.test(p) ) out.results = [{ iso_3166_1: "DE", release_dates: [{ certification: "12" }] }];
    if (/content_ratings$/.test(p)) out.results = [{ iso_3166_1: "DE", rating: "12" }];
    out.release_dates = { results: [{ iso_3166_1: "DE", release_dates: [{ certification: "12" }] }] };
    out.content_ratings = { results: [{ iso_3166_1: "DE", rating: "12" }] };
    return json(out);
  }
  return json({}, 404);
};
