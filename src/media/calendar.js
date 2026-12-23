// The Calendar: one person's upcoming and recent releases. It fills itself (elia,
// 2026-12-22), one title once, by IMDb id, with every reason it is here:
//   list       anything in My List
//   watching   a show they have watched more than half of (or of its newest season)
//   sequel     a film of the same collection as one they watched
// never one they said they did not like. Nothing here starts a download except
// save(), on a press.
//   a show   every episode whose air date (Cinemeta's `released`) is in the
//            window; episodes of one show on one day are ONE entry
//   a film   its first cinema date and its first date at home (TMDB, through
//            media/availability.js); no TMDB key: no film dates
//
// TIME ZONES: days are the HOUSEHOLD's (the server's clock) unless the device names
// its own (?tz=). Both sources write most dates as midnight UTC: that is a calendar
// DATE, and read as an instant it lands on the day before anywhere west of
// Greenwich. So exactly 00:00:00.000Z is the date it names, in every zone; any other
// timestamp is a real moment.
//
// THE MONTH GRID (`grid`) is one flat map, day → { label, date, items }, every day
// present, from the month before this one. Older apps read only
// `upcoming`/`recent`/`counts`/`empty`: their window and shape must not change.
//
// The words are made here, so every client prints the same ones. CACHE-ONLY: the
// route never waits for the network; the daily round (refresh(), lib/daily.js) asks
// again.
"use strict";
const { plural } = require("../lib/util");
const { breathe } = require("../lib/slices");

const DAY_MS = 24 * 3600 * 1000;
const AHEAD_DAYS = 60;
const RECENT_DAYS = 14;
const MAX_TITLES = 200; // per person; a list longer than this keeps its newest, and old films last
const MAX_WARM = 8; // titles a calendar visit may look up in the background
const IMDB = /^tt\d{4,12}$/;

// ---------- days ----------

// "2026-11-14" for a key; ms at its UTC midnight for arithmetic.
const keyMs = (key) => Date.parse(`${key}T00:00:00.000Z`);
const msKey = (ms) => new Date(ms).toISOString().slice(0, 10);
const addDays = (key, n) => msKey(keyMs(key) + n * DAY_MS);
const daysBetween = (a, b) => Math.round((keyMs(b) - keyMs(a)) / DAY_MS);
// months as "2026-11"
const monthOf = (key) => key.slice(0, 7);
const addMonths = (mk, n) => {
  const [y, m] = mk.split("-").map(Number);
  const t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
};
const lastOfMonth = (mk) => addDays(`${addMonths(mk, 1)}-01`, -1);
const GRID_EDGE = 6; // the other months' days a week row shows before the 1st
const GRID_TAIL = 14; // …and after the last (six rows: up to two weeks of the next month)

// A zone by its standard name ("eUrOpE/pArIs" → "Europe/Paris", "US/Pacific" →
// "America/Los_Angeles"), or null when it is not one. Intl takes any mix of capitals
// and every old alias; only the standard name may key a cache, or a client could
// fill it with spellings.
const canon = new Map(); // (bounded like dayFmts below)
const canonTz = (tz) => {
  if (!tz || typeof tz !== "string" || tz.length > 64) return null;
  if (canon.has(tz)) return canon.get(tz);
  let name = null;
  try { name = new Intl.DateTimeFormat("en-US", { timeZone: tz }).resolvedOptions().timeZone || null; } catch {}
  if (canon.size >= DAY_FMTS_MAX) canon.clear();
  canon.set(tz, name);
  return name;
};
const validTz = (tz) => !!canonTz(tz);

// (emptied when it grows past what a household's devices could ever name:
// offsets like "+05:30" are zones too, and there are thousands of those)
const DAY_FMTS_MAX = 100;
const dayFmts = new Map();
const dayFmt = (tz) => {
  let f = dayFmts.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" });
    if (dayFmts.size >= DAY_FMTS_MAX) dayFmts.clear();
    dayFmts.set(tz, f);
  }
  return f;
};
// The household's day an instant falls on.
const dayIn = (ms, tz) => {
  const parts = dayFmt(tz).formatToParts(new Date(ms));
  const get = (t) => (parts.find((p) => p.type === t) || {}).value;
  return `${get("year")}-${get("month")}-${get("day")}`;
};

// A source's date → { day, at, dateOnly } in the household's zone, or null. `at` is
// when it counts as out: the instant itself, or, for a plain date, UTC midnight.
const MIDNIGHT_UTC = /T00:00(?::00(?:\.0+)?)?(?:Z|\+00:00)$/;
const readDate = (value, tz) => {
  if (value == null || value === "") return null;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    const dateOnly = value % DAY_MS === 0;
    return { day: dateOnly ? msKey(value) : dayIn(value, tz), at: value, dateOnly };
  }
  const s = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return { day: s, at: keyMs(s), dateOnly: true };
  const at = Date.parse(s);
  if (!Number.isFinite(at)) return null;
  if (MIDNIGHT_UTC.test(s)) return { day: s.slice(0, 10), at, dateOnly: true };
  return { day: dayIn(at, tz), at, dateOnly: false };
};

// Out yet? A real moment: once it has passed. A plain date: from that day on.
const isOut = (d, now, today) => (d.dateOnly ? d.day <= today : d.at <= now);

// ---------- day labels (the asking device's locale) ----------

