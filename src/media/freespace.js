// "Free up space" (admin → Downloads): the titles that are SAFE to remove, as a list
// the admin chooses from. Nothing here deletes: routes/admin.js removes only what
// the admin confirmed, after checking each one is still on this list. Safe means all
// of:
//   * somebody FINISHED it, and so did every profile that started it;
//   * it is on nobody's My List (a show counts for its episodes);
//   * it has been in the library at least `days` days;
// plus the EXTRA copies of a title held more than once (media/copies.js). One being
// played right now is listed but marked inUse. gather() also carries the 45-day
// rule's groups (media/untouched.js). safeTitles() and spareCopies() are pure.
"use strict";
const path = require("path");
const { fmtGb, pad2: pad } = require("../lib/util");
const { finish } = require("../lib/slices");

const DAY = 86400e3;
const STARTED_SEC = 60;
const DEFAULT_DAYS = 60;

// "A", "A and B", "A, B and C", "A, B, C and 2 others"
const names = (list) => {
  const n = list.length;
  if (n <= 1) return list[0] || "";
  if (n <= 4) return `${list.slice(0, -1).join(", ")} and ${list[n - 1]}`;
  return `${list.slice(0, 3).join(", ")} and ${n - 3} others`;
};
const daysWord = (d) => (d === 1 ? "1 day" : `${d} days`);

// people: [{ id, name, progress: { itemId: { finished, position, updatedAt } }, list: Set<library id> }]
// → for one library id: { finishers: [names], midway: n, lastWatched }. A film's other
// versions (`copies`: ids) have rows of their own: where somebody was last is what counts.
const watchOf = (people, id, copies = null) => {
  const finishers = [];
  let midway = 0;
  let lastWatched = 0;
  for (const p of people) {
    let pr = p.progress && p.progress[id];
    for (const c of copies || []) {
      const other = p.progress && p.progress[c];
      if (other && (!pr || (other.updatedAt || 0) > (pr.updatedAt || 0))) pr = other;
    }
    if (!pr) continue;
    if (pr.finished) {
      finishers.push(p.name);
      lastWatched = Math.max(lastWatched, pr.updatedAt || 0);
    } else if ((pr.position || 0) > STARTED_SEC) midway++;
  }
  return { finishers, midway, lastWatched };
};
const onListOf = (people, id) => people.filter((p) => p.list && p.list.has(id)).map((p) => p.name);

// The titles safe to remove, biggest first. Each row:
//   { key: "m:<id>" | "s:<showId>", kind: "movie" | "show", name, title, year?,
//     cover, ids: [library ids it removes], episodes?: [{ id, season, episode, sizeBytes, inUse }],
//     sizeBytes (what would be freed: not counting one being played),
//     watchedBy: [names], ageDays, lastWatched, inUse, why }
// A show's row holds its safe episodes only; the show folder goes only if every episode in it does.
// `exclude`: library ids never offered here (Keep pins, the last title of someone
// who is away, uploads, and what media/untouched.js offers in its own groups).
const safeTitles = ({ movies = [], shows = [], people = [], now = Date.now(), days = DEFAULT_DAYS, exclude = new Set() } = {}) => {
  const minAge = Math.max(0, days) * DAY;
  const oldEnough = (addedAt) => addedAt > 0 && now - addedAt >= minAge;
  const ageDays = (addedAt) => Math.max(0, Math.floor((now - addedAt) / DAY));
  const rows = [];
  for (const m of movies) {
    if (!(m.sizeBytes > 0) || !oldEnough(m.addedAt) || exclude.has(m.id)) continue;
    const w = watchOf(people, m.id, m.copies);
    if (!w.finishers.length || w.midway) continue;
    if (onListOf(people, m.id).length) continue;
    const age = ageDays(m.addedAt);
    const inUse = !!m.streaming;
    rows.push({
      key: `m:${m.id}`, kind: "movie", name: m.title + (m.year ? ` (${m.year})` : ""), title: m.title, year: m.year || null,
      cover: m.cover || null, ids: [m.id], sizeBytes: inUse ? 0 : m.sizeBytes, fileBytes: m.sizeBytes,
      watchedBy: w.finishers.slice().sort((a, b) => a.localeCompare(b)), ageDays: age, lastWatched: w.lastWatched, inUse,
      why: `watched by ${names(w.finishers.slice().sort((a, b) => a.localeCompare(b)))}, nobody's My List, ${daysWord(age)} old`,
    });
  }
  for (const s of shows) {
    if (onListOf(people, s.id).length) continue;
    const eps = [];
    const who = new Set();
    let last = 0;
    for (const se of s.seasons || []) for (const e of se.episodes || []) {
      if (!(e.sizeBytes > 0) || !oldEnough(e.addedAt) || exclude.has(e.id)) continue;
      const w = watchOf(people, e.id);
      if (!w.finishers.length || w.midway) continue;
      if (onListOf(people, e.id).length) continue;
      w.finishers.forEach((n) => who.add(n));
      last = Math.max(last, w.lastWatched);
      eps.push({ id: e.id, season: e.season, episode: e.episode, title: e.title || null, sizeBytes: e.sizeBytes, inUse: !!e.streaming, ageDays: ageDays(e.addedAt) });
    }
    if (!eps.length) continue;
    eps.sort((a, b) => a.season - b.season || a.episode - b.episode);
    const free = eps.filter((e) => !e.inUse);
    const watchedBy = [...who].sort((a, b) => a.localeCompare(b));
    const minAgeDays = Math.min(...eps.map((e) => e.ageDays));
    const first = eps[0];
    const lastEp = eps[eps.length - 1];
    const span = eps.length === 1 ? `S${pad(first.season)}E${pad(first.episode)}` : `S${pad(first.season)}E${pad(first.episode)}–S${pad(lastEp.season)}E${pad(lastEp.episode)}`;
    rows.push({
      key: `s:${s.id}`, kind: "show", name: s.title, title: s.title, year: s.year || null, cover: s.cover || null,
      ids: free.map((e) => e.id), episodes: eps,
      sizeBytes: free.reduce((n, e) => n + e.sizeBytes, 0), fileBytes: eps.reduce((n, e) => n + e.sizeBytes, 0),
      watchedBy, ageDays: minAgeDays, lastWatched: last, inUse: free.length === 0,
      why: `${eps.length === 1 ? "1 episode" : `${eps.length} episodes`} (${span}) watched by ${names(watchedBy)}, nobody's My List, ${eps.length > 1 ? `${minAgeDays}+ days` : daysWord(minAgeDays)} old`,
    });
  }
  rows.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
  return rows;
};

