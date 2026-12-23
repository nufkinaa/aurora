// "What do we watch tonight?": the routes. The sessions are lib/grouppick.js, the
// deck and the group score media/groupdeck.js.
//
// Every route acts AS the profile in the address and is guarded like that profile's
// own data (routes/profiles.js `gate`), so only the household takes part, and only
// as themselves. `device` (body or query) tells one device of a person from another;
// `app` is "tv" | "phone" | "web".
//
//   GET  /api/profiles/:id/group/options                 -> { tutorialSeen, moods, lengths, kinds, limits }
//   POST /api/profiles/:id/group/tutorial { seen }       -> { tutorialSeen }   the first-time explanation, once per person
//   POST /api/profiles/:id/group        { settings, device, role, app }  -> { session }   start one
//   POST /api/profiles/:id/group/join   { code, device, role, app }      -> { session }
//   GET  /api/profiles/:id/group/:code?device=                           -> { session }
//   POST /api/profiles/:id/group/:code/settings { device, settings }     -> { session }   host, lobby
//   POST /api/profiles/:id/group/:code/role     { device, role }         -> { session }   "Swipe on the TV too"
//   POST /api/profiles/:id/group/:code/start    { device }               -> { session }   host: deal the deck
//   POST /api/profiles/:id/group/:code/vote     { device, key, verdict } -> { ok, answered, of }
//   GET  /api/profiles/:id/group/:code/search?q=&device=                 -> { results: [card + { inDeck }] }
//   POST /api/profiles/:id/group/:code/add      { device, title }        -> { ok, key, already? }
//   POST /api/profiles/:id/group/:code/finish   { device }               -> { session }   host: result now
//   POST /api/profiles/:id/group/:code/extend   { device }               -> { session }   host: one more minute
//   POST /api/profiles/:id/group/:code/pick     { device, index }        -> { session }   "Something else"
//   POST /api/profiles/:id/group/:code/again    { device }               -> { session }   anyone: another round
//   POST /api/profiles/:id/group/:code/choose   { device, key }          -> { session }   Play was pressed
//   POST /api/profiles/:id/group/:code/ai       { device }               -> { session }   "Let Aurora pick": the vibes
//   POST /api/profiles/:id/group/:code/vibe     { device, moods, text }  -> { session }   this seat's vibe right now
//   POST /api/profiles/:id/group/:code/ask      { device }               -> { session }   host: ask now · anyone: something else
//   POST /api/profiles/:id/group/:code/leave    { device }               -> { ok }
//   POST /api/profiles/:id/group/:code/end      { device }               -> { ok }        host
//
// A session is in memory only. The live socket says when it changed (`group_update {
// code, rev }`, realtime.js); clients then ask again.
//
// FRESH CARDS. Every card dealt is remembered for everyone in the room
// (lib/groupdealt.js) and never dealt to any of them again, not on a later night
// either. The candidates are the library, the recommender's index, the well-known
// list and the catalogue's cached trending and "new" shelves (media/discover.js,
// warmed when a session opens). When nothing fresh is left the room is told so,
// never handed old cards.
//
// LET AURORA PICK (media/groupai.js). Every voting seat says its vibe; one model
// call picks about three titles from a numbered list built here by the SAME rules as
// a deck, and every pick is checked again here before the room sees it. What was
// shown is remembered like a dealt card.
"use strict";
const express = require("express");
const profiles = require("../profiles");
const scanner = require("../media/scanner");
const grouppick = require("../lib/grouppick");
const groupdeck = require("../media/groupdeck");
const groupdealt = require("../lib/groupdealt");
const config = require("../config");
const tax = require("../media/recs/taxonomy");
const lazy = require("../lib/lazy");
const slices = require("../lib/slices");
const profilesRoutes = lazy(require, "./profiles");
const apiRoutes = lazy(require, "./api");
const recsLib = lazy(require, "../media/recs");
const rankLib = lazy(require, "../media/recs/rank");
const identityLib = lazy(require, "../media/identity");
const wellknownLib = lazy(require, "../media/wellknown");
const tastedeckLib = lazy(require, "../media/tastedeck");
const searchLib = lazy(require, "../media/search");
const kidsLib = lazy(require, "../lib/kids");
const discoverLib = lazy(require, "../media/discover");
const availabilityLib = lazy(require, "../media/availability");
const groupai = require("../media/groupai");

const router = express.Router();
const gate = (req, res, next) => profilesRoutes()._internals.gate(req, res, next);

const actorOf = (req) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  return { profileId: req.params.id, name: (p && p.name) || "Someone", avatar: (p && p.avatar) || null, avatarImage: (p && p.avatarImage) || null, color: (p && p.color) || null };
};
const deviceOf = (req) => String((req.body && req.body.device) || req.query.device || "").slice(0, 40);
const send = (res, r) => {
  if (r && r.error) return res.status(r.status || 400).json({ error: r.error });
  res.json(r);
};