const LOCALE_RE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8}){0,3}$/;
const pickLocale = (asked, fallback = "en-GB") => {
  for (const l of [asked, fallback, "en-GB"]) {
    if (!l || !LOCALE_RE.test(String(l))) continue;
    try {
      if (Intl.DateTimeFormat.supportedLocalesOf([l]).length) return l;
    } catch {}
  }
  return "en-GB";
};
const fmtCache = new Map();
const fmt = (locale, opts) => {
  const k = `${locale}|${JSON.stringify(opts)}`;
  let f = fmtCache.get(k);
  if (!f) {
    f = new Intl.DateTimeFormat(locale, { ...opts, timeZone: "UTC" });
    if (fmtCache.size > 200) fmtCache.clear();
    fmtCache.set(k, f);
  }
  return f;
};
// { label, date } for a day as seen from `today`:
//   Today / Tomorrow / Yesterday            + "14 Nov"
//   within a week either side: "Friday"     + "14 Nov"
//   further: "Fri 28 Nov" (the locale's own order), no second line
// (Kept: everybody's month is made of the same hundred days.)
const labels = new Map();
const dayLabel = (day, today, locale) => {
  const k = `${locale}|${today}|${day}`;
  let l = labels.get(k);
  if (!l) {
    if (labels.size > 3000) labels.clear();
    labels.set(k, (l = labelOf(day, today, locale)));
  }
  return { ...l };
};
const labelOf = (day, today, locale) => {
  const ms = keyMs(day);
  const d = new Date(ms);
  const n = daysBetween(today, day);
  const date = fmt(locale, { day: "numeric", month: "short" }).format(d);
  if (n === 0) return { label: "Today", date };
  if (n === 1) return { label: "Tomorrow", date };
  if (n === -1) return { label: "Yesterday", date };
  if (Math.abs(n) <= 6) return { label: fmt(locale, { weekday: "long" }).format(d), date };
  return { label: fmt(locale, { weekday: "short", day: "numeric", month: "short" }).format(d), date: null };
};

// The first day of the week where the asking device lives: 0 Sunday … 6 Saturday.
// Intl's week data when the runtime has it, else a small table by region.
const SUNDAY_REGIONS = new Set(["US", "CA", "IL", "JP", "BR", "MX", "PH", "KR", "TW", "HK", "IN", "ZA", "AU", "SA", "PE", "CO", "VE", "AR", "GT", "PA", "DO", "PR", "SG", "TH", "ID", "MO", "KE", "PK", "BD", "NP", "ZW", "BZ", "BS", "JM", "TT", "HN", "NI", "SV", "PY", "BT", "KH", "LA", "MM", "MT", "WS", "UM", "VI", "GU", "AS", "MH", "ET", "MZ", "BW", "YE"]);
const SATURDAY_REGIONS = new Set(["AE", "AF", "BH", "DJ", "DZ", "EG", "IQ", "IR", "JO", "KW", "LY", "OM", "QA", "SD", "SY"]);
const weekStarts = new Map();
const weekStartOf = (locale) => {
  if (weekStarts.has(locale)) return weekStarts.get(locale);
  let start = 1;
  try {
    const loc = new Intl.Locale(locale);
    const info = typeof loc.getWeekInfo === "function" ? loc.getWeekInfo() : loc.weekInfo;
    if (info && Number(info.firstDay) >= 1 && Number(info.firstDay) <= 7) start = Number(info.firstDay) % 7;
    else {
      const region = loc.region || loc.maximize().region;
      start = SUNDAY_REGIONS.has(region) ? 0 : SATURDAY_REGIONS.has(region) ? 6 : 1;
    }
  } catch {}
  // (a locale tag takes any variant after its region: not one entry each, for ever)
  if (weekStarts.size >= 200) weekStarts.clear();
  weekStarts.set(locale, start);
  return start;
};
// A Sunday to name the weekdays from (4 Jan 2026 was one).
const SUNDAY_KEY = "2026-01-04";
// The weekday names in the device's order: [{ short: "Sun", narrow: "S" }, …]
const weekdayNames = (locale, start) =>
  Array.from({ length: 7 }, (_, i) => {
    const d = new Date(keyMs(addDays(SUNDAY_KEY, (start + i) % 7)));
    return { short: fmt(locale, { weekday: "short" }).format(d), narrow: fmt(locale, { weekday: "narrow" }).format(d) };
  });
// A month's names: { month: "November", year: "2026", label: "November 2026" }
const monthNames = (mk, locale) => {
  const d = new Date(keyMs(`${mk}-15`));
  return {
    month: fmt(locale, { month: "long" }).format(d),
    year: fmt(locale, { year: "numeric" }).format(d),
    label: fmt(locale, { month: "long", year: "numeric" }).format(d),
  };
};

// ---------- words ----------

const WHY_WORDS = { list: "In My List", watching: "Watching", sequel: "Goes with a movie you watched" };
const WHY_ORDER = ["list", "watching", "sequel"];
const whyLine = (why) => WHY_ORDER.filter((w) => why.includes(w)).map((w) => WHY_WORDS[w]).join(" · ");

const plainEpTitle = (t, n) => {
  const s = String(t || "").trim();
  if (!s || new RegExp(`^(episode|ep\\.?)\\s*${n}$`, "i").test(s) || /^(episode|tba|tbd)\s*\d*$/i.test(s)) return null;
  return s;
};

// The words for a group of one show's episodes on one day.
const showWords = (eps) => {
  const first = eps[0];
  const last = eps[eps.length - 1];
  const premiere = eps.find((e) => Number(e.episode) === 1);
  let what;
  if (premiere) what = Number(premiere.season) === 1 ? "Series premiere" : `Season ${premiere.season} premiere`;
  else what = eps.length > 1 ? `${eps.length} new episodes` : "New episode";
  let detail;
  if (eps.length === 1) {
    const t = plainEpTitle(first.title, first.episode);
    detail = `S${first.season} E${first.episode}${t ? ` · ${t}` : ""}`;
  } else if (Number(first.season) === Number(last.season)) {
    detail = `S${first.season} E${first.episode}–E${last.episode}`;
    if (premiere) detail += ` · ${eps.length} episodes`;
  } else {
    detail = `S${first.season} E${first.episode} – S${last.season} E${last.episode}`;
  }
  return { what, detail, premiere: !!premiere };
};

