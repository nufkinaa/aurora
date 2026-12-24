// The recommender, as the rest of the server sees it.
//   homeRows()            the personalised rows of /api/home, for web and TV
//   personaliseSimilar()  "More like this", re-ordered for whoever is asking
//   localSimilar()        "More like this" from the index alone (TMDB down, no key)
//   sync()                the daily round: learn the titles people touched,
//                         widen the pool along what they like
//   prepare()             build the in-memory vectors (background, chunked)
// The request path is cache-only and synchronous; it answers null until the first
// prepare() has finished (a second or two after boot).
//
// Layers: titleindex.js (what is known about a title), taxonomy.js (themes, genres),
// features.js (vectors), person.js (the taste model), alsoloved.js, rank.js (scoring
// and the rows).
const crypto = require("crypto");
const titleindex = require("./titleindex");
const features = require("./features");
const person = require("./person");
const alsoloved = require("./alsoloved");
const rank = require("./rank");
const { worldOf, factsOf, pickOf } = require("./fact");
const { seen } = require("./reason");
const tax = require("./taxonomy");
const tmdb = require("./tmdb");

// THE ALGO BUMP RULE. Bump this whenever ranking changes: weights, signals,
// features, the taxonomy's meaning, row rules. It is part of every cache key here
// (models, rows), so no list built by an older algorithm is served by a newer one.
// More-like-this rows on disk have their own ALGO in similar.js: bump it when
// vibe.js or the blend changes.
const ALGO = 6;

const DAY = 86400000;
const dayOf = (now) => Math.floor(now / DAY);

// ---------- lazy deps (this module must load in tests without the server) ----------
// Each is asked for ONCE (lib/lazy.js): homeRows calls dep.scanner() per id it is
// handed, over a thousand times for a long history, and a require() inside a
// function costs 40 µs.
const lazy = require("../../lib/lazy");
const slices = require("../../lib/slices");
const dep = {
  scanner: lazy(require, "../scanner"),
  identity: lazy(require, "../identity"),
  imdb: lazy(require, "../imdb"),
  discover: lazy(require, "../discover"),
  hero: lazy(require, "../hero"),
  availability: lazy(require, "../availability"),
  franchises: lazy(require, "../franchises"),
  profiles: lazy(require, "../../profiles"),
};

// ---------- vectors ----------
// One entry per index record: { id, rec, v }. Rebuilt in the background when the
// index has changed; the request path only ever reads `state.entries`.
const state = {
  entries: new Map(), // imdbId -> { id, rec, v }
  list: [],
  stats: null,
  statsN: 0,
  stamp: -1, // titleindex.stamp() the entries were built at
  gen: 0, // bumped per rebuild — cache keys
  building: null,
  builtAt: 0,
};
const ready = () => state.gen > 0;

// What the recommender scores: every title it knows, or, on a low-power machine
// (lib/power.js), the LOW_POWER_TITLES most-voted plus every title the household
// itself has. Each scored title holds a feature vector in memory.
const LOW_POWER_TITLES = 2000;
const scored = (all) => {
  let low = false;
  try { low = require("../../lib/power").low(); } catch {}
  if (!low || all.length <= LOW_POWER_TITLES) return all;
  const keep = titleindex.keepSet ? titleindex.keepSet() : new Set();
  const own = all.filter((r) => keep.has(r.id));
  const rest = all.filter((r) => !keep.has(r.id)).sort((a, b) => (b.vc || 0) - (a.vc || 0)).slice(0, Math.max(0, LOW_POWER_TITLES - own.length));
  return [...own, ...rest];
};

const prepare = async ({ force = false } = {}) => {
  if (state.building) return state.building;
  const stamp = titleindex.stamp();
  if (!force && stamp === state.stamp && state.gen > 0) return state;
  state.building = (async () => {
    try {
      await titleindex.openSoon(); // (after a start, the first Home asks before it has been read)
      const all = scored(titleindex.all());
      // document frequencies drift slowly: recount when the index grew 5%
      if (!state.stats || force || Math.abs(all.length - state.statsN) > state.statsN * 0.05) {
        state.stats = await slices.slowly(features.statsSteps(all));
        state.statsN = all.length;
        state.statsGen = (state.statsGen || 0) + 1;
      }
      const next = new Map();
      await slices.slowly((function* () {
        for (const rec of all) {
          const cur = state.entries.get(rec.id);
          if (cur && cur.rec === rec && cur.statsGen === state.statsGen) next.set(rec.id, cur);
          else {
            next.set(rec.id, { id: rec.id, rec, v: features.vectorOf(rec, state.stats), statsGen: state.statsGen });
            yield;
          }
        }
      })());
      state.entries = next;
      state.list = [...next.values()];
      state.stamp = stamp;
      state.gen++;
      state.builtAt = Date.now();
      await alsoloved.refresh();
      caches.clear();
    } finally {
      state.building = null;
    }
    return state;
  })();
  return state.building;
};
// fire-and-forget from the request path
const prepareSoon = () => {
  if (state.building || titleindex.stamp() === state.stamp) return;
  prepare().catch(() => {});
};

