// Preloaded (node -r, after the fence) into the private instance of the pressing robot
// (support/made-up.js): the outside catalogue and its pictures, made up and answered here.
// The films and series are those of the public pictures (tools/install-page/catalogue.js), and
// the titles of the test library, whose show has more episodes than are here.
"use strict";
const crypto = require("crypto");
const cat = require("../../../tools/install-page/catalogue");
const { plainPng } = require("./wrapped-seed");

const DAY = 86400000;
const day = (n) => new Date(Math.floor(Date.now() / DAY) * DAY + n * DAY).toISOString();
const art = (id, kind) => `https://images.metahub.space/${kind}/${kind === "poster" ? "small" : "medium"}/${id}/img`;
const title = (type, id, name, year, over = {}) => ({
  id, type, name, releaseInfo: String(year), poster: art(id, "poster"), background: art(id, "background"), imdbRating: "7.4", runtime: "104 min", genres: ["Drama", "Mystery"],
  description: "A lighthouse keeper finds a logbook that names tomorrow's shipwrecks, and one of them is her own. She has a night, a boat that leaks and a brother who does not believe her, and the sea is rising faster than anyone says it is.",
  cast: ["Ada Actor", "Nora Chris", "Jonah Vale"], director: ["Nora Chris"], ...over,
});
const episodes = (id, list) => list.map(([season, episode, at, name]) => ({
  id: `${id}:${season}:${episode}`, season, episode, name: name || `Chapter ${episode}`, released: day(at), overview: "A stranger comes ashore with a story nobody wants to believe.", thumbnail: `https://episodes.metahub.space/${id}/${season}/${episode}/w780.jpg`,
}));
// (what is here is E1 to E3 of season 1)
const HOUSE = [
  title("movie", "tt9000001", "Test Film One", 2020), title("movie", "tt9000002", "Test Film Two", 2021), title("movie", "tt9000004", "Test Film Three", 2022),
  title("movie", "tt9100001", "Quick Film", 2024),
  title("series", "tt9000003", "Test Show", 2021, { releaseInfo: "2021-", videos: episodes("tt9000003", [[1, 1, -60], [1, 2, -53], [1, 3, -46], [1, 4, -39], [1, 5, -32], [1, 6, -25], [2, 1, -3], [2, 2, 4], [2, 3, 11]]) }),
  title("series", "tt8200001", "Night Harbour", 2024, { releaseInfo: "2024-", videos: episodes("tt8200001", [[1, 3, -8], [1, 4, -1, "Low Tide"], [1, 5, 1, "The Lighthouse"], [1, 6, 8]]) }),
];
const house = new Map(HOUSE.map((m) => [m.id, m]));

const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const none = () => new Response("{}", { status: 404 });
const pictures = new Map();
const picture = (key, w, h) => {
  if (!pictures.has(key)) {
    const n = crypto.createHash("md5").update(key).digest();
    pictures.set(key, plainPng(w, h, [60 + (n[0] % 130), 50 + (n[1] % 100), 70 + (n[2] % 130)], [20 + (n[3] % 60), 20 + (n[4] % 60), 40 + (n[5] % 80)]));
  }
  const png = pictures.get(key);
  return new Response(png, { status: 200, headers: { "content-type": "image/png", "content-length": String(png.length) } });
};

const answer = (u) => {
  if (u.host === "v3-cinemeta.strem.io") {
    if (u.pathname === "/manifest.json") {
      const extra = [{ name: "genre", options: cat.GENRES }];
      return json({ catalogs: [{ type: "movie", id: "top", extra }, { type: "series", id: "top", extra }] });
    }
    let m = /^\/meta\/(movie|series)\/(tt\d+)\.json$/.exec(u.pathname);
    if (m) { const meta = house.get(m[2]) || cat.meta(m[1], m[2]); return meta ? json({ meta }) : none(); }
    m = /^\/catalog\/(movie|series)\/([A-Za-z]+)(?:\/(.+))?\.json$/.exec(u.pathname);
    if (!m) return none();
    const extra = Object.fromEntries(decodeURIComponent(m[3] || "").split("&").filter(Boolean).map((kv) => { const i = kv.indexOf("="); return [kv.slice(0, i), kv.slice(i + 1)]; }));
    return json({ metas: cat.page(m[1], m[2], { genre: extra.genre || "", skip: Number(extra.skip || 0), search: extra.search || "" }) });
  }
  if (u.host === "episodes.metahub.space") return picture(u.pathname, 320, 180);
  if (u.host === "image.tmdb.org") return picture(u.pathname, 180, 270);
  if (u.host === "images.metahub.space") {
    const m = /^\/(poster|background|logo)\//.exec(u.pathname);
    return !m || m[1] === "logo" ? none() : m[1] === "poster" ? picture(u.pathname, 120, 180) : picture(u.pathname, 480, 270);
  }
  return null;
};

const real = globalThis.fetch;
globalThis.fetch = async (input, init) => {
  let u = null;
  try { u = new URL(typeof input === "string" ? input : input.url); } catch {}
  return (u && answer(u)) || real(input, init);
};
