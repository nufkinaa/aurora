// X-Ray: who is in this, who made it, and what people thought of it, for a title and
// for ONE EPISODE of a series (the title page, the player's "Who is this?"). A
// series whose regular cast is nearly empty is flagged `anthology`, so the page
// leads with the episode's guest cast.
// Sources, all asked by IMDb id, each optional:
//   Cinemeta   top-billed names, director, writers, awards, country, IMDb rating
//   TVMaze     series: regular cast with characters and photos, network,
//              status, rating; episodes: guest cast, guest crew, rating
//   TMDB       films (with a key): full cast with characters and photos, crew
//   Wikidata   films (without a key): cast with characters and photos
// Kept on disk: a title for two weeks, an aired episode for a month, an empty answer for a day.
const path = require("path");
const config = require("../config");
const { RowStore } = require("../lib/rowstore");

const UA = { "User-Agent": "Aurora/1.6 (personal media server; X-Ray)" };
const TITLE_TTL = 14 * 24 * 3600 * 1000;
const EPISODE_TTL = 30 * 24 * 3600 * 1000;
const EMPTY_TTL = 24 * 3600 * 1000;
const V = 1;
const MAX_ENTRIES = 3000; // (rows on disk, a few of them in memory: lib/rowstore.js)

// `cast`: who plays whom among the first-billed — in memory for every title,
// the search index reads it.
const store = new RowStore("xray", {
  dir: config.CACHE_DIR,
  max: MAX_ENTRIES,
  keepBytes: 2 * 1048576,
  note: (hit) => (hit.data && Array.isArray(hit.data.cast) ? { cast: hit.data.cast.slice(0, 10).filter((p) => p && p.name).map((p) => (p.role ? { name: p.name, role: p.role } : { name: p.name })) } : null),
  legacy: { file: path.join(config.CACHE_DIR, "xray.json"), rows: (all) => all },
});

// (lib/upstream.js: the panel waits 2.5 s per provider at most; a slower
// answer is kept for the next open, a 404 is remembered)
const getJson = async (url, headers = {}) => {
  try {
    return await require("../lib/upstream").json(url, { headers: { ...UA, ...headers }, timeoutMs: 7000, deadlineMs: 2500, ttlMs: 10 * 60 * 1000 });
  } catch (e) {
    if (!(e && e.status === 404)) failures++; // a provider that did not answer, not one that said "nobody"
    throw new Error(`${(e && e.status) || "error"}`);
  }
};
// Providers that failed (not "not found") while answers were being built: an answer
// made then is kept for PARTIAL_TTL only. One shared count: two builds at once can
// only make each other's answer kept for less long.
let failures = 0;
const PARTIAL_TTL = 10 * 60 * 1000;
const quiet = (p) => p.catch(() => null);
// (the entities in TVMaze's HTML decoded too: see online.js)
const { stripHtml } = require("../lib/htmltext");
const scores = require("./scores");
const list = (v) => (Array.isArray(v) ? v : v ? String(v).split(/,\s*/) : []).map((s) => String(s).trim()).filter(Boolean);

// ---------- people ----------
// A name in any letters (Hebrew, Korean), its accents aside: Penélope is Penelope. (Only a
// Latin letter's marks are accents: the vowels of Hindi and Thai are marks too, राम is not रमा.)
const norm = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]+/g, "").toLowerCase().replace(/[^\p{L}\p{M}\p{N}]+/gu, " ").trim();
// { name, role, photo } — one entry per person (a second character is folded
// into the first: "Jesse Plemons — Robert Daly / Captain Daly").
const mergePeople = (people, max = 40) => {
  const byName = new Map();
  for (const p of people) {
    if (!p || !p.name || /^Q\d+$/.test(p.name)) continue; // a Wikidata id with no English label
    const k = norm(p.name);
    const hit = byName.get(k);
    // `id` ("tmdb:525"): who this is to /api/person (media/person.js) — only
    // TMDB hands one out; everyone else is found by name there.
    if (!hit) byName.set(k, { name: p.name, role: p.role || null, photo: p.photo || null, ...(p.id ? { id: p.id } : {}) });
    else {
      if (!hit.photo && p.photo) hit.photo = p.photo;
      if (!hit.id && p.id) hit.id = p.id;
      if (p.role && hit.role && !norm(hit.role).includes(norm(p.role))) hit.role = `${hit.role} / ${p.role}`;
      else if (p.role && !hit.role) hit.role = p.role;
    }
  }
  return [...byName.values()].slice(0, max);
};

