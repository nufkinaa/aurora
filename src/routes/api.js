// Library API: browse, item details, search, and the composed home screen.
const path = require("path");
const express = require("express");
const scanner = require("../media/scanner");
const profiles = require("../profiles");
const discover = require("../media/discover");
const hero = require("../media/hero");
const suggest = require("../media/suggest");
const homerows = require("../media/homerows");
const readyRow = require("../media/readyrow");
const { begun } = require("../media/continuerow");
const goneTitles = require("../media/gonetitles");
const availability = require("../media/availability");
const newEpisodes = require("../media/newEpisodes");
const identity = require("../media/identity");
const scores = require("../media/scores");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
// (Three of these ran on EVERY request once a kids profile exists.)
const lazy = require("../lib/lazy");
const slices = require("../lib/slices");
const authmodeLib = lazy(require, "../lib/authmode");
const authzLib = lazy(require, "../lib/authz");
const sessionsLib = lazy(require, "../lib/sessions");
const blurupLib = lazy(require, "../lib/blurup");
const artaheadLib = lazy(require, "../media/artahead");
const imdbLib = lazy(require, "../media/imdb");
const recsLib = lazy(require, "../media/recs");
const downloadsLib = lazy(require, "../media/downloads");
const settingsLib = lazy(require, "../lib/settings");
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
const { listEntry, tidy } = require("../lib/util");
const kidsDeps = {
  closed: () => authmodeLib().get() === "closed",
  session: (req) => {
    // the first LIVE one, as the login wall reads it (lib/authz.js): a TV that was paired again
    // still sends the dead cookie, and "nobody asks" would mean "no age limit"
    const live = (sid) => (sid ? sessionsLib().get(String(sid)) : null);
    const row = live(req.headers["x-session"]) || live(authzLib().readCookie(req));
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
// What a person in Children mode may see, as a test over a title (null: everything).
const mayFor = (kid) => (kid ? (item) => kids.allowed(item, kid.maxAge, kidsCertOf) : null);
// A title hidden for having NO rating gets one asked for in the background
// (two at a time, once a week per title, only with a TMDB key) — so a kids
// profile fills up over the next loads instead of staying empty.
const askRating = (item) => {
  if (!item || typeof item !== "object") return;
  const show = item.showId ? scanner.findById(item.showId) : null;
  const t = show || item;
  const imdbId = t.imdbId || identity.imdbIdFor(t);
  if (imdbId) discover.warmCertificate(t.type === "show" || t.type === "series" ? "series" : "movie", imdbId);
};
const kidsGate = kids.createGate({
  kidsFor,
  certOf: kidsCertOf,
  itemsByArt,
  kidsOf: profiles.kidsOf, // which other profiles are kids ones, and how strict (the hop the lock allows)
  findById: (id) => scanner.findById(id),
  streamItem: (profileId, id) => profiles.getStreamItem(profileId, id),
  certByTitle: (type, title, year) => discover.certificateByTitle(type, title, year),
  onUnknown: askRating,
});
router.use(kidsGate);
// The titles under an empty search box (below) leave out what the one who asks has finished:
// asked in another person's name, they would say what that person has.
router.get("/api/popular", (req, res, next) => {
  const who = String(req.query.profile || "");
  req.query.profile = authzLib().mayActAs(req, who) ? who : "";
  next();
});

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

// The TV player's start-up numbers (lib/tvtuning.js).
router.get("/api/tv/tuning", (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.json(require("../lib/tvtuning"));
});

// A library file's keyframe times, for the TV (lib/tvkeys.js): it lands a
// resume on one, so ExoPlayer has no frames to decode unseen before the
// picture. {v: 1, keys: null} for anything it cannot read.
router.get("/api/tv/keyframes/:id", async (req, res) => {
  const out = await require("../lib/tvkeys").forItem(req.params.id).catch(() => ({ v: 1, keys: null }));
  // (none may be a drive that is still waking: the TV keeps what it may keep, and would not ask again for an hour)
  res.setHeader("Cache-Control", out.keys ? "private, max-age=3600" : "no-store");
  res.json(out);
});

// Which bytes of a library file a start at ?at=<second> reads (lib/tvkeys.js), so the TV asks
// for them early and side by side. {v: 1, reads: null} for a file it cannot say it of.
router.get("/api/tv/start/:id", async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    res.json(await require("../lib/tvkeys").forStart(req.params.id, req.query.at, undefined, { packed: req.query.pk === "1" }));
  } catch {
    res.json({ v: 1, reads: null });
  }
});

