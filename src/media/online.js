// Online metadata: genres, synopsis, ratings, and poster/backdrop art.
// Shows come from TVMaze, movies from the iTunes Search API - both free and
// keyless. Results (and poster images) are cached on disk so everything
// keeps working offline afterwards.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const { wordsOf: normalize } = require("../lib/util");

const events = new EventEmitter();
const store = new JsonStore(path.join(config.DATA_DIR, "online-metadata.json"), {});
const POSTER_DIR = path.join(config.CACHE_DIR, "posters");

const RETRY_FAILED_MS = 7 * 24 * 3600 * 1000;
const RETRY_POSTER_MS = 24 * 3600 * 1000; // failed poster downloads retry daily

const keyFor = (type, title) => `${type}|${title.toLowerCase().trim()}`;

const { plainText, stripHtml } = require("../lib/htmltext");

// TVMaze's summaries are HTML: the tags go, and the entities in them are
// decoded — "Georgie &amp; Mandy's First Marriage follows…" reached every
// screen as written (elia's iPhone, 2026-11-10), since every screen puts
// the synopsis in as text.

const similarity = (a, b) => {
  a = normalize(a);
  b = normalize(b);
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.8;
  const aw = new Set(a.split(" "));
  const bw = b.split(" ");
  const hits = bw.filter((w) => aw.has(w)).length;
  return hits / Math.max(aw.size, bw.length);
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Background enrichment: no deadline (nobody waits on a page for it), but the
// timeout, the host's fair share and its breaker (lib/upstream.js). This
// module's own back-off below is the retry; upstream does not add another.
const upstream = require("../lib/upstream");
const fetchJson = async (url, attempt = 0) => {
  const res = await upstream.fetch(url, {
    headers: { "User-Agent": "Aurora/1.0 (personal media server)" },
    timeoutMs: 12000,
    retries: 0,
  });
  if (res.status === 429 || res.status === 403) {
    if (attempt < 2) {
      await sleep(4000 * (attempt + 1)); // back off and retry
      return fetchJson(url, attempt + 1);
    }
  }
  if (!res.ok) throw new Error(`${res.status}`);
  return res.json();
};

// Download an image once; serve it locally afterwards.
// A poster is an image or it is nothing: this used to write whatever a 200
// answered with (HTML error pages, truncated bodies) and the existsSync
// short-circuit then served it FOREVER — one of the grey-tile mechanisms.
// Now the bytes are sniffed (magic numbers + minimum size), written
// atomically, and the cached file is re-validated whenever this runs again
// for the same URL. (Entries written before 2026-08-23 whose poster field is
// already set are never re-fetched — the client's onerror fallback covers
// them; a disk audit found zero poisoned files in the existing cache.)
const { MIN_IMAGE_BYTES, magicOk, validImageFile } = require("../lib/imgcheck");
const cachePoster = async (url) => {
  if (!url) return null;
  // Historical: every cached poster is named .jpg whatever its real format —
  // validation sniffs bytes, never the extension.
  const name = crypto.createHash("md5").update(url).digest("hex") + ".jpg";
  const file = path.join(POSTER_DIR, name);
  if (fs.existsSync(file)) {
    if (validImageFile(file)) return name;
    try {
      fs.unlinkSync(file); // poisoned cache entry — refetch below
    } catch {}
  }
  try {
    const res = await upstream.fetch(url, { timeoutMs: 15000, maxBytes: 12 * 1024 * 1024 });
    if (!res.ok) return null;
    const type = String(res.headers.get("content-type") || "");
    if (type && !/^image\//i.test(type)) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < MIN_IMAGE_BYTES || !magicOk(buf)) return null;
    await fs.promises.mkdir(POSTER_DIR, { recursive: true });
    const tmp = `${file}.tmp`;
    await fs.promises.writeFile(tmp, buf);
    await fs.promises.rename(tmp, file); // atomic — never a half-written poster
    try { require("../lib/imgcheck").forget(file); } catch {}
    return name;
  } catch {
    return null;
  }
};

const fetchShowMeta = async (title) => {
  const data = await fetchJson(
    `https://api.tvmaze.com/singlesearch/shows?q=${encodeURIComponent(title)}`
  );
  if (!data || similarity(data.name || "", title) < 0.45) return null;
  return {
    matchedTitle: data.name,
    genres: data.genres || [],
    synopsis: stripHtml(data.summary),
    rating: data.rating?.average || null,
    certificate: null,
    year: data.premiered ? parseInt(data.premiered.slice(0, 4), 10) : null,
    // "Running" / "In Development" / "To Be Determined" / "Ended" — decides
    // how often refresh() looks again
    status: data.status || null,
    posterUrl: data.image?.original || data.image?.medium || null,
  };
};

// Map descriptive words in a Wikipedia lead sentence to display genres
const WIKI_GENRES = [
  [/science[ -]fiction|sci[ -]fi/i, "Sci-Fi"],
  [/mystery/i, "Mystery"],
  [/thriller/i, "Thriller"],
  [/romantic comedy|rom[ -]com/i, "Romance"],
  [/comedy/i, "Comedy"],
  [/romance|romantic/i, "Romance"],
  [/drama/i, "Drama"],
  [/horror/i, "Horror"],
  [/action/i, "Action"],
  [/adventure/i, "Adventure"],
  [/fantasy/i, "Fantasy"],
  [/crime|heist/i, "Crime"],
  [/western/i, "Western"],
  [/animated|animation/i, "Animation"],
  [/documentary/i, "Documentary"],
  [/biographical|biopic/i, "Biography"],
  [/\bwar\b/i, "War"],
  [/musical/i, "Musical"],
  [/superhero/i, "Superhero"],
  [/disaster/i, "Disaster"],
  [/psychological/i, "Psychological"],
];

const fromTmdb = (details) => ({
  matchedTitle: details.title,
  tmdbId: details.id,
  genres: (details.genres || []).map((g) => g.name),
  synopsis: details.overview || "",
  rating: details.vote_average ? Math.round(details.vote_average * 10) / 10 : null,
  certificate: null,
  year: details.release_date ? parseInt(details.release_date.slice(0, 4), 10) : null,
  posterUrl: details.poster_path ? `https://image.tmdb.org/t/p/w500${details.poster_path}` : null,
});

// TMDB (used automatically when a free API key is set in config.json)
const fetchMovieMetaTmdb = async (title, year) => {
  const q = `https://api.themoviedb.org/3/search/movie?api_key=${config.TMDB_KEY}` +
    `&query=${encodeURIComponent(title)}${year ? `&year=${year}` : ""}`;
  const data = await fetchJson(q);
  const best = (data.results || [])[0];
  if (!best || similarity(best.title, title) < 0.45) return null;

  return fromTmdb(await fetchJson(`https://api.themoviedb.org/3/movie/${best.id}?api_key=${config.TMDB_KEY}`));
};

// Wikipedia (keyless fallback): lead paragraph gives synopsis, year, poster,
// and enough of a description to extract genres.
const fetchMovieMeta = async (title, year) => {
  if (config.TMDB_KEY) {
    try {
      const viaTmdb = await fetchMovieMetaTmdb(title, year);
      if (viaTmdb) return viaTmdb;
    } catch {}
  }

  const search = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5` +
      `&srsearch=${encodeURIComponent(`${title} ${year || ""} film`.trim())}`
  );
  const hits = search.query?.search || [];
  if (hits.length === 0) return null;

  // Prefer "(film)" pages and close title matches
  const best = hits
    .map((h) => {
      const clean = h.title.replace(/\s*\([^)]*film\)$/i, "");
      let score = similarity(clean, title);
      if (/\([^)]*film\)$/i.test(h.title)) score += 0.25;
      return { h, score };
    })
    .sort((a, b) => b.score - a.score)[0];
  if (!best || best.score < 0.5) return null;

  const page = await fetchJson(
    `https://en.wikipedia.org/api/rest_v1/page/summary/${encodeURIComponent(
      best.h.title.replace(/ /g, "_")
    )}`
  );
  const extract = page.extract || "";
  if (!/film|movie/i.test(extract.slice(0, 300))) return null;

  // "...is a 2019 American mystery film directed by..."
  const lead = extract.slice(0, 300);
  const yearMatch = lead.match(/\b(19|20)\d{2}\b/);
  const genres = [];
  const genreZone = (lead.match(/is an? (.*?)(film|movie)/i) || [])[1] || "";
  for (const [re, g] of WIKI_GENRES) {
    if (re.test(genreZone) && !genres.includes(g)) genres.push(g);
  }

  return {
    matchedTitle: page.title,
    genres,
    synopsis: extract,
    rating: null,
    certificate: null,
    year: yearMatch ? parseInt(yearMatch[0], 10) : null,
    posterUrl: page.originalimage?.source || page.thumbnail?.source || null,
  };
};

// A title that is someone's own video (admin "Add your own file", media/
// uploads.js, with "look it up online" off): never matched by name — a
// home video called "Summer" must not get a film's poster and synopsis.
const markCustom = (type, title) => {
  const t = String(title || "").trim();
  if (!t) return;
  store.data[keyFor(type === "show" ? "show" : "movie", t)] = { failed: true, custom: true, fetchedAt: Date.now() };
  store.save();
};

const isCustom = (type, title) => !!(store.data[keyFor(type, title)] || {}).custom;

// Keeps what was found; the poster's address stays when it could not be fetched, for the daily retry.
const keep = async (key, meta) => {
  meta.poster = await cachePoster(meta.posterUrl);
  if (meta.poster) delete meta.posterUrl;
  else meta.posterFailedAt = Date.now();
  store.data[key] = { ...meta, fetchedAt: Date.now() };
};
/** This film (TMDB's details) is what the title on disk is (media/whichfilm.js). */
const adopt = async (title, details) => {
  await keep(keyFor("movie", title), fromTmdb(details));
  store.save();
  events.emit("updated", 1);
};

const get = (type, title) => {
  const entry = store.data[keyFor(type, title)];
  if (!entry || entry.failed) return null;
  // a synopsis kept before entities were decoded (above) is put right as it
  // is read, once: the next save keeps it plain
  if (typeof entry.synopsis === "string" && entry.synopsis.indexOf("&") >= 0) entry.synopsis = plainText(entry.synopsis);
  return entry;
};

let running = false;
let pending = null; // items from a scan that landed mid-pass — enriched right after

const afterPass = () => {
  const next = pending;
  pending = null;
  if (next) setImmediate(() => enrich(next));
};

// Fetch metadata for every item that doesn't have it yet, one at a time.
const enrich = async (items) => {
  if (!config.ONLINE_METADATA) return;
  if (running) { pending = items; return; }
  running = true;
  let fetched = 0;
  // Poster retries are bounded per pass: enrich() runs on every scan, so a
  // large backlog of dead posters must never hold `running` (and new-title
  // metadata) hostage for the whole pass.
  let posterRetries = 0;

  for (const item of items) {
    const key = keyFor(item.type, item.title);
    const existing = store.data[key];
    if (existing) {
      if (existing.custom) continue; // someone's own video (media/uploads.js): never looked up
      if (!existing.failed) {
        // Metadata is fine but the poster download failed at the time —
        // retry it daily instead of leaving the tile grey forever (the URL
        // is kept for exactly this).
        if (
          !existing.poster &&
          existing.posterUrl &&
          posterRetries++ < 10 &&
          Date.now() - (existing.posterFailedAt || 0) > RETRY_POSTER_MS
        ) {
          const poster = await cachePoster(existing.posterUrl);
          if (poster) {
            existing.poster = poster;
            delete existing.posterFailedAt;
            fetched++;
          } else {
            existing.posterFailedAt = Date.now();
          }
          store.save();
          await sleep(900);
        }
        continue;
      }
      if (Date.now() - existing.fetchedAt < RETRY_FAILED_MS) continue;
    }

    try {
      const meta =
        item.type === "show"
          ? await fetchShowMeta(item.title)
          : await fetchMovieMeta(item.title, item.year);

      if (meta) {
        await keep(key, meta);
        fetched++;
      } else {
        store.data[key] = { failed: true, fetchedAt: Date.now() };
      }
    } catch (err) {
      console.warn(`Metadata fetch failed for "${item.title}": ${err.message}`);
      store.data[key] = { failed: true, fetchedAt: Date.now() };
    }
    store.save();
    await sleep(900); // be polite to the APIs
  }

  running = false;
  if (fetched > 0) events.emit("updated", fetched);
  afterPass();
};

// The daily round (lib/daily.js): what enrich() fetched once is looked at
// again — a show still on the air daily (new season art, a rating that is
// still settling, a synopsis rewritten for the new season), anything else
// monthly. A refresh only ever improves an entry: an answer that no longer
// matches the same title, or a failed request, leaves the entry as it was;
// new art replaces the old only once it has actually downloaded.
const AIRING = /running|in development|to be determined/i;
const REFRESH_AIRING_MS = 20 * 3600 * 1000;
const REFRESH_SETTLED_MS = 30 * 24 * 3600 * 1000;
const REFRESH_PER_DAY = 400;
const FIELDS = ["genres", "synopsis", "rating", "year", "status"];

const refreshDue = (item, entry, now = Date.now()) => {
  if (!entry || entry.failed) return false; // enrich() owns the retries of failures
  const last = entry.checkedAt || entry.fetchedAt || 0;
  const airing = item.type === "show" && (entry.status == null || AIRING.test(entry.status));
  return now - last >= (airing ? REFRESH_AIRING_MS : REFRESH_SETTLED_MS);
};

const refresh = async (items) => {
  if (!config.ONLINE_METADATA) return "off (onlineMetadata: false)";
  // enrich() may be mid-pass after a scan; take turns, never both at once
  for (let waited = 0; running && waited < 20 * 60 * 1000; waited += 5000) await sleep(5000);
  if (running) throw new Error("metadata fetch still busy");
  running = true;
  let asked = 0, changed = 0;
  try {
    const now = Date.now();
    const due = items
      .map((item) => ({ item, key: keyFor(item.type, item.title) }))
      .filter(({ item, key }) => refreshDue(item, store.data[key], now))
      .sort((a, b) => (store.data[a.key].checkedAt || store.data[a.key].fetchedAt || 0) - (store.data[b.key].checkedAt || store.data[b.key].fetchedAt || 0))
      .slice(0, REFRESH_PER_DAY);
    for (const { item, key } of due) {
      const old = store.data[key];
      asked++;
      let meta = null;
      try {
        meta = item.type === "show" ? await fetchShowMeta(item.title)
          : old.tmdbId && config.TMDB_KEY ? fromTmdb(await require("./recs/tmdb").get(`movie/${old.tmdbId}`))
            : await fetchMovieMeta(item.title, item.year);
      } catch {}
      const cur = store.data[key];
      cur.checkedAt = Date.now();
      if (meta && (!old.matchedTitle || normalize(meta.matchedTitle || "") === normalize(old.matchedTitle))) {
        let diff = false;
        for (const f of FIELDS) {
          const v = meta[f];
          if (v == null || (Array.isArray(v) && !v.length) || v === "") continue; // never trade a value for nothing
          if (JSON.stringify(cur[f]) !== JSON.stringify(v)) { cur[f] = v; diff = true; }
        }
        if (meta.posterUrl) {
          const name = crypto.createHash("md5").update(meta.posterUrl).digest("hex") + ".jpg";
          if (name !== cur.poster) {
            const poster = await cachePoster(meta.posterUrl);
            if (poster) {
              cur.poster = poster;
              delete cur.posterUrl;
              delete cur.posterFailedAt;
              diff = true;
            }
          }
        }
        if (diff) { cur.fetchedAt = Date.now(); changed++; }
      }
      store.save();
      await sleep(900); // same pace as enrich()
    }
  } finally {
    running = false;
    afterPass();
  }
  if (changed > 0) events.emit("updated", changed);
  return { asked, changed };
};

const posterFile = (name) => {
  const file = path.join(POSTER_DIR, path.basename(name));
  return fs.existsSync(file) ? file : null;
};

module.exports = { rev: () => store.rev, get, markCustom, isCustom, adopt, enrich, refresh, posterFile, cachePoster, events, _internals: { refreshDue, stripHtml, store } };