// Are these two files the same film, or episode? Two files in one folder need not be: CD 1 and
// CD 2, the longer cut, the making-of, the next film of the series; nor two folders that were
// given one IMDb id. (A copy 4 % shorter is a European one, a little faster.)
const PART = /\b(?:cd|dvd|disc|disk|part|pt)[ ._-]*(\d{1,2})\b/i;
const YEAR = /\b((?:19|20)\d\d)\b/;
const sameCut = (a, b) => {
  const said = (re, c) => (re.exec(path.posix.basename(c.display || "")) || re.exec(c.display || "") || [])[1]; // (the file's name, else its folder's)
  const [year, other] = [said(YEAR, a), said(YEAR, b)];
  return said(PART, a) === said(PART, b) && (!year || !other || year === other)
    && (!a.duration || !b.duration || Math.abs(a.duration - b.duration) <= 0.05 * Math.max(a.duration, b.duration));
};

// The extra copies from media/copies.js view() groups: every copy but the first
// (copies.js sorts the one the app plays first, then the biggest). A title already
// offered whole above (skipIds: its library ids) is left out: removing it takes
// every copy anyway. `stay`: the files the admin keeps (untouched.js stayIds).
// `above`: what is offered for itself in the 45-day groups; where that is the copy that
// would stay, another one stays (a film's second file goes with it either way).
//   → [{ key: "c:<ref>", kind: "copy", id, ref, name, quality, sizeBytes, keeps, inUse, why }]
const height = (q) => parseInt(String(q || "").replace(/\D/g, ""), 10) || 0;
const spareCopies = (groups = [], skipIds = new Set(), stay = new Set(), above = new Set()) => {
  const rows = [];
  for (const g of groups) {
    const copies = g.copies || [];
    if (copies.length < 2) continue;
    if (copies.some((c) => c.libraryId && skipIds.has(c.libraryId))) continue;
    const keep = copies[0];
    const name = g.kind === "episode"
      ? `${g.title} S${pad(g.season)}E${pad(g.episode)}`
      : g.title + (g.year ? ` (${g.year})` : "");
    const keepWord = `the ${keep.quality ? keep.quality + " " : ""}copy (${fmtGb(keep.sizeBytes || 0)})`;
    for (const c of copies.slice(1)) {
      if (!c.ref || !(c.sizeBytes > 0)) continue;
      // the version somebody chose, or is in the middle of, is not a spare one
      if (c.chosen || c.midway > 0 || stay.has(c.libraryId)) continue;
      if (c.indexed && above.has(keep.libraryId) && !above.has(c.libraryId)) continue;
      if (!sameCut(keep, c)) continue;
      const inUse = !!c.streaming;
      rows.push({
        key: `c:${c.ref}`, kind: "copy", id: c.libraryId || null, ref: c.ref, name, cover: g.cover || null, quality: c.quality || null, fileName: c.fileName || null,
        sizeBytes: inUse ? 0 : c.sizeBytes, fileBytes: c.sizeBytes, inUse,
        keeps: keepWord,
        why: `an extra ${c.quality ? c.quality + " " : ""}copy — ${keepWord} stays${keep.indexed ? " and is the one the app plays" : ""}${height(c.quality) > height(keep.quality) ? " (this one is the sharper copy: to keep it instead, use More than one copy)" : ""}`,
      });
    }
  }
  rows.sort((a, b) => b.sizeBytes - a.sizeBytes || a.name.localeCompare(b.name));
  return rows;
};

