// PEOPLE: what the website, the TV and the phone ask for, screen by screen (the inventory in the
// perf-server report), used by browse.js and evening.js.
//
//   const people = await make(srv);      // reads the library, makes the pictures it will ask for
//   people.screens[kind](device, i, rnd) -> groups of requests; a group's requests go out together
//   people.device(c), people.one(device, request) -> status, people.browse(device, { until, think, onScreen })
const http = require("http");
const { sleep } = require("./lib");

const R = (seed) => () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };

const make = async (srv) => {
  const ds = srv.ds;
  const nP = ds.sessions.length;
  const lib = await (await fetch(`${srv.url}/api/library`, { headers: srv.session(0) })).json();
  const covers = lib.movies.filter((m) => m.cover && m.cover.startsWith("/img/")).map((m) => m.cover).slice(0, 48);
  const films = ds.sample.films, eps = ds.sample.episodes, cat = ds.sample.catalogue;
  const libFilms = lib.movies.filter((m) => m.imdbId).slice(0, 200);
  const shows = lib.shows.slice(0, 60);
  // pictures: made once before the windows (first-sight variant encodes are a cost of their own)
  for (const w of [256, 360]) for (const c of covers) await fetch(`${srv.url}${c}?w=${w}`, { headers: srv.session(0) }).then((r) => r.arrayBuffer()).catch(() => {});
  const words = ["si", "sil", "sile", "silent", "gol", "gold", "golden r", "mid", "midn", "broken", "elec", "pa", "fro", "lucky"];

  // the screens: [kind, (device, i, rnd) -> list of request groups; a group's requests go out together]
  const pic = (n, w, rnd) => Array.from({ length: n }, () => ({ p: `${covers[Math.floor(rnd() * covers.length)]}?w=${w}` }));
  const screens = {
    home: (d, i, rnd) => d.app === "web"
      ? [[{ p: `/api/home?profile=${d.P}`, inm: true }, { p: `/api/profiles/${d.P}/wrapped` }, { p: "/api/party" }], pic(12, 360, rnd)]
      : [[{ p: `/api/home?profile=${d.P}&slim=1`, inm: true }, { p: "/api/party" }], [{ p: `/api/downloads?profile=${d.P}` }], pic(10, 256, rnd)],
    title: (d, i, rnd) => {
      const f = libFilms[Math.floor(rnd() * libFilms.length)];
      const meta = { p: `/api/discover/meta/movie/${f.imdbId}` };
      return d.app === "web"
        ? [[{ p: `/api/item/${f.id}?profile=${d.P}` }, meta, { p: `/api/profiles/${d.P}/state` }], [{ p: `/api/discover/similar/movie/${f.imdbId}?profile=${d.P}` }, { p: `/api/franchises/for/${f.imdbId}?type=movie&profile=${d.P}` }, { p: `/api/profiles/${d.P}/household/for?key=${f.imdbId}` }], pic(4, 360, rnd)]
        : [[{ p: `/api/item/${f.id}?profile=${d.P}` }, { p: `/api/profiles/${d.P}/watchlist` }, { p: `/api/downloads?profile=${d.P}` }, meta, { p: `/api/profiles/${d.P}/household/for?key=${f.imdbId}` }, { p: `/api/profiles/${d.P}/state` }, { p: "/api/profiles" }],
          [{ p: `/api/discover/similar/movie/${f.imdbId}?profile=${d.P}` }, { p: `/api/franchises/for/${f.imdbId}?type=movie&profile=${d.P}` }], pic(4, 256, rnd), ...(d.app === "tv" ? [[{ p: `/api/profiles/${d.P}/state` }]] : [])];
    },
    show: (d, i, rnd) => {
      const s = shows[Math.floor(rnd() * shows.length)];
      return [[{ p: `/api/item/${s.id}?profile=${d.P}` }, { p: `/api/profiles/${d.P}/state` }, ...(s.imdbId ? [{ p: `/api/discover/meta/series/${s.imdbId}` }] : [])], [{ p: `/api/next-episode?profile=${d.P}&imdbId=${s.imdbId || ""}&season=1&episode=1` }], pic(4, 256, rnd)];
    },
    episode: (d, i, rnd) => [[{ p: `/api/item/${eps[Math.floor(rnd() * eps.length)]}?profile=${d.P}` }, { p: `/api/intro/auto/${eps[Math.floor(rnd() * eps.length)]}` }]],
    grid: (d, i, rnd) => [[{ p: `/api/library?profile=${d.P}`, inm: true }, { p: `/api/profiles/${d.P}/state` }], [{ p: "/api/catalog?type=movie&category=trending&page=0" }, { p: "/api/catalog/genres?type=movie" }], pic(12, 256, rnd)],
    search: (d, i, rnd) => {
      const w = words[Math.floor(rnd() * words.length)];
      const keys = Array.from({ length: Math.min(w.length, 4) }, (_, k) => [{ p: `/api/search/suggest?v=2&q=${encodeURIComponent(w.slice(0, k + 2))}&profile=${d.P}` }]);
      return [[{ p: `/api/profiles/${d.P}/searches` }, { p: `/api/popular?profile=${d.P}` }], ...keys, [{ p: `/api/search?v=2&q=${encodeURIComponent(w)}&profile=${d.P}` }]];
    },
    mylist: (d) => [[{ p: `/api/profiles/${d.P}/state` }, { p: `/api/profiles/${d.P}/watchlist` }]],
    calendar: (d) => [[{ p: `/api/profiles/${d.P}/calendar?grid=1&tz=Europe/London&locale=en-GB` }]],
    whatsnew: (d) => [[{ p: d.app === "web" ? "/api/changelog?head=1" : "/api/changelog" }]],
  };
  const weights = { home: 25, title: 25, show: 8, episode: 4, grid: 12, search: 14, mylist: 6, calendar: 4, whatsnew: 2 };
  const deck = Object.entries(weights).flatMap(([k, w]) => Array(w).fill(k));

  const one = (d, r, keep = false) => new Promise((resolve) => { // (keep: -> { status, body })
    const body = r.b ? JSON.stringify(r.b) : null;
    const h = { ...srv.session(d.si), ...(keep ? {} : { "Accept-Encoding": "gzip, deflate, br" }), ...(body ? {} : { "X-Blur": "1" }), ...(r.inm && d.app !== "web" && d.etags.get(r.p) ? { "If-None-Match": d.etags.get(r.p) } : {}), ...(body ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) } : {}) };
    const req = http.request(srv.url + r.p, { agent: d.agent, method: r.m || "GET", headers: h }, (res) => {
      if (r.inm && res.headers.etag) d.etags.set(r.p, res.headers.etag);
      let body = "";
      if (keep) res.setEncoding("utf8").on("data", (t) => { body += t; });
      else res.resume();
      res.on("end", () => resolve(keep ? { status: res.statusCode, body } : res.statusCode));
    });
    const none = () => resolve(keep ? { status: 0, body: "" } : 0);
    req.on("error", none);
    req.setTimeout(60000, () => { req.destroy(); none(); });
    if (body) req.write(body);
    req.end();
  });
  const device = (c) => ({ c, app: ["web", "tv", "phone"][c % 3], si: c % nP, P: srv.profile(c % nP), agent: new http.Agent({ keepAlive: true, maxSockets: 6 }), etags: new Map() });
  // one device, from its Home on, screen after screen, until `until` (a time)
  const browse = async (d, { until, think = 12, onScreen = () => {} }) => {
    const rnd = R(1000 + d.c * 7919);
    await sleep(rnd() * 10000);
    let i = 0;
    while (Date.now() < until) {
      const kind = i === 0 ? "home" : deck[Math.floor(rnd() * deck.length)];
      const t = Date.now();
      const bad = [];
      for (const group of screens[kind](d, i, rnd)) for (const s of await Promise.all(group.map((r) => one(d, r)))) if (s >= 400 || s === 0) bad.push(s);
      onScreen(kind, Date.now() - t, bad);
      i++;
      await sleep((think * (0.5 + rnd())) * 1000);
    }
  };
  // somebody watching: the place is saved every five seconds
  const watch = async (d, itemId, { until }) => {
    let pos = 600;
    while (Date.now() < until) { await one(d, { m: "POST", p: `/api/profiles/${d.P}/progress`, b: { itemId, position: (pos += 5), duration: 6000 } }); await sleep(5000); }
  };
  // somebody starting a film whose sound has to be repackaged: its page, the playlists, then the
  // pieces one after the other as a player takes them, and the place saved -> ms to the first piece
  const play = async (d, id, { until, pieces = 8 }) => {
    const t = Date.now();
    await one(d, { p: `/api/item/${id}?profile=${d.P}` });
    const at = `/stream/transcode/${id}/jit/`;
    const { status, body } = await one(d, { p: `${at}index.m3u8?v=copy` }, true);
    if (status !== 200) return { status };
    const list = body.split("\n").filter((l) => l && !l.startsWith("#"));
    let first = null;
    const watching = watch(d, id, { until });
    for (const piece of list.slice(0, pieces)) {
      const st = await one(d, { p: at + piece });
      if (st !== 200) return { status: st, first };
      if (first == null) first = Date.now() - t;
      else await sleep(1500);
    }
    await watching;
    return { status: 200, first };
  };
  return { screens, device, one, browse, watch, play, films, kinds: Object.keys(screens) };
};

module.exports = { make };
