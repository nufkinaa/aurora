// Library API: browse, item details, search, and the composed home screen.
const path = require("path");
const express = require("express");
const config = require("../config");
const scanner = require("../media/scanner");
const profiles = require("../profiles");
const discover = require("../media/discover");
const hero = require("../media/hero");
const availability = require("../media/availability");
const newEpisodes = require("../media/newEpisodes");
const identity = require("../media/identity");
const { JsonStore } = require("../lib/jsonstore");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
// (Three of these ran on EVERY request once a kids profile exists.)
const lazy = require("../lib/lazy");
const authmodeLib = lazy(require, "../lib/authmode");
const authzLib = lazy(require, "../lib/authz");
const sessionsLib = lazy(require, "../lib/sessions");
const blurupLib = lazy(require, "../lib/blurup");
const imdbLib = lazy(require, "../media/imdb");
const recsLib = lazy(require, "../media/recs");
const settingsLib = lazy(require, "../lib/settings");
const tasteLib = lazy(require, "../media/taste");
const householdLib = lazy(require, "../media/household");
const householdRoutes = lazy(require, "./household");

const router = express.Router();

// ---------- kids profiles: the age-rating gate ----------
// FIRST on this router, and this router is mounted ahead of profiles, stream,
// requests (catalogue), torrent and downloads in server.js — so the one gate
// stands in front of every route that lists or serves a title, including the
// ones in files that know nothing about kids profiles. A request that isn't
// made as a kids profile passes straight through, untouched (lib/kids.js has
// the rules and says how a request is recognised as a kids one).
const kids = require("../lib/kids");
const kidsDeps = {
  closed: () => authmodeLib().get() === "closed",
  session: (req) => {
    const sid = authzLib().readCookie(req) || req.headers["x-session"] || null;
    const row = sid ? sessionsLib().get(String(sid)) : null;
    return row ? { profileId: row.profileId, createdAt: row.createdAt } : null;
  },
  // a live token's profile — or, for a token that died with a restart, the
  // kids profile it was issued to (fail closed: see profiles.kidsTokenProfile)
  tokenProfile: (token) => profiles.tokenProfile(token) || profiles.kidsTokenProfile(token),
  kidsOf: profiles.kidsOf,
  sinceOf: profiles.childSince, // (children mode: a "left it" mark from before it frees nothing)
};
// Who is asking, as far as kids mode cares: { profile, maxAge, source } | null.
// A household with no kids profile pays one array scan per request and no more.
// An AirPlay link (lib/airtoken.js) is its asker: the receiver carries no
// credential of its own (they are all taken off the request), so the kids
// rules are the ones the link was made with — or the asker's rules NOW, when
// those are stricter (made a kids profile since, its age lowered).
const airKids = (air) => {
  const nowK = air.profile ? profiles.kidsOf(air.profile) : null;
  const ages = [air.maxAge, nowK && nowK.maxAge].filter((a) => typeof a === "number");
  return ages.length ? { profile: air.profile, maxAge: Math.min(...ages), source: "air" } : null;
};
const kidsFor = (req) =>
  req && req.air ? airKids(req.air)
    : profiles.anyLimited() ? kids.resolveKids(req, kidsDeps) : null;
const kidsCertOf = kids.makeCertOf({
  findById: (id) => scanner.findById(id),
  imdbIdFor: (item) => identity.imdbIdFor(item), // the cached id — never a lookup
  cached: (imdbId) => discover.certificateCached(imdbId),
  // The strictest age across the rating boards (see lib/kids.js makeCertOf).
  // An id judged without one — an entry from before strict ages were kept —
  // is asked about again in the background; the label decides meanwhile.
  strict: (imdbId) => {
    const age = discover.certificateAge(imdbId);
    if (age == null) discover.warmCertificate(null, imdbId);
    return age;
  },
});
// Which library titles a picture path is the cover of ("/img/<id>",
// "/img/meta/<name>"): the kids gate refuses a poster nobody it may see owns.
// One map per scan; a path nothing lists answers null and is left alone.
let artMap = null;
let artMapAt = null;
const itemsByArt = (p) => {
  if (!artMap || artMapAt !== scanner.index.version) {
    const next = new Map();
    for (const item of scanner.allItems()) {
      const cover = typeof item.cover === "string" ? item.cover.split("?")[0] : "";
      if (!cover.startsWith("/img/")) continue;
      if (!next.has(cover)) next.set(cover, []);
      next.get(cover).push(item);
    }
    artMap = next;
    artMapAt = scanner.index.version;
  }
  let key = p;
  try { key = decodeURIComponent(p); } catch {}
  return artMap.get(key) || artMap.get(p) || null;
};
const kidsGate = kids.createGate({
  kidsFor,
  certOf: kidsCertOf,
  itemsByArt,
  nameOf: (id) => { const pr = profiles.list().find((x) => x.id === id); return pr ? pr.name : ""; },
  kidsOf: profiles.kidsOf, // which other profiles are kids ones, and how strict (the hop the lock allows)
  findById: (id) => scanner.findById(id),
  streamItem: (profileId, id) => profiles.getStreamItem(profileId, id),
  certByTitle: (type, title, year) => discover.certificateByTitle(type, title, year),
  // A title hidden for having NO rating gets one asked for in the background
  // (two at a time, once a week per title, only with a TMDB key) — so a kids
  // profile fills up over the next loads instead of staying empty.
  onUnknown: (item) => {
    if (!item || typeof item !== "object") return;
    const show = item.showId ? scanner.findById(item.showId) : null;
    const t = show || item;
    const imdbId = t.imdbId || identity.imdbIdFor(t);
    if (imdbId) discover.warmCertificate(t.type === "show" || t.type === "series" ? "series" : "movie", imdbId);
  },
});
router.use(kidsGate);

// ---------- skip intro ----------
// One intro range per SHOW, marked once by anyone in the household from the
// player (same trust model as watch progress). Every episode of the show then
// offers "Skip intro" inside that range. Keys: "show:<libraryShowId>" for
// library shows, "imdb:<ttId>" for streamed ones.
const intros = require("../lib/introstore"); // shared with the admin manager
const INTRO_KEY = /^(show|imdb):[\w.-]{1,40}$/;

// The automatic answer (media/introdetect.js): chapters or audio fingerprints
// across the season. The player prefers a manual mark when one exists.
// Player start-up marks for library titles: one log line per step, so a
// slow start is diagnosable from the server log ([play] mount → path →
// first-frame, with the milliseconds since mount). Public like the rest
// of playback; bounded and never stored.
// ---------- presence: a page going away says so (realtime.js `bye`) ----------
// navigator.sendBeacon on pagehide: the viewing ends and the socket closes
// now, not whenever a close frame a phone may never send arrives. The body
// names the socket by the id it was given in `welcome` (known only to it).
router.post("/api/presence/bye", (req, res) => {
  let b = req.body;
  if (typeof b === "string") { try { b = JSON.parse(b); } catch { b = null; } }
  const id = b && typeof b.clientId === "string" ? b.clientId.slice(0, 24) : "";
  const found = id ? require("../realtime").bye(id, "left") : false;
  res.status(found ? 204 : 404).end();
});

router.post("/api/play-mark/:id", (req, res) => {
  const b = req.body || {};
  const tidy = (v, n) => String(v == null ? "" : v).replace(/[\x00-\x1f\x7f]/g, "").slice(0, n);
  const name = tidy(b.name, 32);
  const ms = Math.max(0, Math.min(600000, parseInt(b.ms, 10) || 0));
  // (a start-up's steps are one longer field: "open:12,item:40,…,frame:3100")
  const lenOf = (k) => (name === "start-up" && k === "steps" ? 240 : 40);
  const fields = Object.entries(b).filter(([k]) => !["name", "ms"].includes(k)).slice(0, name === "start-up" ? 8 : 6);
  // a start-up comes with the server's own side of that start (lib/starttrace.js:
  // when its first segment went out, how long it waited here) — an iPhone's
  // own player shows the page none of its requests
  let srvSide = null;
  if (name === "start-up") {
    try {
      const st = require("../lib/starttrace");
      srvSide = st.of(require("../realtime").clientIp(req), tidy(req.params.id, 64), { maxAgeMs: 5 * 60 * 1000 });
      if (srvSide) srvSide.text = st.text(srvSide);
    } catch {}
  }
  const extra = fields.map(([k, v]) => `${tidy(k, 16)}=${tidy(v, lenOf(k))}`).join(" ") + (srvSide ? ` srv=${srvSide.text}` : "");
  if (name) console.log(`[play] ${tidy(req.params.id, 12)} +${ms}ms ${name}${extra ? " " + extra : ""}`);
  // the same mark as a number, for the healer's playback statistics (lib/playmarks.js)
  if (name) {
    try {
      const rest = {};
      for (const [k, v] of fields) rest[tidy(k, 16)] = tidy(v, lenOf(k));
      const who = { id: tidy(req.params.id, 12), extra: rest, ip: require("../realtime").clientIp(req), ua: req.get("user-agent") };
      // (a start-up is kept apart from the plays: lib/playmarks.js recordStart)
      if (name === "start-up") require("../lib/playmarks").recordStart({ ...who, srvSide });
      else require("../lib/playmarks").record({ ...who, name, ms });
    } catch {}
  }
  res.json({ ok: true });
});