const FILM_WORDS = { cinema: "In cinemas", home: "Out to stream or buy" };

// A month at a glance: "9 releases · 2 premieres · 1 film" (null: nothing).
const monthLine = (items) => {
  if (!items.length) return null;
  const premieres = items.filter((e) => e.kind === "premiere").length;
  const films = new Set(items.filter((e) => e.type === "movie").map((e) => e.imdbId)).size;
  return [
    plural(items.length, "release", "releases"),
    premieres ? plural(premieres, "premiere", "premieres") : null,
    films ? plural(films, "movie", "movies") : null,
  ].filter(Boolean).join(" · ");
};
// How far off a day is, said the way the next-up line says it.
const whenWords = (n) => (n <= 0 ? "Today" : n === 1 ? "Tomorrow" : `In ${n} days`);

const BADGES = { have: "On the server", saving: "Saving", waiting: "Waiting for approval" };
const badgeFor = (state, owned, total) =>
  state === "partial" ? `${owned} of ${total} on the server` : BADGES[state] || null;

// ---------- the titles one person cares about ----------

const isFinished = (r) => !!(r && (r.finished || (r.duration > 0 && r.position / r.duration >= 0.9)));

// More than half of what has aired of a show, or of its newest season, watched?
// `eps` is the set of "season:episode" somebody finished.
// (from the last one back: one without a date has aired if a later one has, or if this show has no dates)
const mostlyWatched = (meta, eps, now) => {
  const seasons = (meta.seasons || []).filter((s) => Number(s.number) > 0);
  let out = !seasons.some((s) => (s.episodes || []).some((e) => e.released));
  let all = 0, seen = 0, last = 0, seenLast = 0;
  for (const s of seasons.reverse()) {
    let n = 0, w = 0;
    for (let i = (s.episodes || []).length - 1; i >= 0; i--) {
      const e = s.episodes[i];
      if (e.released ? !(Date.parse(e.released) <= now) : !out) continue;
      out = true;
      n++;
      if (eps.has(`${Number(s.number)}:${Number(e.episode)}`)) w++;
    }
    if (!n) continue;
    all += n; seen += w;
    if (!last) { last = n; seenLast = w; }
  }
  return all > 0 && (seen > all / 2 || seenLast > last / 2);
};
// …now, or before what has just come out did (a whole season on one day)
const follows = (meta, eps, now) => mostlyWatched(meta, eps, now) || mostlyWatched(meta, eps, now - RECENT_DAYS * DAY_MS);

// deps: { watchlist, episodeRows, films, unwanted, metaOf, latestOf, findById, imdbIdFor, now }
//   watchlist    profiles.getWatchlist: library id strings / stream refs
//   episodeRows  profiles.streamEpisodeProgress:
//                { "tt1:2:3": { position, duration, finished, updatedAt } }
//   films        IMDb ids of the films they watched, the latest first
//   unwanted     a Set of IMDb ids they said no to
//   metaOf       a show's episode list, if it is known. One that is not stays in: the
//                next look at the calendar, or the daily round, knows it
//   latestOf     (film) → the films of its collection that are new or still to come,
//                each with `after`, the name of the film asked about
// → [{ imdbId, type, title, year, poster, libId, why: [..], after }] (no duplicates)
const collect = ({ watchlist = [], episodeRows = {}, films = [], unwanted = new Set(), metaOf = () => null, latestOf = () => [], findById = () => null, imdbIdFor = () => null, now = Date.now() } = {}) => {
  const byId = new Map();
  const add = (imdbId, fields, why) => {
    if (!IMDB.test(String(imdbId || ""))) return;
    let t = byId.get(imdbId);
    if (!t) {
      t = { imdbId, type: fields.type === "movie" ? "movie" : "show", title: "", year: null, poster: null, libId: null, why: [], after: fields.after || null };
      byId.set(imdbId, t);
    }
    // the first source to know a field fills it; a library id is the strongest link
    if (!t.title && fields.title) t.title = String(fields.title);
    if (!t.year && fields.year) t.year = Number(fields.year) || null;
    if (!t.poster && fields.poster) t.poster = fields.poster;
    if (!t.libId && fields.libId) t.libId = fields.libId;
    if (fields.type && fields.type !== t.type && fields.strongType) t.type = fields.type === "movie" ? "movie" : "show";
    if (!t.why.includes(why)) t.why.push(why);
  };
  // My List, newest first
  for (const entry of [...(watchlist || [])].reverse()) {
    if (typeof entry === "string") {
      const item = findById(entry);
      if (!item || (item.type !== "movie" && item.type !== "show")) continue;
      const imdbId = item.imdbId || imdbIdFor(item);
      add(imdbId, { type: item.type, title: item.title, year: item.year, poster: item.cover || null, libId: item.id, strongType: true }, "list");
    } else if (entry && typeof entry === "object") {
      const type = entry.type === "show" || entry.type === "series" ? "show" : "movie";
      add(entry.imdbId, { type, title: entry.title, year: entry.year, poster: entry.poster || null, strongType: true }, "list");
    }
  }
  const shows = new Map(); // imdbId -> { eps, at }
  for (const [key, row] of Object.entries(episodeRows || {})) {
    if (!isFinished(row)) continue;
    const [imdbId, season, episode] = key.split(":");
    const s = shows.get(imdbId) || { eps: new Set(), at: 0 };
    s.eps.add(`${Number(season)}:${Number(episode)}`);
    s.at = Math.max(s.at, row.updatedAt || 0);
    shows.set(imdbId, s);
  }
  for (const [imdbId, { eps }] of [...shows].sort((a, b) => b[1].at - a[1].at)) {
    if (unwanted.has(imdbId)) continue;
    const meta = metaOf(imdbId);
    if (!meta || !Array.isArray(meta.seasons) || follows(meta, eps, now)) add(imdbId, { type: "show" }, "watching");
  }
  const seen = new Set(films);
  for (const film of films) {
    if (unwanted.has(film)) continue;
    for (const m of latestOf(film) || []) {
      if (!seen.has(m.imdbId) && !unwanted.has(m.imdbId)) add(m.imdbId, { ...m, type: "movie" }, "sequel");
    }
  }
  // (a film from before last year has no dates to come: those go last, and off first)
  const old = (t) => (t.type === "movie" && t.year && t.year < new Date(now).getFullYear() - 1 ? 1 : 0);
  return [...byId.values()].sort((a, b) => old(a) - old(b)).slice(0, MAX_TITLES);
};