// Put the top-billed names (Cinemeta's order is the billing order) first;
// everyone else keeps the order their source gave.
const billedFirst = (people, billed) => {
  const rank = new Map(billed.map((n, i) => [norm(n), i]));
  return people
    .map((p, i) => ({ p, i, r: rank.has(norm(p.name)) ? rank.get(norm(p.name)) : 1000 + i }))
    .sort((a, b) => a.r - b.r)
    .map((x) => x.p);
};

// ---------- sources ----------
const cinemeta = async (type, imdbId) => {
  const raw = await getJson(`https://v3-cinemeta.strem.io/meta/${type}/${imdbId}.json`);
  const m = raw.meta || {};
  return {
    title: m.name || "",
    billed: list(m.cast),
    directors: list(m.director),
    writers: list(m.writer),
    awards: m.awards && !/^n\/?a$/i.test(m.awards) ? m.awards : null,
    country: m.country || null,
    runtime: m.runtime || null,
    released: m.released || null,
    imdbRating: m.imdbRating ? parseFloat(m.imdbRating) : null,
    status: m.status || null,
    tmdbId: m.moviedb_id || null,
    videos: (m.videos || []).filter((v) => v.season >= 1).map((v) => ({
      season: v.season, episode: v.episode || v.number, title: v.name || null,
      // (the fallback overview only — TVMaze's own is used when it answers — so a short one is enough to keep)
      overview: String(v.overview || v.description || "").slice(0, 320), still: v.thumbnail || null, aired: v.released || v.firstAired || null,
    })),
  };
};

const tvmazeShow = async (imdbId, want) => {
  const s = await getJson(`https://api.tvmaze.com/lookup/shows?imdb=${imdbId}`);
  if (!s || !s.id) return null;
  // the episode somebody waits for, beside the show's own cast: buildEpisode finds it asked for
  if (want) quiet(tvmazeEpisode(s.id, want.season, want.episode));
  const cast = await quiet(getJson(`https://api.tvmaze.com/shows/${s.id}/cast`));
  return {
    id: s.id,
    rating: s.rating && s.rating.average ? s.rating.average : null,
    network: (s.network && s.network.name) || (s.webChannel && s.webChannel.name) || null,
    status: s.status || null,
    premiered: s.premiered || null,
    ended: s.ended || null,
    // (null: it did not say, which is not an empty cast)
    cast: cast && cast.map((c) => ({
      name: c.person && c.person.name,
      role: c.character && c.character.name,
      photo: (c.person && c.person.image && c.person.image.medium) || (c.character && c.character.image && c.character.image.medium) || null,
    })),
  };
};

const tvmazeEpisode = async (showId, season, episode) => {
  const e = await getJson(`https://api.tvmaze.com/shows/${showId}/episodebynumber?season=${season}&number=${episode}`);
  if (!e || !e.id) return null;
  const full = (await quiet(getJson(`https://api.tvmaze.com/episodes/${e.id}?embed[]=guestcast&embed[]=guestcrew`))) || e;
  const emb = full._embedded || {};
  return {
    title: e.name || null,
    overview: stripHtml(e.summary),
    still: (e.image && (e.image.original || e.image.medium)) || null,
    aired: e.airdate || null,
    runtime: e.runtime || null,
    rating: e.rating && e.rating.average ? e.rating.average : null,
    guests: (emb.guestcast || []).map((c) => ({
      name: c.person && c.person.name,
      role: c.character && c.character.name,
      photo: (c.person && c.person.image && c.person.image.medium) || null,
    })),
    crew: (emb.guestcrew || []).map((c) => ({ name: c.person && c.person.name, job: c.guestCrewType || null })).filter((c) => c.name),
  };
};