// ---------- the candidates ----------
// Thousands of them, for a deck of twenty: whatever only a card needs (its line) is worked
// out when the card is made (cardOut).
const idOf = (it) => {
  try { return it.imdbId || identityLib().imdbIdFor(it) || null; } catch { return null; }
};
const entriesNow = () => { try { const recs = recsLib(); return recs.ready() ? recs._internals.state.entries : null; } catch { return null; } };

// The library as candidates: always in (it plays now).
const libraryCand = (it, entries) => {
  if (!it || !it.id || !it.title) return null;
  const imdbId = idOf(it);
  const e = imdbId && entries ? entries.get(imdbId) : null;
  return {
    key: `lib:${it.id}`,
    id: it.id,
    ...(imdbId ? { imdbId } : {}),
    type: it.type === "show" ? "show" : "movie",
    title: it.title,
    year: it.year || null,
    poster: it.cover || null,
    backdrop: it.backdrop || null,
    genres: tax.canonGenres(it.genres || []).slice(0, 3),
    themes: e && e.v ? e.v.themes : null,
    runtime: (it.type !== "show" && it.duration > 0 ? Math.round(it.duration / 60) : null) || (e && e.rec.rt) || null,
    rating: it.rating || (e && e.rec.va) || null,
    about: it.synopsis || (e && e.rec.ov) || "",
    certificate: it.certificate || null,
    lib: true,
    pop: 0.5,
  };
};

// The catalogue as candidates, one after the other: the recommender's index (when it is in
// memory), the shelves, the well-known list. A title can come more than once.
// `only`: just this IMDb id.
const catalogueCands = function* (entries, only = null) {
  const now = Date.now();
  // a film still only in cinemas is not one for tonight (media/availability.js;
  // a film it knows nothing about counts as released, as on Home)
  const out = (type, m) => { try { return type !== "movie" || availabilityLib().isReleased({ imdbId: m.imdbId, type, year: m.year }, now); } catch { return true; } };
  const real = (m) => !!m && (only ? m.imdbId === only : /^tt\d{4,12}$/.test(m.imdbId || "")) && !!m.poster && !!m.title;
  const typeOf = (m) => (m.type === "show" || m.type === "series" ? "show" : "movie");
  if (entries) {
    let list = [];
    try { list = recsLib()._internals.candidatesFor(now, null); } catch {}
    for (const e of list) {
      const r = e.rec;
      if (!r || (only && r.id !== only) || !r.poster || !r.title) continue;
      yield {
        key: r.id, imdbId: r.id, type: r.k === "tv" ? "show" : "movie", title: r.title, year: r.year || null,
        poster: r.poster, backdrop: r.backdrop || null, genres: tax.canonGenres(r.g || []).slice(0, 3),
        themes: e.v ? e.v.themes : null, runtime: r.rt || null, rating: r.va ? Math.round(r.va * 10) / 10 : null,
        about: r.ov || "", lib: false,
        pop: Math.max(0, Math.min(1, Math.log10(1 + (r.vc || 0)) / 5)),
        ...(r.cert ? { certificate: r.cert } : {}),
      };
    }
  }
  // what is new and popular now: the catalogue's trending list and the
  // shelves Browse has fetched (cached only: nothing waits on the network)
  const lists = [];
  try {
    const t = discoverLib().trendingCached() || {};
    lists.push([t.movies || [], "movie"], [t.shows || [], "show"]);
  } catch {}
  try { lists.push([discoverLib().catalogCachedItems() || [], null]); } catch {}
  for (const [list, kind] of lists) {
    for (let i = 0; i < list.length; i++) {
      const m = list[i];
      if (!real(m)) continue;
      const type = kind || typeOf(m);
      if (!out(type, m)) continue;
      const e = entries ? entries.get(m.imdbId) : null;
      yield {
        key: m.imdbId, imdbId: m.imdbId, type, title: m.title, year: m.year || null, poster: m.poster,
        ...(m.backdrop ? { backdrop: m.backdrop } : {}),
        genres: tax.canonGenres(m.genres || []).slice(0, 3), themes: e && e.v ? e.v.themes : null,
        runtime: (e && e.rec.rt) || null, rating: m.rating || (e && e.rec.va) || null, lib: false,
        pop: kind ? Math.max(0.3, 1 - i / Math.max(1, list.length)) : 0.5,
        about: m.synopsis || (e && e.rec.ov) || "",
      };
    }
  }
  // the "Swipe your taste" pool: the catalogue's best-known titles
  let known = [];
  try { known = wellknownLib().all(); } catch {}
  for (const k of known) {
    if (!real(k)) continue;
    const type = typeOf(k);
    const depth = type === "show" ? 1000 : 1500;
    if (!(k.k < depth) || !out(type, k)) continue;
    const e = entries ? entries.get(k.imdbId) : null;
    yield {
      key: k.imdbId, imdbId: k.imdbId, type, title: k.title, year: k.year || null, poster: k.poster,
      genres: tax.canonGenres(k.genres || []).slice(0, 3), themes: e && e.v ? e.v.themes : null,
      runtime: (e && e.rec.rt) || null, rating: k.rating || null, lib: false, pop: 1 - k.k / depth, known: true,
      about: (e && e.rec.ov) || "",
    };
  }
};