// ---------- cards ----------
// A candidate as a client card. A title the library holds is the LIBRARY card (its
// own cover, plays from disk); everything else is a stream card that opens the
// Discover page by IMDb id.
let libMap = { at: null, byImdb: new Map() };
const libraryByImdb = () => {
  const scanner = dep.scanner();
  const at = `${scanner.index.version}|${dep.imdb().version()}`; // (a file's IMDb number is learnt after the scan)
  if (libMap.at === at && libMap.byImdb.size) return libMap.byImdb;
  const byImdb = new Map();
  try {
    const identity = dep.identity();
    for (const item of scanner.allItems()) {
      const id = item.imdbId || identity.imdbIdFor(item);
      if (id && !byImdb.has(id)) byImdb.set(id, item);
    }
  } catch {}
  libMap = { at, byImdb };
  return byImdb;
};

const cardOf = (rec, lib = null) => {
  const local = (lib || libraryByImdb()).get(rec.id);
  if (local) return local;
  return {
    type: rec.k === "tv" ? "show" : "movie",
    title: rec.title,
    year: rec.year,
    poster: rec.poster,
    cover: rec.poster,
    backdrop: rec.backdrop || `https://images.metahub.space/background/medium/${rec.id}/img`,
    synopsis: (rec.ov || "").slice(0, 400),
    rating: rec.va ? Math.round(rec.va * 10) / 10 : null,
    genres: rec.g || [],
    imdbId: rec.id,
    ...(rec.tm ? { tmdbId: rec.tm } : {}),
    ...(rec.cert ? { certificate: rec.cert } : {}),
    source: "stream",
  };
};

// The card of a title by its IMDb id, as this server has it now; null: unknown to the index.
const cardFor = (id) => {
  const e = state.entries.get(id);
  return e ? cardOf(e.rec) : libraryByImdb().get(id) || null;
};

// How long a film is, in seconds, when the index knows it.
const lengthOf = (id) => {
  const e = state.entries.get(id);
  return e && e.rec.k === "movie" && e.rec.rt ? e.rec.rt * 60 : 0;
};

// May this record be recommended at all? Things nobody can play, things with
// no cover, and formats nobody browses a film server for are out.
const NEVER = new Set(["Talk-Show", "News", "Game-Show"]);
const RELEASED = new Set(["Released", "Ended", "Returning Series", "Canceled"]);
const recommendable = (rec, now, lib) => {
  if (!rec.poster && !lib.has(rec.id)) return false;
  if (rec.adult) return false;
  if ((rec.g || []).length && rec.g.every((g) => NEVER.has(g))) return false;
  if (lib.has(rec.id)) return true;
  if (!rec.lite) {
    if (rec.st && !RELEASED.has(rec.st)) return false;
    const at = rec.rel ? Date.parse(rec.rel) : NaN;
    // a film needs a few weeks after its cinema date before it can be
    // watched at home; a series needs to have started
    if (Number.isFinite(at) && at > now - (rec.k === "movie" ? 45 : 0) * DAY) return false;
    if ((rec.vc || 0) < 25) return false; // too obscure to vouch for
  }
  // only a recent film can be "in cinemas but not at home yet" — the one
  // question availability.js answers (from its cache; unknown counts as out)
  if (rec.k === "movie" && rec.year && rec.year >= new Date(now).getUTCFullYear() - 1) {
    try {
      if (!dep.availability().isReleased({ imdbId: rec.id, type: "movie", year: rec.year }, now)) return false;
    } catch {}
  }
  return true;
};

// ---------- per-profile caches ----------
const caches = new Map(); // key -> value, cleared on every rebuild
const cached = (key, build) => {
  if (caches.has(key)) return caches.get(key);
  if (caches.size > 300) caches.clear();
  const v = build();
  caches.set(key, v);
  return v;
};

const episodesOf = (id) => {
  const e = state.entries.get(id);
  return (e && e.rec.eps) || null;
};
const vectorFor = (id) => {
  const e = state.entries.get(id);
  return e ? e.v : null;
};
const titleFor = (id) => {
  const e = state.entries.get(id);
  return e ? e.rec.title : null;
};

const eventsFor = (profileId, now = Date.now()) => {
  const profiles = dep.profiles();
  let imdbOf = () => null;
  try {
    const identity = dep.identity();
    const scanner = dep.scanner();
    imdbOf = (key) => {
      const item = scanner.findById(key);
      return item ? item.imdbId || identity.imdbIdFor(item) : null;
    };
  } catch {}
  // (asking for a title's row folds library plays into their IMDb-keyed rows)
  try { profiles.getTitleRow(profileId, ""); } catch {}
  return person.collectEvents(profiles.stateOf(profileId), {
    now, episodesOf, imdbOf,
  });
};

// What this person has begun, finished, rated, put away or said no to, by IMDb id. (Not
// what merely stands on their list.)
const touchedBy = (profileId) => {
  const { titles, seen } = eventsFor(profileId);
  return [...seen].filter((id) => { const t = titles.get(id); return !(t && t.kinds.size === 1 && t.kinds.has("listed")); });
};

// The signals stamp moves on every playback heartbeat, and taste does not change
// that fast: a value built less than HOLD_MS ago is reused all the same, so a home
// screen opened during a film costs a map lookup, not a re-rank.
const HOLD_MS = 45 * 1000;
const heldSteps = function* (key, stamp, steps, now = Date.now(), holdMs = HOLD_MS) {
  const hit = caches.get(key);
  if (hit && (hit.stamp === stamp || now - hit.at < holdMs)) return hit.value;
  const { gen } = state;
  const value = yield* steps();
  if (gen !== state.gen) return value; // (of an index that was replaced meanwhile)
  caches.delete(key);
  if (caches.size > 300) for (const k of [...caches.keys()].slice(0, 60)) caches.delete(k); // the oldest
  caches.set(key, { stamp, at: now, value });
  return value;
};
const held = (key, stamp, build, now, holdMs) => slices.finish(heldSteps(key, stamp, function* () { return build(); }, now, holdMs));