// The TV player's start-up tuning (lib/tvtuning.js): config.json's
// "tvPlayer", checked. {} unless the admin set something. Plus `tvRender`
// (config.json's "tvRender", for this TV's model — ?model=, Build.MODEL)
// when the admin switched any rendering switch.
router.get("/api/tv/tuning", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(require("../lib/tvtuning").current(req.query.model));
});

// A library file's keyframe times, for the TV (lib/tvkeys.js): it lands a
// resume on one, so ExoPlayer has no frames to decode unseen before the
// picture. {v: 1, keys: null} for anything it cannot read.
router.get("/api/tv/keyframes/:id", async (req, res) => {
  res.setHeader("Cache-Control", "private, max-age=3600");
  try {
    res.json(await require("../lib/tvkeys").forItem(req.params.id));
  } catch {
    res.json({ v: 1, keys: null });
  }
});

// ---------- trailers for the TV (media/trailers.js) ----------
// Which trailer a TV should play: Apple's HLS when the title has one, else the
// YouTube keys for the TV to resolve itself, else none. The site keeps its
// own YouTube embed and does not ask this.
router.get("/api/trailer", async (req, res) => {
  try {
    res.json(await require("../media/trailers").trailerFor({ imdbId: req.query.imdbId, type: req.query.type }));
  } catch (err) {
    res.json({ source: "none", why: "trailer lookup failed" });
  }
});
// A TV saying a trailer failed ({ imdbId, source, stage: resolve|play, why, id? }).
router.post("/api/trailer/report", (req, res) => {
  let who = "";
  try { who = require("../realtime").clientIp(req) || ""; } catch {}
  require("../media/trailers").report(req.body || {}, who);
  res.json({ ok: true });
});

// An episode with no answer measured on its own file is read NOW (bounded,
// lowest priority — introdetect.request): the answer then says `pending`
// and the player asks again a few seconds later, so the button is there
// when the intro starts instead of on the next play.
router.get("/api/intro/auto/:id", (req, res) => {
  const introdetect = require("../media/introdetect");
  const pending = introdetect.request(req.params.id);
  res.setHeader("Cache-Control", "no-store");
  res.json({ ...introdetect.get(req.params.id), ...(pending ? { pending: true } : {}) });
});

// The same question for something that is NOT a library file — a streamed
// episode has nothing to fingerprint, so its Skip intro / Skip recap and its
// credits-timed Up next come from the public databases (skipsegments.js),
// asked by identity. Cached on disk; a cold answer takes a second or two.
// Being played here is what enrols the episode in the daily refresh.
router.get("/api/segments", async (req, res) => {
  const imdbId = String(req.query.imdbId || "");
  if (!/^tt\d{4,12}$/.test(imdbId)) return res.status(400).json({ error: "imdbId required" });
  try {
    const { failed, ...r } = await require("../media/skipsegments").lookup({
      imdbId,
      season: parseInt(req.query.season, 10) || null,
      episode: parseInt(req.query.episode, 10) || null,
      duration: Math.max(0, parseFloat(req.query.duration) || 0),
    }, { played: true });
    // a recap only where one is likely (recaprules.js: a stream has no sound
    // here to check it against)
    const recaprules = require("../media/recaprules");
    const season = parseInt(req.query.season, 10) || null;
    const episode = parseInt(req.query.episode, 10) || null;
    const { agreed, ...out } = r;
    if (out.recap && !recaprules.trustRecap(out.recap, { season, episode, intro: out.intro, agreed: !!(agreed && agreed.recap) })) out.recap = null;
    res.json(out);
  } catch {
    res.json({ intro: null, recap: null, credits: null, preview: null, source: null });
  }
});

router.get("/api/intro/:key", (req, res) => {
  res.json(intros.data[req.params.key] || {});
});

router.post("/api/intro/:key", (req, res) => {
  const key = req.params.key;
  if (!INTRO_KEY.test(key)) return res.status(400).json({ error: "bad key" });
  const start = Number(req.body && req.body.start);
  const end = Number(req.body && req.body.end);
  // Sanity bounds: a real intro starts inside the first act and runs seconds
  // to a few minutes — anything else is a mis-press, refuse it.
  if (
    !isFinite(start) || !isFinite(end) ||
    start < 0 || end <= start || end - start > 600 || start > 3600
  ) {
    return res.status(400).json({ error: "bad range" });
  }
  // Who marked it rides along (the admin page shows it next to the range),
  // so a wrong mark has a name to ask about. Free text from the client, so
  // trimmed and bounded like everything else the household sends.
  const by = String((req.body && req.body.by) || "").trim().slice(0, 40) || null;
  intros.data[key] = { start: Math.floor(start), end: Math.floor(end), by, at: Date.now() };
  intros.save();
  res.json({ ok: true, ...intros.data[key] });
});

router.delete("/api/intro/:key", (req, res) => {
  delete intros.data[req.params.key];
  intros.save();
  res.json({ ok: true });
});

// Drop the episode tree from a LIST entry.
//
// `seasons` is 75% of /api/library and 74% of /api/home — 762 KB of the home
// payload, because a show that lands in three rows was sent with its whole tree
// three times over (651 of 951 item objects in one response were duplicates).
// Nothing that renders a list touches it: every consumer (the detail page's
// mergeSeasons, the player's Up Next) reads seasons off /api/item/:id, which is
// untouched. `episodeCount` is a scalar the scanner already stores separately,
// so "93 episodes" still renders.
const listEntry = (i) => {
  if (!i || !i.seasons) return i;
  const { seasons, ...rest } = i;
  return rest;
};

// Non-secret display config the client needs before a profile is picked.
// authMode tells the client whether to boot into the login screen; google
// says whether a "Sign in with Google" button should exist at all.
// The admin's real name is member data: once accounts are on, pre-session
// callers get the generic fallback instead (spec: "pre-auth, NO endpoint
// leaks member data" — this route was called out by name).
router.get("/api/server-info", (req, res) => {
  const config = require("../config");
  const mode = authmodeLib().get();
  const authed = mode !== "closed" || !!authzLib().sessionFor(req);
  res.json({
    adminName: authed ? config.ADMIN_NAME : "the admin",
    authMode: mode,
    // googleWeb: the normal popup flow (GOOGLE_WEB_CLIENT_ID — a Web-
    // application OAuth client). googleDevice: the TV code flow
    // (GOOGLE_TV_CLIENT_ID). The legacy single GOOGLE_CLIENT_ID pair backs
    // either. `google` = any of it exists.
    // (lib/googleauth.js: the same pairs — or the test stand-in on a private
    // test instance, lib/googlemock.js.)
    // googleApp (auth-round): the phone app's Custom Tab flow can run for a
    // device that reached the server at THIS host — a real domain (Google
    // allows no IP redirect, and a phone's "localhost" is not this server),
    // or a private test instance's stand-in. The phone uses the code flow
    // (googleDevice) otherwise.
    ...(() => {
      const g = require("../lib/googleauth");
      const ids = g.ids();
      return {
        google: !!(ids.web || ids.tv),
        googleWeb: !!ids.web,
        googleDevice: !!ids.tv,
        googleApp: require("./auth")._internals.googleAppFor({ host: req.headers.host, mock: g.mockActive(), webId: ids.web }) &&
          // (a private test instance can say "no" to try the phone's code-flow fallback)
          !(g.mockActive() && process.env.AURORA_TEST_GOOGLE_APP_OFF === "1"),
      };
    })(),
    // Present only on a server with "torrents": false in config.json — the
    // web app then offers nothing that streams or downloads from sources.
    ...(require("../lib/torrentgate").enabled() ? {} : { torrents: false }),
    // Present only while a critical store could not be read and nothing good
    // existed to restore it from (lib/jsonstore.js): the clients then say, in
    // words, that nothing done now is kept. No names, no details.
    ...(require("../lib/jsonstore").inSafeMode() ? { safeMode: true } : {}),
  });
});