// What a person has PROBABLY SEEN (or already knows): a Pick-together deck is for
// discoveries. Ids (library ids and IMDb ids) of:
//   - anything started or watched (progress, also an episode for its series; stream
//     plays; the title rows), finished films;
//   - rated, loved, "Not for me" in Swipe your taste; on My List;
//   - removed from a row on Home.
// A very famous catalogue title with none of these is presumed seen too
// (media/groupdeck.js FAMOUS_POP) unless the person said "Haven't seen" to it
// (unseenOf).
const seenOf = (pid) => {
  const out = new Set();
  const st = profiles.stateOf(pid) || {};
  const addKey = (k) => {
    if (!k) return;
    const key = String(k).split(":")[0];
    if (key.startsWith("torrent|")) return; // (its title: the stream items, below)
    if (key.startsWith("stream|")) { out.add(key.split("|")[1]); return; }
    out.add(key);
    const it = scanner.findById(key);
    if (!it) return;
    if (it.showId) out.add(it.showId); // an episode: its series
    const show = it.showId ? scanner.findById(it.showId) : it;
    if (show && show.imdbId) out.add(show.imdbId);
  };
  for (const rows of [st.progress, st.titles, st.ratings, st.dismissed, st.upNextDismissed]) for (const k of Object.keys(rows || {})) addKey(k);
  for (const sm of Object.values(st.streamItems || {})) if (sm && sm.imdbId) out.add(sm.imdbId);
  for (const t of st.likedTitles || []) { if (t && t.imdbId) out.add(t.imdbId); if (t && t.id) addKey(t.id); }
  for (const t of st.dislikedTitles || []) if (t && t.imdbId) out.add(t.imdbId);
  for (const e of st.watchlist || []) { const k = typeof e === "string" ? e : e && (e.imdbId || e.id); if (k) addKey(k); }
  return out;
};
// "Haven't seen" in Swipe your taste: said NOT seen, so a famous title is fine for them.
const unseenOf = (pid) => {
  const out = new Set();
  try { for (const t of profiles.getTasteSkipped(pid) || []) if (t && t.imdbId) out.add(t.imdbId); } catch {}
  return out;
};

// One voter's fit for a candidate -> (candidate) => number | null. The recommender's own
// score (rank.scoreSteps) for a person it knows; else the genres they said they like and
// their loved titles' genres. `list`: the candidates the index knows, as its own entries.
const fitSteps = function* (pid, list) {
  const recs = recsLib();
  if (recs.ready()) {
    try {
      const model = recs._internals.modelFor(pid);
      if (model && model.mass >= rankLib().COLD_MASS) {
        const fits = new Map();
        for (const s of yield* rankLib().scoreSteps(model, list, {})) fits.set(s.id, s.fit);
        return (c) => fits.get(c.imdbId);
      }
    } catch { return () => null; }
  }
  const liked = new Map();
  const add = (genres, w) => { for (const g of tax.canonGenres(genres || [])) liked.set(g, (liked.get(g) || 0) + w); };
  for (const g of profiles.getLikedGenres(pid) || []) add([g], 1);
  for (const t of profiles.getLikedTitles(pid) || []) {
    const it = t.id ? scanner.findById(t.id) : null;
    add((it && it.genres) || t.genres, 0.5);
  }
  for (const t of profiles.getDislikedTitles(pid) || []) add(t.genres, -0.5);
  if (!liked.size) return () => null;
  return (c) => {
    const gs = c.genres || [];
    return gs.length ? gs.reduce((v, g) => v + (liked.get(g) || 0), 0) / gs.length : null;
  };
};