// What a person SAID (stars, genres, "Love it", "Not for me"): part of the keys below, so
// that it counts on their next Home.
const saidBy = (profileId) => {
  const { ratings, likedGenres, likedTitles, dislikedTitles } = dep.profiles().stateOf(profileId);
  return crypto.createHash("sha1").update(JSON.stringify([ratings, likedGenres, likedTitles, dislikedTitles])).digest("base64url").slice(0, 12);
};

const modelFor = (profileId, now = Date.now()) => {
  const profiles = dep.profiles();
  const theirs = `model|${ALGO}|${profileId}|`;
  return held(`${theirs}${dayOf(now)}|${saidBy(profileId)}`, profiles.signalsStamp(profileId), () => {
    // (the one before goes: it may be a megabyte, and every star given makes another)
    for (const k of caches.keys()) if (k.startsWith(theirs)) caches.delete(k);
    const events = eventsFor(profileId, now);
    const model = person.buildModel(events, { vectorFor, titleFor, now });
    model.unknown = [...events.titles.keys()].filter((id) => !state.entries.has(id) || state.entries.get(id).rec.lite);
    return model;
  }, now);
};

// How many OTHER profiles clearly liked each title: the household's own popularity,
// for cold starts and as a small prior. The caller's `allow` filters for kids. Each
// person's likes are kept for a while of their own: somebody is always watching, and
// one heartbeat must not have sixty people read again.
const LIKED_MS = 15 * 60 * 1000;
const likedBy = (profileId, now) => held(`liked|${profileId}|${dayOf(now)}`, dep.profiles().signalsStamp(profileId), () => {
  const liked = new Set();
  try {
    for (const t of eventsFor(profileId, now).titles.values()) if (t.w >= 1 && t.at && now - t.at < 90 * DAY) liked.add(t.id);
  } catch {}
  return liked;
}, now, LIKED_MS);
const householdSteps = function* (profileId, now = Date.now()) {
  const counts = new Map();
  for (const p of dep.profiles().list()) {
    if (p.id === profileId) continue;
    const theirs = likedBy(p.id, now);
    if (theirs.size) counts.of = (counts.of || 0) + 1;
    for (const id of theirs) counts.set(id, (counts.get(id) || 0) + 1);
    yield;
  }
  return counts;
};
const householdFor = (...args) => slices.finish(householdSteps(...args));

// What a title scored for one person, without the lists it was worked out from: one
// number a title, in the order of the index.
const placeOf = (id) => cached(`places|${state.gen}`, () => new Map(state.list.map((e, i) => [e.id, i]))).get(id);
const slimScores = (byId) => {
  if (!byId) return null;
  const out = new Float32Array(state.list.length);
  for (const [id, s] of byId) { const i = placeOf(id); if (i != null) out[i] = s.score; }
  return out;
};

// Popular with the others here: two of them at least, and one in ten of those who liked anything
// lately. (What one other person liked is theirs, and popular with nobody.)
const popularHere = (household) => (id) => { const n = household.get(id) || 0; return n >= 2 && n >= (household.of || 0) / 10; };

// The how manieth film of its series it is, of how many that are out: { n, of }, or null. (Spider-Man
// has been begun three times: only those TMDB holds for the same series, and only where that is
// known of all.)
const partOf = (rec, now) => {
  if (rec.k !== "movie" || !rec.col) return null;
  const [fr] = dep.franchises().catalogue().byTitle.get(rec.id) || [];
  const films = fr ? fr.entries.filter((e) => e.type === "movie" && Date.parse(e.date) <= now).sort((a, b) => Date.parse(a.date) - Date.parse(b.date)).map((e) => (state.entries.get(e.imdbId) || {}).rec) : [];
  if (films.some((r) => !r || r.lite)) return null;
  const same = films.filter((r) => r.col && r.col[0] === rec.col[0]);
  return { n: same.findIndex((r) => r.id === rec.id) + 1, of: same.length };
};

// A plain fact about a title, for one of which nothing can be said of their taste (fact.js).
//   e       the index's entry of it
//   said    what the day's other ones say
//   model   whose picture it is (person.js); allow: a child's rule, over a card
const factFor = (e, { model = null, allow = null, popular = null, liked = null, now = Date.now() } = {}, said = []) => {
  if (!e) return null;
  const lib = libraryByImdb();
  const home = e.rec.k === "movie" ? dep.availability().cached(e.id, now) : null;
  const { good, weak } = factsOf(e.rec, {
    v: e.v, now, world: cached(`world|${state.gen}`, () => worldOf(state.list)),
    loved: model ? model.pos.filter(seen).map((a) => a.id) : [], not: new Set(model ? model.neg.map((a) => a.id) : []),
    child: !!allow, may: allow ? (rec) => allow(cardOf(rec, lib)) : undefined,
    own: lib.get(e.id), homeAt: home && home.homeAt, place: partOf(e.rec, now),
    popular: !!popular && popular.has(e.id), liked: !!liked && liked(e.id),
  });
  return pickOf(said, good, weak);
};
// The same for a card of the day's pool (media/suggest.js), for somebody nobody knows yet.
const factOfCard = (card, opts, said) => (ready() && card.imdbId ? factFor(state.entries.get(card.imdbId), opts, said) : null);