// ---------- the calendar ----------

// titles   collect()'s list
// deps     metaOf(imdbId) → the series meta ({ title, year, poster, seasons }) or null (shows)
//          filmOf(imdbId) → { title, year, poster } or null (films; null: the list's title stands)
//          availOf(imdbId) → { homeAt, theatricalAt } or null (films)
//          ownedOf(…episode) → the library item or null
//          libraryOf(…title) → the library film/show or null (to open it)
//          jobOf(…episode) → a live download job or null
// opts     now, tz, locale, torrentsOn, aheadDays, recentDays, grid (false → no `grid` / `next`)
const build = (titles, deps = {}, opts = {}) => {
  const now = opts.now || Date.now();
  const tz = canonTz(opts.tz) || "UTC";
  const locale = pickLocale(opts.locale);
  const ahead = opts.aheadDays || AHEAD_DAYS;
  const back = opts.recentDays || RECENT_DAYS;
  const today = dayIn(now, tz);
  const first = addDays(today, -back);
  const last = addDays(today, ahead);
  // the month grid's days (THE MONTH GRID above), and the greyed edges
  const months = [];
  for (let mk = addMonths(monthOf(today), -1); mk <= monthOf(last); mk = addMonths(mk, 1)) months.push(mk);
  const gridFrom = addDays(`${months[0]}-01`, -GRID_EDGE);
  const gridTo = addDays(lastOfMonth(months[months.length - 1]), GRID_TAIL);
  const from = first < gridFrom ? first : gridFrom;
  const to = last > gridTo ? last : gridTo;
  const torrentsOn = opts.torrentsOn !== false;
  const metaOf = deps.metaOf || (() => null);
  const filmOf = deps.filmOf || (() => null);
  const availOf = deps.availOf || (() => null);
  const ownedOf = deps.ownedOf || (() => null);
  const libraryOf = deps.libraryOf || (() => null);
  const jobOf = deps.jobOf || (() => null);

  const entries = [];
  let pending = 0; // titles whose dates are not known yet (metadata not fetched so far)
  const inWindow = (d) => d && d.day >= from && d.day <= to;
  // (which day a moment falls on in a zone costs Intl some microseconds: not asked for the
  // thousands of episodes that are years from the window)
  const near = [keyMs(from) - DAY_MS, keyMs(to) + 2 * DAY_MS];
  const isNear = (value) => { const at = typeof value === "number" ? value : Date.parse(value); return at >= near[0] && at < near[1]; };

  // What to open: the library copy when there is one, else the catalogue page.
  const openCard = (t, meta) => {
    const lib = (t.libId && deps.findById ? deps.findById(t.libId) : null) || libraryOf({ imdbId: t.imdbId, type: t.type, title: t.title, year: t.year });
    const base = { imdbId: t.imdbId, type: t.type, title: (meta && meta.title) || t.title, year: (meta && meta.year) || t.year || null };
    if (lib && lib.id) return { ...base, id: lib.id, cover: lib.cover || t.poster || (meta && meta.poster) || null };
    return { ...base, id: `disc:${t.imdbId}`, cover: t.poster || (meta && meta.poster) || null, source: "stream" };
  };
  const jobState = (job) => (!job ? null : job.status === "pending" ? "waiting" : "saving");

  for (const t of titles) {
    if (t.type === "show") {
      const meta = metaOf(t.imdbId);
      if (!meta || !Array.isArray(meta.seasons)) {
        pending++;
        continue;
      }
      const title = meta.title || t.title || "";
      const byDay = new Map();
      for (const s of meta.seasons) {
        if (!(Number(s.number) > 0)) continue; // specials are not on the calendar
        for (const e of s.episodes || []) {
          const d = isNear(e.released) ? readDate(e.released, tz) : null;
          if (!inWindow(d)) continue;
          const ep = { season: Number(s.number), episode: Number(e.episode), title: e.title || null, d };
          if (!Number.isFinite(ep.episode)) continue;
          if (!byDay.has(d.day)) byDay.set(d.day, []);
          byDay.get(d.day).push(ep);
        }
      }
      if (!byDay.size) continue;
      const card = openCard(t, meta);
      for (const [day, list] of byDay) {
        // one episode once (a source listing an episode twice); airing order
        const seen = new Set();
        const eps = list
          .sort((a, b) => a.season - b.season || a.episode - b.episode)
          .filter((e) => {
            const k = `${e.season}:${e.episode}`;
            if (seen.has(k)) return false;
            seen.add(k);
            return true;
          });
        const words = showWords(eps);
        const out = eps.every((e) => isOut(e.d, now, today));
        const ownedList = eps.map((e) => ownedOf({ imdbId: t.imdbId, type: "show", title, year: meta.year || t.year, season: e.season, episode: e.episode }));
        const owned = ownedList.filter(Boolean).length;
        // the first episode the server does not have: what Save & watch saves
        const missing = eps.find((e, i) => !ownedList[i]);
        const job = missing ? jobOf({ imdbId: t.imdbId, type: "show", season: missing.season, episode: missing.episode }) : null;
        const state = owned === eps.length ? "have" : jobState(job) || (owned ? "partial" : "none");
        const firstOwned = ownedList.find(Boolean);
        entries.push({
          key: `${t.imdbId}:${eps[0].season}:${eps[0].episode}`,
          kind: words.premiere ? "premiere" : "episode",
          type: "show",
          imdbId: t.imdbId,
          title,
          year: meta.year || t.year || null,
          poster: card.cover || meta.poster || null,
          backdrop: meta.backdrop || null,
          day,
          at: Math.min(...eps.map((e) => e.d.at)),
          what: words.what,
          detail: words.detail,
          season: eps[0].season,
          episode: eps[0].episode,
          episodes: eps.map((e) => ({ season: e.season, episode: e.episode, title: e.title })),
          why: whyLine(t.why),
          reasons: [...t.why],
          out,
          state,
          badge: badgeFor(state, owned, eps.length),
          canSave: torrentsOn && out && (state === "none" || state === "partial") && !!missing,
          save: missing ? { imdbId: t.imdbId, type: "show", season: missing.season, episode: missing.episode } : null,
          // the episode to play when the server has it (the first of the day's)
          play: firstOwned && firstOwned.id ? { id: firstOwned.id, showId: firstOwned.showId || null, season: Number(firstOwned.season) || null, episode: Number(firstOwned.episode) || null } : null,
          item: card,
        });
      }
    } else {
      const avail = availOf(t.imdbId);
      if (!avail) {
        if (deps.filmPending && deps.filmPending(t)) pending++;
        continue;
      }
      const film = filmOf(t.imdbId) || {};
      const title = film.title || t.title || "";
      const card = openCard(t, film);
      const lib = ownedOf({ imdbId: t.imdbId, type: "movie", title, year: film.year || t.year });
      const job = lib ? null : jobOf({ imdbId: t.imdbId, type: "movie" });
      const state = lib ? "have" : jobState(job) || "none";
      for (const kind of ["cinema", "home"]) {
        const d = readDate(kind === "cinema" ? avail.theatricalAt : avail.homeAt, tz);
        if (!inWindow(d)) continue;
        const out = isOut(d, now, today);
        entries.push({
          key: `${t.imdbId}:${kind}`,
          kind,
          type: "movie",
          imdbId: t.imdbId,
          title,
          year: film.year || t.year || null,
          poster: card.cover || film.poster || null,
          backdrop: film.backdrop || null,
          day: d.day,
          at: d.at,
          what: FILM_WORDS[kind],
          // (nobody put it here: the page says why)
          detail: t.after && !t.why.includes("list") ? `You watched ${t.after}` : null,
          why: whyLine(t.why),
          reasons: [...t.why],
          out,
          state,
          badge: badgeFor(state),
          // a film in cinemas has no copy worth saving; out at home, it may
          canSave: torrentsOn && out && kind === "home" && state === "none",
          save: kind === "home" ? { imdbId: t.imdbId, type: "movie" } : null,
          play: lib && lib.id ? { id: lib.id, showId: null, season: null, episode: null } : null,
          item: card,
        });
      }
    }
  }

  // premieres lead the day, then the earliest, then by name
  const dayOrder = (a, b) =>
    (b.kind === "premiere") - (a.kind === "premiere") || a.at - b.at || String(a.title).localeCompare(String(b.title));
  // Coming up: today onwards, soonest first. Recently out: before today, newest first.
  const group = (list, newestFirst) => {
    const days = new Map();
    for (const e of list) {
      if (!days.has(e.day)) days.set(e.day, []);
      days.get(e.day).push(e);
    }
    return [...days.keys()]
      .sort((a, b) => (newestFirst ? (a < b ? 1 : -1) : a < b ? -1 : 1))
      .map((day) => ({ day, ...dayLabel(day, today, locale), items: days.get(day).sort(dayOrder) }));
  };
  // (the two lists keep their own window: older apps are built on it)
  const upcoming = group(entries.filter((e) => e.day >= today && e.day <= last), false);
  const recent = group(entries.filter((e) => e.day < today && e.day >= first), true);
  const count = (g) => g.reduce((n, d) => n + d.items.length, 0);

  const lists = {
    tz,
    locale,
    today,
    aheadDays: ahead,
    recentDays: back,
    upcoming,
    recent,
    counts: { upcoming: count(upcoming), recent: count(recent), titles: titles.length },
    pending,
  };
  if (opts.grid === false) return lists;

  // The month grid: every day from gridFrom to gridTo, each with its heading.
  const byDay = {};
  for (let d = gridFrom; d <= gridTo; d = addDays(d, 1)) byDay[d] = { ...dayLabel(d, today, locale), items: [] };
  for (const e of entries) if (byDay[e.day]) byDay[e.day].items.push(e);
  for (const d of Object.values(byDay)) if (d.items.length > 1) d.items.sort(dayOrder);
  const weekStart = weekStartOf(locale);
  const grid = finishGrid({
    v: 1,
    from: gridFrom,
    to: gridTo,
    weekStart,
    weekdays: weekdayNames(locale, weekStart),
    months: months.map((key) => ({ key, ...monthNames(key, locale), first: `${key}-01`, last: lastOfMonth(key), count: 0, line: null })),
    byDay,
  });
  return { ...lists, grid, next: nextOf(grid, today) };
};