// The strictest kids limit in the room: a kids profile among the people in it (a TV that
// only shows the room is one of them), or what a device asked with (roomKids).
const allowFor = (code) => {
  const ages = grouppick.peopleOf(code).map((pid) => (profiles.kidsOf(pid) || {}).maxAge);
  ages.push(roomKids.get(grouppick._internals.tidyCode(code)));
  const known = ages.filter((a) => typeof a === "number");
  if (!known.length) return null;
  const maxAge = Math.min(...known);
  const certOf = apiRoutes()._internals.kidsCertOf;
  const kids = kidsLib();
  return (c) => {
    const item = c.id ? scanner.findById(c.id) || c : { imdbId: c.imdbId, type: c.type, title: c.title, year: c.year, certificate: c.certificate || null };
    return kids.allowed(item, maxAge, certOf);
  };
};
// The strictest kids limit any device in the room has asked with (req.kids). In memory,
// like the sessions.
const roomKids = new Map(); // code -> maxAge
const noteKids = (req, code) => {
  const a = req && req.kids && typeof req.kids.maxAge === "number" ? req.kids.maxAge : null;
  if (a == null) return;
  const had = roomKids.get(code);
  roomKids.set(code, had == null ? a : Math.min(had, a));
  // (the sessions are gone after an evening: so is what was noted for them)
  if (roomKids.size > 100) for (const k of roomKids.keys()) if (!grouppick._internals.sessions.has(k)) roomKids.delete(k);
};

const firstSentence = (t) => {
  try { return tastedeckLib()._internals.firstSentence(t); } catch { return String(t || "").slice(0, 140); }
};
const cardOut = (c) => ({
  key: c.key,
  ...(c.id ? { id: c.id } : {}),
  ...(c.imdbId ? { imdbId: c.imdbId } : {}),
  type: c.type,
  title: c.title,
  year: c.year || null,
  poster: c.poster || null,
  ...(c.backdrop ? { backdrop: c.backdrop } : {}),
  genres: c.genres || [],
  ...(c.runtime ? { runtime: c.runtime } : {}),
  ...(c.rating ? { rating: c.rating } : {}),
  line: firstSentence(c.about),
  ...(c.certificate ? { certificate: c.certificate } : {}), // (for a child who comes later: grouppick.keepTo)
  lib: !!c.lib,
  groupFit: c.groupFit || 0,
  seenBy: c.seenBy || [],
});

// The deck for the people in this session right now: { cards, dry }. `dry`:
// something fits the choices, but all of it was dealt to this room before.
const DRY = "You've been dealt every title that fits these choices — try another mood, another length, or shows instead of movies";
const SEEN_FILL = "Running out of titles none of you has seen for these choices — the last cards are ones someone here has seen";
// The candidates for this room by its rules: the pool (films / series, the mood
// unless `anyMood`, the length), the strictest kids limit, never what this room was
// dealt (or `exclude`), and each voter's fit; plus whose "seen" counts. Shared by
// the deck and "Let Aurora pick". A step at a time (lib/slices.js): for a full room it is
// hundreds of milliseconds, and somebody else is watching a film.
const poolSteps = function* (code, { exclude = new Set(), anyMood = false } = {}) {
  const voters = grouppick.votersOf(code);
  const dealt = groupdealt.dealtFor(grouppick.peopleOf(code));
  const used = (c) => exclude.has(c.key) || dealt.has(c.key) || (c.imdbId && (exclude.has(c.imdbId) || dealt.has(c.imdbId)));
  const settings = grouppick.settingsOf(code) || {};
  const entries = entriesNow();
  const allow = allowFor(code);
  // filter first (cheap), then ask each person's fit only for what is left
  const first = new Map(); // key -> the card that came first
  const lately = new Date().getFullYear() - 1;
  const allowed = [];
  let fitting = 0;
  let n = 0;
  const take = (c) => {
    if (!c) return;
    const had = first.get(c.key);
    // (only the well-known list says what everybody has seen: groupdeck.js FAMOUS_POP)
    if (had && c.known && c.pop >= groupdeck.FAMOUS_POP && !(had.year >= lately)) { had.known = true; had.pop = c.pop; }
    if (had) return;
    first.set(c.key, c);
    if (!(settings.kind === "both" || c.type === settings.kind)) return;
    if ((!anyMood && !groupdeck.moodMatch(c, settings.mood)) || !groupdeck.lengthOk(c, settings.length)) return;
    if (allow && !allow(c)) return;
    fitting++;
    if (!used(c)) allowed.push(c);
  };
  for (const it of scanner.allItems()) { take(libraryCand(it, entries)); if (++n % 32 === 0) yield; }
  for (const c of catalogueCands(entries)) { take(c); if (++n % 32 === 0) yield; }
  if (!allowed.length) return { allowed, fitting, voters, settings, allow, used };
  const list = entries ? [...new Set(allowed.map((c) => entries.get(c.imdbId)).filter(Boolean))] : [];
  const fits = new Map();
  for (const pid of voters) { yield; fits.set(pid, yield* fitSteps(pid, list)); }
  // whose "seen" counts: everyone in the room, the screen's person too
  const room = [...new Set([...voters, ...grouppick.peopleOf(code)])];
  const seen = new Map();
  for (const pid of room) { yield; seen.set(pid, seenOf(pid)); }
  const unseen = new Map(room.map((pid) => [pid, unseenOf(pid)]));
  const fitOf = (pid, c) => { const f = fits.has(pid) ? fits.get(pid)(c) : null; return f == null ? null : f; };
  return { allowed, fitting, voters, settings, allow, used, room, seen, unseen, fitOf };
};
const deckSteps = (p, more) => groupdeck.buildDeckSteps({
  pool: p.allowed, voters: p.voters, room: p.room, fitOf: p.fitOf,
  seenOf: (pid) => p.seen.get(pid), unseenOf: (pid) => p.unseen.get(pid),
  settings: p.settings, ...more,
});
const dealSteps = function* (code, { exclude } = {}) {
  const p = yield* poolSteps(code, { exclude });
  if (!p.allowed.length) return { cards: [], dry: p.fitting > 0 };
  const cards = yield* deckSteps(p, { seed: `${code}|${Date.now()}|${Math.random()}` });
  // the unseen ran short: some cards are ones someone here has seen — said plainly
  const seenFill = cards.some((c) => c.seenBy && c.seenBy.length);
  return { cards: cards.map(cardOut), dry: false, notice: seenFill ? SEEN_FILL : null };
};
// Who and what a deal is for: when that changed while it was worked out (somebody came in),
// it is worked out again.
const dealFor = async (code, again = false) => {
  const about = () => JSON.stringify([grouppick.peopleOf(code), grouppick.votersOf(code), grouppick.settingsOf(code)]);
  for (let i = 0; ; i++) {
    const was = about();
    const deal = await slices.slowly(dealSteps(code, again ? { exclude: grouppick.shownOf(code) } : {}));
    if (about() === was || i >= 3) return deal;
  }
};
// The deck just dealt (or a card added mid-round): remembered for everyone in the room.
const rememberDeal = (code, cards) => {
  try { groupdealt.remember(grouppick.peopleOf(code), cards || []); } catch {}
};
// The catalogue's new and popular shelves, fetched in the background while
// the room gathers (a no-op when they are fresh, or when online lookups are off).
const warmShelves = () => {
  if (!config.ONLINE_METADATA) return;
  try {
    const d = discoverLib();
    d.trending().catch(() => {});
    d.catalog({ type: "movie", category: "new" }).catch(() => {});
    d.catalog({ type: "show", category: "new" }).catch(() => {});
  } catch {}
};