const candidatesFor = (now, allow) => {
  const lib = libraryByImdb();
  // (what is only in cinemas is asked twice a day: its answer is not the one of midnight)
  const base = cached(`cands|${dep.scanner().index.version}|${dep.availability().stamp()}|${dayOf(now)}`, () =>
    state.list.filter((e) => recommendable(e.rec, now, lib)));
  if (!allow) return base;
  return base.filter((e) => allow(cardOf(e.rec, lib)));
};

// ---------- the home rows ----------
//   profileId   whose home
//   used        ids (IMDb or library) already on the page above the rows
//   allow       optional predicate over a card (kids profiles); `allowKey`
//               names the rule (the age limit) for the cache
//   lead        how many titles the large picture at the top still wants (media/suggest.js)
//   ready       (library card) => can it be played now
//   said        what the picture's other titles say today; popular: ids that are popular right now
// Returns { rows: [{ id, title, reason, items: [card + why] }], lead: [card + why], cold,
// usedKeys:Set, scoreOf(card) }, or null when there is nothing personal to say yet (not built, or
// a profile with no history, no genre picks and no household to borrow from).
// homeRowSteps: the same, a little at a time (lib/slices.js).
const homeRowSteps = function* ({ profileId, used = [], allow = null, allowKey = "", lead = 0, ready: canStart = () => true, said = [], popular = null, now = Date.now() } = {}) {
  if (!ready()) { prepareSoon(); return null; }
  prepareSoon();
  const profiles = dep.profiles();
  const lib = libraryByImdb();
  const day = dayOf(now);
  // (of a long history, only what could be suggested at all: the rest would only make
  // the key below long, and another one with every episode)
  const usedIds = new Set();
  const use = (id) => { if (state.entries.has(id)) usedIds.add(id); };
  for (const k of used) {
    if (!k) continue;
    use(k);
    const item = /^tt\d+$/.test(k) ? null : dep.scanner().findById(k);
    if (item) {
      const show = item.showId ? dep.scanner().findById(item.showId) : item;
      const id = show && (show.imdbId || dep.identity().imdbIdFor(show));
      if (id) use(id);
    }
  }
  const keyFor = (wanted, ids) => `rows|${ALGO}|${profileId}|${day}|${saidBy(profileId)}|${allow ? `kids${allowKey}` : ""}|${wanted}|${ids.sort().join(",")}`;
  const key = keyFor([lead, ...(lead > 0 ? said : [])].join("|"), [...usedIds]);
  const built = yield* heldSteps(key, profiles.signalsStamp(profileId), function* () {
    let model = modelFor(profileId, now);
    // (a child's rows are explained by titles it may see: a parent's account has others too)
    if (allow) model = { ...model, pos: model.pos.filter((a) => state.entries.has(a.id) && allow(cardOf(state.entries.get(a.id).rec, lib))) };
    yield;
    // evidence the index cannot describe yet: learn it in the background
    if (model.unknown && model.unknown.length) learnSoon(profileId);
    const cands = candidatesFor(now, allow);
    yield;
    const household = yield* householdSteps(profileId, now);
    const liked = popularHere(household);
    const out = yield* rank.rowSteps(model, cands, {
      seed: `${profileId}|${day}`,
      household,
      fact: (c, m, others) => factFor(c, { model: m, allow, popular, liked, now }, others),
      used: usedIds,
      also: allow ? null : alsoloved, // not for children: grown-ups' ratings
      personName: (key2) => personNames.get(key2) || null,
      lead: lead > 0 ? { who: profileId, day, count: lead, said, ready: (id) => lib.has(id) && canStart(lib.get(id)) } : null,
    });
    // (kept for every person: the rows and one number a title, not the working lists)
    return { out: { rows: out.rows, lead: out.lead, cold: out.cold }, scores: slimScores(out.byId), mass: model.mass };
  }, now);
  const { out, scores, mass } = built;
  // The next Home of the day comes with these at its top: its rows are the same ones, and are not made again.
  const kept = caches.get(key);
  if (lead > 0 && out.lead.length === lead && kept && kept.value === built) {
    const next = keyFor(0, [...usedIds, ...out.lead.map((s) => s.id)]);
    const had = caches.get(next);
    if (!had || had.at < kept.at) caches.set(next, { ...kept, value: { ...built, out: { ...out, lead: [] } } });
  }
  if (!out.rows.length && !out.lead.length) return null;
  const usedKeys = new Set();
  const rows = out.rows.map((r) => ({
    id: r.id,
    title: r.title,
    reason: r.reason,
    ...(r.sub ? { sub: r.sub } : {}),
    items: r.items.filter((s) => recommendable(s.c.rec, now, lib)).map((s) => {
      const card = cardOf(s.c.rec, lib);
      usedKeys.add(s.id);
      if (card.id) usedKeys.add(card.id);
      return s.why ? { ...card, why: s.why } : { ...card };
    }),
  }));
  const scoreOf = (card) => {
    const id = card && (card.imdbId || null);
    const at = id && scores ? placeOf(id) : null;
    return at != null ? scores[at] || 0 : 0;
  };
  const top = out.lead.map((s) => ({ ...cardOf(s.c.rec, lib), ...(s.why ? { why: s.why } : {}) }));
  return { rows, lead: top, cold: out.cold, usedKeys, scoreOf, mass };
};
const homeRows = (opts) => slices.finish(homeRowSteps(opts));