// A month's count and line, from the days it holds (again after a kids
// profile's gate has taken titles out: restrict() below).
const finishGrid = (grid) => ({
  ...grid,
  months: grid.months.map((m) => {
    const items = [];
    for (let d = m.first; d <= m.last; d = addDays(d, 1)) if (grid.byDay[d]) items.push(...grid.byDay[d].items);
    return { ...m, count: items.length, line: monthLine(items) };
  }),
});

// What comes next: the first release from today on that is not out yet, { key, day,
// title, what, kind, when: "Today" | "Tomorrow" | "In 3 days" }. Only as far as the
// last month's last day: nobody can page to the greyed days after it.
const nextOf = (grid, today) => {
  if (!grid || !grid.byDay) return null;
  const months = Array.isArray(grid.months) ? grid.months : [];
  const end = months.length ? months[months.length - 1].last : null;
  for (const day of Object.keys(grid.byDay).sort()) {
    if (day < today) continue;
    if (end && day > end) break;
    const e = grid.byDay[day].items.filter((x) => !x.out).sort((a, b) => a.at - b.at)[0];
    if (e) return { key: e.key, day, title: e.title, what: e.what, kind: e.kind, when: whenWords(daysBetween(today, day)) };
  }
  return null;
};

// The calendar with only the entries `keep(items) → items` lets through (a kids
// profile's gate, lib/kids.js): the lists, their counts, the grid's days, the
// months' lines and the next-up line, all made again.
const restrict = (body, keep) => {
  if (!body || typeof body !== "object") return body;
  const pick = (items) => (Array.isArray(items) ? keep(items) || [] : []);
  const days = (list) => (Array.isArray(list) ? list.map((d) => ({ ...d, items: pick(d.items) })).filter((d) => d.items.length > 0) : list);
  const upcoming = days(body.upcoming);
  const recent = days(body.recent);
  const n = (g) => (Array.isArray(g) ? g.reduce((t, d) => t + d.items.length, 0) : 0);
  const out = { ...body, upcoming, recent, counts: { ...(body.counts || {}), upcoming: n(upcoming), recent: n(recent) } };
  if (body.grid && body.grid.byDay && Array.isArray(body.grid.months)) {
    const byDay = {};
    for (const [d, v] of Object.entries(body.grid.byDay)) byDay[d] = { ...v, items: pick(v.items) };
    out.grid = finishGrid({ ...body.grid, byDay });
    out.next = nextOf(out.grid, body.today);
  }
  return out;
};