// ---------- "Let Aurora pick" ----------
// The numbered list the model reads: the room's candidates ranked for these people
// (groupdeck.buildDeck, mood "any"), and the same for each vibe the seats said,
// interleaved, nothing anyone here has seen, at most LIST_MAX.
const aiSteps = function* (code, room) {
  const p = yield* poolSteps(code, { exclude: room.shown, anyMood: true });
  if (!p.allowed.length) return { cands: [], p };
  const vibes = [];
  for (const s of room.seats) for (const id of s.vibe.moods) if (!vibes.includes(id)) vibes.push(id);
  const groups = [null, ...vibes];
  const per = Math.max(8, Math.ceil(groupai.LIST_MAX / groups.length) + 2);
  const seed = `${code}|ai|${room.askId}|${Math.random()}`;
  const lists = [];
  for (const v of groups) {
    const pool = v ? p.allowed.filter((c) => groupai.vibeMatch(c, v)) : p.allowed;
    const deck = yield* deckSteps(p, { pool, settings: { ...p.settings, mood: "any" }, n: per, seed: `${seed}|${v || "any"}` });
    lists.push(deck.filter((c) => !(c.seenBy && c.seenBy.length)));
  }
  const out = [];
  const taken = new Set();
  for (let i = 0; out.length < groupai.LIST_MAX && lists.some((l) => i < l.length); i++) {
    for (const l of lists) {
      const c = l[i];
      if (!c || out.length >= groupai.LIST_MAX) continue;
      if (taken.has(c.key) || (c.imdbId && taken.has(c.imdbId))) continue;
      taken.add(c.key);
      if (c.imdbId) taken.add(c.imdbId);
      out.push(c);
    }
  }
  // each seat's own fit, as a share of these candidates (its person's raw fit, ranked)
  const pct = new Map(); // profileId -> Map key -> 0..1
  for (const pid of new Set(room.seats.map((s) => s.profileId))) {
    const ranked = groupdeck._internals.percentiles(out.map((c) => p.fitOf(pid, c)));
    pct.set(pid, new Map(out.map((c, i) => [c.key, ranked[i]])));
  }
  const cands = out.map((c, i) => ({ ...c, cid: `c${i + 1}`, fits: room.seats.map((s) => pct.get(s.profileId).get(c.key)) }));
  return { cands, p };
};