const tmdbMovie = async (imdbId, words) => {
  if (!config.TMDB_KEY) return null;
  const ask = (ids) => require("./tmdbtitle").full("movie", ids, { headers: UA, timeoutMs: 7000, deadlineMs: 2500 })
    .catch((e) => { if (e && e.status === 404) return null; failures++; throw e; });
  // (TMDB does not know every film by its IMDb id; Cinemeta may have the other one)
  const m = (await ask({ imdbId })) || ((await words).tmdbId ? await ask({ tmdbId: (await words).tmdbId }) : null);
  if (!m) return null;
  const credits = m.credits || {};
  return {
    rating: m.vote_average ? Math.round(m.vote_average * 10) / 10 : null,
    votes: m.vote_count || null,
    studio: (m.production_companies || []).slice(0, 2).map((c) => c.name).join(", ") || null,
    budget: m.budget || null,
    revenue: m.revenue || null,
    cast: (credits.cast || []).slice(0, 40).map((c) => ({
      name: c.name, role: c.character || null, photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null,
      ...(c.id ? { id: `tmdb:${c.id}` } : {}),
    })),
    crew: (credits.crew || [])
      .filter((c) => ["Director", "Screenplay", "Writer", "Story", "Original Music Composer", "Director of Photography", "Editor"].includes(c.job))
      .map((c) => ({ name: c.name, job: c.job, photo: c.profile_path ? `https://image.tmdb.org/t/p/w185${c.profile_path}` : null, ...(c.id ? { id: `tmdb:${c.id}` } : {}) })),
  };
};

// Films with no TMDB key: Wikidata has the cast, the characters and most portraits.
// Its order is arbitrary; billedFirst() fixes the top of the list from Cinemeta.
const wikidataCast = async (imdbId) => {
  const q = `SELECT ?actorLabel ?img ?charLabel WHERE { ?film wdt:P345 "${imdbId}". ?film p:P161 ?st. ?st ps:P161 ?actor. OPTIONAL{?st pq:P453 ?char} OPTIONAL{?actor wdt:P18 ?img} SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul,en-gb,en-us". } } LIMIT 80`;
  const r = await getJson(`https://query.wikidata.org/sparql?query=${encodeURIComponent(q)}`, { Accept: "application/sparql-results+json" });
  return ((r.results && r.results.bindings) || []).map((b) => {
    const img = b.img && b.img.value;
    const file = img && decodeURIComponent(img.split("Special:FilePath/")[1] || "");
    const role = b.charLabel && b.charLabel.value;
    return {
      name: b.actorLabel && b.actorLabel.value,
      role: role && !/^Q\d+$/.test(role) ? role : null,
      // a 240px thumbnail through Commons' own redirect (the image proxy
      // follows it; both hosts are on its allow-list)
      photo: file ? `https://commons.wikimedia.org/wiki/Special:FilePath/${encodeURIComponent(file)}?width=240` : null,
    };
  });
};

// ---------- the household's own verdict ----------
const household = (keys) => {
  try {
    const profiles = require("../profiles");
    const stars = [];
    for (const p of profiles.list()) {
      const r = profiles.getRatings(p.id) || {};
      const v = keys.map((k) => r[k]).find((x) => x > 0);
      if (v) stars.push(v);
    }
    if (!stars.length) return null;
    return { stars: Math.round((stars.reduce((a, b) => a + b, 0) / stars.length) * 10) / 10, count: stars.length };
  } catch {
    return null;
  }
};

// ---------- assembly ----------
// An anthology is a series with (almost) no regular cast: every episode brings its own.
const isAnthology = (regulars) => regulars.length < 3;

const crewLine = (crew, jobs) => [...new Set(crew.filter((c) => jobs.some((j) => new RegExp(j, "i").test(c.job || ""))).map((c) => c.name))];