// director / creator names for "From the director of X — Denis Villeneuve"
const personNames = {
  get: (key) => {
    // key is the TMDB person id; scan lazily, cache per generation
    const map = cached(`people|${state.gen}`, () => {
      const m = new Map();
      for (const e of state.list) for (const [id, name] of [...(e.rec.dir || []), ...(e.rec.cre || [])]) if (!m.has(String(id))) m.set(String(id), name);
      return m;
    });
    return map.get(String(key)) || null;
  },
};

// Nothing to suggest to them: seen, turned down, or one of those they said they loved.
const knows = (t) => t.kinds.has("loved") || [...t.kinds].some((k) => SEEN_KINDS.test(k));

// ---------- more like this ----------
// Re-order a "More like this" row for one person: what they have watched (or walked
// out of, or said "Not for me" to) goes, the rest keep the row's own order nudged by
// how well each fits their taste. `items` are client cards with imdbId.
const personaliseSimilar = (items, profileId, { now = Date.now(), limit = 14 } = {}) => {
  const list = Array.isArray(items) ? items : [];
  if (!profileId || !ready() || list.length < 2) return { items: list.slice(0, limit), personalised: false };
  let model;
  try { model = modelFor(profileId, now); } catch { return { items: list.slice(0, limit), personalised: false }; }
  const events = eventsFor(profileId, now);
  const gone = new Set();
  for (const t of events.titles.values()) if (knows(t)) gone.add(t.id);
  const kept = list.filter((i) => !(i.imdbId && gone.has(i.imdbId)));
  if (model.mass < rank.COLD_MASS) return { items: kept.slice(0, limit), personalised: kept.length !== list.length };
  const cands = [];
  for (const i of kept) {
    const e = i.imdbId ? state.entries.get(i.imdbId) : null;
    if (e) cands.push(e);
  }
  const scored = new Map(rank.scoreAll(model, cands, {}).map((s) => [s.id, s]));
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of scored.values()) { lo = Math.min(lo, s.fit); hi = Math.max(hi, s.fit); }
  const span = hi - lo || 1;
  const ranked = kept.map((item, at) => {
    const s = item.imdbId ? scored.get(item.imdbId) : null;
    const base = 1 - at / kept.length; // the row's own order
    const fit = s ? (s.fit - lo) / span : 0.4; // unknown to the index: neutral-low
    const dislike = s ? s.dislike : 0;
    return { item, val: 0.7 * base + 0.3 * fit - (dislike > 0.3 ? 1 : 0), at };
  });
  ranked.sort((a, b) => b.val - a.val || a.at - b.at);
  return { items: ranked.slice(0, limit).map((r) => r.item), personalised: true };
};

// ---------- who would love this? ----------
// A person "might love" a title that stands among the best MIGHT of the MIGHT_AMONG
// best-known ones, in their own order. Of 500 MovieLens raters (tools/recs-eval) the
// marked films were loved in 7 of 10 cases against 5 of 10 of all they rated, and
// disliked half as often. The order is worked out once a day (20 ms a person, one at
// a time).
const MIGHT = 0.1;
const MIGHT_AMONG = 300;
const orders = new Map(); // profile|kind -> { day, list: [{ id, score }] }
const orderOf = (pid, kind, now) => {
  const key = `${pid}|${kind}`;
  const hit = orders.get(key);
  if (hit && hit.day === dayOf(now) && hit.gen === state.gen) return hit.list;
  let list = null;
  const model = modelFor(pid, now);
  if (model.mass >= rank.COLD_MASS) {
    const famous = cached(`famous|${kind}`, () => state.list.filter((e) => e.rec.k === kind && !e.rec.lite).sort((a, b) => (b.rec.vc || 0) - (a.rec.vc || 0)).slice(0, MIGHT_AMONG));
    const { titles } = eventsFor(pid, now);
    list = rank.scoreAll(model, famous.filter((e) => !titles.has(e.id)), {}).map((s) => ({ id: s.id, score: s.score }));
  }
  if (orders.size > 400) orders.clear();
  orders.set(key, { day: dayOf(now), gen: state.gen, list });
  return list;
};
// -> Map(profileId -> how near the top, 0 to MIGHT) of those who might, for as many as `ms` allows
const mightLove = async (imdbId, profileIds, { now = Date.now(), ms = 350 } = {}) => {
  const out = new Map();
  const e = ready() ? state.entries.get(imdbId) : null;
  if (!e || e.rec.lite) return out;
  const until = Date.now() + ms;
  for (const pid of profileIds) {
    if (Date.now() > until) break;
    try {
      const list = orderOf(pid, e.rec.k, now);
      if (list && list.length >= MIGHT_AMONG / 3) {
        const model = modelFor(pid, now);
        const [own] = rank.scoreAll(model, [e], {});
        const all = [...list.filter((s) => s.id !== imdbId), { id: imdbId, score: own.score }].sort((a, b) => b.score - a.score);
        const at = alsoloved.reorder(all, model).findIndex((s) => s.id === imdbId) / list.length;
        if (own.dislike < 0.3 && at < MIGHT) out.set(pid, at);
      }
    } catch {}
    await slices.breathe();
  }
  return out;
};