// The words a calendar with nothing in it says (both tabs, every app).
const EMPTY = {
  noTitles: "What is in your list, the shows you watch and the sequels of movies you watched show up here on the day they come out.",
  upcoming: "Nothing coming up in the next 60 days.",
  recent: "Nothing came out in the last 14 days.",
  // the month grid's: a month with nothing on it, a picked day with nothing
  month: "Nothing out this month.",
  day: "Nothing out on this day.",
  pending: (n) => `Still looking up the dates of ${n} ${n === 1 ? "title" : "titles"} — they show up here soon.`,
};

// ---------- wiring (the live modules; the pure parts above take them injected) ----------

const live = () => {
  const profiles = require("../profiles");
  const scanner = require("./scanner");
  const identity = require("./identity");
  const discover = require("./discover");
  const availability = require("./availability");
  const downloads = require("./downloads");
  const collections = require("./franchises/tmdb");
  return { profiles, scanner, identity, discover, availability, downloads, collections };
};

const LIVE_JOB = new Set(["pending", "approved", "downloading"]);
const jobFinder = (jobs) => ({ imdbId, type, season, episode }) =>
  jobs.find(
    (j) =>
      LIVE_JOB.has(j.status) &&
      j.imdbId === imdbId &&
      (type === "show"
        ? j.type === "show" && Number(j.season) === Number(season) && Number(j.episode) === Number(episode)
        : j.type !== "show"),
  ) || null;

// A key of a rating or an answer, as an IMDb id: it may be a library id.
const imdbOf = (key, { scanner, identity }) => {
  if (IMDB.test(String(key || ""))) return key;
  const item = scanner.findById(key);
  return item ? item.imdbId || identity.imdbIdFor(item) || null : null;
};
// The films this person has watched, the latest first, and then those they said they love.
const filmsOf = (profileId, mods) => {
  const { profiles } = mods;
  const st = profiles.stateOf(profileId) || {};
  const watched = Object.entries(profiles.streamTitleProgress(profileId)).filter(([, r]) => isFinished(r)).sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0)).map(([id]) => id);
  const loved = [...(st.likedTitles || []).map((t) => t.imdbId || t.id), ...Object.entries(st.ratings || {}).filter(([, n]) => n >= 4).map(([key]) => key)];
  return [...new Set([...watched, ...loved.map((key) => imdbOf(key, mods))])].filter((id) => IMDB.test(String(id || "")));
};
const unwantedOf = (profileId, mods) => {
  const st = mods.profiles.stateOf(profileId) || {};
  return new Set([...(st.dislikedTitles || []).map((t) => t.imdbId), ...Object.entries(st.ratings || {}).filter(([, n]) => n <= 2).map(([key]) => imdbOf(key, mods))].filter(Boolean));
};

// What is on file about a title. Asking again is the daily round's: a visit looks at
// every show somebody ever watched, and the catalogue takes six questions at a time.
const known = (kind, id, { discover }, now) => discover.metaCached(kind, id, now, { refresh: false });

const titlesOf = (profileId, mods = live(), now = Date.now(), films = filmsOf(profileId, mods)) => {
  const { profiles, scanner, identity, collections } = mods;
  try { identity.ensureStamped(); } catch {}
  return collect({
    watchlist: profiles.getWatchlist(profileId),
    episodeRows: profiles.streamEpisodeProgress(profileId),
    films,
    unwanted: unwantedOf(profileId, mods),
    metaOf: (id) => known("series", id, mods, now),
    latestOf: (id) => collections.latestOf(id, now),
    now,
    findById: (id) => scanner.findById(id),
    imdbIdFor: (item) => identity.imdbIdFor(item),
  });
};