// What changed, from CHANGELOG.md at the repo root: "## <version> — <date>"
// headings with "- " bullets under them. Parsed once and cached until the
// file's mtime moves, so Preferences can show "What's new" for free.
let changelogCache = { mtime: 0, data: null };
router.get("/api/changelog", (req, res) => {
  const fs = require("fs");
  const file = path.join(__dirname, "..", "..", "CHANGELOG.md");
  let mtime = 0;
  try { mtime = fs.statSync(file).mtimeMs; } catch {}
  if (!changelogCache.data || changelogCache.mtime !== mtime) {
    const releases = [];
    let cur = null;
    let text = "";
    try { text = fs.readFileSync(file, "utf-8"); } catch {}
    for (const raw of text.split(/\r?\n/)) {
      const h = /^##\s+([^\s—–-]+)(?:\s*[—–-]\s*(.+))?$/.exec(raw.trim());
      if (h) {
        cur = { version: h[1], date: (h[2] || "").trim() || null, items: [] };
        releases.push(cur);
        continue;
      }
      const b = /^[-*]\s+(.+)$/.exec(raw.trim());
      if (b && cur) cur.items.push(b[1]);
    }
    let version = "0.0.0";
    try { version = require("../../package.json").version || version; } catch {}
    changelogCache = { mtime, data: { version, releases } };
  }
  // ?head=1: just the version. Every page load asks "is there a release this
  // person hasn't read about?" for the dot on the nav — and was being sent
  // the whole changelog (56 KB, 21 KB gzipped, on every boot) to answer it.
  if (req.query.head) return res.json({ version: changelogCache.data.version });
  res.json(changelogCache.data);
});

// Everything the app shell is made of, for the service worker to precache
// so the app boots with no server in reach. Versioned by the files' mtimes,
// so a deploy makes the worker re-fetch exactly once.
let shellManifest = { at: 0, data: null };
// A few dozen kilobytes of noise for the app to time (js/net.js): how fast
// THIS device reaches THIS server. Random bytes so nothing between the two
// can compress them, never cached, capped so it can't be used to pull data.
const PROBE_NOISE = require("crypto").randomBytes(256 * 1024);
router.get("/api/netprobe", (req, res) => {
  const kb = Math.max(8, Math.min(256, parseInt(req.query.kb, 10) || 48));
  res.setHeader("Content-Type", "application/octet-stream");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", String(kb * 1024));
  res.end(PROBE_NOISE.subarray(0, kb * 1024));
});

// What this household has been watching lately, most-watched first — the
// shelf under an empty Search box. From the profiles' own progress (library
// titles only): a title scores by how many profiles touched it in the last
// 45 days, then by how recently. What the asking profile already finished
// is left out — this is for finding something, not for looking back.
router.get("/api/popular", (req, res) => {
  const profiles = require("../profiles");
  const me = String(req.query.profile || "");
  const since = Date.now() - 45 * 24 * 3600 * 1000;
  const byEpisode = new Map(); // episode id -> its show
  for (const s of scanner.index.shows) for (const se of s.seasons || []) for (const e of se.episodes || []) byEpisode.set(e.id, s);
  const movies = new Map(scanner.index.movies.map((m) => [m.id, m]));
  const score = new Map(); // title id -> { item, who: Set, last }
  const mineDone = new Set();
  for (const p of profiles.list()) {
    const prog = profiles.getProgress(p.id) || {};
    for (const [itemId, pr] of Object.entries(prog)) {
      if (!pr || (pr.updatedAt || 0) < since) continue;
      const movie = movies.get(itemId);
      const show = byEpisode.get(itemId);
      const item = movie || show;
      if (!item) continue;
      if (p.id === me && movie && pr.finished) mineDone.add(item.id);
      const hit = score.get(item.id) || { item, who: new Set(), last: 0 };
      hit.who.add(p.id);
      hit.last = Math.max(hit.last, pr.updatedAt || 0);
      score.set(item.id, hit);
    }
  }
  const items = [...score.values()]
    .filter((h) => !mineDone.has(h.item.id))
    .sort((a, b) => b.who.size - a.who.size || b.last - a.last)
    .slice(0, 12)
    .map((h) => (h.item.seasons ? listEntry(h.item) : h.item));
  res.json({ items });
});

// X-Ray (media/xray.js): cast, crew, ratings and facts for a title — and,
// for a series, for one episode of it (its own guest cast, director, rating).
router.get("/api/xray", async (req, res) => {
  try {
    const rateKeys = String(req.query.keys || "").split(",").map((s) => s.trim()).filter((s) => /^[\w|:-]{1,80}$/.test(s)).slice(0, 4);
    let { type, imdbId, season, episode } = req.query;
    // The TV asks by LIBRARY id (2026-10-07): an episode's show, its IMDb id
    // and its season/episode are the server's to know, not the remote's.
    if (req.query.itemId) {
      identity.ensureStamped();
      const it = scanner.findById(String(req.query.itemId));
      if (it) {
        const titleItem = it.showId ? scanner.findById(it.showId) || it : it;
        imdbId = titleItem.imdbId || identity.imdbIdFor(titleItem) || imdbId;
        type = titleItem.type === "show" ? "series" : "movie";
        if (it.showId) {
          season = it.season;
          episode = it.episode;
        }
      }
    }
    res.json(await require("../media/xray").get({
      type,
      imdbId,
      season,
      episode,
      rateKeys,
    }));
  } catch (e) {
    res.status(502).json({ error: "X-Ray couldn't reach its sources" });
  }
});

// A PERSON (media/person.js): who they are, a few portraits, what they made
// — the sheet behind a press on an actor or a director. `:id` is whatever
// X-Ray handed out for them: "tmdb:525", an IMDb "nm…", or "name:<their
// name>" with ?of=<the title's IMDb id> (&type=movie|series) to tell two
// people of one name apart. ?profile= says whose My List and history the
// titles are marked against.
//
// Kids profiles: the same gate as everywhere (lib/kids.js) decides who is
// asking; a title is shown only when its age rating is KNOWN and within the
// limit — judged by the strictest reading on hand (this title's own lookup,
// and the household's certificate cache). No biography either: it is prose
// nobody rated.
const personHits = new Map(); // ip -> number[] timestamps
const PERSON_WINDOW_MS = 60 * 1000;
const PERSON_MAX = 40;
const personOverBudget = (ip, now = Date.now()) => {
  const list = (personHits.get(ip) || []).filter((t) => now - t < PERSON_WINDOW_MS);
  list.push(now);
  personHits.set(ip, list);
  if (personHits.size > 300) {
    for (const [k, v] of personHits) if (!v.some((t) => now - t < PERSON_WINDOW_MS)) personHits.delete(k);
  }
  return list.length > PERSON_MAX;
};
// Pure: one credit from media/person.js → what the client gets, or null when
// this asker may not see it. Everything it needs is handed in.
//   maps: identity library maps; list: the profile's raw watchlist entries;
//   row(imdbId): the profile's history row for a film; kid: { maxAge } | null;
//   certOf(item): the kids gate's own reading.
const personCredit = (c, { findLibrary, list = [], row = () => null, kid = null, certOf = () => null }) => {
  const lib = findLibrary({ imdbId: c.imdbId, type: c.type, title: c.title, year: c.year });
  if (kid) {
    const ages = [c.kidsAge, kids.ageOf(c.certificate), kids.ageOf(certOf({ imdbId: c.imdbId, type: c.type })), lib ? kids.ageOf(certOf(lib)) : null]
      .filter((a) => typeof a === "number" && Number.isFinite(a));
    if (!ages.length || Math.max(...ages) > kid.maxAge) return null;
  }
  const inList = list.some((e) => (typeof e === "string" ? !!lib && e === lib.id : e && e.imdbId === c.imdbId));
  const r = c.type === "movie" ? row(c.imdbId) : null;
  const { kidsAge, ownedHint, ...pub } = c;
  return {
    ...pub,
    inLibrary: lib ? lib.id : null,
    inList,
    watched: !!(r && r.finished),
    ...(r && !r.finished && r.duration > 0 && r.position > 30 ? { progress: Math.min(0.99, Math.round((r.position / r.duration) * 100) / 100) } : {}),
  };
};
router.get("/api/person/:id", async (req, res) => {
  // (the per-device limit on people is lib/ratelimit.js's "person" group; the
  // per-address budget that stood here keyed on req.ip, which behind the
  // site's reverse proxy is the proxy itself — every visitor of nufurora.com
  // shared one 40-a-minute budget. personOverBudget is kept for its test.)
  try {
    const maps = identity._internals.libraryMaps();
    const findLibrary = (ref) => identity.findLibraryFor(ref, maps);
    const out = await require("../media/person").get(req.params.id, {
      of: typeof req.query.of === "string" ? req.query.of : null,
      type: typeof req.query.type === "string" ? req.query.type : null,
      owned: (ref) => findLibrary(ref),
    });
    if (out.error) return res.status(out.status || 502).json({ error: out.error, ...(out.noKey ? { noKey: true } : {}) });
    // whose list and history: the same test /api/home applies to ?profile=
    const authz = authzLib();
    const reqProfile = typeof req.query.profile === "string" ? req.query.profile : null;
    const sess = authz.sessionFor(req);
    const profileId =
      reqProfile && profiles.list().some((p) => p.id === reqProfile) &&
      authz.profileAllowed(req, reqProfile) && !profiles.isLocked(reqProfile) &&
      ((sess && sess.profile.id === reqProfile) || !profiles.isProtected(reqProfile) || profiles.tokenValid(reqProfile, req.get("X-Profile-Token")))
        ? reqProfile
        : null;
    const kid = req.kids || null;
    const ctx = {
      findLibrary,
      list: profileId ? profiles.getWatchlist(profileId) : [],
      row: profileId ? (imdbId) => profiles.getTitleRow(profileId, imdbId) : () => null,
      kid,
      certOf: kidsCertOf,
    };
    const credits = out.credits.map((c) => personCredit(c, ctx)).filter(Boolean);
    res.setHeader("Cache-Control", "private, no-store");
    res.json({ ...out, credits, ...(kid ? { bio: null, kids: true } : {}) });
  } catch (e) {
    console.warn("[person] failed:", e && e.message ? e.message : e);
    res.status(502).json({ error: "Couldn't reach the people catalogue right now." });
  }
});

