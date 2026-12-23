// Online metadata: genres, synopsis, ratings, and poster/backdrop art. Shows come
// from TVMaze; films from TMDB when a key is configured, else from Wikipedia.
// Results and poster images are cached on disk, so everything keeps working offline
// afterwards.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { EventEmitter } = require("events");
const config = require("../config");
const { JsonStore } = require("../lib/jsonstore");
const { wordsOf, plainLetters } = require("../lib/util");
const normalize = (s) => wordsOf(plainLetters(s));
const { canonGenres } = require("./recs/taxonomy");

const events = new EventEmitter();
const store = new JsonStore(path.join(config.DATA_DIR, "online-metadata.json"), {});
const POSTER_DIR = path.join(config.CACHE_DIR, "posters");

const RETRY_FAILED_MS = 7 * 24 * 3600 * 1000; // nobody knows the title
const RETRY_DOWN_MS = 3600 * 1000; // whoever would know could not be asked (offline, down, busy)
const DOWN_AFTER = 5; // so many in a row: the rest of the list waits for the next pass
const RETRY_POSTER_MS = 24 * 3600 * 1000; // failed poster downloads retry daily

const keyFor = (type, title) => `${type}|${title.toLowerCase().trim()}`;
// Two titles of one name ("Dune", 1984 and 2021): the one whose folder says its year has words of
// its own under it (adopt, enrich), and is looked up there first.
const ownKey = (type, title, year) => `${keyFor(type, title)}|${year}`;
const keyOf = (type, title, year) => {
  const own = year && store.data[ownKey(type, title, year)];
  return own && !own.failed ? ownKey(type, title, year) : keyFor(type, title);
};
const keyOfItem = (item) => keyOf(item.type, item.title, item.yearGuessed ? null : item.year);
// Is what the name alone gave another year's title? TVMaze answers with the newest show of a name:
// "Frasier (1993)" had the words and poster of 2023's. (Films: librarywarm.js, with a TMDB key.)
const isOther = ({ type, title, year, yearGuessed }) => {
  const got = store.data[keyFor(type, title)];
  return !!year && !yearGuessed && !!got && !got.failed && !!got.year && Math.abs(got.year - year) > 1 &&
    (type === "show" || !config.TMDB_KEY);
};

const { plainText, stripHtml } = require("../lib/htmltext");

// TVMaze's summaries are HTML, and every screen puts the synopsis in as text: the
// tags go, and the entities are decoded.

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
// Be polite to the APIs: TVMaze takes 20 questions in 10 seconds, Wikipedia one after the
// other. TMDB takes 40 a second.
const pause = (type) => sleep(type !== "show" && config.TMDB_KEY ? 250 : 900);
// The whole file is written each time: during a pass of hundreds of titles, twice a minute.
const SAVE = { within: 30 * 1000 };

// The timeout, the host's fair share and its breaker come from lib/upstream.js. This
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

// Download an image once; serve it locally afterwards. A 200 can carry an HTML error
// page or a truncated body, and a bad file would be served forever: the bytes are
// sniffed (magic numbers + minimum size), written atomically, and the cached file is
// checked again whenever this runs for the same URL.
// `why.failed` is set when it could not be had just now, or not be kept (a full disk).
const { MIN_IMAGE_BYTES, magicOk, validImageFile, settle } = require("../lib/imgcheck");
const cachePoster = async (url, why = {}) => {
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
    await settle(tmp, file); // atomic — never a half-written poster
    try { require("../lib/imgcheck").forget(file); } catch {}
    return name;
  } catch (e) {
    if (e.code !== "too-large") why.failed = true;
    return null;
  }
};

// The same name and year? What Wikipedia calls "Dune (2021 film)" is "Dune".
const FILM_TAG = /\s*\([^)]*film\)$/i;
const letters = (s) => plainLetters(String(s || "").replace(FILM_TAG, "")).replace(/[^\p{L}\p{M}\p{N}]+/gu, "");
const isOf = (name, itsYear, title, year) => letters(name) === letters(title) && Math.abs(itsYear - year) <= 1;

