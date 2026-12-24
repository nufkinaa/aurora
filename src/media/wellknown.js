// The well-known titles: what the typeahead can suggest before anyone here has
// searched for it. The first 3,000 films and 2,000 series of Cinemeta's "top"
// catalogue, each a compact card with its first-billed cast. Their place in that
// list is the popularity signal search.js ranks by.
//
// Fetched OFF the request path: a few minutes after boot when the file is missing or
// a week old, one page at a time with a pause between (100 small requests a week). A
// failed round keeps the old file, about 1.5 MB on disk.
const path = require("path");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const { plainText } = require("../lib/htmltext");
const scores = require("./scores");

const V = 1;
const DEPTH = { movie: 3000, series: 2000 };
const PAGE = 50;
const REFRESH_MS = 7 * 24 * 3600 * 1000;
const RETRY_MS = 6 * 3600 * 1000; // a round that got nothing is tried again later the same day
const PAUSE_MS = 700;
const UA = { "User-Agent": "Aurora/1.0 (personal media server)" };

let store = null;
const open = () =>
  store || (store = new JsonStore(path.join(config.CACHE_DIR, "search-known.json"), { v: V, at: 0, tried: 0, titles: [] }));

// One catalogue entry → the compact record. `k` is its place in the list.
const fromMeta = (m, type, k) => {
  const imdbId = /^tt\d+$/.test(m.id || "") ? m.id : null;
  if (!imdbId || !m.name || !m.poster) return null;
  // (Cinemeta's names are HTML-escaped — "O&apos;Connor": src/lib/htmltext.js)
  const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(/,\s*/) : []).map((s) => plainText(String(s).trim())).filter(Boolean);
  return {
    imdbId,
    type: type === "series" ? "show" : "movie",
    title: plainText(m.name),
    year: m.releaseInfo ? parseInt(String(m.releaseInfo).slice(0, 4), 10) || null : null,
    poster: m.poster,
    rating: m.imdbRating ? parseFloat(m.imdbRating) || null : null,
    genres: list(m.genres || m.genre).slice(0, 4),
    cast: list(m.cast).slice(0, 4),
    director: list(m.director).slice(0, 2),
    k,
  };
};

const fetchPage = async (type, skip) => {
  const res = await require("../lib/upstream").fetch(`https://v3-cinemeta.strem.io/catalog/${type}/top${skip ? `/skip=${skip}` : ""}.json`, {
    headers: UA,
    timeoutMs: 15000,
  });
  if (!res.ok) throw new Error(`cinemeta ${res.status}`);
  return (await res.json()).metas || [];
};

let running = null;
// Fetch the lists again. Resolves to how many titles are now known.
const refresh = ({ pause = PAUSE_MS, depth = DEPTH, fetchPage: page = fetchPage } = {}) => {
  if (running) return running;
  running = (async () => {
    const s = open();
    s.data.tried = Date.now();
    const old = s.data.titles || [];
    const lists = [];
    let whole = true, news = 0;
    for (const type of ["movie", "series"]) {
      const list = [];
      let k = 0;
      let misses = 0;
      let broke = false;
      for (let skip = 0; skip < depth[type]; skip += PAGE) {
        let metas = [];
        try { metas = await page(type, skip); } catch { broke = true; }
        if (!metas.length) {
          if (++misses >= 2) break; // the list ended, or the catalogue is not answering
        } else misses = 0;
        for (const m of metas) {
          const rec = fromMeta(m, type, k++);
          if (rec) list.push(rec);
        }
        if (pause) await new Promise((r) => { const t = setTimeout(r, pause); if (t.unref) t.unref(); });
      }
      // a list with a hole in it or that came back thin (offline, catalogue down) never replaces a
      // longer one: films and series each for themselves
      const had = old.filter((t) => t && t.type === (type === "series" ? "show" : "movie"));
      const thin = broke || list.length < had.length / 2;
      if (thin) whole = false;
      const keep = thin && had.length >= list.length;
      if (!keep) news += list.length;
      lists.push(keep ? had : list);
    }
    const seen = new Set();
    const out = lists.flat().filter((r) => !seen.has(r.imdbId) && seen.add(r.imdbId));
    if (news && out.length >= Math.max(200, old.length / 2)) {
      s.data.v = V;
      s.data.titles = out;
      for (const t of out) scores.note(t.type, t.imdbId, t.rating);
      if (whole) s.data.at = Date.now(); // (not whole: still due, later the same day)
      version++;
    }
    s.save();
    return (s.data.titles || []).length;
  })().finally(() => { running = null; });
  return running;
};

let version = 0;
// Sync, no network: the records as they are on disk, and a stamp that changes when
// they do (search.js rebuilds its index on it). A file written with encoded names in
// it is decoded once as it is read.
let plainOf = null;
let plainList = [];
const plainRec = (r) => {
  if (!r || typeof r !== "object") return r;
  const t = plainText(r.title);
  const cast = Array.isArray(r.cast) ? r.cast.map(plainText) : r.cast;
  const director = Array.isArray(r.director) ? r.director.map(plainText) : r.director;
  const same = t === r.title && (!Array.isArray(r.cast) || cast.every((c, i) => c === r.cast[i])) && (!Array.isArray(r.director) || director.every((c, i) => c === r.director[i]));
  return same ? r : { ...r, title: t, cast, director };
};
const all = () => {
  const d = open().data;
  const list = d.v === V && Array.isArray(d.titles) ? d.titles : [];
  if (list !== plainOf) {
    plainOf = list;
    plainList = list.map(plainRec);
  }
  return plainList;
};
const stamp = () => `${open().data.at || 0}:${version}`;

const due = (now = Date.now()) => {
  const d = open().data;
  if (!all().length) return now - (d.tried || 0) > RETRY_MS;
  return now - (d.at || 0) > REFRESH_MS && now - (d.tried || 0) > RETRY_MS;
};

// Called once at boot: a look at whether it is due a few minutes in, then every hour.
let timer = null;
const start = ({ first = 3 * 60 * 1000, every = 3600 * 1000 } = {}) => {
  if (timer) return;
  const tick = () => { if (due()) refresh().catch(() => {}); };
  const t = setTimeout(tick, first);
  if (t.unref) t.unref();
  timer = setInterval(tick, every);
  if (timer.unref) timer.unref();
};

module.exports = { all, stamp, refresh, start, due, _internals: { fromMeta, DEPTH, useStore: (s) => { store = s; version++; } } };