const serverTz = () => {
  let tz = null;
  try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch {}
  return validTz(tz) ? tz : "UTC";
};
const serverLocale = () => {
  try { return Intl.DateTimeFormat().resolvedOptions().locale || "en-GB"; } catch { return "en-GB"; }
};

// One person's calendar, from the caches. Sync. grid: false: the two lists alone,
// for older apps (the month's days would triple what they download for nothing).
const forProfile = (profileId, { locale = null, tz = null, grid = true, now = Date.now() } = {}, mods = live()) => {
  const { scanner, identity, discover, availability, downloads } = mods;
  const films = filmsOf(profileId, mods);
  const titles = titlesOf(profileId, mods, now, films);
  const maps = (() => { try { return identity._internals.libraryMaps(); } catch { return null; } })();
  const jobs = (() => { try { return downloads.list(); } catch { return []; } })();
  const torrentsOn = (() => { try { return require("../lib/torrentgate").enabled(); } catch { return true; } })();
  const result = build(
    titles,
    {
      metaOf: (id) => known("series", id, mods, now),
      filmOf: (id) => known("movie", id, mods, now),
      availOf: (id) => availability.cached(id),
      // a film whose dates are still to come in: one from this year or last (older ones
      // are out by now)
      filmPending: (t) => availability.isAmbiguous(asFilm(t, now), now) && !!require("../config").TMDB_KEY,
      ownedOf: (want) => identity.findLibraryPlayable(want, maps),
      libraryOf: (want) => identity.findLibraryFor(want, maps),
      findById: (id) => scanner.findById(id),
      jobOf: jobFinder(jobs),
    },
    // the asking device's zone when it names a real one, else the household's
    { now, tz: canonTz(tz) || serverTz(), locale: locale || serverLocale(), torrentsOn, grid },
  );
  // what is still unknown is looked up now, a few at a time, in the background
  warmFew(titles, mods, films).catch(() => {});
  return result;
};

// ---------- keeping the dates fresh ----------

// What media/availability.js is asked about: a film put in a list before anybody knew its
// year is one that is still to come.
const asFilm = (t, now = Date.now()) => ({ imdbId: t.imdbId, type: "movie", year: t.year || new Date(now).getFullYear() });

let warming = false;
const warmFew = async (titles, mods = live(), seen = [], max = MAX_WARM) => {
  if (warming) return 0;
  warming = true;
  const { discover, availability, collections } = mods;
  let spent = 0;
  try {
    await collections.learn(seen, { max }).catch(() => {});
    const films = [];
    for (const t of titles) {
      if (t.type === "movie") { films.push(asFilm(t)); continue; }
      if (spent >= max) continue;
      if (discover.metaAge("series", t.imdbId) != null || discover.metaRecentlyFailed("series", t.imdbId)) continue;
      spent++;
      await discover.meta("series", t.imdbId).catch(() => null);
    }
    // (availability.warm skips what it already knows, and old films)
    if (films.length) await availability.warm(films.filter((f) => !availability.cached(f.imdbId)).slice(0, max)).catch(() => {});
  } finally {
    warming = false;
  }
  return spent;
};

// The daily round ("calendar", lib/daily.js): every title on anyone's calendar is
// asked again: a show's episode list when its answer is a day old (a show that has
// not aired for half a year: once a week), a recent film's release dates when they
// are not settled, and what it is called once a week. Two at a time.
// Nobody answers: it throws, and is made again an hour later.
const isAnswer = (e) => !!e && e.code === "status" && e.status < 500 && ![403, 408, 429].includes(e.status);
const REFRESH_AGE_MS = 20 * 3600 * 1000;
const QUIET_REFRESH_MS = 7 * DAY_MS;
const QUIET_AFTER_MS = 180 * DAY_MS;
const MAX_REFRESH = 400;
const lastAired = (meta) => {
  let best = 0;
  for (const s of (meta && meta.seasons) || []) for (const e of s.episodes || []) {
    const t = Date.parse(e.released);
    if (Number.isFinite(t) && t > best) best = t;
  }
  return best;
};
const dueForRefresh = (meta, age, now = Date.now()) => {
  if (!meta || age == null) return true;
  const quiet = now - lastAired(meta) > QUIET_AFTER_MS;
  return age >= (quiet ? QUIET_REFRESH_MS : REFRESH_AGE_MS);
};
const refresh = async (mods = live(), now = Date.now()) => {
  const { profiles, discover, availability, collections } = mods;
  // (everybody's histories: a person at a time)
  const seen = [];
  for (const p of profiles.list()) { seen.push(...filmsOf(p.id, mods)); await breathe(); }
  await collections.learn(seen, { now }).catch(() => {});
  const shows = new Map();
  const films = new Map();
  for (const p of profiles.list()) {
    for (const t of titlesOf(p.id, mods, now)) (t.type === "show" ? shows : films).set(t.imdbId, t);
    await breathe();
  }
  const due = [];
  for (const id of shows.keys()) {
    const age = discover.metaAge("series", id, now);
    if (dueForRefresh(known("series", id, mods, now), age, now)) due.push({ id, age: age ?? Infinity });
  }
  // (the oldest answers first: nobody else asks for these again)
  const todo = due.sort((a, b) => b.age - a.age || 0).slice(0, MAX_REFRESH).map((d) => d.id);
  let asked = 0;
  let failed = 0;
  let away = 0;
  const ask = (discover._internals && discover._internals.fetchMetaOnce) || discover.meta;
  for (let i = 0; i < todo.length; i += 2) {
    await Promise.all(
      todo.slice(i, i + 2).map((id) =>
        ask("series", id).then(
          () => { asked++; },
          (e) => { failed++; if (!isAnswer(e)) away++; },
        ),
      ),
    );
  }
  await availability.warm([...films.values()].map((t) => asFilm(t, now))).catch(() => {});
  if (away > asked) throw new Error(`the catalogue did not answer for ${away} of ${todo.length} shows`);
  // a film's name, year and picture, which a visit takes as they are on file too: of one that
  // is new or still to come, once a week
  const old = [...films.values()].filter((t) => discover.metaAge("movie", t.imdbId, now) >= QUIET_REFRESH_MS && availability.isAmbiguous(asFilm(t, now), now));
  for (const { imdbId } of old) await ask("movie", imdbId).catch(() => {});
  return `${shows.size} shows (${asked} asked again${failed ? `, ${failed} failed` : ""}), ${films.size} movies`;
};