// The room's rule, asked once more of every title the model chose: on the
// list is not enough — the kids limit, the kind, never dealt, nobody has seen it.
const aiCheck = (p, settings) => (c) => {
  if (!c || !c.title || (!c.id && !c.imdbId)) return false;
  if (!(settings.kind === "both" || c.type === settings.kind)) return false;
  if (!groupdeck.lengthOk(c, settings.length)) return false;
  if (p.allow && !p.allow(c)) return false;
  if (p.used(c)) return false;
  for (const pid of p.room || []) {
    const set = p.seen.get(pid);
    if (set && (set.has(c.imdbId) || (c.id && set.has(c.id)))) return false;
  }
  return true;
};

const asking = new Set(); // "code|askId": one call per ask
const runAsk = async (code, askId) => {
  const id = `${code}|${askId}`;
  if (asking.has(id)) return;
  asking.add(id);
  try {
    const room = grouppick.aiRoom(code);
    if (!room || room.phase !== "thinking" || room.askId !== askId) return;
    let picks = [];
    let source = "none";
    let note = groupai.NOTHING;
    try {
      const { cands, p } = await slices.slowly(aiSteps(code, room));
      const seats = room.seats.map((s, i) => {
        const first = room.seats.findIndex((o) => o.profileId === s.profileId);
        return { token: `P${i + 1}`, name: s.name, vibe: s.vibe, taste: first === i ? groupai.tasteOf(s.profileId) : "", ...(first !== i ? { sameAs: `P${first + 1}` } : {}) };
      });
      const kids = !!(p.allow);
      const r = await groupai.pickFor({ seats, cands, settings: room.settings, kids, check: cands.length ? aiCheck(p, room.settings) : () => false });
      const nameOf = new Map(seats.map((s) => [s.token, s.name]));
      // (a child may have come in while the model thought)
      const allow = allowFor(code);
      picks = r.picks.filter((x) => !allow || allow(x.cand)).map((x) => ({ key: x.cand.key, card: cardOut({ ...x.cand, seenBy: [] }), why: x.why, for: x.for.map((t) => nameOf.get(t)).filter(Boolean) }));
      source = r.source;
      note = picks.length ? r.note : groupai.NOTHING;
    } catch (e) {
      console.warn(`[groupai] the ask failed: ${(e && e.message) || e}`);
    }
    const done = grouppick.aiResult(code, askId, { picks, source, note });
    if (done && done.ok) rememberDeal(code, picks.map((x) => x.card));
  } finally {
    asking.delete(id);
  }
};
grouppick.configure({ onAsk: (code, askId) => { setImmediate(() => { runAsk(code, askId).catch(() => {}); }); } });

// A title someone asked to add, as a card: a library id is looked up, a catalogue
// title comes from the search's own records, never from the client's words.
const titleCard = (raw, code) => {
  if (!raw || typeof raw !== "object") return null;
  let card = null;
  if (typeof raw.id === "string" && raw.id && !raw.id.startsWith("torrent|")) {
    let item = scanner.findById(raw.id);
    if (item && item.showId) item = scanner.findById(item.showId) || item; // an episode stands for its show
    if (!item || (item.type !== "movie" && item.type !== "show")) return null;
    card = libraryCand(scanner.allItems().find((x) => x.id === item.id), null);
  } else if (/^tt\d{4,12}$/.test(String(raw.imdbId || ""))) {
    const imdbId = String(raw.imdbId);
    card = libraryCand(scanner.allItems().find((it) => it && it.id && it.title && idOf(it) === imdbId), null) ||
      catalogueCands(entriesNow(), imdbId).next().value || null;
    if (!card) {
      // a title the search found that neither list holds: what the search knows of it
      const type = raw.type === "show" ? "show" : "movie";
      const title = String(raw.title || "").replace(/\s+/g, " ").trim().slice(0, 120);
      if (!title) return null;
      const poster = typeof raw.poster === "string" && /^(https:\/\/|\/img\/)/.test(raw.poster) ? raw.poster.slice(0, 400) : null;
      card = { key: imdbId, imdbId, type, title, year: parseInt(raw.year, 10) || null, poster, genres: tax.canonGenres(Array.isArray(raw.genres) ? raw.genres.slice(0, 6).map(String) : []).slice(0, 3), lib: false };
    }
  }
  if (!card) return null;
  const allow = allowFor(code);
  if (allow && !allow(card)) return { refused: true };
  const seenBy = grouppick.votersOf(code).filter((pid) => { const s = seenOf(pid); return s.has(card.imdbId) || (card.id && s.has(card.id)); });
  return cardOut({ ...card, seenBy });
};