/** The show TVMaze gives for the name; with a year only the one of exactly this name and year. */
const fetchShowMeta = async (title, year = null) => {
  const q = encodeURIComponent(title);
  const data = year
    ? (await fetchJson(`https://api.tvmaze.com/search/shows?q=${q}`)).map((x) => x.show)
        .find((s) => isOf(s.name, parseInt(s.premiered, 10), title, year))
    : await fetchJson(`https://api.tvmaze.com/singlesearch/shows?q=${q}`);
  if (!data || similarity(data.name || "", title) < 0.45) return null;
  return {
    matchedTitle: data.name,
    genres: canonGenres(data.genres, { rest: true }),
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
  genres: canonGenres((details.genres || []).map((g) => g.name), { rest: true }),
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

// (an answer like "404" is about the title; anything else is about the provider)
const isAnswer = (err) => /^4(?!03|08|29)\d\d$/.test(err.status || err.message);

const fetchMovieMeta = async (title, year) => {
  let down = null;
  if (config.TMDB_KEY) {
    try {
      const viaTmdb = await fetchMovieMetaTmdb(title, year);
      if (viaTmdb) return viaTmdb;
    } catch (err) {
      if (!isAnswer(err)) down = err;
    }
  }
  const viaWiki = await fetchMovieMetaWiki(title, year);
  if (!viaWiki && down) throw down; // (Wikipedia alone does not say there is no such film)
  return viaWiki;
};

// Wikipedia (keyless fallback): lead paragraph gives synopsis, year, poster,
// and enough of a description to extract genres.
const fetchMovieMetaWiki = async (title, year) => {
  const search = await fetchJson(
    `https://en.wikipedia.org/w/api.php?action=query&list=search&format=json&srlimit=5` +
      `&srsearch=${encodeURIComponent(`${title} ${year || ""} film`.trim())}`
  );
  if (search.error) throw new Error(search.error.code || "no answer"); // (busy, it says so in a 200)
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

// Someone's own video (media/uploads.js, "look it up online" off) is never matched
// by name: a home video called "Summer" must not get a film's poster and synopsis.
const markCustom = (type, title) => {
  const t = String(title || "").trim();
  if (!t) return;
  store.data[keyFor(type === "show" ? "show" : "movie", t)] = { failed: true, custom: true, fetchedAt: Date.now() };
  store.save();
};

const isCustom = (type, title) => !!(store.data[keyFor(type, title)] || {}).custom;

// A title of that name comes in that is to be looked up: the mark goes, unless something of
// that name is in the library still (then it may be the own video).
const notCustom = (type, title) => {
  const kind = type === "show" ? "show" : "movie";
  const key = keyFor(kind, String(title || ""));
  const { index } = require("./scanner");
  if (!isCustom(kind, title) || (kind === "show" ? index.shows : index.movies).some((x) => keyFor(kind, x.title) === key)) return false;
  delete store.data[key];
  store.save();
  return true;
};

// Keeps what was found; the poster's address stays when it could not be fetched, for the daily retry.
const keep = async (key, meta) => {
  meta.poster = await cachePoster(meta.posterUrl);
  if (meta.poster) delete meta.posterUrl;
  else meta.posterFailedAt = Date.now();
  store.data[key] = { ...meta, fetchedAt: Date.now() };
};
/** This film (TMDB's details) is what the title on disk is (media/whichfilm.js); `year`: only of that year. */
const adopt = async (title, details, year = null) => {
  await keep(keyFor("movie", title) + (year ? `|${year}` : ""), fromTmdb(details));
  store.save();
  events.emit("updated", 1);
};

const get = (type, title, year = null) => {
  const entry = store.data[keyOf(type, title, year)];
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

const TELL_EVERY_MS = 30 * 1000;
// Fetch metadata for every item that doesn't have it yet, one film and one show at a time.
const enrich = async (items) => {
  if (!config.ONLINE_METADATA) return;
  if (running) { pending = items; return; }
  running = true;
  // Poster retries are bounded per pass: enrich() runs on every scan, and a backlog of
  // dead posters must not hold up new titles' metadata.
  let posterRetries = 0;
  // Said at once for the first title (somebody may be looking at the film that just came
  // in), then every half minute of a long pass, and at its end.
  let news = 0, toldAt = 0;
  const tell = (end = false) => {
    if (!news || (!end && Date.now() - toldAt < TELL_EVERY_MS)) return;
    events.emit("updated", news);
    news = 0;
    toldAt = Date.now();
  };

  // Films and shows side by side: they come from different places, and a house's shows do not
  // wait for its thousand films.
  const lane = async (type) => {
    let down = 0;
    for (const item of items) {
      if ((item.type === "show") !== (type === "show")) continue;
      const other = isOther(item);
      const key = other ? ownKey(item.type, item.title, item.year) : keyOfItem(item);
      const existing = store.data[key];
      if (existing) {
        if (existing.custom) continue; // someone's own video (media/uploads.js): never looked up
        if (!existing.failed) {
          // The metadata is fine but the poster download failed: retried daily, from the URL
          // kept for this.
          if (
            !existing.poster &&
            existing.posterUrl &&
            Date.now() - (existing.posterFailedAt || 0) > RETRY_POSTER_MS &&
            posterRetries++ < 10
          ) {
            const poster = await cachePoster(existing.posterUrl);
            if (poster) {
              existing.poster = poster;
              delete existing.posterFailedAt;
              news++;
            } else {
              existing.posterFailedAt = Date.now();
            }
            store.save(SAVE);
            tell();
            await pause(type);
          }
          continue;
        }
        if (Date.now() - existing.fetchedAt < RETRY_FAILED_MS) continue;
      }

      try {
        const meta =
          item.type === "show"
            ? await fetchShowMeta(item.title, other ? item.year : null)
            : await fetchMovieMeta(item.title, item.year);

        if (meta && (!other || isOf(meta.matchedTitle, meta.year, item.title, item.year))) {
          await keep(key, meta);
          news++;
        } else {
          store.data[key] = { failed: true, fetchedAt: Date.now() };
        }
        down = 0;
      } catch (err) {
        console.warn(`Metadata fetch failed for "${item.title}": ${err.message}`);
        const answered = isAnswer(err);
        store.data[key] = { failed: true, fetchedAt: Date.now() - (answered ? 0 : RETRY_FAILED_MS - RETRY_DOWN_MS) };
        down = answered ? 0 : down + 1;
      }
      store.save(SAVE);
      tell();
      if (down >= DOWN_AFTER) return;
      await pause(type);
    }
  };
  await Promise.all([lane("movie"), lane("show")]);

  running = false;
  tell(true);
  afterPass();
};

// The daily round (lib/daily.js): what enrich() fetched once is looked at again, a
// show still on the air daily, anything else monthly. A refresh only ever improves
// an entry: an answer that does not match the same title, or a failed request,
// leaves it as it was; new art replaces the old only once it has actually
// downloaded.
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

// Is this answer about the title found before? What Wikipedia calls "Dune (2021 film)" is "Dune" to
// TMDB: the same one when the year agrees too. (Not the other way round: Wikipedia has no rating.)
const sameTitle = (meta, old) => {
  const [now, was] = [meta.matchedTitle || "", old.matchedTitle || ""];
  // (a remake that came out since, under the name of what is on the disk)
  if (meta.year && old.year && Math.abs(meta.year - old.year) > 1 && !(meta.tmdbId && meta.tmdbId === old.tmdbId)) return false;
  if (!was || normalize(now) === normalize(was)) return true;
  return !!meta.tmdbId && normalize(now) === normalize(was.replace(FILM_TAG, "")) &&
    !!meta.year && !!old.year && Math.abs(meta.year - old.year) <= 1;
};

const refresh = async (items) => {
  if (!config.ONLINE_METADATA) return "off (onlineMetadata: false)";
  // enrich() may be mid-pass after a scan; take turns, never both at once
  for (let waited = 0; running && waited < 20 * 60 * 1000; waited += 5000) await sleep(5000);
  if (running) throw new Error("metadata fetch still busy");
  running = true;
  let asked = 0, changed = 0, down = 0;
  try {
    const now = Date.now();
    // (data moved to another machine without its caches, or a cache emptied by hand: the words
    // are here and name a poster that is not)
    const there = new Set(await fs.promises.readdir(POSTER_DIR).catch(() => []));
    const bare = (entry) => !!entry && !entry.failed && !!entry.poster && !there.has(entry.poster);
    const due = items
      .map((item) => ({ item, key: keyOfItem(item) }))
      .filter(({ item, key }) => refreshDue(item, store.data[key], now) || bare(store.data[key]))
      .sort((a, b) => (store.data[a.key].checkedAt || store.data[a.key].fetchedAt || 0) - (store.data[b.key].checkedAt || store.data[b.key].fetchedAt || 0))
      .slice(0, REFRESH_PER_DAY);
    for (const { item, key } of due) {
      const old = store.data[key];
      asked++;
      let meta = null;
      try {
        meta = item.type === "show" ? await fetchShowMeta(old.matchedTitle || item.title, old.year)
          : old.tmdbId && config.TMDB_KEY ? fromTmdb(await require("./recs/tmdb").get(`movie/${old.tmdbId}`))
            : await fetchMovieMeta(item.title, item.year);
        down = 0;
      } catch (err) {
        if (!isAnswer(err)) {
          // not looked at, so not "checked": the round is made again in an hour (lib/daily.js)
          if (++down >= DOWN_AFTER) break;
          await pause(item.type);
          continue;
        }
      }
      const cur = store.data[key];
      cur.checkedAt = Date.now();
      if (meta && sameTitle(meta, old)) {
        if (meta.tmdbId) cur.tmdbId = meta.tmdbId; // (asked for by it from now on)
        let diff = false;
        for (const f of FIELDS) {
          const v = meta[f];
          if (v == null || (Array.isArray(v) && !v.length) || v === "") continue; // never trade a value for nothing
          if (JSON.stringify(cur[f]) !== JSON.stringify(v)) { cur[f] = v; diff = true; }
        }
        if (meta.posterUrl) {
          const name = crypto.createHash("md5").update(meta.posterUrl).digest("hex") + ".jpg";
          if (name !== cur.poster || !there.has(name)) {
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
      store.save(SAVE);
      await pause(item.type);
    }
  } finally {
    running = false;
    afterPass();
  }
  if (changed > 0) events.emit("updated", changed);
  if (down >= DOWN_AFTER || (down && down === asked)) throw new Error("the metadata providers do not answer");
  return { asked, changed };
};

const posterFile = (name) => {
  const file = path.join(POSTER_DIR, path.basename(name));
  return fs.existsSync(file) ? file : null;
};

module.exports = { rev: () => store.rev, get, markCustom, isCustom, notCustom, adopt, enrich, refresh, posterFile, cachePoster, events, _internals: { refreshDue, stripHtml, store } };