// The neighbours of one title from the index alone, when the vibe ranker cannot
// reach TMDB. Same curation rules: animation stays with animation, documentaries
// with documentaries, the title's own franchise is left to the franchise shelf.
const NO_LIBRARY = new Map();
const localSimilar = (imdbId, { limit = 14, now = Date.now() } = {}) => {
  if (!ready()) { prepareSoon(); return []; }
  const src = state.entries.get(imdbId);
  if (!src) return [];
  const flip = (a, b, g) => (a.rec.g || []).includes(g) !== (b.rec.g || []).includes(g);
  const out = [];
  for (const e of candidatesFor(now, null)) {
    if (e.id === imdbId || e.rec.k !== src.rec.k) continue;
    if (flip(src, e, "Animation") || flip(src, e, "Documentary")) continue;
    if (src.rec.col && e.rec.col && src.rec.col[0] === e.rec.col[0]) continue;
    const sim = features.similarity(src.v, e.v);
    if (sim < 0.15) continue;
    out.push({ e, score: sim * (0.8 + 0.4 * features.qualityOf(e.rec)) });
  }
  out.sort((a, b) => b.score - a.score || (a.e.id < b.e.id ? -1 : 1));
  const seenCol = new Set();
  const items = [];
  for (const { e } of out) {
    if (e.rec.col) {
      if (seenCol.has(e.rec.col[0])) continue;
      seenCol.add(e.rec.col[0]);
    }
    const shared = features.sharedOf(src.v.theme, e.v.theme).slice(0, 3).map((s) => tax.themeLabel(s));
    // always the stream-shaped card here: a detail-page shelf navigates by
    // IMDb id, and that page resolves a library copy by itself
    const card = cardOf(e.rec, NO_LIBRARY);
    items.push({ ...card, ...(shared.length ? { why: `Same vibe: ${shared.join(" · ")}` } : {}) });
    if (items.length >= limit) break;
  }
  return items;
};

// ---------- the daily round ----------
const cardsSeen = () => {
  const cards = [];
  try {
    const t = dep.discover().trendingCached();
    if (t) cards.push(...t.movies, ...t.shows);
  } catch {}
  try { cards.push(...dep.hero().poolCached()); } catch {}
  try { cards.push(...dep.discover().catalogCachedItems()); } catch {}
  try {
    const identity = dep.identity();
    for (const item of dep.scanner().allItems()) {
      const imdbId = item.imdbId || identity.imdbIdFor(item);
      if (imdbId) cards.push({ ...item, imdbId, poster: null });
    }
  } catch {}
  return cards;
};
const wantOf = (c) => ({
  imdbId: c.imdbId, kind: c.type === "show" || c.type === "series" ? "tv" : "movie",
  genres: c.genres, poster: c.poster, backdrop: c.backdrop, synopsis: c.synopsis,
});

// What each profile's evidence points at, as index wants. Kind is a guess
// for ids the index has never seen (episode rows say "series").
const evidenceWants = (profileId) => {
  const profiles = dep.profiles();
  const st = profiles.stateOf(profileId) || {};
  const wants = new Map();
  const add = (imdbId, kind) => {
    if (/^tt\d{4,12}$/.test(String(imdbId || "")) && !wants.has(imdbId)) wants.set(imdbId, { imdbId, kind });
  };
  for (const key of Object.keys(st.titles || {})) add(key.split(":")[0], key.includes(":") ? "tv" : "movie");
  for (const sm of Object.values(st.streamItems || {})) if (sm && sm.imdbId) add(sm.imdbId, sm.type === "show" || sm.season != null ? "tv" : "movie");
  for (const e of st.watchlist || []) if (e && typeof e === "object") add(e.imdbId, e.type === "show" ? "tv" : "movie");
  for (const key of Object.keys(st.ratings || {})) add(key, "movie");
  for (const t of st.likedTitles || []) add(t.imdbId, "movie");
  for (const t of st.dislikedTitles || []) add(t.imdbId, "movie");
  return [...wants.values()];
};

// What must outlive pruning: everything a profile touched, the library, and the
// catalogue as it stands today. -> the first of these, as index wants
const keepKnown = async (cards) => {
  const evidence = [];
  for (const p of dep.profiles().list()) { evidence.push(...evidenceWants(p.id)); await slices.breathe(); }
  titleindex.setKeep([...cards, ...evidence].map((w) => w.imdbId));
  return evidence;
};

// A wrong film/series guess leaves a title unknown; try the other kind once.
const ensureEitherKind = async (wants, budget) => {
  const first = await titleindex.ensure(wants, { budget });
  const left = wants
    .filter((w) => { const r = titleindex.get(w.imdbId); return !r || r.lite; })
    .map((w) => ({ ...w, kind: w.kind === "tv" ? "movie" : "tv" }));
  const second = left.length && budget - first.asked > 0 ? await titleindex.ensure(left, { budget: budget - first.asked }) : { asked: 0, got: 0 };
  return { asked: first.asked + second.asked, got: first.got + second.got, failed: first.failed + (second.failed || 0) };
};

// Budgets, in TMDB detail calls per run. The first run on a fresh install has
// a whole catalogue to learn; after that a day's worth is small.
const BUDGET = { first: 1200, daily: 350, expandPerProfile: 90, refresh: 40, learn: 12 };