// ---------- Save & watch ----------

// The title page's Save & watch, for one calendar entry: the best source
// (smartdl.pickSource: never a cinema recording, a dub or a release reported bad
// here) asked for as this person's download. Never called by anything but a press.
// → { ok: true, state, line, job? } | { ok: false, why, line }
const save = async (profileId, { imdbId, type, season = null, episode = null } = {}, mods = live()) => {
  const { profiles, discover, identity, downloads } = mods;
  const gate = require("../lib/torrentgate");
  if (!gate.enabled()) return { ok: false, why: "off", line: "Saving isn't switched on for this server." };
  if (!IMDB.test(String(imdbId || ""))) return { ok: false, why: "bad", line: "That title couldn't be found." };
  const isShow = type === "show" || type === "series";
  const s = isShow ? parseInt(season, 10) : null;
  const e = isShow ? parseInt(episode, 10) : null;
  if (isShow && !(s > 0 && e > 0)) return { ok: false, why: "bad", line: "That episode couldn't be found." };
  let meta = await discover.meta(isShow ? "series" : "movie", imdbId).catch(() => null);
  // (the catalogue is away: the name on the card they pressed, from their own list)
  if (!meta || !meta.title) meta = titlesOf(profileId, mods).find((t) => t.imdbId === imdbId) || null;
  const title = (meta && meta.title) || "";
  const year = (meta && meta.year) || null;
  if (identity.findLibraryPlayable({ imdbId, type: isShow ? "show" : "movie", title, year, season: s, episode: e })) {
    return { ok: true, state: "have", line: "Already on the server" };
  }
  const noAnswer = { ok: false, why: "sources", line: "The source provider didn't answer — try again in a moment." };
  if (!title) return noAnswer; // (never a file called "Untitled")
  const torrent = require("./torrent");
  let streams = [];
  try {
    ({ streams } = await torrent.getSources(isShow ? "series" : "movie", imdbId, year, s, e));
  } catch {
    return noAnswer;
  }
  // only copies someone is sharing (the title page drops dead ones the same way)
  const sharing = (streams || []).some((x) => x.seeders > 0) ? streams.filter((x) => x.seeders > 0) : streams || [];
  const pick = require("./smartdl")._internals.pickSource(sharing, null);
  if (!pick) {
    if (!isShow) {
      try {
        const st = require("./releasestatus").statusOf({ type: "movie", streams: sharing, avail: require("./availability").cached(imdbId) });
        if (st && st.line) return { ok: false, why: "none", line: st.line };
      } catch {}
    }
    return { ok: false, why: "none", line: isShow ? "No good copy of this episode yet — open the show to pick one." : "No good copy yet — open the movie to pick one." };
  }
  const profile = profiles.list().find((p) => p.id === profileId) || null;
  const label = isShow ? `${title} · S${s} E${e}` : title;
  const r = downloads.create({
    infoHash: pick.infoHash,
    fileIdx: pick.fileIdx || 0,
    type: isShow ? "show" : "movie",
    imdbId,
    title,
    label,
    year,
    poster: (meta && meta.poster) || null,
    quality: pick.quality,
    sizeBytes: pick.sizeBytes || 0,
    season: s,
    episode: e,
    provider: pick.provider || null,
    release: pick.release || pick.filename || null,
    seeders: pick.seeders || 0,
    profile: profileId,
    profileName: profile ? profile.name : null,
  });
  if (r.error) return { ok: false, why: "refused", line: r.error };
  if (r.alreadyAvailable) return { ok: true, state: "have", line: "Already on the server" };
  if (r.duplicate) {
    const st = r.job && r.job.status === "pending" ? "waiting" : r.job && r.job.status === "done" ? "have" : "saving";
    return { ok: true, state: st, job: r.job || null, line: st === "have" ? "Already on the server" : "Already on its way — My downloads shows how far it has got" };
  }
  console.log(`[calendar] Save & watch: ${label} for ${profile ? profile.name : profileId}`);
  return r.needsApproval
    ? { ok: true, state: "waiting", job: r.job || null, line: "Asked — it starts once the admin approves it" }
    : { ok: true, state: "saving", job: r.job || null, line: "Saving — My downloads shows how far it has got" };
};

module.exports = {
  forProfile,
  restrict,
  refresh,
  save,
  build,
  collect,
  EMPTY,
  _internals: {
    readDate, dayIn, dayLabel, pickLocale, showWords, whyLine, isOut, addDays, daysBetween, dueForRefresh, jobFinder, warmFew,
    addMonths, lastOfMonth, weekStartOf, weekdayNames, monthNames, monthLine, whenWords, nextOf, validTz, canonTz, dayFmts, weekStarts,
    AHEAD_DAYS, RECENT_DAYS, MAX_TITLES,
  },
};