// ---------- the routes ----------
router.get("/api/profiles/:id/group/options", gate, (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  res.json({
    tutorialSeen: !!(p && p.prefs && p.prefs.groupTutorialSeen),
    moods: groupdeck.MOODS.map((m) => ({ id: m.id, label: m.label })),
    lengths: groupdeck.LENGTHS.map((l) => ({ id: l.id, label: l.label })),
    kinds: groupdeck.KINDS,
    limits: grouppick.LIMITS,
    // "Let Aurora pick": the vibe chips, and whether the AI is there at all
    // (off: the option is not offered; swiping is as it was)
    vibes: groupai.VIBES.map((v) => ({ id: v.id, label: v.label })),
    ai: groupai.enabled(),
  });
});

// The first-time explanation was seen (or skipped): not again, on any device.
router.post("/api/profiles/:id/group/tutorial", gate, (req, res) => {
  const seen = !(req.body && req.body.seen === false);
  try { profiles.update(req.params.id, { prefs: { groupTutorialSeen: seen } }); } catch {}
  res.json({ tutorialSeen: seen });
});

router.post("/api/profiles/:id/group", gate, (req, res) => {
  const b = req.body || {};
  const r = grouppick.create(actorOf(req), b.settings || {}, { device: deviceOf(req), role: b.role, app: b.app });
  if (r && r.session) { warmShelves(); noteKids(req, r.session.code); }
  send(res, r);
});

router.post("/api/profiles/:id/group/join", gate, (req, res) => {
  const b = req.body || {};
  let r = grouppick.join(actorOf(req), b.code, { device: deviceOf(req), role: b.role, app: b.app });
  if (r.session) {
    const { code } = r.session;
    noteKids(req, code);
    const allow = allowFor(code);
    if (allow) {
      grouppick.keepTo(code, allow);
      r = { ...r, ...grouppick.get(code, actorOf(req), deviceOf(req)) };
    }
    // in the middle of it: they see what the others were dealt
    const { phase, deck, result, ai } = r.session;
    const there = phase === "swiping" ? deck : ((phase === "result" ? result : phase === "ai" ? ai : null) || { picks: [] }).picks.map((p) => p.card);
    if (!r.rejoined) groupdealt.remember([req.params.id], there);
  }
  send(res, r);
});

router.get("/api/profiles/:id/group/:code", gate, (req, res) => {
  send(res, grouppick.get(req.params.code, actorOf(req), deviceOf(req)));
});

router.post("/api/profiles/:id/group/:code/settings", gate, (req, res) => {
  send(res, grouppick.setSettings(req.params.code, actorOf(req), deviceOf(req), (req.body && req.body.settings) || {}));
});

router.post("/api/profiles/:id/group/:code/role", gate, (req, res) => {
  send(res, grouppick.setRole(req.params.code, actorOf(req), deviceOf(req), req.body && req.body.role));
});

// Dealing asks every voter's taste: only the host may, only from the lobby
// (grouppick.start says no otherwise — asked first, so a refused start costs nothing).
const canDeal = (req, phase) => {
  const r = grouppick.get(req.params.code, actorOf(req), deviceOf(req));
  if (r.error) return r;
  // the first deal is the host's; another round, anyone's
  if (phase === "lobby" && !r.session.you.host) return { status: 403, error: "Only the person who started it can do that" };
  const ok = phase === "lobby" ? r.session.phase === "lobby" : ["result", "vibe", "thinking", "ai"].includes(r.session.phase);
  if (!ok) return { status: 409, error: phase === "lobby" ? "The deck is already dealt" : "Not now" };
  return null;
};
router.post("/api/profiles/:id/group/:code/start", gate, async (req, res) => {
  const no = canDeal(req, "lobby");
  if (no) return send(res, no);
  const deal = await dealFor(req.params.code).catch(() => ({ cards: [], dry: false }));
  const r = grouppick.start(req.params.code, actorOf(req), deviceOf(req), deal.cards, { empty: deal.dry ? DRY : null, notice: deal.notice || null });
  if (r && r.session) rememberDeal(req.params.code, r.session.deck);
  send(res, r);
});

router.post("/api/profiles/:id/group/:code/again", gate, async (req, res) => {
  const no = canDeal(req, "result");
  if (no) return send(res, no);
  const deal = await dealFor(req.params.code, true).catch(() => ({ cards: [], dry: false }));
  const r = grouppick.again(req.params.code, actorOf(req), deviceOf(req), deal.cards, { empty: deal.dry ? DRY : null, notice: deal.notice || null });
  if (r && r.session) rememberDeal(req.params.code, r.session.deck);
  send(res, r);
});

router.post("/api/profiles/:id/group/:code/vote", gate, (req, res) => {
  const b = req.body || {};
  const verdict = b.verdict == null ? null : String(b.verdict);
  send(res, grouppick.vote(req.params.code, actorOf(req), deviceOf(req), String(b.key || ""), verdict));
});