const sync = async ({ budget = null } = {}) => {
  const started = Date.now();
  const before = tmdb.stats().calls;
  const out = { titles: 0, learned: 0, catalogue: 0, expanded: 0, refreshed: 0, calls: 0 };
  const cards = cardsSeen();
  titleindex.noteCards(cards); // lite records: no network, works offline
  const evidence = await keepKnown(cards);
  if (!tmdb.hasKey()) {
    await prepare();
    out.titles = titleindex.size();
    out.note = "no TMDB key: catalogue knowledge only";
    return out;
  }
  const full = titleindex.all().filter((r) => !r.lite).length;
  let left = budget != null ? budget : full < 300 ? BUDGET.first : BUDGET.daily;
  const spend = (r) => { left -= r.asked || 0; return r; };
  const profiles = dep.profiles();

  // 1. what people actually touched — the evidence must be describable
  out.learned = spend(await ensureEitherKind(evidence, Math.max(0, left))).got;

  // 2. the catalogue the clients browse (lite -> full), most of the budget
  if (left > 0) out.catalogue = spend(await titleindex.ensure(cards.map(wantOf), { budget: Math.ceil(left * 0.6) })).got;

  // 3. widen the pool along each person's taste
  await prepare();
  for (const p of profiles.list()) {
    if (left <= 0) break;
    await slices.breathe(); // (with nothing left to ask for, nothing below waits)
    let model;
    try { model = modelFor(p.id); } catch { continue; }
    if (!model || model.mass < rank.COLD_MASS) continue;
    const wants = [];
    // a) TMDB's neighbours of their most-liked titles
    for (const a of model.pos.slice(0, 8)) {
      const e = state.entries.get(a.id);
      if (!e || e.rec.lite) continue;
      for (const id of [...(e.rec.recs || []).slice(0, 10), ...(e.rec.sim || []).slice(0, 4)]) wants.push({ tmdbId: id, kind: e.rec.k });
    }
    // b) the other work of the two makers they rate most
    const makers = new Map();
    for (const a of model.pos.slice(0, 12)) {
      const e = state.entries.get(a.id);
      if (!e || a.eff < 1) continue;
      for (const [pid] of [...(e.rec.dir || []), ...(e.rec.cre || [])]) makers.set(pid, { eff: (makers.get(pid) || { eff: 0 }).eff + a.eff, kind: e.rec.k });
    }
    for (const [pid, m] of [...makers.entries()].sort((x, y) => y[1].eff - x[1].eff).slice(0, 2)) {
      try {
        const ids = await titleindex.cachedList(`person|${m.kind}|${pid}`, async () => {
          const credits = (await tmdb.get(`person/${pid}/${m.kind === "tv" ? "tv_credits" : "movie_credits"}`)).crew || [];
          const seen = new Set();
          return credits
            .filter((c) => c.poster_path && (m.kind === "tv" ? /creator|executive producer|writer/i.test(c.job || "") : c.job === "Director"))
            .filter((c) => !seen.has(c.id) && seen.add(c.id))
            .sort((x, y) => (y.vote_count || 0) - (x.vote_count || 0))
            .slice(0, 12)
            .map((c) => c.id);
        });
        for (const id of ids) wants.push({ tmdbId: id, kind: m.kind });
      } catch {}
    }
    // c) the best-loved titles carrying the keywords behind their top themes
    const themeKw = new Map(); // slug -> { eff, ids:Set, kind }
    for (const a of model.pos.slice(0, 12)) {
      const e = state.entries.get(a.id);
      if (!e) continue;
      for (const [kid, name] of e.rec.kw || []) {
        for (const slug of tax._internals.slugsForKeyword(name)) {
          if ((a.v.themes[slug] || 0) < 1) continue;
          const t = themeKw.get(slug) || { eff: 0, ids: new Set(), kinds: {} };
          t.eff += a.eff;
          t.ids.add(kid);
          t.kinds[e.rec.k] = (t.kinds[e.rec.k] || 0) + 1;
          themeKw.set(slug, t);
        }
      }
    }
    for (const [slug, t] of [...themeKw.entries()].sort((x, y) => y[1].eff - x[1].eff).slice(0, 3)) {
      const kind = (t.kinds.tv || 0) > (t.kinds.movie || 0) ? "tv" : "movie";
      try {
        const ids = await titleindex.cachedList(`theme|${kind}|${slug}|${[...t.ids].sort().slice(0, 6).join("-")}`, async () => {
          const res = await tmdb.get(`discover/${kind}`, `&with_keywords=${[...t.ids].slice(0, 6).join("|")}&sort_by=vote_average.desc&vote_count.gte=${kind === "tv" ? 150 : 400}`);
          return (res.results || []).filter((r) => r.poster_path).map((r) => r.id).slice(0, 14);
        });
        for (const id of ids) wants.push({ tmdbId: id, kind });
      } catch {}
    }
    out.expanded += spend(await titleindex.ensure(wants, { budget: Math.min(left, BUDGET.expandPerProfile) })).got;
  }

  // 4. keep what we know current: the stalest full records, a few a day
  if (left > 0) {
    const stalest = titleindex.all()
      .filter((r) => !r.lite && titleindex.stale(r))
      .sort((a, b) => (a.at || 0) - (b.at || 0))
      .slice(0, Math.min(left, BUDGET.refresh))
      .map((r) => ({ imdbId: r.id, tmdbId: r.tm, kind: r.k }));
    out.refreshed = spend(await titleindex.ensure(stalest, { budget: stalest.length, refresh: true })).got;
  }

  await prepare();
  out.titles = titleindex.size();
  out.calls = tmdb.stats().calls - before;
  out.seconds = Math.round((Date.now() - started) / 1000);
  return out;
};