const buildTitle = async (type, imdbId, want = null) => {
  const isShow = type === "series";
  const words = quiet(cinemeta(type, imdbId)).then((c) => c || { billed: [], directors: [], writers: [], videos: [] });
  const [cm, tv, tm, wd] = await Promise.all([
    words,
    isShow ? quiet(tvmazeShow(imdbId, want)) : null,
    !isShow ? quiet(tmdbMovie(imdbId, words)) : null,
    !isShow && !config.TMDB_KEY ? quiet(wikidataCast(imdbId)) : null,
  ]);
  const sourced = isShow ? (tv && tv.cast) || [] : (tm && tm.cast) || wd || [];
  // Only a series TVMaze actually answered for can be called an anthology —
  // a failed lookup is not an empty cast.
  const anthology = isShow && !!tv && !!tv.cast && isAnthology(tv.cast);
  // An anthology has no cast of its own: the names Cinemeta bills are just
  // some episode's actors, and belong to that episode's list, not the show's.
  const cast = anthology ? [] : mergePeople(billedFirst([...sourced, ...cm.billed.map((name) => ({ name }))], cm.billed));
  const crew = [];
  const add = (job, names, photo = null, id = null) => { for (const name of names) if (!crew.some((c) => c.name === name && c.job === job)) crew.push({ name, job, ...(photo ? { photo } : {}), ...(id ? { id } : {}) }); };
  add(isShow ? "Created / directed by" : "Director", cm.directors);
  add("Writer", cm.writers);
  if (tm) for (const c of tm.crew) if (!["Director", "Writer", "Screenplay", "Story"].includes(c.job) || !crew.some((x) => x.name === c.name)) add(c.job, [c.name], c.photo, c.id);
  // (Cinemeta's director and writer are names only: lend them TMDB's id and face)
  if (tm) for (const c of crew) { const hit = !c.id && tm.crew.find((x) => x.name === c.name); if (hit) { c.id = hit.id; if (!c.photo && hit.photo) c.photo = hit.photo; } }

  const ratings = [];
  if (cm.imdbRating) ratings.push({ source: "IMDb", value: cm.imdbRating, scale: 10 });
  if (tv && tv.rating) ratings.push({ source: "TVMaze", value: tv.rating, scale: 10 });
  if (tm && tm.rating) ratings.push({ source: "TMDB", value: tm.rating, scale: 10, votes: tm.votes });

  const facts = [];
  const fact = (label, value) => { if (value) facts.push({ label, value: String(value) }); };
  fact("Awards", cm.awards);
  fact(isShow ? "On" : "Studio", isShow ? tv && tv.network : tm && tm.studio);
  fact("Released", (cm.released || (tv && tv.premiered) || "").slice(0, 10));
  fact("Status", isShow ? (tv && tv.status) || cm.status : null);
  fact("Runtime", cm.runtime);
  fact("Country", cm.country);
  if (tm && tm.budget > 0) fact("Budget", `$${Math.round(tm.budget / 1e6)} million`);
  if (tm && tm.revenue > 0) fact("Box office", `$${Math.round(tm.revenue / 1e6)} million`);

  return {
    title: cm.title,
    cast,
    crew,
    ratings,
    facts,
    anthology,
    billed: cm.billed,
    tvmazeId: tv ? tv.id : null,
    episodes: cm.videos.map((v) => ({ season: v.season, episode: v.episode, title: v.title })),
    _videos: cm.videos,
    sources: [cm.title ? "cinemeta" : null, tv ? "tvmaze" : null, tm ? "tmdb" : null, wd && wd.length ? "wikidata" : null].filter(Boolean),
  };
};

const buildEpisode = async (title, season, episode) => {
  const base = (title._videos || []).find((v) => v.season === season && v.episode === episode) || {};
  const tv = title.tvmazeId ? await quiet(tvmazeEpisode(title.tvmazeId, season, episode)) : null;
  // the series' top-billed names lead when they are in this episode
  const guests = mergePeople(billedFirst((tv && tv.guests) || [], title.billed || []));
  const crew = (tv && tv.crew) || [];
  return {
    season,
    episode,
    title: (tv && tv.title) || base.title || `Episode ${episode}`,
    overview: (tv && tv.overview) || base.overview || "",
    still: base.still || (tv && tv.still) || null,
    aired: (tv && tv.aired) || (base.aired || "").slice(0, 10) || null,
    runtime: tv && tv.runtime ? `${tv.runtime} min` : null,
    rating: tv && tv.rating ? { source: "TVMaze", value: tv.rating, scale: 10 } : null,
    guests,
    directors: crewLine(crew, ["^director$"]),
    writers: crewLine(crew, ["writer", "teleplay", "story"]),
  };
};

const fresh = (hit, ttl) => hit && hit.v === V && Date.now() - hit.at < (hit.partial ? Math.min(ttl, PARTIAL_TTL) : ttl);
const remember = (key, data, empty, partial) => {
  store.set(key, { at: Date.now(), v: V, empty: !!empty, data, ...(partial ? { partial: true } : {}) });
};

const whole = (hit) => !!hit && hit.v === V && !hit.partial && !hit.empty;

const inflight = new Map();
const once = (key, fn) => {
  if (inflight.has(key)) return inflight.get(key);
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p);
  return p;
};

// One episode looked up and kept: a month. One that has not aired, or only in the last days, a
// day: its guests are not listed yet. One made while a source did not answer (now, or when the
// title was looked up: without its TVMaze number nobody was asked for the guests) ten minutes.
const NEW_MS = 3 * 24 * 3600 * 1000;
const lookUp = (key, titleHit, season, episode) => once(key, async () => {
  const f0 = failures;
  const data = await buildEpisode(titleHit.data, season, episode);
  const partial = failures !== f0 || !!titleHit.partial;
  const had = store.get(key);
  if (whole(had) && partial) return store.set(key, { ...had, at: Date.now() - EPISODE_TTL + EMPTY_TTL });
  remember(key, data, (!data.guests.length && !data.overview) || Date.now() - Date.parse(data.aired) < NEW_MS, partial);
});