router.get("/sw-manifest.json", (req, res) => {
  const fs = require("fs");
  const pub = path.join(__dirname, "..", "..", "public");
  if (Date.now() - shellManifest.at > 30000 || !shellManifest.data) {
    // What the app shell is made of: the page, the ONE stylesheet it loads
    // (the bundle — the six source sheets used to be listed too, 76 KB a
    // phone downloaded and nothing ever asked its cache for) and every
    // module. A module is listed as { url, from }: kept by the worker under
    // `url`, fetched from `from` — the content-addressed address the page
    // itself loaded (lib/jsassets.js), so the browser's cache answers and the
    // worker's copy costs no second download.
    const files = ["/", "/index.html"];
    let stamp = 0;
    let made = "";
    try {
      const assetver = require("../lib/assetver");
      const v = assetver.versionFor(path.join(pub, "css", "aurora.css"));
      files.push(v ? { url: "/css/aurora.css", from: `/css/aurora.css?v=${v}` } : "/css/aurora.css");
      made += v || "";
    } catch { files.push("/css/aurora.css"); }
    const jsassets = require("../lib/jsassets");
    const walk = (dir, prefix, list) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}/${e.name}`, list);
        else if (/\.(js|css)$/.test(e.name)) {
          if (list) {
            const url = `${prefix}/${e.name}`;
            const a = jsassets.asset(pub, url);
            files.push(a ? { url, from: `${url}?v=${a.hash}` } : url);
            made += a ? a.hash : "";
          }
          try { stamp = Math.max(stamp, Math.floor(fs.statSync(path.join(dir, e.name)).mtimeMs)); } catch {}
        }
      }
    };
    try { walk(path.join(pub, "js"), "/js", true); } catch {}
    try { walk(path.join(pub, "css"), "/css", false); } catch {} // (the bundle's sources: they move the version)
    try { stamp = Math.max(stamp, Math.floor(fs.statSync(path.join(pub, "index.html")).mtimeMs)); } catch {}
    // The version: the newest file's time AND what is actually served — the
    // same sources re-printed differently (esbuild added or removed) are a
    // different shell.
    const version = `${stamp}-${require("crypto").createHash("md5").update(made).digest("hex").slice(0, 8)}`;
    shellManifest = { at: Date.now(), data: { version, files } };
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(shellManifest.data);
});

// Offline copies (media/offline.js): ask for one, then poll until ready.
// `q`: original | 1080 | 720 | 480 (default 720). `hevc=1`: this device's
// browser plays HEVC in MP4, so "original" may be a plain repackage.
const offlineCaps = (req) => ({ hevc: req.query.hevc === "1" });
router.get("/api/offline/options/:id", (req, res) => {
  res.json(require("../media/offline").options(req.params.id, offlineCaps(req)));
});
// `a`: which of the file's sounds (0 = the first, as before; "q=720~a1" says the same)
const offlineQ = (req) => require("../media/offline").normQuality(req.query.q, req.query.a);
router.post("/api/offline/prepare/:id", (req, res) => {
  res.json(require("../media/offline").prepare(req.params.id, offlineQ(req), offlineCaps(req)));
});
router.get("/api/offline/status/:id", (req, res) => {
  res.json(require("../media/offline").status(req.params.id, offlineQ(req), offlineCaps(req)));
});
// The size sheet for a title NOT in the library yet ("save it to this device
// too" — media/offlinewish.js): the same shape as /options, every size an
// estimate (from the download's size and the running time the client knows).
//   ?type=movie|show&imdbId=&season=&episode=&duration=<s>&hevc=1
router.get("/api/offline/wish-options", (req, res) => {
  res.json(require("../media/offline").wishOptions({
    type: req.query.type, imdbId: req.query.imdbId, season: req.query.season, episode: req.query.episode,
    duration: Number(req.query.duration) || 0, hevc: req.query.hevc === "1",
  }));
});
// The phone's Cancel: the copy stops when nobody else is waiting for it.
router.post("/api/offline/cancel/:id", (req, res) => {
  res.json(require("../media/offline").cancel(req.params.id, offlineQ(req)));
});

// Watch parties: what's on right now (the Home strip), and one party by
// code (the join route needs the item before it can open the player).
router.get("/api/party", (req, res) => {
  res.json({ parties: require("../lib/party").list() });
});
router.get("/api/party/:code", (req, res) => {
  const p = require("../lib/party").get(req.params.code);
  if (!p) return res.status(404).json({ error: "no party with that code" });
  res.json(p);
});

// ---------- kept answers, and whose turn it is ----------
// /api/home and /api/library are the two heavy answers every device asks for
// at the same moments (a page load, a library change). lib/answermemo.js
// keeps the finished bytes for as long as nothing they were built from has
// changed (30 s at most); lib/admission.js lets one heavy request run per
// turn of the event loop and gives each client a fair share of those turns.
const answermemo = require("../lib/answermemo");
const heavy = require("../lib/admission").heavy;

// The library, as a number that moves whenever it changes: a scan, the
// probes finishing, online metadata arriving (which ends in a scan).
let libRev = 0;
// (a rescan that found nothing different is not one: scanner.js "scanned" { changed })
scanner.events.on("updated", () => { libRev++; });
scanner.events.on("scanned", (info) => { if (!info || info.changed !== false) libRev++; });
// (a probe pass that found nothing new is not a change)
scanner.events.on("enriched", (info) => { if (scanner.enrichedChanged(info)) libRev++; });
const dayNumber = () => Math.floor(Date.now() / 86400000);
// (the placeholders: a count of every one that has arrived — an answer's
// "_blur" map changes only when it moves)
const blurRev = () => { try { return blurupLib().generation(); } catch { return 0; } };
// What an answer is the same for: the kids limit in force, and whether
// placeholders ride along (lib/blurup.js adds them for clients that ask).
const kidKey = (req) => (req.kids ? `${req.kids.profile}:${req.kids.maxAge}` : "");
const blurKey = (req) => (req.get("X-Blur") === "1" ? "blur" : "");
// Built from: the library, the IMDb ids stamped on it, the age ratings (the
// kids filter reads them), the placeholders known so far.
const libraryStamp = () => `${libRev}.${scanner.index.version}.${scanner.index.enriched ? 1 : 0}.${imdbLib().version()}.${discover.stamp()}.${blurRev()}`;
// Home is built from all of that plus: the billboard pool, release verdicts,
// the recommender's index, the settings, who the profiles are and their
// limits — and, for a profile, ITS OWN writes (progress, list, ratings,
// follows). Somebody else watching moves none of it. The day: the billboard
// and the sampled rows are seeded per day.
const recsRev = () => { try { return recsLib()._internals.state.gen; } catch { return 0; } };
// (…and what the household recommended to this profile: media/household.js)
const householdRev = (profileId) => { try { return householdLib().instance().stamp(profileId); } catch { return 0; } };
const homeStamp = (profileId) =>
  `${libraryStamp()}.${hero.poolStamp()}.${availability.stamp()}.${recsRev()}.${settingsLib().rev}.${profiles.shapeStamp()}.${profileId ? profiles.signalsStamp(profileId) : 0}.${profileId ? householdRev(profileId) : 0}.${dayNumber()}`;

const libraryKept = (req, res, next) => {
  if (answermemo.begin(req, res, { key: `library|${kidKey(req)}|${blurKey(req)}`, stamp: libraryStamp })) return;
  next();
};
// After waiting its turn: the same answer may have been composed meanwhile
// for somebody who asked a moment earlier.
const keptMeanwhile = (req, res, next) => {
  if (answermemo.recheck(req, res)) return;
  next();
};

router.get("/api/library", libraryKept, heavy.middleware(), keptMeanwhile, (req, res) => {
  // Library items carry the IMDb id we already know for them (identity.js
  // stamps the index; a no-op unless the library or the id cache changed).
  identity.ensureStamped();
  res.json({
    movies: scanner.index.movies,
    shows: scanner.index.shows.map(listEntry),
    // (when what the library holds last changed: a rescan that found nothing
    // new leaves this answer — and its validator — as it was)
    scannedAt: scanner.index.changedAt || scanner.index.scannedAt,
    enriched: scanner.index.enriched,
  });
});

// The library copy of a stream identity, if we own it: the movie, or the one
// episode named by season+episode (a show we own without that episode is
// NOT owned here — the player wants a file). The player and the detail page
// ask this before ever touching a torrent for a title.
router.get("/api/library/for", (req, res) => {
  const q = req.query || {};
  const season = parseInt(q.season, 10);
  const episode = parseInt(q.episode, 10);
  const item = identity.findLibraryPlayable({
    imdbId: /^tt\d+$/.test(String(q.imdbId || "")) ? q.imdbId : null,
    type: q.type === "series" || q.type === "show" ? "show" : "movie",
    title: q.title ? String(q.title).slice(0, 200) : null,
    year: parseInt(q.year, 10) || null,
    season: Number.isFinite(season) ? season : null,
    episode: Number.isFinite(episode) ? episode : null,
  });
  res.json({ item: item ? listEntry(item) : null });
});

// The title's original language (TMDB, through the catalogue's cached meta)
// and, on a multi-dub file, which audio track is in it — so every player can
// start on the original by default and name it (elia, 2026-10-07). Cached
// meta only, this route is hot; a miss kicks the fetch so the next open has
// it. An episode asks about its show.
const { sameLanguage } = require("../lib/lang");
const withOriginalAudio = (item) => {
  try {
    const titleItem = item.showId ? scanner.findById(item.showId) || item : item;
    const imdbId = titleItem.imdbId || identity.imdbIdFor(titleItem);
    if (!imdbId) return item;
    const kind = titleItem.type === "show" ? "series" : "movie";
    const meta = discover.metaCached(kind, imdbId);
    if (!meta) {
      discover.meta(kind, imdbId).catch(() => {});
      return item;
    }
    const lang = meta.originalLanguage || null;
    if (!lang) return item;
    const audioTracks = Array.isArray(item.audioTracks)
      ? item.audioTracks.map((t) => ({ ...t, original: sameLanguage(t.language, lang) }))
      : item.audioTracks;
    return { ...item, originalLanguage: lang, audioTracks };
  } catch {
    return item;
  }
};

router.get("/api/item/:id", (req, res) => {
  let id = req.params.id;

  // Torrent items are handed to the player directly by the Discover page. On a
  // page refresh the client's in-memory item is gone — rebuild it from the
  // profile's stored play-item (keeps transcode URLs, title, poster, season/
  // episode, resume). Falls back to the bare stub below if nothing is stored.
  if (id.startsWith("torrent|")) {
    // required mode: a profile's stored play-item (what they were watching)
    // is personal — only its owner's session may rebuild it
    const stored =
      req.query.profile && authzLib().profileAllowed(req, req.query.profile)
        ? profiles.getStreamItem(req.query.profile, id)
        : null;
    if (stored) return res.json({ ...stored, subtitles: stored.subtitles || [] });
    const [, infoHash, fileIdx] = id.split("|");
    const idx = parseInt(fileIdx, 10) || 0;
    return res.json({
      id,
      type: "movie",
      title: "Streaming…",
      videoUrl: `/stream/torrent/${infoHash}/${idx}`,
      downloadUrl: `/stream/torrent/${infoHash}/${idx}`,
      // Transcode base so a refreshed page can still fall back to server
      // transcode (and seek) for codecs the browser can't decode.
      transcodeBase: `/stream/torrent/hls/${infoHash}/${idx}`,
      transcodeV: "h264",
      subtitles: [],
      infoHash,
      _isTorrent: true,
    });
  }

  identity.ensureStamped(); // so the item carries its imdbId
  // Which file of it (media/versions.js): with several of one title in the
  // library, the one this person chose answers for all of them — Play, Resume
  // and the next episode open it whatever id they were given. ?exact=1: this
  // very file (a watch party plays what the host plays).
  const versions = require("../media/versions");
  const sess = authzLib().sessionFor(req);
  const who = sess ? sess.profile.id : authzLib().profileAllowed(req, req.query.profile) ? String(req.query.profile || "") : null;
  const several = versions.forItem(id, who);
  if (several && several.chosen && req.query.exact !== "1") id = several.chosen;
  const item = scanner.findById(id);
  if (!item) return res.status(404).json({ error: "Not found" });
  let out = withOriginalAudio(item);
  if (several) out = { ...out, versions: several.ids.map(versions.brief).filter(Boolean) };
  else if (item.seasons) {
    const chosen = versions.chosenIn(item, who);
    if (chosen.length) out = { ...out, chosenVersions: chosen };
  }
  // A file that can be played (a film, an episode — not a show's page): what
  // is known about how it will start, and its start made ready (lib/playprep.js).
  if (out.videoUrl) {
    try {
      const playprep = require("../lib/playprep");
      const entry = scanner.resolve(id);
      // a file on a network drive: never read on the way to this answer (a
      // hung mount would hold the server); while its drive is not answering
      // the record says so — every app shows that sentence instead of playing
      let net = null;
      try { net = entry && require("../lib/drives").onPath(entry.path); } catch {}
      if (net && net.network) {
        const down = require("../lib/drives").unavailableFor(entry.path);
        if (down) out = { ...out, unavailable: down };
      } else if (entry && entry.kind === "video") {
        // an MP4's index: how big, and whether it comes first (the player's "stream or file?")
        const index = playprep.indexInfo(entry.path);
        if (index) out = { ...out, index };
        playprep.warm(id);
      }
    } catch {}
    // ?caps=<id>: the device that asks said what it can play (POST /api/caps)
    // — how THIS file plays on it: direct / remux / transcode (routes/avcaps.js,
    // media/playpath.js). Without ?caps= the answer is what it always was.
    if (req.query.caps && !out.unavailable) {
      const play = require("./avcaps").decisionFor(req, require("../media/playpath").factsOfItem(out), { label: out.title, key: id });
      if (play) out = { ...out, play };
      // made overnight for a device like this one (media/overnight.js): a
      // file it plays as it is, where this one would be converted live — the
      // players open `prepared.url` in its place (when they start on its track)
      if (play && play.mode !== "direct") {
        try {
          const prep = require("../media/overnight").preparedFor(id, String(req.query.caps), play);
          if (prep) out = { ...out, prepared: prep };
        } catch {}
      }
    }
  }
  // a show's page: marked when its episodes are on a drive that is not answering
  if (!out.videoUrl && Array.isArray(out.seasons)) {
    try {
      const ep = out.seasons.flatMap((se) => se.episodes || [])[0];
      const e = ep && scanner.resolve(ep.id);
      const down = e && require("../lib/drives").unavailableFor(e.path);
      if (down) out = { ...out, unavailable: down };
    } catch {}
  }
  res.json(out);
});

// ---------- search (src/media/search.js) ----------
// One ranked answer for the website and the TV app: library, cached catalogue
// and live catalogue scored together by how well they match, then a related
// tail. `v=2` asks for that; without it the answer keeps its old two fields
// (`results` = library items, `catalog` = cached catalogue hits) for clients
// from before — in the new order.
//
//   GET /api/search?v=2&q=…            what is in memory, at once; `pending`
//                                      says the catalogue has more to add
//   GET /api/search?v=2&q=…&wait=1     the same, after waiting (on a budget)
//       &pin=<key of the first card>   for the live catalogue and the related
//                                      row; the pinned card stays first unless
//                                      something matches better
//       &voice=1                       q is what a microphone heard (the site's
//                                      and the TV's voice search): tidied by
//                                      media/spoken.js — the command, the kind,
//                                      "season two episode three", numbers —
//                                      and the best of its spellings searched;
//                                      `q` is then the query used, `spoken`
//                                      { heard, q, season, episode, via }
//       &commit=1                      the person pressed Search: ask the
//                                      catalogue whatever the length, and the
//                                      exact name is strictly first (while
//                                      typing, an obscure exact name follows
//                                      the notable titles being typed)
//   → { q, results, related, relatedLabel, relatedKind, anchor, pending,
//       catalogFailed, tookMs }
//
// A kids profile: req.kidsAllows (set by the gate at the top of this file)
// filters candidates BEFORE the related tail is built, so a tail is never
// "more like" a title the profile cannot see; the gate filters the lists
// once more on the way out.
const searchEngine = require("../media/search");
const spokenLib = lazy(require, "../media/spoken");
router.get("/api/search/suggest", (req, res) => {
  const q = String(req.query.q || "").slice(0, 80);
  if (!q.trim()) return res.json({ suggestions: [] });
  if (String(req.query.v || "") === "2") {
    return res.json({
      suggestions: searchEngine.suggest(q, { limit: req.query.limit, type: req.query.type, allow: req.kidsAllows || null }),
    });
  }
  // before v2: titles only, padded with genre neighbours
  res.json({
    suggestions: require("../media/searchindex").suggest(q, {
      limit: req.query.limit,
      type: req.query.type, // movies/shows pages suggest their own kind only
    }),
  });
});

router.get("/api/search", heavy.middleware(), async (req, res) => {
  const q = String(req.query.q || "").trim().slice(0, 80);
  const v2 = String(req.query.v || "") === "2";
  if (v2 && req.query.voice === "1") {
    try {
      return res.json(await spokenLib().search(String(req.query.q || "").slice(0, 200), {
        wait: req.query.wait === "1",
        commit: true, // a spoken query is always a committed one
        pin: req.query.pin ? String(req.query.pin).slice(0, 60) : null,
        type: req.query.type === "movie" || req.query.type === "show" ? req.query.type : null,
        limit: req.query.limit,
        allow: req.kidsAllows || null,
      }));
    } catch {
      return res.status(500).json({ error: "search failed" });
    }
  }
  if (!q) return res.json(v2 ? { q: "", results: [], related: [], relatedLabel: null, relatedKind: null, anchor: null, pending: false, catalogFailed: false } : { results: [] });
  try {
    if (!v2) return res.json(searchEngine.legacy(q, { allow: req.kidsAllows || null }));
    res.json(await searchEngine.search(q, {
      wait: req.query.wait === "1",
      commit: req.query.commit === "1",
      pin: req.query.pin ? String(req.query.pin).slice(0, 60) : null,
      type: req.query.type === "movie" || req.query.type === "show" ? req.query.type : null,
      limit: req.query.limit,
      allow: req.kidsAllows || null,
    }));
  } catch (err) {
    res.status(500).json({ error: "search failed" });
  }
});

// The order home reads in, top to bottom.
//
// Declared here rather than being whatever order the code below happens to push
// in: the rows are built in the order their DATA is convenient to assemble, which
// is not the order anyone wants to read them. Anything not named keeps its
// relative position below all of these — the "Top Rated by You" and "More
// <genre>" shelves, the genre rows and All Movies, which belong at the foot of the
// page.
const ROW_ORDER = [
  "continue",
  "new-episodes",
  "franchise", // Continue the franchise (media/franchises)
  "recommended",
  "new-movies",
  "trending-stream",
  "upcoming",
  "next-watch",
  "recent-movies",
  "mylist",
];

// Sorted by rank, then by where it already was — so the unnamed rows keep their
// existing sequence instead of being shuffled by an unstable comparison.
const orderRows = (rows, prefs = null) => {
  // "because-<imdbId>" rows are generated per profile; by default they sit
  // right after Recommended (their sibling), not dumped at the end.
  const rankOf = (id) => {
    const r = ROW_ORDER.indexOf(id);
    if (r !== -1) return r;
    // …and so do the recommender's other generated rows (media/recs/rank.js),
    // in the order a person reads them: why-rows first, the stretch row last.
    const GENERATED = [["because-", 0.5], ["theme-", 0.6], ["person-", 0.7]];
    const rec = ROW_ORDER.indexOf("recommended");
    // "Recommended by your household" (routes/household.js) sits right under
    // Recommended for You — before the recommender's why-rows
    if (id === "household") return rec === -1 ? ROW_ORDER.length : rec + 0.3;
    for (const [prefix, offset] of GENERATED) {
      if (id.startsWith(prefix)) return rec === -1 ? ROW_ORDER.length : rec + offset;
    }
    if (id === "stretch") {
      const at = ROW_ORDER.indexOf("next-watch");
      return at === -1 ? ROW_ORDER.length : at + 0.5;
    }
    return ROW_ORDER.length;
  };
  const byDefault = rows
    .map((row, at) => ({ row, at, rank: rankOf(row.id) }))
    .sort((a, b) => a.rank - b.rank || a.at - b.at)
    .map((entry) => entry.row);
  if (!prefs) return byDefault;
  // Per-profile composition. Rules that keep every consumer honest:
  //  - hidden rows are removed (the profile asked);
  //  - rows the stored order doesn't know (GENERATED ids like liked-<genre>)
  //    keep their default position after the ordered ones — never dropped;
  //  - "upcoming" (unreleased titles) never lands first: the TV uses
  //    rows[0].items[0] as its hero fallback and must never hero something
  //    nobody can play.
  const hidden = new Set(prefs.hidden || []);
  let out = byDefault.filter((r) => !hidden.has(r.id));
  const order = Array.isArray(prefs.order) ? prefs.order : [];
  if (order.length) {
    const rank = new Map(order.map((id, i) => [id, i]));
    out = out
      .map((row, at) => ({ row, at, r: rank.has(row.id) ? rank.get(row.id) : order.length + at }))
      .sort((a, b) => a.r - b.r || a.at - b.at)
      .map((e) => e.row);
    // "Recommended by your household" is newer than most stored orders (a person who
    // moved or hid any row before 1.13.0 saved the whole list without it): one the
    // stored order does not name keeps its default place — right under Recommended
    // for You, wherever the person put that — rather than sinking to the foot of Home.
    // Where the person placed it themselves, it stays there.
    const hh = out.findIndex((r) => r.id === "household");
    if (hh !== -1 && !rank.has("household")) {
      const [row] = out.splice(hh, 1);
      const rec = out.findIndex((r) => r.id === "recommended");
      // no Recommended row (a kids profile, too little history): where it would have been
      let at = rec + 1;
      if (rec === -1) {
        const before = new Set(ROW_ORDER.slice(0, ROW_ORDER.indexOf("recommended") + 1));
        at = 0;
        out.forEach((r, i) => { if (before.has(r.id)) at = i + 1; });
      }
      out.splice(at, 0, row);
    }
  }
  if (out.length > 1 && out[0].id === "upcoming") {
    const i = out.findIndex((r) => r.id !== "upcoming");
    if (i > 0) out.unshift(out.splice(i, 1)[0]);
  }
  // fail closed: if hiding left NOTHING but upcoming, drop it too — an empty
  // rows list is tolerated by every consumer; an unreleased hero is not
  if (out.length && out[0].id === "upcoming") out = out.filter((r) => r.id !== "upcoming");
  return out;
};

// Tiny seeded PRNG (mulberry32) + a (profile, day) seed for the home page's
// sampled rows — see the `random:` note at the hero.select call.
const mulberry32 = (seed) => () => {
  seed |= 0;
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};
const dailyRandom = (profileId) => {
  let h = Math.floor(Date.now() / 86400000);
  for (const c of String(profileId || "")) h = (h * 31 + c.charCodeAt(0)) | 0;
  return mulberry32(h);
};

// Composed home screen for a profile: hero + rows. Blends your downloaded
// library with streamable (Discover) titles and personalises by star ratings,
// liked genres, and watch history. Stays fast: streamable data comes from the
// in-memory cache (a background refresh keeps it warm), never a blocking fetch.
//
// Three steps: who is asking (cheap, every time); a kept answer if nothing it
// was built from has changed (lib/answermemo.js — also the 304 for a client
// that already has it); otherwise the request takes its turn
// (lib/admission.js) and the answer is composed and kept.
const homeWho = (req, res, next) => {
  const reqProfile = req.query.profile || null;
  // Honour the profile lock: a password-protected profile's personalized rows
  // (Continue Watching, My List, ratings, liked genres) require a valid unlock
  // token. Admin-locked profiles never personalize. Otherwise serve the
  // generic (non-personalized) home instead.
  //
  // authMode notes: the route stays 200 without a session in open AND
  // transition — old TV builds health-check this exact URL and treat non-ok
  // as "server dead" (findings/auth.md §5). In closed mode a session is
  // demanded (updated clients resolve via /api/ping instead), and a profile
  // the session's account doesn't own degrades to the generic home, same as
  // a wrong profile-token does today.
  if (authmodeLib().get() === "closed" && !authzLib().sessionFor(req)) {
    return res.status(401).json({ error: "sign in first", signinRequired: true });
  }
  const sessionOwns = (() => {
    const s = authzLib().sessionFor(req);
    return !!s && s.profile.id === reqProfile;
  })();
  const profileId =
    reqProfile &&
    authzLib().profileAllowed(req, reqProfile) &&
    !profiles.isLocked(reqProfile) &&
    (sessionOwns ||
      !profiles.isProtected(reqProfile) ||
      profiles.tokenValid(reqProfile, req.get("X-Profile-Token")))
      ? reqProfile
      : null;
  req.homeProfileId = profileId;
  const key = `home|${profileId || ""}|${req.query.slim === "1" ? "slim" : "web"}|${kidKey(req)}|${blurKey(req)}`;
  if (answermemo.begin(req, res, { key, stamp: () => homeStamp(profileId) })) return;
  next();
};

router.get("/api/home", homeWho, heavy.middleware(), keptMeanwhile, (req, res) => {
  const profileId = req.homeProfileId;
  const { movies, shows } = scanner.index;
  const local = [...movies, ...shows];

  const byAddedDesc = (arr) => [...arr].sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  const dedupeByTitle = (arr, cap) => {
    const seen = new Set();
    const out = [];
    for (const i of arr) {
      const k = (i.title || "").toLowerCase();
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push(i);
      if (cap && out.length >= cap) break;
    }
    return out;
  };

  // Streamable titles from the cache (null until first Discover fetch). Warm it
  // in the background so it's ready next time, without blocking this response.
  const cached = discover.trendingCached();
  discover.trending().catch(() => {});
  const asStream = (m) => ({ ...m, cover: m.poster || m.cover || null, source: "stream" });
  const streamMovies = cached ? cached.movies.filter((m) => !m.inLibrary).map(asStream) : [];
  const streamShows = cached ? cached.shows.filter((m) => !m.inLibrary).map(asStream) : [];
  const streamAll = [...streamMovies, ...streamShows];

  // Category shelves should lead with what can be STREAMED. The library is tiny
  // next to the catalogue (32 titles vs ~380), so a library-only shelf looks
  // thin and repeats the same few covers on every row. Two streams per
  // downloaded title keeps each row mostly streamable while still surfacing
  // what's already on disk.
  const blendStreamFirst = (streamItems, localItems, cap = 24) => {
    const out = [];
    let s = 0;
    let l = 0;
    while (s < streamItems.length || l < localItems.length) {
      for (let k = 0; k < 2 && s < streamItems.length; k++) out.push(streamItems[s++]);
      if (l < localItems.length) out.push(localItems[l++]);
      if (out.length >= cap * 2) break; // dedupe below trims to cap
    }
    return dedupeByTitle(out, cap);
  };
  const byRating = (arr) => [...arr].sort((a, b) => (b.rating || 0) - (a.rating || 0));

  const ratings = profileId ? profiles.getRatings(profileId) : {};
  const likedGenres = profileId ? profiles.getLikedGenres(profileId) : [];
  // The title view: a library copy of something first watched as a stream
  // counts as watched here too (seen-filters, New Episodes, the taste seed).
  const progress = profileId ? profiles.getProgressView(profileId) : {};
  const userRating = (i) => ratings[i.id] || ratings[i.imdbId] || 0;

  // Every known title, indexed by both kinds of key a profile can store against
  // it — library ids in the watchlist, IMDb ids in ratings and stream refs.
  const catalogue = new Map();
  for (const item of [...hero.poolCached(), ...streamAll, ...local]) {
    if (item.id) catalogue.set(item.id, item);
    if (item.imdbId) catalogue.set(item.imdbId, item);
  }

  // Hero: see src/media/hero.js. Same contract as the streamable rows — it reads
  // its own pool from memory and never blocks, and the warm below fills it for
  // next time. Chosen before the rows because Recommended needs to know what the
  // billboard is already showing.
  hero.warm().catch(() => {});
  const heroItems = hero.select({
    local,
    streamAll,
    ratings,
    likedGenres,
    progress,
    streamItems: profileId ? profiles.getStreamItems(profileId) : {},
    // Seeded per (profile, day): the billboard sampling stays varied but is
    // byte-stable within a day — a Math.random draw made every /api/home
    // response unique, so Express's ETag never matched and the full body
    // re-downloaded on every single visit (measured: zero 304s, ever).
    random: dailyRandom(profileId),
  });

  const rows = [];
  let recsEngine = null; // the recommender's answer for this profile, if any

  if (profileId) {
    const cw = profiles.continueWatching(profileId);
    // `live`: these cards are the person's own playing state, not a ranking —
    // a device that merges a new answer into what it shows takes this row as
    // the server sends it (public/js/homeMerge.js): a card the answer no
    // longer has (a finished film, E3 now that E4 is next) is never held on
    // screen beside its successor. Each card names its series (`seriesKey`).
    if (cw.length > 0) rows.push({ id: "continue", title: "Continue Watching", items: cw, live: true });

    // New Episodes — shows you follow that have aired something you haven't seen.
    // Same cache-only contract as everything else here.
    const followArgs = {
      watchlist: profiles.getWatchlist(profileId),
      ratings,
      catalogue,
    };
    newEpisodes.warm(followArgs).catch(() => {});
    const fresh = newEpisodes.select({
      ...followArgs,
      progress,
      streamItems: profiles.getStreamItems(profileId),
    });
    if (fresh.length > 0) rows.push({ id: "new-episodes", title: "New Episodes", items: fresh });

    // Continue the franchise — a person mid-way through a franchise (the MCU,
    // Bond, a TMDB collection) gets the next film in their order: on the
    // server it plays from its card, otherwise it opens its page (nothing is
    // downloaded by itself). Cache only (media/franchises/service.js).
    try {
      const used = new Set(cw.flatMap((i) => [i.imdbId, i.id]).filter(Boolean));
      const items = require("../media/franchises/service").homeRow(profileId, { used });
      if (items.length) rows.push({ id: "franchise", title: "Continue the franchise", items });
    } catch (e) {
      console.warn("[franchises] home row failed:", e && e.message ? e.message : e);
    }

    // Recommended for You, Because you finished X, More <theme>, From the
    // director of X, Something Different — the recommender (media/recs):
    // one set of personalised rows that the website and the TV both read.
    // It answers null until its index is in memory (a moment after boot) and
    // for a profile it knows nothing about; then the older taste model below
    // runs, and after that the oldest genre tally — never worse than before.
    let tasteRows = null;
    let engine = null;
    try {
      const streamItems = profiles.getStreamItems(profileId);
      const seen = new Set();
      for (const [id, row] of Object.entries(progress)) {
        if (row.position > 0 || row.finished) {
          seen.add(id);
          const sm = streamItems[id];
          if (sm && sm.imdbId) seen.add(sm.imdbId);
        }
      }
      for (const e of profiles.getWatchlist(profileId)) {
        seen.add(typeof e === "string" ? e : e.imdbId);
      }
      // a RATED title has been seen by definition — recommending back
      // something the person starred (especially 1★) would be absurd
      for (const key of Object.keys(ratings)) seen.add(key);
      // a show you're mid-way through lives in Continue Watching, not here:
      // episode progress marks the PARENT show seen too
      for (const id of Object.keys(progress)) {
        const f = scanner.findById(id);
        if (f && f.showId) seen.add(f.showId);
      }
      const kid = kidsFor(req);
      engine = recsLib().homeRows({
        profileId,
        // already on the page (the billboard, Continue Watching, My List) or
        // already watched / rated / listed: never repeated in a row below
        used: [
          ...heroItems.flatMap((i) => [i.id, i.imdbId]),
          ...cw.flatMap((i) => [i.id, i.imdbId, i.showId]),
          ...seen,
        ].filter((k) => typeof k === "string" && k),
        // a kids profile is ranked from what it may see, so its rows are full
        // rows — the gate in front of this router still has the last word
        allow: kid ? (item) => kids.allowed(item, kid.maxAge, kidsCertOf) : null,
        allowKey: kid ? String(kid.maxAge) : "",
      });
      if (!engine) tasteRows = tasteLib().homeRecommendations({
        profileId,
        // hero.recommend's old playable contract, kept: an unreleased film
        // must never be recommended — its detail page has nothing to play
        candidates: [
          ...streamAll.filter((i) => i.type !== "movie" || availability.isReleased(i)),
          ...local,
        ],
        seen,
        exclude: heroItems,
      });
    } catch {}
    if (engine) {
      recsEngine = engine;
      for (const r of engine.rows) rows.push(r);
    } else if (tasteRows && tasteRows.forYou.length >= 4) {
      rows.push({ id: "recommended", title: "Recommended for You", items: tasteRows.forYou });
      for (const b of tasteRows.because) {
        rows.push({ id: `because-${b.anchor.imdbId}`, title: `Because you loved ${b.anchor.title}`, items: b.items });
      }
    } else {
      const rec = hero.recommend({
        local,
        streamAll,
        ratings,
        likedGenres,
        progress,
        streamItems: profiles.getStreamItems(profileId),
        watchlist: profiles.getWatchlist(profileId),
        exclude: heroItems,
      });
      if (rec.length >= 4) rows.push({ id: "recommended", title: "Recommended for You", items: rec });
    }

    // Recommended by your household: what the people of this server
    // recommended to this profile (routes/household.js — up to 15, ranked by
    // how many recommended each; `more` when there are more than that)
    try {
      const hhRow = householdRoutes()._internals.homeRow(profileId, { slim: req.query.slim === "1" });
      if (hhRow) rows.push(hhRow);
    } catch (e) {
      console.warn("[household] home row failed:", e && e.message ? e.message : e);
    }

    const list = profiles.watchlistItems(profileId);
    if (list.length > 0) rows.push({ id: "mylist", title: "My List", items: list });

    // Your Next Watch — same-genre picks off your most recent watch. The
    // generator only knows the library (it lives in profiles.js), so the
    // streamable half is matched here off the source title's genres.
    //
    // It skips anything with watch progress, which is not the same as anything you
    // have watched: a series finished before Aurora existed has no progress rows at
    // all, so Breaking Bad and Chernobyl were both being offered as what to watch
    // next. A star rating is the profile saying it has already been seen.
    const nx = profiles.recommendations(profileId);
    if (nx) {
      const wanted = new Set(nx.genres || []);
      const unseen = (arr) => arr.filter((i) => !userRating(i));
      const nxStreams = wanted.size
        ? byRating(unseen(streamAll.filter((i) => (i.genres || []).some((g) => wanted.has(g)))))
        : [];
      // nothing the recommender's rows above already show
      const placed = engine ? engine.usedKeys : null;
      const fresh = (arr) => (placed ? arr.filter((i) => !placed.has(i.id) && !placed.has(i.imdbId)) : arr);
      const items = blendStreamFirst(fresh(nxStreams), fresh(unseen(nx.items)));
      if (items.length >= 3) {
        rows.push({ id: "next-watch", title: "Your Next Watch", items });
        if (placed) for (const i of items) { if (i.id) placed.add(i.id); if (i.imdbId) placed.add(i.imdbId); }
      }
    }
  }

  // Trending to Stream — bring streamable content onto Home
  if (streamAll.length >= 4) {
    rows.push({ id: "trending-stream", title: "Trending to Stream", items: dedupeByTitle(streamAll, 24) });
  }

  if (profileId) {
    const topRated = local.filter((i) => userRating(i) >= 4).sort((a, b) => userRating(b) - userRating(a));
    if (topRated.length >= 2) rows.push({ id: "top-rated", title: "Top Rated by You", items: topRated });

    // "More <genre>" for the genres picked in Settings. With the recommender
    // up, each shelf is in the person's own order (their fit first, then the
    // public rating) and skips what the rows above already show.
    const placed = recsEngine ? recsEngine.usedKeys : null;
    for (const genre of likedGenres.slice(0, 4)) {
      const items = [...local, ...streamAll]
        .filter((i) => (i.genres || []).includes(genre))
        .filter((i) => !placed || (!placed.has(i.id) && !placed.has(i.imdbId)))
        .sort((a, b) =>
          (userRating(b) - userRating(a)) ||
          (recsEngine ? recsEngine.scoreOf(b) - recsEngine.scoreOf(a) : 0) ||
          ((b.rating || 0) - (a.rating || 0)));
      if (items.length >= 3) rows.push({ id: `liked-${genre}`, title: `More ${genre}`, items: dedupeByTitle(items, 24) });
    }
  }

  // New Movies / Upcoming.
  //
  // This row used to be `byAddedDesc(movies)` under the name "New Movies", which
  // answered a different question: what arrived on the SERVER most recently. That
  // list still exists, now called Recently Added, which is what it always was.
  //
  // The trap in doing it properly is that Cinemeta's release date is the
  // THEATRICAL one, so a film that opened in cinemas last week reads as released
  // while nobody can watch it at home yet — and an announced film with no release
  // at all reads the same as one that is out. src/media/availability.js asks TMDB
  // the question that actually matters, and the two rows split on its answer.
  const thisYear = new Date().getFullYear();
  const verdict = (i) => availability.cached(i.imdbId) || {};
  // When it became gettable. For a film with a digital date that is the date; for
  // one that has no digital date but does have sources (see availability.js), the
  // theatrical date is the best proxy we have for how long it has been around.
  const availableAt = (i) => {
    const v = verdict(i);
    const at = Number.isFinite(v.homeAt) ? v.homeAt : v.streamed ? v.theatricalAt : null;
    return Number.isFinite(at) ? at : null;
  };
  const expectedAt = (i) => {
    const v = verdict(i);
    return [v.homeAt, v.theatricalAt].find((x) => Number.isFinite(x)) ?? Infinity;
  };
  const recentReleases = dedupeByTitle(
    [...hero.poolCached(), ...streamMovies].filter(
      (i) => i.type === "movie" && i.year && i.year >= thisYear - 1,
    ),
    120,
  );
  // Out now: most recently available first, so the row leads with this week's.
  const newMovies = recentReleases
    .filter((i) => availability.isReleased(i))
    .sort((a, b) => (availableAt(b) || 0) - (availableAt(a) || 0) || (b.year || 0) - (a.year || 0))
    .slice(0, 20);
  if (newMovies.length >= 4) rows.push({ id: "new-movies", title: "New Movies", items: newMovies });

  // Still to come: soonest first, because that is the only useful order for a
  // row of things you cannot watch yet.
  const upcoming = recentReleases
    .filter((i) => availability.isUpcoming(i))
    .sort((a, b) => expectedAt(a) - expectedAt(b))
    .slice(0, 20);
  if (upcoming.length >= 4) rows.push({ id: "upcoming", title: "Upcoming", items: upcoming });

  const recentlyAdded = byAddedDesc(movies).slice(0, 20);
  if (recentlyAdded.length) rows.push({ id: "recent-movies", title: "Recently Added", items: recentlyAdded });

  // Genre shelves, built from BOTH sources and mostly streams. Grouping only
  // the library gave 5-9 thin rows of the same titles seen elsewhere on the page.
  const byGenre = {};
  const groupByGenre = (arr, side) => {
    for (const item of arr) {
      for (const g of item.genres || []) {
        (byGenre[g] = byGenre[g] || { stream: [], local: [] })[side].push(item);
      }
    }
  };
  groupByGenre(local, "local");
  groupByGenre(streamAll, "stream");
  const genreSize = (g) => g.stream.length + g.local.length;
  const genreRows = Object.entries(byGenre)
    .filter(([, g]) => genreSize(g) >= 3)
    .sort((a, b) => genreSize(b[1]) - genreSize(a[1]))
    .slice(0, 6);
  for (const [genre, g] of genreRows) {
    rows.push({
      id: `genre-${genre}`,
      title: genre,
      items: blendStreamFirst(byRating(g.stream), byRating(g.local)),
    });
  }

  if (movies.length) rows.push({ id: "movies", title: "All Movies", items: movies });

  // `?slim=1` is the TV app's shape (tvStrip, below): no per-file subtitle,
  // audio and video detail and no play addresses, because it fetches /api/item
  // wherever it needs any of that.
  //
  // The browser gets the episode trees dropped too (see listEntry) — that alone
  // took this response from 1,060,613 B to ~270 KB. It was only ever left in out
  // of caution about changing the live app underneath the household; the
  // consumers turned out to all read seasons from /api/item/:id.
  const strip = req.query.slim === "1" ? tvStrip : cardStrip;
  res.json({
    hero: heroItems.map((i) => strip(i, { synopsis: true })),
    rows: orderRows(rows, profileId ? profiles.rowPrefs(profileId) : null)
      .map((r) => ({ ...r, items: r.items.map((i) => strip(i)) })),
  });
});

// Card-sized entries for the web's home rows. Measured 2026-08-23: the
// default response was 367.5 KB raw, of which 140 KB was `subtitles` arrays,
// 78 KB full synopses and ~90 KB player-only URLs — none of it rendered by a
// card (the detail page and the player both fetch /api/item themselves).
// Torrent resume entries are the exception and pass through WHOLE: their
// stored play-meta is the only copy the player can resume a stream from.
// The hero keeps its synopsis — it's the one place home prints one.
// (tv-native's ?slim=1 shape is tvStrip, below: it keeps the synopsis.)
const cardStrip = (i, { synopsis = false } = {}) => {
  if (!i) return i;
  if (typeof i.id === "string" && i.id.startsWith("torrent|")) return i;
  const {
    seasons, subtitles, audio, video, extras, files,
    url, videoUrl, downloadUrl, hlsUrl, transcodeBase, transcodeV,
    synopsis: syn,
    ...rest
  } = i;
  if (synopsis && syn) rest.synopsis = syn;
  return rest;
};

// The TV app's shape (`?slim=1`). What it always dropped — the episode trees
// and the per-file subtitle / audio / video detail — plus the
// player-only fields the website's cardStrip drops: a library title's play
// URLs and file list. Nothing on the TV reads them from a home card (the
// player and the title page both fetch /api/item); they were ~15 KB of every
// Home answer, downloaded and parsed on each launch and each return to Home.
//
// Two things it deliberately does NOT do that cardStrip does:
//  - `synopsis` STAYS on every card. The TV reads it from the card itself:
//    the title page's first paint (before /api/item answers), the hold-OK
//    peek sheet, and the description of the launcher's "Aurora" row.
//  - a `torrent|…` resume entry is still slimmed the way it always was (its
//    play URLs are kept: they are the only copy the player can resume from).
const tvStrip = (i) => {
  if (!i) return i;
  const { seasons, subtitles, audio, video, extras, audioTracks, ...rest } = i;
  if (typeof i.id === "string" && i.id.startsWith("torrent|")) return rest;
  const { files, url, videoUrl, downloadUrl, hlsUrl, transcodeBase, transcodeV, ...card } = rest;
  return card;
};

// Test-only: the home-row composer's merge rules are contracts (never drop
// unknown rows, never hero "upcoming") — pinned in test/roworder.test.js.
router._internals = { homeStamp, libraryStamp, orderRows, kidsFor, kidsGate, kidsCertOf, kidsSession: kidsDeps.session, tvStrip, cardStrip, personCredit, personOverBudget };

module.exports = router;