// ---------- trailers for the TV (media/trailers.js) ----------
// Which trailer a TV should play: Apple's HLS when the title has one, else the
// YouTube keys for the TV to resolve itself, else none. The site keeps its
// own YouTube embed and does not ask this.
router.get("/api/trailer", async (req, res) => {
  artaheadLib().playsTrailers(heavy.clientKey(req));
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
        googleApp: require("./auth")._internals.googleAppFor({ host: req.headers.host, mock: g.mockActive(), webId: ids.web }),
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
const shellManifests = [{ page: null, data: null }, { page: null, data: null }]; // (in packs, one by one)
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
const LATELY_MS = 45 * 24 * 3600 * 1000;
// What each person has watched lately: their history is read again when they have watched
// something more or the library moved, not everybody's whole one for every opened search.
const lately = new Map(); // profile id -> { stamp, titles: Map(title -> { id, at }) }
const latelyOf = (who) => {
  identity.ensureStamped();
  const stamp = `${profiles.signalsStamp(who)}.${scanner.index.version}.${imdbLib().version()}`;
  const kept = lately.get(who);
  if (kept && kept.stamp === stamp) return kept.titles;
  const since = Date.now() - LATELY_MS;
  const titles = new Map();
  const read = (rows, itemOf) => {
    for (const key in rows) {
      const at = (rows[key] && rows[key].updatedAt) || 0;
      if (at < since) continue;
      const item = itemOf(key);
      if (!item) continue;
      const title = item.imdbId || item.id; // (one title may lie in two folders)
      const hit = titles.get(title);
      if (!hit) titles.set(title, { id: item.id, at });
      else if (hit.at < at) hit.at = at;
    }
  };
  const { progress, titles: history } = profiles.stateOf(who);
  read(progress, (id) => {
    const played = scanner.findById(id);
    const own = played && (played.copyOf || played.showId); // (another file of a film; an episode)
    return own ? scanner.findById(own) : played;
  });
  // by title: an episode whose file was tidied away, or that was seen as a stream, of a show that is here
  const { byImdb } = identity._internals.libraryMaps();
  read(history, (key) => byImdb.get(key.split(":")[0]));
  lately.set(who, { stamp, titles });
  return titles;
};
router.get("/api/popular", (req, res) => {
  const since = Date.now() - LATELY_MS;
  const score = new Map(); // title -> { id, who: how many, last }
  for (const p of profiles.list()) {
    for (const [title, { id, at }] of latelyOf(p.id)) {
      if (at < since) continue;
      const hit = score.get(title) || { id, who: 0, last: 0 };
      hit.who++;
      hit.last = Math.max(hit.last, at);
      score.set(title, hit);
    }
  }
  // finished by the one who asks: whenever that was, whichever file or stream it was
  const me = profiles.exists(req.query.profile) ? req.query.profile : null;
  const mine = me ? profiles.getProgress(me) : {};
  const seen = (film) =>
    [...[film.id, ...(film.copies || [])].map((id) => mine[id]), me && film.imdbId && profiles.getTitleRow(me, film.imdbId)].some((r) => r && r.finished);
  const items = [];
  for (const { id } of [...score.values()].sort((a, b) => b.who - a.who || b.last - a.last)) {
    if (items.length >= 12) break;
    const item = scanner.findById(id);
    if (item.type === "movie" && seen(item)) continue;
    if (req.kidsAllows && !req.kidsAllows(item)) continue; // (the gate would leave a child what is left of these twelve)
    items.push(listEntry(item));
  }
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
// How many people a device may ask for: lib/ratelimit.js's "person" group.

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
    rating: scores.scoreOf(pub),
    inLibrary: lib ? lib.id : null,
    inList,
    watched: !!(r && r.finished),
    ...(r && !r.finished && r.duration > 0 && r.position > 30 ? { progress: Math.min(0.99, Math.round((r.position / r.duration) * 100) / 100) } : {}),
  };
};
router.get("/api/person/:id", async (req, res) => {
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

router.get("/sw-manifest.json", async (req, res) => {
  const fs = require("fs");
  const pub = path.join(__dirname, "..", "..", "public");
  // `?modules=1`: a browser without import maps loads each module by itself, from its plain address
  const single = req.query.modules === "1";
  const kept = shellManifests[single ? 1 : 0];
  // Kept for as long as the page is the same: it names every file with its version. (By the clock, a
  // device that saw an update first got the list from before it, and kept the new page with the old files.)
  let page = null;
  try { page = await require("../lib/assetver").shell(pub, "index.html"); } catch {}
  if (!page || kept.page !== page) {
    // What the app shell is made of: the page, the ONE stylesheet it loads
    // (the bundle — the six source sheets used to be listed too, 76 KB a
    // phone downloaded and nothing ever asked its cache for) and every
    // module: in its pack (lib/jspacks.js) or by itself. Listed as { url, from }:
    // kept by the worker under `url`, fetched from `from` — the content-addressed
    // address the page itself loads, so the browser's cache answers and the
    // worker's copy costs no second download.
    const files = ["/", "/index.html", "/fonts/aurora-text-latin.woff2"];
    let stamp = 0;
    let made = single ? "modules" : "";
    try {
      const assetver = require("../lib/assetver");
      const v = assetver.versionFor(path.join(pub, "css", "aurora.css"));
      files.push(v ? { url: "/css/aurora.css", from: `/css/aurora.css?v=${v}` } : "/css/aurora.css");
      made += v || "";
    } catch { files.push("/css/aurora.css"); }
    const jsassets = require("../lib/jsassets");
    const packed = new Set();
    const { soon, PATIENCE_MS } = require("../lib/jspacks");
    const packs = single ? [] : await soon(pub, require("../lib/assetver").BOOT_ENTRIES, 15 * PATIENCE_MS); // (nobody looks at a screen for this one)
    if (!packs) return res.status(503).set("Cache-Control", "no-store").json({ error: "not ready yet" }); // (a copy of a page without its packs would not open offline: the next visit asks again)
    for (const k of packs) {
      files.push({ url: k.url, from: `${k.url}?v=${k.hash}` });
      made += k.hash;
      for (const url of k.own) packed.add(url);
    }
    const walk = (dir, prefix, list) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(dir, e.name), `${prefix}/${e.name}`, list);
        else if (/\.(js|css)$/.test(e.name)) {
          if (list) {
            const url = `${prefix}/${e.name}`;
            // (nor hls.js: with no server only saved copies play, and those are files. An iPhone never loads it at all.)
            if (packed.has(url) || prefix === "/js/vendor") continue;
            const a = jsassets.asset(pub, url);
            files.push(a && !single ? { url, from: `${url}?v=${a.hash}` } : url);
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
    Object.assign(kept, { page, data: { version, files } });
  }
  res.setHeader("Cache-Control", "no-store");
  res.json(kept.data);
});

// (a disk that sleeps, a network drive that hangs: routes/stream.js)
router.use("/api/offline/:what(options|prepare|status|cancel)/:id", (req, res, next) => {
  const entry = scanner.resolve(req.params.id);
  if (!entry || !entry.path) return next();
  require("./stream").lookFirst(entry.path, req, res, next);
});

// Offline copies (media/offline.js): ask for one, then poll until ready.
// `q`: original | 1080 | 720 | 480 (default 720). `hevc=1`: this device's
// browser plays HEVC in MP4, so "original" may be a plain repackage.
// `caps=<id>`: what this device has said it plays (routes/avcaps.js); where that is the file
// itself, "original" is the file. `mc=1`: a browser with more than two speakers.
const offlineCaps = (req) => ({ hevc: req.query.hevc === "1", id: req.query.caps ? String(req.query.caps) : null, mc: req.query.mc === "1" });
router.get("/api/offline/options/:id", (req, res) => {
  // `age`: the copy carries it, so that a device with no server still knows what a child may play
  const age = kids.ageOf(kidsCertOf(scanner.findById(req.params.id)));
  res.json({ ...require("../media/offline").options(req.params.id, offlineCaps(req)), age });
});
// `a`: which of the file's sounds (0 = the first, as before; "q=720~a1" says the same)
const offlineQ = (req) => require("../media/offline").normQuality(req.query.q, req.query.a);
// (whose request it is: the same device asking twice waits for it once)
const offlineWho = (req) => ({ who: (authzLib().sessionFor(req) || {}).sessionKey || `${require("../lib/netaddr").clientIp(req)} ${req.headers["user-agent"] || ""}` });
router.post("/api/offline/prepare/:id", (req, res) => {
  res.json(require("../media/offline").prepare(req.params.id, offlineQ(req), offlineCaps(req), offlineWho(req)));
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
  res.json(require("../media/offline").cancel(req.params.id, offlineQ(req), offlineCaps(req), offlineWho(req)));
});

// Watch parties: what's on right now (the Home strip), and one party by
// code (the join route needs the item before it can open the player).
router.get("/api/party", (req, res) => {
  res.json({ parties: require("../lib/party").list(authzLib().askerId(req, req.query.profile), mayFor(kidsFor(req))) });
});
router.get("/api/party/:code", (req, res) => {
  const p = require("../lib/party").get(req.params.code, mayFor(kidsFor(req)));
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
// Built from: the library and the IMDb ids stamped on it; and, moving all day while
// anybody browses, the age ratings and the placeholders known so far.
const libraryStamp = () => `${libRev}.${scanner.index.version}.${scanner.index.enriched ? 1 : 0}.${imdbLib().version()}`;
const librarySoft = () => `${discover.stamp()}.${blurRev()}`;
// A grown-up's answer is kept ready, and may be behind by the soft part. A child's is
// filtered by those age ratings, and by its request: made when it is asked for, by all of them.
const keptAs = (req, { stamp, soft, make }, blur = blurKey(req)) => (req.kids ? { stamp: () => `${stamp()}.${soft()}` } : { stamp, soft, make: async () => { const body = await make(); return body && bodyOf(body, blur); } });
// (the bytes res.json would send: with the placeholders, for those who ask for them)
const bodyOf = (body, blur) => {
  const map = blur ? blurupLib().annotate(body) : null;
  return JSON.stringify(map ? { ...body, _blur: map } : body);
};
// Home is built from all of that plus: the billboard pool, release verdicts,
// the recommender's index, the settings, who the profiles are and their
// limits — and, for a profile, ITS OWN writes (progress, list, ratings,
// follows). Somebody else watching moves none of it. The day: the billboard
// and the sampled rows are seeded per day.
const recsRev = () => { try { return recsLib()._internals.state.gen; } catch { return 0; } };
// (…and what the household recommended to this profile: media/household.js)
const householdRev = (profileId) => { try { return householdLib().instance().stamp(profileId); } catch { return 0; } };
// (its three great sources come into memory one after another when the server starts. What
// is trending is asked for only until it is there: that compares four hundred titles with the
// library, and this runs for every kept Home, every three seconds)
let trends = false;
const homeWhole = () => `${hero.poolCached().length ? 1 : 0}${(trends = trends || !!discover.trendingCached()) ? 1 : 0}${recsRev() ? 1 : 0}`;
const homeStamp = (profileId) =>
  `${libraryStamp()}.${homeWhole()}.${settingsLib().rev}.${profiles.shapeStamp()}.${profileId ? profiles.signalsStamp(profileId) : 0}.${profileId ? householdRev(profileId) : 0}.${profileId ? downloadsLib().moved() : 0}.${scores.homeRev(profileId)}.${dayNumber()}`;
const homeSoft = () => `${librarySoft()}.${hero.poolStamp()}.${availability.stamp()}.${recsRev()}`;

// `?slim=1&type=movie|show`: one kind, and of a title only what a wall of posters draws, sorts and
// filters by. Ten thousand titles are then 3 MB in a television's memory, not 20.
const kindOf = (req) => (req.query.type === "movie" || req.query.type === "show" ? req.query.type : null);
const slimEntry = ({ id, type, title, year, cover, backdrop, genres, rating, certificate, imdbId, addedAt, duration }) =>
  ({ id, type, title, year, cover, backdrop, genres, rating, certificate, imdbId, addedAt, duration });

const libraryKept = (req, res, next) => {
  const shape = req.query.slim === "1" ? `slim-${kindOf(req) || "all"}` : "";
  const make = () => composeLibrary(req.query.slim === "1", kindOf(req));
  if (answermemo.begin(req, res, { key: `library|${shape}|${kidKey(req)}|${blurKey(req)}`, ...keptAs(req, { stamp: () => `${libraryStamp()}.${scores.libraryRev()}`, soft: librarySoft, make }) })) return;
  next();
};
// After waiting its turn: the same answer may have been composed meanwhile
// for somebody who asked a moment earlier.
const keptMeanwhile = (req, res, next) => {
  if (answermemo.recheck(req, res)) return;
  next();
};

router.get("/api/library", libraryKept, heavy.middleware(), keptMeanwhile, (req, res) => res.json(composeLibrary(req.query.slim === "1", kindOf(req))));
const composeLibrary = (slim, only) => {
  // Library items carry the IMDb id we already know for them (identity.js
  // stamps the index; a no-op unless the library or the id cache changed).
  identity.ensureStamped();
  const kind = slim ? only : null;
  return {
    movies: kind === "show" ? [] : slim ? scanner.index.movies.map(slimEntry) : scanner.index.movies,
    shows: kind === "movie" ? [] : scanner.index.shows.map(slim ? slimEntry : listEntry),
    // (when what the library holds last changed: a rescan that found nothing
    // new leaves this answer — and its validator — as it was)
    scannedAt: scanner.index.changedAt || scanner.index.scannedAt,
    enriched: scanner.index.enriched,
  };
};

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

// "Not found", with what it was and where the same title is now, when that is known: every app
// then says which title is gone and offers to get it again (media/gonetitles.js). A child's
// answer names nothing.
const goneAnswer = (req, id, item = null, now = null) => {
  if (kidsFor(req)) return { error: "Not found" };
  if (!item) return { error: "Not found", ...goneTitles.lookup(id) };
  const title = item.showId ? scanner.findById(item.showId) || item : item;
  return { error: "Not found", now, was: { imdbId: title.imdbId || null, type: item.showId ? "show" : "movie", title: title.title, ...(item.showId ? { season: item.season, episode: item.episode } : {}) } };
};

// The files of a title that are still on the disk (one on a network drive is never looked at
// here: a hung mount would hold the server).
const stillThere = async (ids) => {
  const gone = await Promise.all(ids.map((id) => {
    const entry = scanner.resolve(id);
    if (!entry) return true;
    try { const at = require("../lib/drives").onPath(entry.path); if (at && at.network) return false; } catch {}
    return goneTitles.fileGone(entry.path);
  }));
  return ids.filter((id, i) => !gone[i]);
};
// Deleted by hand since the last look: the listing hears of it now.
const lookAgain = (id) => {
  const entry = scanner.resolve(id);
  if (entry) scanner.scanOf(entry.path).then(() => require("../realtime").libraryUpdated()).catch(() => {});
};

router.get("/api/item/:id", (req, res, next) => sendItem(req, res).catch(next));
const sendItem = async (req, res) => {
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
  const who = authzLib().askerId(req, req.query.profile);
  const several = versions.forItem(id, who);
  if (several && req.query.exact !== "1") {
    if (several.chosen) {
      if ((await stillThere([several.chosen])).length) id = several.chosen;
      else lookAgain(several.chosen); // (the title's other file plays)
    }
    // (on a drive that is not answering: another one plays meanwhile)
    const away = (file) => { const e = scanner.resolve(file); return !!e && !!require("../lib/drives").unavailableFor(e.path); };
    if (away(id)) id = several.ids.find((file) => !away(file)) || id;
  }
  const item = scanner.findById(id);
  if (!item) return res.status(404).json(goneAnswer(req, req.params.id));
  let out = withOriginalAudio(profiles.realEpisodeName(item)); // ("Episode 5": its real name, when it is known)
  // (kept with a copy saved on a device: Children mode, with no server to ask. Never written
  // on `out` itself: that may still be the library's own item, which every page is made of)
  out = { ...out, age: kids.ageOf(kidsCertOf(item)) };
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
        playprep.warm(id);
        // an MP4's index: how big, and whether it comes first (the player's "stream or file?")
        const [gone, index] = await Promise.all([goneTitles.fileGone(entry.path), playprep.indexInfo(entry.path)]);
        if (gone) {
          lookAgain(id);
          return res.status(404).json(goneAnswer(req, id, item, (several && (await stillThere(several.ids))[0]) || null));
        }
        if (index) out = { ...out, index };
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
          const prep = require("../media/overnight").preparedFor(id, String(req.query.caps), play, require("./avcaps").prefsOf(req));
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
};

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
const watchedLib = lazy(require, "../media/watched");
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
      ahead: req.query.ahead === "1" && req.query.wait !== "1",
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

// Tiny seeded PRNG (mulberry32) + a (profile, day) seed: varied from day to day, and the
// same bytes within one, so a second visit is answered with a 304.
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
  // as "server dead". In closed mode a session is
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
  artaheadLib().opened(profileId);
  const slim = req.query.slim === "1";
  const key = (req.homeKey = `home|${profileId || ""}|${slim ? "slim" : "web"}|${kidKey(req)}|${blurKey(req)}`);
  // (a profile that is gone, or locked meanwhile, is not kept ready)
  const make = () => (profileId && (!profiles.exists(profileId) || profiles.isLocked(profileId)) ? null : slices.slowly(homeSteps(profileId, null, slim)));
  if (answermemo.begin(req, res, { key, ...keptAs(req, { stamp: () => homeStamp(profileId), soft: homeSoft, make }) })) return;
  next();
};

// One Home after the other, a few milliseconds at a time (lib/slices.js): thirty people coming home
// at once hold up nobody who presses Play meanwhile. Whoever asks for one that is on its way waits for it.
let homeTurn = Promise.resolve();
const homesOnWay = new Map(); // key -> the turn it is made in
const sameHome = (req, res, next) => {
  const on = homesOnWay.get(req.homeKey);
  if (!on) return next();
  on.then(() => { if (!res.destroyed && !answermemo.recheck(req, res)) sameHome(req, res, next); });
};
router.get("/api/home", homeWho, sameHome, heavy.middleware(), (req, res, next) => {
  const turn = homeTurn.then(async () => {
    if (res.destroyed || answermemo.recheck(req, res)) return;
    res.json(await slices.slowly(homeSteps(req.homeProfileId, kidsFor(req), req.query.slim === "1"), { ms: 8 }));
  }).catch((e) => { try { next(e); } catch {} }).then(() => { if (homesOnWay.get(req.homeKey) === turn) homesOnWay.delete(req.homeKey); });
  homesOnWay.set(req.homeKey, (homeTurn = turn));
});

const homeSteps = function* (profileId, kid, slim) {
  // A kids profile's rows are built from what it may see, so they are full
  // rows; the gate in front of this router still has the last word.
  const may = mayFor(kid);
  // (the gate never meets what is left out here, so its rating is asked for here)
  const fit = (list) => (may ? list.filter((i) => may(i) || askRating(i)) : list);
  const movies = fit(scanner.index.movies);
  const shows = fit(scanner.index.shows);
  const local = [...movies, ...shows];

  // Streamable titles from the cache (null until first Discover fetch). Warm it
  // in the background so it's ready next time, without blocking this response.
  const cached = discover.trendingCached();
  discover.trending().catch(() => {});
  const asStream = (m) => ({ ...m, cover: m.poster || m.cover || null, source: "stream" });
  const streamMovies = cached ? fit(cached.movies.filter((m) => !m.inLibrary)).map(asStream) : [];
  const streamShows = cached ? fit(cached.shows.filter((m) => !m.inLibrary)).map(asStream) : [];
  const streamAll = [...streamMovies, ...streamShows];
  const popular = new Set(cached ? [...cached.movies, ...cached.shows].map((m) => m.imdbId) : []);

  const ratings = profileId ? profiles.getRatings(profileId) : {};
  const likedGenres = profileId ? profiles.getLikedGenres(profileId) : [];
  // The title view: a library copy of something first watched as a stream
  // counts as watched here too, and so does a stop in the end credits.
  const progress = profileId ? profiles.getSeenView(profileId) : {};
  const streamItems = profileId ? profiles.getStreamItems(profileId) : {};
  const watched = watchedLib().watchedIndex({ progress, streamItems, titles: profileId ? profiles.stateOf(profileId).titles : {} });

  const cw = profileId ? profiles.continueWatching(profileId, { allow: may }) : [];
  // Every name of what this person has begun, finished, rated, put away or said "Not for me" to.
  const known = new Set(Object.keys(ratings));
  for (const [id, row] of Object.entries(progress)) {
    if (!begun(row) && !(row.plays > 0)) continue; // opened for a moment: Continue Watching has not got it either
    known.add(id);
    const file = scanner.findById(id);
    if (file && file.showId) known.add(file.showId); // mid-way through it: that is Continue Watching's
    if (streamItems[id] && streamItems[id].imdbId) known.add(streamItems[id].imdbId);
  }
  for (const i of cw) for (const k of [i.id, i.imdbId, i.showId]) if (k) known.add(k);
  if (profileId) {
    for (const more of [() => recsLib().touchedBy(profileId), () => householdLib().instance().dismissedBy(profileId)]) {
      try { for (const k of more()) known.add(k); } catch {}
    }
  }
  const listed = profileId ? profiles.getWatchlist(profileId).map((e) => (typeof e === "string" ? e : e.imdbId || e.id)) : [];
  yield;

  // ---- the rows, in reading order (media/homerows.js decides who gets in) ----
  const mine = [];
  let engine = null;
  // What the large picture suggests today: media/suggest.js.
  hero.warm().catch(() => {}); // (its day's pool: read from memory here, filled for next time)
  const day = dayNumber();
  const who = `${profileId || ""}|${kid ? kid.maxAge : ""}`;
  const gone = (i) => known.has(i.id) || known.has(i.imdbId) || !!(may && !may(i));
  const cardFor = (key) => recsLib().cardFor(key) || scanner.findById(key) || [...hero.poolCached(), ...streamAll].find((i) => suggest.keyOf(i) === key) || null;
  let lead = suggest.held(who, day, { gone, cardFor });
  if (profileId) {
    // `live`: these cards are the person's own playing state, not a ranking.
    // A device that merges a new answer into what it shows takes this row as
    // the server sends it (public/js/homeMerge.js), so a finished film never
    // stays beside its successor. Each card names its series (`seriesKey`).
    mine.push({ id: "continue", title: "Continue Watching", items: cw, live: true });
    // What they asked for and that has come since (media/readyrow.js)
    if (!kid) mine.push(() => readyRow.rowFor(profileId, { cw, progress }));

    // Next for you: a new episode of a show you follow, and the next film of a
    // series you are in the middle of. Both read caches only.
    mine.push(() => {
      const catalogue = new Map();
      for (const item of [...hero.poolCached(), ...streamAll, ...local]) {
        if (item.id) catalogue.set(item.id, item);
        if (item.imdbId) catalogue.set(item.imdbId, item);
      }
      const follow = { watchlist: profiles.getWatchlist(profileId), ratings, catalogue };
      newEpisodes.warm(follow).catch(() => {});
      const whole = may ? { cap: Infinity, limit: Infinity } : {}; // (a child's: chosen from all of them, not left over from the first few)
      let films = [];
      try {
        const used = new Set(cw.flatMap((i) => [i.imdbId, i.id]).filter(Boolean));
        films = require("../media/franchises/service").homeRow(profileId, { used, ...whole });
      } catch (e) {
        console.warn("[franchises] home row failed:", e && e.message ? e.message : e);
      }
      return { id: "new-episodes", title: "Next for you", min: 1, items: fit([...newEpisodes.select({ ...follow, watched, ...whole }), ...films]) };
    });

    // From people you know (routes/household.js: up to 15, by how many
    // recommended each; `more` when there are more than that)
    mine.push(() => {
      try {
        const row = householdRoutes()._internals.homeRow(profileId, { slim });
        return row && { ...row, min: 1 };
      } catch (e) {
        console.warn("[household] home row failed:", e && e.message ? e.message : e);
        return null;
      }
    });

    yield;
    // The recommender (media/recs). It answers null until its index is in
    // memory, a moment after a start, and for a person it knows nothing about.
    try {
      engine = yield* recsLib().homeRowSteps({
        profileId,
        used: [...lead.map((x) => x.key), ...listed, ...known]
          .filter((k) => typeof k === "string" && k),
        allow: may,
        allowKey: kid ? String(kid.maxAge) : "",
        lead: suggest.COUNT - lead.length,
        ready: suggest.canStart,
        said: lead.map((x) => x.why).filter(Boolean),
        popular,
      });
      if (engine) lead.push(...engine.lead.map((card) => ({ key: suggest.keyOf(card), why: card.why, card })));
    } catch (e) {
      console.warn("[recs] home rows failed:", e && e.message ? e.message : e);
    }
  }
  yield;
  if (lead.length < suggest.COUNT) {
    lead = suggest.fill(lead, {
      who, day, gone, cardFor, listed, local, streamAll, random: dailyRandom(profileId),
      below: engine ? engine.usedKeys : null, about: { ratings, likedGenres, progress, streamItems, watched },
      popular, fact: (card, said) => recsLib().factOfCard(card, { allow: may, popular }, said),
    });
  }
  suggest.keep(who, day, lead);
  yield;
  const { picked, why, other, themes } = homerows.placesFor(engine ? engine.rows : [], day);

  // New movies. Cinemeta's date is the one in CINEMAS, when nobody can watch it
  // at home yet, so media/availability.js asks TMDB what matters and the two
  // rows split on its answer. Films this server fetched lately that came out
  // lately belong here too.
  const thisYear = new Date().getFullYear();
  const verdict = (i) => availability.cached(i.imdbId) || {};
  // When it became gettable: the digital date, or the one in cinemas for a film
  // that has sources without one.
  const since = (i) => {
    const v = verdict(i);
    const at = Number.isFinite(v.homeAt) ? v.homeAt : v.streamed ? v.theatricalAt : null;
    return Number.isFinite(at) ? at : i.addedAt || 0;
  };
  const expected = (i) => {
    const v = verdict(i);
    return [v.homeAt, v.theatricalAt].find((x) => Number.isFinite(x)) ?? Infinity;
  };
  const recent = [...movies, ...fit(hero.poolCached()), ...streamMovies].filter((i) => i.type === "movie" && (i.year >= thisYear - 1 || availability.isUpcoming(i)));

  const shelves = [...themes, ...homerows.genreShelves([...local, ...streamAll], likedGenres, { scoreOf: engine && engine.scoreOf })];
  const byTurns = streamMovies.length > streamShows.length ? streamMovies.flatMap((m, i) => [m, streamShows[i]]) : streamShows.flatMap((s, i) => [streamMovies[i], s]);
  const rows = homerows.compose([
    ...mine,
    picked,
    why,
    () => ({ id: "new-movies", title: "New movies", items: recent.filter((i) => scanner.findById(i.id) || availability.isReleased(i)).sort((a, b) => since(b) - since(a) || b.year - a.year) }),
    { id: "trending-stream", title: "Popular now", items: byTurns.filter(Boolean) },
    shelves[0],
    other,
    shelves[1],
    () => ({ id: "upcoming", title: "Coming soon", items: recent.filter((i) => availability.isUpcoming(i)).sort((a, b) => expected(a) - expected(b)) }),
    ...shelves.slice(2),
    // A small library, or a child's: too few of anything for a row of their own.
    (n) => (n < 3 ? { id: "all", title: "Movies and shows", min: 1, items: [...local, ...fit(hero.poolCached()), ...streamAll] } : null),
  ]);

  // `?slim=1` is the TV app's shape (tvStrip, below): no per-file subtitle,
  // audio and video detail and no play addresses, because it fetches /api/item
  // wherever it needs any of that.
  //
  // The browser gets the episode trees dropped too (see listEntry) — that alone
  // took this response from 1,060,613 B to ~270 KB. It was only ever left in out
  // of caution about changing the live app underneath the household; the
  // consumers turned out to all read seasons from /api/item/:id.
  const strip = slim ? tvStrip : cardStrip;
  const home = {
    hero: suggest.cardsOf(lead, recsLib().lengthOf).map((i) => scores.scored(strip(i, { synopsis: true }))),
    rows: rows.map((r) => ({ ...r, items: r.items.map((i) => scores.scored(strip(i))) })),
  };
  scores.onHome(profileId, [...home.hero, ...home.rows.flatMap((r) => r.items)]);
  return home;
};
// (for the pictures: nothing when what Home is built from has not moved since `last`
// was told, nor for a child's, whose Home needs a request to know its limit)
artaheadLib().init({
  home: (profileId, last) => {
    if (!profiles.exists(profileId) || profiles.isLocked(profileId) || profiles.kidsOf(profileId)) return null;
    const stamp = `${homeStamp(profileId)}.${homeSoft()}`;
    if (last.get(profileId) === stamp) return null;
    last.set(profileId, stamp);
    return slices.slowly(homeSteps(profileId, null, true));
  },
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

router._internals = { slimEntry, homeStamp, libraryStamp, kidsFor, mayFor, kidsGate, kidsCertOf, kidsSession: kidsDeps.session, tvStrip, cardStrip, personCredit };

module.exports = router;