const totalsOf = (rows) => ({
  count: rows.filter((r) => !r.inUse).length,
  bytes: rows.reduce((n, r) => n + (r.inUse ? 0 : r.sizeBytes), 0),
});

// The days asked for: a whole number 0–3650, else the default.
const cleanDays = (v) => {
  if (v == null || v === "") return DEFAULT_DAYS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 && n <= 3650 ? Math.floor(n) : DEFAULT_DAYS;
};

// The live answer: { days, safe, duplicates, idle, never, away, pinned, held,
// removed, untouched, totals: { safe, duplicates, idle, never, all } }, the last
// groups from media/untouched.js.
const gather = (o) => finish(gathering(o));
// ...the same a few at a time (lib/slices.js): in one piece a library of 10,000 files
// holds everybody's answers up for seconds.
const gathering = function* ({ days = DEFAULT_DAYS, now = Date.now() } = {}) {
  const scanner = require("./scanner");
  const profiles = require("../profiles");
  const inuse = require("../lib/inuse");
  const { cameAt, isDown, listed } = require("./untouched");
  const addedAt = (it) => cameAt(scanner, it);
  days = cleanDays(days);
  const people = [];
  for (const p of profiles.list()) {
    yield;
    let progress = {};
    let list = new Set();
    try { progress = profiles.getProgressView(p.id) || {}; } catch {}
    try { list = listed(profiles, p.id); } catch {}
    people.push({ id: p.id, name: p.name, progress, list });
  }
  yield;
  // (a film goes with all its versions: that is what comes back)
  const movies = scanner.index.movies.map((m) => ({
    id: m.id, title: m.title, year: m.year, cover: m.cover || null, addedAt: addedAt(m),
    sizeBytes: scanner.filmCopiesOf(m.id).reduce((n, c) => n + (c.sizeBytes || 0), m.sizeBytes || 0),
    streaming: inuse.streamingNow(m.id), copies: m.copies || null,
  }));
  const shows = scanner.index.shows.map((s) => ({
    id: s.id, title: s.title, year: s.year, cover: s.cover || null,
    seasons: (s.seasons || []).map((se) => ({
      episodes: (se.episodes || []).map((e) => ({
        id: e.id, season: e.season, episode: e.episode, title: e.title, addedAt: addedAt(e), sizeBytes: e.sizeBytes || 0,
        streaming: inuse.streamingNow(e.id),
      })),
    })),
  }));
  yield;
  let u = null;
  try { u = yield* require("./untouched").gathering(); } catch (e) {
    console.warn("[freespace] the 45-day rule failed:", e && e.message ? e.message : e);
  }
  const exclude = u ? new Set([...u.keepIds, ...u.suggestIds]) : new Set();
  yield;
  const safe = safeTitles({ movies, shows, people, now, days, exclude });
  let groups = [];
  try { groups = yield* require("./copies").viewing(); } catch (e) {
    console.warn("[freespace] copies view failed:", e && e.message ? e.message : e);
  }
  const skip = new Set(safe.flatMap((r) => r.ids));
  // (a copy on a drive that is away is no copy to be left with)
  const away = (c) => { const e = c.libraryId && scanner.resolve(c.libraryId); return !!e && isDown(e.path); };
  const long = (c) => ({ ...c, duration: ((c.libraryId && scanner.findById(c.libraryId)) || {}).duration || 0 });
  groups = groups.filter((g) => g.copies.length > 1 && !g.copies.some(away)).map((g) => ({ ...g, copies: g.copies.map(long) }));
  const duplicates = spareCopies(groups, skip, u ? u.stayIds : undefined, u ? u.suggestIds : undefined);
  const a = totalsOf(safe);
  const b = totalsOf(duplicates);
  // (each file once)
  const spare = new Set(duplicates.map((r) => r.id));
  const idle = u ? u.idle.filter((r) => !spare.has(r.id)) : [];
  const never = u ? u.never.filter((r) => !spare.has(r.id)) : [];
  const c = totalsOf(idle);
  const n = totalsOf(never);
  const untouched = u
    ? { ok: true, days: u.days, settings: u.settings, defaults: require("./untouched")._internals.DEFAULTS, limits: require("./untouched")._internals.LIMITS, exempt: u.exempt, since: u.since || null }
    : { ok: false };
  return {
    days, safe, duplicates, idle, never,
    away: u ? u.away : [], pinned: u ? u.pinned : [], held: u ? u.held : [], removed: u ? u.removed : [],
    untouched,
    totals: { safe: a, duplicates: b, idle: c, never: n, all: { count: a.count + b.count + c.count + n.count, bytes: a.bytes + b.bytes + c.bytes + n.bytes } },
  };
};

module.exports = { safeTitles, spareCopies, gather, gathering, cleanDays, names };