// The whole answer for the page. `season`/`episode` optional (series only).
const get = async ({ type, imdbId, season = null, episode = null, rateKeys = [] }) => {
  type = type === "series" || type === "show" ? "series" : "movie";
  if (!/^tt\d{5,10}$/.test(String(imdbId || ""))) return { error: "no IMDb id for this title" };
  season = parseInt(season, 10);
  episode = parseInt(episode, 10);
  const want = type === "series" && season >= 1 && episode >= 1 ? { season, episode } : null;
  const tKey = `t|${type}|${imdbId}`;
  let hit = store.get(tKey);
  if (!fresh(hit, hit && hit.empty ? EMPTY_TTL : TITLE_TTL)) {
    const make = () => once(tKey, async () => {
      const f0 = failures;
      const data = await buildTitle(type, imdbId, want);
      const empty = !data.cast.length && !data.ratings.length;
      // (a renewal that came back with less than there was leaves it, for another day)
      if (whole(hit) && (empty || failures !== f0)) store.set(tKey, { ...hit, at: Date.now() - TITLE_TTL + EMPTY_TTL });
      else remember(tKey, data, empty, failures !== f0);
    });
    // two weeks old: sent as it is, and renewed behind the answer
    if (whole(hit)) make().catch(() => {});
    else { await make(); hit = store.get(tKey); }
  }
  const title = hit.data;
  let ep = null;
  if (want) {
    const eKey = `e|${imdbId}|${season}|${episode}`;
    let eHit = store.get(eKey);
    if (!fresh(eHit, eHit && eHit.empty ? EMPTY_TTL : EPISODE_TTL)) {
      const made = lookUp(eKey, hit, season, episode);
      if (whole(eHit)) made.catch(() => {}); // (a month old: sent as it is, like the title)
      else { await made; eHit = store.get(eKey); }
    }
    ep = eHit.data;
    // Someone stepping through a season asks for the next one next: have it
    // ready (one quiet lookup, kept for a month), so the step is instant.
    const next = (title._videos || []).find((v) => (v.season === season && v.episode === episode + 1) || (v.season === season + 1 && v.episode === 1));
    if (next) {
      const nKey = `e|${imdbId}|${next.season}|${next.episode}`;
      if (!store.has(nKey)) lookUp(nKey, hit, next.season, next.episode).catch(() => {});
    }
  }
  const home = household([imdbId, ...rateKeys]);
  const { _videos, tvmazeId, billed, ...pub } = title;
  // (kept for two weeks: IMDb's is the one on the title's page now)
  const ratings = title.ratings.map((r) => (r.source === "IMDb" ? { ...r, value: scores.known(type, imdbId) || r.value } : r));
  return { ...pub, ratings, imdbId, type, episode: ep, household: home };
};

// The first-billed of every title looked up so far: [{ imdbId, cast: [{ name, role? }] }].
// Sync, from memory — the search index reads actor and character names from it.
const titleCasts = () => {
  const out = [];
  for (const key of store.keys()) {
    const m = /^t\|(?:movie|series)\|(tt\d+)$/.exec(key);
    const about = m && store.note(key);
    if (about && about.cast.length) out.push({ imdbId: m[1], cast: about.cast });
  }
  return out;
};

// Directors and studios of a title, from what is already on disk (sync), for the
// Clipwave API's credits line (routes/clipwave.js). null when the title has never
// been looked up.
const cachedCredits = (type, imdbId) => {
  const t = type === "series" || type === "show" ? "series" : "movie";
  const hit = store.get(`t|${t}|${imdbId}`);
  if (!hit || !hit.data) return null;
  const crew = Array.isArray(hit.data.crew) ? hit.data.crew : [];
  const facts = Array.isArray(hit.data.facts) ? hit.data.facts : [];
  const directors = [...new Set(crew.filter((c) => c && /^(Director|Created \/ directed by)$/.test(c.job || "")).map((c) => c.name))];
  const studioFact = facts.find((f) => f && (f.label === "Studio" || f.label === "On"));
  const studios = studioFact ? String(studioFact.value).split(/,\s*/).filter(Boolean) : [];
  return { directors, studios };
};

module.exports = { get, titleCasts, cachedCredits, _internals: { stripHtml, mergePeople, billedFirst, isAnthology, crewLine } };