router.get("/api/profiles/:id/group/:code/search", gate, (req, res) => {
  const r = grouppick.get(req.params.code, actorOf(req), deviceOf(req));
  if (r.error) return send(res, r);
  const q = String(req.query.q || "").slice(0, 80);
  if (!q.trim()) return res.json({ results: [] });
  const allow = allowFor(req.params.code);
  let found = [];
  try { found = searchLib().suggest(q, { limit: 10 }).filter((x) => x.kind === "title"); } catch {}
  const s = r.session;
  const inDeck = new Set([...s.deck.map((c) => c.key), ...s.deck.map((c) => c.imdbId).filter(Boolean), ...s.added.map((a) => a.key)]);
  const results = [];
  const libs = new Map(found.some((x) => x.id) ? scanner.allItems().map((it) => [it.id, it]) : []);
  for (const x of found) {
    const c = libraryCand(libs.get(x.id), null) || { key: x.imdbId, imdbId: x.imdbId, type: x.type === "show" ? "show" : "movie", title: x.title, year: x.year || null, poster: x.cover || null, lib: false, genres: [] };
    if (!c.key) continue;
    if (allow && !allow(c)) continue;
    results.push({ key: c.key, ...(c.id ? { id: c.id } : {}), ...(c.imdbId ? { imdbId: c.imdbId } : {}), type: c.type, title: c.title, year: c.year, poster: c.poster, lib: !!c.lib, inDeck: inDeck.has(c.key) || (c.imdbId ? inDeck.has(c.imdbId) : false) });
    if (results.length >= 8) break;
  }
  res.json({ results });
});

router.post("/api/profiles/:id/group/:code/add", gate, (req, res) => {
  const r = grouppick.get(req.params.code, actorOf(req), deviceOf(req));
  if (r.error) return send(res, r);
  const card = titleCard((req.body || {}).title, req.params.code);
  if (!card) return res.status(400).json({ error: "Which title?" });
  if (card.refused) return res.status(403).json({ error: "Not for everyone's age in this group" });
  const a = grouppick.add(req.params.code, actorOf(req), deviceOf(req), card);
  if (a && a.ok && !a.already && r.session.phase === "swiping") rememberDeal(req.params.code, [card]);
  send(res, a);
});

router.post("/api/profiles/:id/group/:code/finish", gate, (req, res) => {
  send(res, grouppick.finish(req.params.code, actorOf(req), deviceOf(req)));
});
router.post("/api/profiles/:id/group/:code/extend", gate, (req, res) => {
  send(res, grouppick.extend(req.params.code, actorOf(req), deviceOf(req)));
});
router.post("/api/profiles/:id/group/:code/pick", gate, (req, res) => {
  send(res, grouppick.pickAt(req.params.code, actorOf(req), deviceOf(req), (req.body || {}).index));
});
router.post("/api/profiles/:id/group/:code/choose", gate, (req, res) => {
  send(res, grouppick.choose(req.params.code, actorOf(req), deviceOf(req), (req.body || {}).key ? String(req.body.key) : null));
});
router.post("/api/profiles/:id/group/:code/ai", gate, (req, res) => {
  if (!groupai.enabled()) return res.status(409).json({ error: groupai.OFF });
  noteKids(req, grouppick._internals.tidyCode(req.params.code));
  send(res, grouppick.aiStart(req.params.code, actorOf(req), deviceOf(req)));
});
router.post("/api/profiles/:id/group/:code/vibe", gate, (req, res) => {
  noteKids(req, grouppick._internals.tidyCode(req.params.code));
  send(res, grouppick.aiVibe(req.params.code, actorOf(req), deviceOf(req), groupai.cleanVibe(req.body || {})));
});
router.post("/api/profiles/:id/group/:code/ask", gate, (req, res) => {
  if (!groupai.enabled()) return res.status(409).json({ error: groupai.OFF });
  noteKids(req, grouppick._internals.tidyCode(req.params.code));
  send(res, grouppick.aiAsk(req.params.code, actorOf(req), deviceOf(req)));
});

router.post("/api/profiles/:id/group/:code/leave", gate, (req, res) => {
  send(res, grouppick.leave(req.params.code, actorOf(req), deviceOf(req)));
});
router.post("/api/profiles/:id/group/:code/end", gate, (req, res) => {
  send(res, grouppick.end(req.params.code, actorOf(req), deviceOf(req)));
});

grouppick.startTicker();

router._internals = { dealSteps, dealFor, poolSteps, aiSteps, aiCheck, runAsk, titleCard, seenOf, unseenOf, allowFor, catalogueCands, DRY, SEEN_FILL };
module.exports = router;