// A profile just touched something the index has never heard of: learn those few
// titles now (a dozen calls at most, at most once per ten minutes per profile), so
// tomorrow's rows are not blind to today's watch.
const learning = new Map();
const learnSoon = (profileId) => {
  if (!tmdb.hasKey()) return;
  const last = learning.get(profileId) || 0;
  if (Date.now() - last < 10 * 60 * 1000) return;
  learning.set(profileId, Date.now());
  setImmediate(async () => {
    try {
      const wants = evidenceWants(profileId).filter((w) => { const r = titleindex.get(w.imdbId); return !r || r.lite; });
      if (!wants.length) return;
      // (theirs since the last daily round: a full index would let go of them at once)
      for (const w of wants) titleindex.keepSet().add(w.imdbId);
      await ensureEitherKind(wants, BUDGET.learn);
      await prepare();
    } catch {}
  });
};

// Boot: read the index, note the cards already cached, build the vectors.
// No network. Called once from server.js a little after start.
const warm = async () => {
  try {
    await titleindex.openSoon();
    const cards = cardsSeen();
    for (let i = 0; i < cards.length; i += 200) { titleindex.noteCards(cards.slice(i, i + 200)); await slices.breathe(); }
    await keepKnown(cards);
  } catch {}
  return prepare();
};

// ---------- a person's taste, in words ----------
// What a language model is told about one person (media/ai.js, groupai.js):
//   loved, disliked  the strongest titles, each with the reason it counts
//   themes           the taxonomy's themes they lean toward / away from
//   genres, picked   their genres, most-watched first; the Settings picks
//   seen             IMDb ids never to suggest again; seenTitles, by title
// No scores, no dates, every list in a fixed order: it is sent inside a cached
// prompt prefix, where one changed byte is a cache miss. null before the index is
// built or without a profile.
const NEG_WHY = [
  ["rated1", (t) => `you rated ${t} 1★`],
  ["rated2", (t) => `you rated ${t} 2★`],
  ["abandoned", (t) => `you gave up on ${t}`],
  ["dropped", (t) => `you dropped ${t} after the start`],
  ["dismissed", (t) => `you removed ${t} from Continue Watching`],
  ["notforme", (t) => `you said ${t} is not for you`],
  ["stalled", (t) => `you stopped partway through ${t}`],
  ["upnext-hidden", (t) => `you hid ${t}'s next episode`],
];
const negWhy = (a) => {
  for (const [k, f] of NEG_WHY) if (a.kinds && a.kinds.has(k)) return f(a.title);
  return `you did not like ${a.title}`;
};
const SEEN_KINDS = /^(finished|rewatch|mostly|devoted|regular|binge|marked|rated\d|dismissed|abandoned|dropped|notforme)$/;
const tasteSummary = (profileId, { now = Date.now(), loved = 12, disliked = 6, themes = 8, seen = 250 } = {}) => {
  if (!profileId || !ready()) return null;
  let model;
  let events;
  try {
    model = modelFor(profileId, now);
    events = eventsFor(profileId, now);
  } catch { return null; }
  const about = (id) => {
    const e = state.entries.get(id);
    return e && e.rec.title ? { id, title: e.rec.title, year: e.rec.year || null, type: e.rec.k === "tv" ? "show" : "movie" } : null;
  };
  const pick = (list, n, why) => list.slice(0, n).map((a) => { const t = about(a.id); return t ? { ...t, why: why(a) } : null; }).filter(Boolean);
  const themeList = (sign) => {
    const m = model.taste && model.taste.theme;
    if (!m) return [];
    return [...m.entries()]
      .filter(([, v]) => (sign > 0 ? v > 0.12 : v < -0.12))
      .sort((a, b) => (sign > 0 ? b[1] - a[1] : a[1] - b[1]) || a[0] - b[0])
      .slice(0, sign > 0 ? themes : Math.ceil(themes / 2))
      .map(([k]) => tax.themeLabel(String(features.nameOf(k) || "").replace(/^theme\|/, "")))
      .filter(Boolean);
  };
  const seenIds = [];
  for (const t of events.titles.values()) if (knows(t)) seenIds.push(t.id);
  seenIds.sort();
  // (of more than fit, the best known: those are the ones a model would name)
  const votes = (id) => (state.entries.get(id) || { rec: {} }).rec.vc || 0;
  const seenTitles = [...seenIds].sort((a, b) => votes(b) - votes(a)).map(about).filter(Boolean).slice(0, seen)
    .sort((a, b) => a.title.localeCompare(b.title, "en") || (a.year || 0) - (b.year || 0) || a.id.localeCompare(b.id))
    .map(({ title, year, type }) => ({ title, year, type }));
  return {
    profileId,
    cold: model.mass < rank.COLD_MASS,
    loved: pick(model.pos, loved, (a) => a.why),
    disliked: pick(model.neg, disliked, negWhy),
    themes: { more: themeList(1), less: themeList(-1) },
    genres: Object.entries(model.genreShare || {}).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 6).map(([g]) => g),
    picked: [...(model.likedGenres || [])].sort(),
    seen: seenIds,
    seenTitles,
  };
};

const status = () => ({
  algo: ALGO,
  ready: ready(),
  titles: titleindex.size(),
  full: titleindex.all().filter((r) => !r.lite).length,
  builtAt: state.builtAt || null,
  tmdb: tmdb.stats(),
});

module.exports = {
  mightLove, cardFor, lengthOf, touchedBy, factOfCard,
  ALGO, homeRows, homeRowSteps, personaliseSimilar, localSimilar, tasteSummary, sync, warm, prepare, ready, status, cardOf,
  _internals: { state, modelFor, eventsFor, candidatesFor, householdFor, recommendable, BUDGET, caches, dep, evidenceWants },
};
