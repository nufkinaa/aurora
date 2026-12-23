// "Nobody touched it for 45 days": the rule behind the admin's delete suggestions
// (admin → Downloads → Free up space). NOTHING HERE DELETES ANYTHING: the admin
// ticks and confirms, and routes/admin.js checks each one again. Per film and per
// episode:
//   touched    someone PLAYED it (the position really moved forward), it LANDED,
//              or a person ASKED for it
//   suggested  nobody touched it for `untouchedDays` (45) days
//   never      - being played, on its way, or being moved (lib/busyfiles.js);
//   offered      its drive not answering;
//              - pinned "Keep" by the admin; an admin upload (by default);
//              - on someone's My List, when that setting is on;
//              - an episode somebody comes to next in a show they are watching
//                (media/smartclean.js comingNext);
//              - THE LAST THING SOMEONE WATCHED (and the next episode on disk)
//                while that person has not been connected at all since then
//   back       when that person connects again, those titles count as touched
//              THAT DAY
// data/untouched.json holds the plays, the connections, the returns, the Keep pins,
// the uploads, what Aurora moved to another drive and "Removed recently"; the first load fills it from the watch history
// and the sessions. make(deps) takes everything outside as `deps`: the tests run on
// a fake clock.
"use strict";
const { pad2: pad, pathKey: norm } = require("../lib/util");
const { finish } = require("../lib/slices");

const DAY = 86400e3;
const RETURN_GAP_MS = 2 * 3600e3;   // connected this long after the last play = came back
const PLAY_MIN_S = 3;               // the position moved forward at least this much = it played
const BACKFILL_MIN_S = 60;          // the history already there: a minute in, or finished
const SAVE_EVERY_MS = 10 * 60e3;    // a connection is written at most this often per person
const SAVE_WITHIN_MS = 5 * 60e3;    // plays and connections wait for each other this long: one write for everybody
const REMOVED_MAX = 300;
const REMOVED_KEEP_MS = 180 * DAY;
const BOOST_KEEP_MS = 400 * DAY;
const LIVE_JOB = new Set(["pending", "approved", "downloading"]);

// ---------- settings (data/settings.json, lib/settings.js) ----------
const DEFAULTS = Object.freeze({
  untouchedDays: 45,           // nobody touched it this long → suggested
  untouchedUploads: false,     // true: the admin's own uploads can be suggested too
  untouchedKeepMyList: false,  // true: a title on someone's My List is never suggested
});
const LIMITS = Object.freeze({ untouchedDays: [1, 3650] });
const BOOLS = ["untouchedUploads", "untouchedKeepMyList"];

const wholeIn = (v, [lo, hi]) => {
  if (typeof v === "boolean" || v === null || v === "") return null;
  const n = typeof v === "number" ? v : /^\s*\d{1,4}\s*$/.test(String(v)) ? Number(v) : NaN;
  return Number.isInteger(n) && n >= lo && n <= hi ? n : null;
};
const readSettings = (data) => {
  const d = data && typeof data === "object" ? data : {};
  const out = {};
  for (const k of BOOLS) out[k] = typeof d[k] === "boolean" ? d[k] : DEFAULTS[k];
  out.untouchedDays = wholeIn(d.untouchedDays, LIMITS.untouchedDays) ?? DEFAULTS.untouchedDays;
  return out;
};
// Only the keys sent change; everything is checked first. → { value } | { error }
const parseSettings = (body, current) => {
  const next = { ...readSettings(current) };
  const b = body && typeof body === "object" ? body : {};
  for (const k of BOOLS) {
    if (b[k] === undefined) continue;
    if (typeof b[k] !== "boolean") return { error: `${k} must be true or false.` };
    next[k] = b[k];
  }
  if (b.untouchedDays !== undefined) {
    const n = wholeIn(b.untouchedDays, LIMITS.untouchedDays);
    if (n == null) return { error: `Days must be a whole number from ${LIMITS.untouchedDays[0]} to ${LIMITS.untouchedDays[1]}.` };
    next.untouchedDays = n;
  }
  return { value: next };
};

// ---------- pure helpers ----------
// A progress save that PLAYED: the position moved forward since the last save
// (`prev`). Opening and closing, or a backwards seek, do not count.
const realPlay = (prev, position) => {
  const pos = Number(position);
  if (!Number.isFinite(pos)) return false;
  const was = prev && typeof prev.position === "number" ? prev.position : 0;
  return pos - was >= PLAY_MIN_S;
};

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "Sep 18" (this year) / "Sep 18, 2025"
const dayText = (ms, now) => {
  if (!ms) return "";
  const d = new Date(ms);
  const same = new Date(now).getFullYear() === d.getFullYear();
  return `${MONTHS[d.getMonth()]} ${d.getDate()}${same ? "" : `, ${d.getFullYear()}`}`;
};
const daysSince = (t, now) => Math.max(0, Math.floor((now - t) / DAY));
const daysWord = (n) => (n === 1 ? "1 day" : `${n} days`);
// "torrent|…", "stream|…": what was played was no file of the library (its title's key says what it was)
const noFile = (id) => String(id).includes("|");
const ID = /^[0-9a-f]{12}$/i; // a profile's
const newer = (a, b) => (!a ? b || null : !b ? a : (b.at || 0) > (a.at || 0) ? b : a);

// The title key a download job is for ("tt1" / "tt1:2:5"); a season pack
// (episode empty) is "tt1:2:" — a prefix.
const jobKey = (j) => {
  if (!j || !j.imdbId) return null;
  if (j.type === "show" || j.season != null) {
    if (j.season == null || j.season === "") return `${j.imdbId}:`;
    if (j.episode == null || j.episode === "") return `${j.imdbId}:${Number(j.season)}:`;
    return `${j.imdbId}:${Number(j.season)}:${Number(j.episode)}`;
  }
  return String(j.imdbId);
};
// The downloads of one item: those that wrote its file (or the folder it is in), and
// those for its title. Looked up, not compared one by one: every file of the library
// is asked about. -> (item, its path by `norm`) => [{ j, dest }] in the queue's order
const jobsOf = (jobs, norm) => {
  const byDest = new Map();
  const byKey = new Map();
  const put = (map, k, row) => { if (map.has(k)) map.get(k).push(row); else map.set(k, [row]); };
  jobs.forEach((j, i) => {
    const row = { i, j, dest: j.destPath ? norm(j.destPath) : null };
    if (row.dest) put(byDest, row.dest.replace(/(.)[\\/]$/, "$1"), row);
    const k = jobKey(j);
    if (k) put(byKey, k, row);
  });
  return (item, at) => {
    const hits = new Set();
    const take = (rows) => { if (rows) for (const r of rows) hits.add(r); };
    if (byDest.size && item.path) {
      take(byDest.get(at));
      for (let i = at.length - 1; i > 0; i--) if (at[i] === "/" || at[i] === "\\") take(byDest.get(at.slice(0, i)));
    }
    if (item.key) {
      take(byKey.get(item.key));
      if (item.kind === "episode") for (let i = item.key.indexOf(":"); i >= 0; i = item.key.indexOf(":", i + 1)) take(byKey.get(item.key.slice(0, i + 1)));
    }
    return hits.size > 1 ? [...hits].sort((a, b) => a.i - b.i) : [...hits];
  };
};
// A person pressed Download / Get another version — not something queued by itself.
const askedByPerson = (j) => !j.smart && !j.auto;

// ---------- the rule, pure ----------
//   items    every film and episode on disk: { id, kind: "movie"|"episode",
//            name, title, path, sizeBytes, addedAt, key, cover, show, season,
//            episode, inUse, drive, down, busy, copies: a film's other versions (ids) }
//   plays    { id|key: { at, by } } the last real play, and who
//   boosts   { id|key: { at, by } } a person came back to it (their last title)
//   jobs     downloads: { status, smart, auto, destPath, imdbId, type, season,
//            episode, at (ms), doneAt (ms), by (a name) }
//   uploads  Map(normalized path, or "id:<library id>" → placed at): moved to another
//            drive a file has another path and the same id
//   people   [{ id, name, lastPlay: { itemId, key, at } | null, lastSeen,
//            returned: { watchAt, at } | null, list: Set<library id> }]
//   pins     { id: { at, name, kind } } a film, a show or an episode
//   soon     Set(id) the episodes somebody comes to next
// → { days, idle, never, away, pinned, held, exempt, keepIds, suggestIds, stayIds: the
//     files that stay also where the title has another copy }
const judge = ({ now, settings, items = [], plays = {}, boosts = {}, jobs = [], uploads = new Map(), people = [], pins = {}, soon = new Set(), norm = (p) => String(p || "") }) => {
  const s = readSettings(settings);
  const days = s.untouchedDays;
  const limit = days * DAY;
  const byId = new Map(items.map((it) => [it.id, it]));
  // (somebody who is no longer here is nobody's name: their id is not shown)
  const nameOf = (pid) => { const p = people.find((x) => x.id === pid); return p ? p.name : ID.test(String(pid)) ? null : pid || null; };
  const downloadsOf = jobsOf(jobs, norm);

  // the episodes of each show in order: "the next one on disk"
  const next = new Map();
  const prev = new Map();
  const byShow = new Map();
  for (const it of items) {
    if (it.kind !== "episode" || !it.show) continue;
    if (!byShow.has(it.show.id)) byShow.set(it.show.id, []);
    byShow.get(it.show.id).push(it);
  }
  for (const eps of byShow.values()) {
    eps.sort((a, b) => (a.season - b.season) || (a.episode - b.episode));
    for (let i = 0; i + 1 < eps.length; i++) { next.set(eps[i].id, eps[i + 1]); prev.set(eps[i + 1].id, eps[i]); }
  }

  // who is away, and what is kept for them
  const kept = new Map(); // id -> [{ person, awaySince, lastAt, next }]
  const awayPeople = [];
  let numbered = null; // every episode whose place in its show is known
  for (const p of people) {
    const lp = p.lastPlay;
    if (!lp || !lp.at) continue;
    const back = (p.returned && p.returned.watchAt === lp.at) || (p.lastSeen || 0) > lp.at + RETURN_GAP_MS;
    if (back) continue;
    const targets = items.filter((it) => it.id === lp.itemId || (lp.key && it.key === lp.key) || (it.copies && it.copies.includes(lp.itemId)));
    const awaySince = Math.max(p.lastSeen || 0, lp.at);
    awayPeople.push({ id: p.id, name: p.name, awaySince, lastAt: lp.at, items: targets.map((t) => t.id) });
    const add = (it, isNext) => {
      if (!kept.has(it.id)) kept.set(it.id, []);
      if (!kept.get(it.id).some((k) => k.person === p.name)) kept.get(it.id).push({ person: p.name, personId: p.id, awaySince, lastAt: lp.at, next: isNext });
    };
    for (const t of targets) {
      add(t, false);
      const n = t.kind === "episode" ? next.get(t.id) : null;
      if (n) add(n, true);
    }
    // their last episode was streamed, not on disk: the next one on disk is still theirs
    const ep = !targets.length && lp.key ? /^(.+):(\d+):(\d+)$/.exec(lp.key) : null;
    if (ep) {
      const [, imdb, s, e] = ep;
      numbered = numbered || items
        .map((it) => ({ it, m: it.kind === "episode" && it.key ? /^(.+):(\d+):(\d+)$/.exec(it.key) : null }))
        .filter(({ m }) => m);
      const after = numbered
        .filter(({ m }) => m[1] === imdb && (+m[2] > +s || (+m[2] === +s && +m[3] > +e)))
        .sort((a, b) => (+a.m[2] - +b.m[2]) || (+a.m[3] - +b.m[3]))[0];
      if (after) add(after.it, true);
    }
  }

  const pinOf = (it) => pins[it.id] || (it.show && pins[it.show.id]) || null;
  const touchOf = (it) => {
    let played = newer(plays[it.id], it.key ? plays[it.key] : null);
    let back = newer(boosts[it.id], it.key ? boosts[it.key] : null);
    for (const c of it.copies || []) { played = newer(played, plays[c]); back = newer(back, boosts[c]); }
    // the episode after a person's last one came back with it
    const before = it.kind === "episode" ? prev.get(it.id) : null;
    if (before) back = newer(back, newer(boosts[before.id], before.key ? boosts[before.key] : null));
    let landed = it.addedAt || 0;
    let asked = null;
    let writing = null;
    const at = norm(it.path);
    for (const { j, dest } of downloadsOf(it, at)) {
      if (j.status === "done" && j.doneAt && dest === at) landed = Math.max(landed, j.doneAt);
      if (askedByPerson(j) && j.at) asked = newer(asked, { at: j.at, by: j.by || null });
      if (LIVE_JOB.has(j.status)) writing = j;
    }
    // (files the admin put here, among a film's versions too: they go together)
    const own = [it.id, ...(it.copies || [])].filter((id) => uploads.has(`id:${id}`) || (id === it.id && uploads.has(at)));
    if (own.length) landed = Math.max(landed, uploads.get(at) || 0, ...own.map((id) => uploads.get(`id:${id}`) || 0));
    const all = [
      played && { kind: "played", at: played.at, by: nameOf(played.by) },
      landed && { kind: "arrived", at: landed },
      asked && { kind: "asked", at: asked.at, by: asked.by },
      back && { kind: "back", at: back.at, by: nameOf(back.by) },
    ].filter(Boolean);
    const last = all.reduce((a, b) => (!a || b.at > a.at ? b : a), null);
    return { played, landed, asked, back, last, writing, upload: own.length > 0, own };
  };

  const whyOf = (it, t) => {
    let later = t.last && t.played && t.last.at > t.played.at ? t.last : !t.played && t.last && t.last.kind !== "arrived" ? t.last : null;
    // coming back the same evening or the next day is not news
    if (later && later.kind === "back" && later.at - (t.played ? t.played.at : t.landed || 0) < 2 * DAY) later = null;
    const tail = later
      ? ` · ${later.kind === "asked" ? `asked for${later.by ? ` by ${later.by}` : ""}` : later.kind === "back" ? `${later.by || "someone"} came back` : "arrived again"} on ${dayText(later.at, now)}`
      : "";
    if (t.played) {
      const by = nameOf(t.played.by);
      return `Nobody watched for ${daysWord(daysSince(t.played.at, now))} · last played${by ? ` by ${by}` : ""} on ${dayText(t.played.at, now)}${tail}`;
    }
    return `Never played · arrived ${dayText(t.landed, now)}${tail}`;
  };

  const rowOf = (it, t, group) => ({
    key: `${group === "away" ? "a" : "x"}:${it.id}`, id: it.id, group, kind: it.kind, name: it.name, title: it.title || null,
    show: it.show || null, season: it.season ?? null, episode: it.episode ?? null, cover: it.cover || (it.show && it.show.cover) || null,
    sizeBytes: it.inUse ? 0 : it.sizeBytes || 0, fileBytes: it.sizeBytes || 0, drive: it.drive || null,
    askedBy: t.asked ? t.asked.by : null, askedAt: t.asked ? t.asked.at : null, upload: t.upload,
    lastPlayed: t.played ? { at: t.played.at, by: nameOf(t.played.by) } : null,
    landedAt: t.landed || null, lastTouch: t.last ? t.last.at : null, idleDays: t.last ? daysSince(t.last.at, now) : null,
    inUse: !!it.inUse, why: whyOf(it, t),
  });

  const idle = [];
  const never = [];
  const away = [];
  const held = [];
  const exempt = { uploads: 0, mylist: 0 };
  const keepIds = new Set();
  const stayIds = new Set();
  for (const it of items) {
    if (!(it.sizeBytes > 0)) continue;
    const t = touchOf(it);
    const pin = pinOf(it);
    for (const id of pin ? [it.id, ...(it.copies || [])] : s.untouchedUploads ? [] : t.own) stayIds.add(id);
    if (pin) { keepIds.add(it.id); continue; }
    const forAway = kept.get(it.id);
    if (forAway) {
      keepIds.add(it.id);
      // listed only where the rule would have offered it (a title watched
      // last night is simply not suggested, without a line about it)
      if (!t.last || now - t.last.at < limit) continue;
      const k = forAway[0];
      const r = rowOf(it, t, "away");
      const who = forAway.map((x) => x.person);
      r.people = who;
      r.awaySince = k.awaySince;
      r.reason = r.why;
      r.why = `Kept for ${who.join(" and ")} — away since ${dayText(k.awaySince, now)}${k.next ? " · the episode after their last one" : forAway.length > 1 ? "" : " · the last thing they watched"}`;
      away.push(r);
      continue;
    }
    if (soon.has(it.id)) { keepIds.add(it.id); continue; }
    if (t.upload && !s.untouchedUploads) { keepIds.add(it.id); exempt.uploads++; continue; }
    if (s.untouchedKeepMyList && people.some((p) => p.list && (p.list.has(it.id) || (it.show && p.list.has(it.show.id))))) { keepIds.add(it.id); exempt.mylist++; continue; }
    const hold = t.writing ? "a download for it is on its way" : it.busy ? String(it.busy) : it.down ? "its drive is not answering" : null;
    if (hold) keepIds.add(it.id); // (nor offered as "watched by everybody", however lately)
    if (!t.last || now - t.last.at < limit) continue;
    if (hold) { held.push({ id: it.id, name: it.name, why: hold }); continue; }
    (t.played ? idle : never).push(rowOf(it, t, t.played ? "idle" : "never"));
  }
  const order = (a, b) => (a.lastTouch || 0) - (b.lastTouch || 0) || b.fileBytes - a.fileBytes || a.name.localeCompare(b.name);
  idle.sort(order);
  never.sort(order);
  away.sort((a, b) => (a.awaySince || 0) - (b.awaySince || 0) || a.name.localeCompare(b.name));

  // the admin's Keep pins, whatever they are
  const pinned = [];
  for (const [id, pin] of Object.entries(pins)) {
    const it = byId.get(id);
    const eps = it ? [it] : items.filter((x) => x.show && x.show.id === id);
    const sizeBytes = eps.reduce((n, x) => n + (x.sizeBytes || 0), 0);
    const first = eps[0];
    pinned.push({
      key: `k:${id}`, id, kind: it ? it.kind : eps.length ? "show" : pin.kind || "title",
      name: it ? it.name : first && first.show ? first.show.title : pin.name || id,
      cover: it ? it.cover || null : first && first.show ? first.show.cover || null : null,
      sizeBytes, episodes: it ? null : eps.length, onDisk: eps.length > 0, at: pin.at || null,
      why: `Kept by you${pin.at ? ` on ${dayText(pin.at, now)}` : ""} — never suggested`,
    });
  }
  pinned.sort((a, b) => (b.at || 0) - (a.at || 0));

  const suggestIds = new Set([...idle, ...never].map((r) => r.id));
  return { days, settings: s, idle, never, away, pinned, held, exempt, awayPeople, keepIds, suggestIds, stayIds };
};

// The totals the page shows: what can be chosen (not being played).
const totalsOf = (rows) => ({
  count: rows.filter((r) => !r.inUse).length,
  bytes: rows.reduce((n, r) => n + (r.inUse ? 0 : r.sizeBytes || 0), 0),
});

// ---------- over injected dependencies ----------
const make = (deps) => {
  const d = deps;
  const data = () => {
    if (!d.store.data || typeof d.store.data !== "object" || Array.isArray(d.store.data)) d.store.data = {};
    const x = d.store.data;
    for (const k of ["plays", "boosts", "lastPlay", "lastSeen", "returns", "pins", "uploads", "moved"]) if (!x[k] || typeof x[k] !== "object" || Array.isArray(x[k])) x[k] = {};
    if (!Array.isArray(x.removed)) x.removed = [];
    return x;
  };
  const save = () => d.store.save();
  const saveSoon = () => d.store.save({ within: SAVE_WITHIN_MS });
  const log = (m) => d.log(`[cleanup] ${m}`);
  const settings = () => readSettings(d.settingsData());
  const personName = (pid) => { const p = d.people().find((x) => x.id === pid); return p ? p.name : pid; };

  // ----- the history already there, once -----
  const backfill = () => {
    const x = data();
    if (x.since) return false;
    const now = d.now();
    x.since = now;
    let plays = 0;
    for (const p of d.people()) {
      let last = null;
      const played = (row) => row && row.updatedAt > 0 && !row.marked && (row.finished || (row.position || 0) >= BACKFILL_MIN_S);
      const note = (id, row) => {
        if (noFile(id)) return;
        const cur = x.plays[id];
        if (!cur || cur.at < row.updatedAt) { x.plays[id] = { at: row.updatedAt, by: p.id }; plays++; }
      };
      const lastIs = (itemId, key, row) => { if (!last || row.updatedAt > last.at) last = { itemId, key, at: row.updatedAt }; };
      const view = d.progressView(p.id) || {};
      const streams = d.streamItems(p.id) || {};
      for (const [itemId, row] of Object.entries(view)) {
        if (!played(row)) continue;
        let key = null;
        try { key = d.titleKeyFor(itemId, streams[itemId]) || null; } catch {}
        note(itemId, row);
        if (key) note(key, row);
        lastIs(itemId, key, row);
      }
      for (const [key, row] of Object.entries(d.titles(p.id) || {})) {
        if (!played(row)) continue;
        note(key, row);
        lastIs(row.itemId || key, key, row);
      }
      if (last) x.lastPlay[p.id] = last;
      const seen = Math.max(d.accessLast(p.id) || 0, d.sessionsLast(p.id) || 0);
      if (seen) x.lastSeen[p.id] = Math.max(x.lastSeen[p.id] || 0, seen);
    }
    save();
    log(`first look: ${plays} plays read from the watch history already there`);
    settleReturns(now);
    return true;
  };

  // A person who came back (seen RETURN_GAP_MS after their last play): their
  // last title (and the next episode) count as touched that day.
  const recordReturn = (pid, at) => {
    const x = data();
    const lp = x.lastPlay[pid];
    if (!lp) return false;
    x.returns[pid] = { watchAt: lp.at, at };
    const b = { at, by: pid };
    if (lp.itemId) x.boosts[lp.itemId] = b;
    if (lp.key) x.boosts[lp.key] = b;
    save();
    log(`${personName(pid)} is back (last watched ${new Date(lp.at).toISOString().slice(0, 10)}): their last title counts from today`);
    return true;
  };
  const isBack = (pid) => {
    const x = data();
    const lp = x.lastPlay[pid];
    return !lp || (x.returns[pid] && x.returns[pid].watchAt === lp.at);
  };
  const settleReturns = (now = d.now()) => {
    const x = data();
    for (const p of d.people()) {
      const lp = x.lastPlay[p.id];
      if (!lp || isBack(p.id)) continue;
      const seen = Math.max(x.lastSeen[p.id] || 0, d.accessLast(p.id) || 0, d.sessionsLast(p.id) || 0);
      if (seen > lp.at + RETURN_GAP_MS && seen <= now) recordReturn(p.id, seen);
    }
  };

  // ----- live notes -----
  // Somebody is connected: a heartbeat, a hello, a signed-in request, a save.
  const seen = (pid, t = d.now()) => {
    if (!pid || typeof pid !== "string") return;
    backfill();
    const x = data();
    const was = x.lastSeen[pid] || 0;
    if (t > was) x.lastSeen[pid] = t;
    const lp = x.lastPlay[pid];
    if (lp && t - lp.at > RETURN_GAP_MS && !isBack(pid)) return void recordReturn(pid, t);
    if (t - was > SAVE_EVERY_MS) saveSoon();
  };
  // A progress save: did it play? (`prev` is the row before this save)
  const notePlay = (pid, itemId, prev, position, meta, t = d.now()) => {
    if (!pid || !itemId) return false;
    backfill();
    if (!realPlay(prev, position)) { seen(pid, t); return false; }
    const x = data();
    let key = null;
    try { key = d.titleKeyFor(itemId, meta) || null; } catch {}
    if (!noFile(itemId)) x.plays[itemId] = { at: t, by: pid };
    if (key) x.plays[key] = { at: t, by: pid };
    x.lastPlay[pid] = { itemId, key, at: t };
    x.lastSeen[pid] = Math.max(x.lastSeen[pid] || 0, t);
    saveSoon();
    return true;
  };
  const noteUpload = (absPath, t = d.now()) => {
    if (!absPath) return;
    const x = data();
    x.uploads[d.norm(absPath)] = t;
    const id = d.idOf(absPath);
    if (id) x.uploads[`id:${id}`] = t;
    save();
  };
  // When this copy of a file was made. One that Aurora itself moved to another drive did not
  // come that day: it keeps the day it had before.
  const madeAt = (id, abs) => {
    const born = d.bornAt(abs);
    const m = data().moved[id];
    return m && born <= m.at + DAY ? m.born : born;
  };
  // The drive mover (lib/drives/mover.js), while the files are still where they were
  const moved = (paths) => {
    const x = data();
    let n = 0;
    for (const p of paths) {
      const id = d.idOf(p);
      const born = id && madeAt(id, p);
      if (born) { x.moved[id] = { born, at: d.now() }; n++; }
    }
    if (n) save();
  };
  const noteRemoved = (rows) => {
    const x = data();
    const now = d.now();
    for (const r of rows) {
      x.removed.unshift({ at: now, name: r.name, kind: r.kind || null, sizeBytes: r.sizeBytes || 0, why: r.why || null, group: r.group || null, drive: r.drive || null });
      log(`removed ${r.name} (${Math.round((r.sizeBytes || 0) / 1e6)} MB) — ${r.why || "chosen by the admin"}`);
    }
    x.removed = x.removed.filter((r) => now - r.at < REMOVED_KEEP_MS).slice(0, REMOVED_MAX);
    save();
  };

  // ----- pins -----
  const pin = (id, on, about = {}) => {
    const x = data();
    if (!id || typeof id !== "string" || id.length > 200) return { error: "Which title?" };
    if (on) {
      if (!about.name) return { error: "That title is not in the library." };
      x.pins[id] = { at: d.now(), name: String(about.name).slice(0, 200), kind: about.kind || null };
      log(`the admin pinned "${about.name}" to keep`);
    } else {
      if (!x.pins[id]) return { error: "That title is not pinned." };
      log(`the admin took the keep pin off "${x.pins[id].name}"`);
      delete x.pins[id];
    }
    save();
    return { ok: true };
  };

  // The listing can give a title another id: a film's folder gets a version that comes first in
  // it, a show in two folders goes by the one with more episodes. Its pin goes along.
  const followPins = () => {
    const { pins } = data();
    let n = 0;
    for (const id of Object.keys(pins)) {
      const now = d.idNow(id);
      if (!now || now === id) continue;
      pins[now] = pins[now] || pins[id];
      delete pins[id];
      n++;
    }
    if (n) save();
  };

  const setSettings = (body) => {
    const r = parseSettings(body, d.settingsData());
    if (r.error) return r;
    const before = settings();
    Object.assign(d.settingsData(), r.value);
    d.saveSettings();
    const changed = Object.keys(r.value).filter((k) => r.value[k] !== before[k]);
    if (changed.length) log(`settings changed: ${changed.map((k) => `${k}=${r.value[k]}`).join(", ")}`);
    return { ok: true, settings: r.value };
  };

  // ----- the answer -----
  const gather = (now) => finish(gathering(now));
  const gathering = function* (now = d.now()) {
    backfill();
    yield;
    settleReturns(now);
    const x = data();
    // forget what is long past
    for (const [k, b] of Object.entries(x.boosts)) if (now - b.at > BOOST_KEEP_MS) delete x.boosts[k];
    for (const k of Object.keys(x.plays)) if (noFile(k)) delete x.plays[k];
    for (const u of d.uploadsDone()) {
      const id = u.path && d.idOf(u.path);
      if (u.path && (!x.uploads[d.norm(u.path)] || (id && !x.uploads[`id:${id}`]))) noteUpload(u.path, u.at || now);
    }
    yield;
    const people = d.people().map((p) => ({
      id: p.id, name: p.name, lastPlay: x.lastPlay[p.id] || null, returned: x.returns[p.id] || null,
      lastSeen: Math.max(x.lastSeen[p.id] || 0, d.accessLast(p.id) || 0, d.sessionsLast(p.id) || 0),
      list: settings().untouchedKeepMyList ? d.watchlist(p.id) : new Set(),
    }));
    yield;
    const items = d.items();
    yield;
    const soon = yield* d.soon(now);
    yield;
    const out = judge({
      now, settings: d.settingsData(), items, plays: x.plays, boosts: x.boosts, jobs: d.jobs(),
      uploads: new Map(Object.entries(x.uploads)), people, pins: x.pins, soon, norm: d.norm,
    });
    return { ...out, removed: x.removed.slice(0, 100), since: x.since };
  };

  return { gather, gathering, seen, notePlay, noteUpload, moved, madeAt, noteRemoved, pin, followPins, setSettings, settings, backfill, settleReturns, _data: data };
};

// ---------- the server's own wiring ----------
// (asked for once, not per watched title or per file: lib/lazy.js. A library of 10,000
// files stood the server still for half a minute in require() alone)
const lazy = require("../lib/lazy");
const identity = lazy(require, "./identity");
const drives = lazy(require, "../lib/drives");
const libroots = lazy(require, "../lib/libroots");
const scannerLib = lazy(require, "./scanner");
// The drive of this file cannot be read right now.
const isDown = (abs) => {
  try { if (drives().isDown(abs)) return true; } catch {}
  try { return libroots().under(abs); } catch { return false; }
};
// When a film or an episode came into the library, a film with the last of its versions.
// A file's date alone does not say: one copied in by hand keeps the date it had, years
// back. Then the day this copy was made counts.
const cameAt = (scanner, { id, addedAt }) => {
  let at = 0;
  for (const f of [{ id, addedAt }, ...scanner.filmCopiesOf(id)]) {
    const e = scanner.resolve(f.id);
    at = Math.max(at, f.addedAt || 0, e ? instance().madeAt(f.id, e.path) : 0);
  }
  return at;
};
// What is on somebody's My List: a film is, whichever of its versions they put there (who
// chose another one to play has that one's id on its page).
const listed = (profiles, pid) => new Set((profiles.watchlistItems(pid) || []).map((c) => c && (c.copyOf || c.id)).filter(Boolean));
const realDeps = () => {
  const path = require("path");
  const config = require("../config");
  const { JsonStore } = require("../lib/jsonstore");
  const settingsStore = require("../lib/settings");
  const profiles = require("../profiles");
  const driveName = (abs) => {
    try {
      const o = drives().onPath(abs);
      if (o && o.drive) {
        const dr = o.drive;
        return dr.label || (dr.mount === "/" ? "System disk" : path.basename(String(dr.mount).replace(/[\\/]+$/, "")) || dr.mount);
      }
    } catch {}
    const root = path.parse(path.resolve(abs)).root;
    return process.platform === "win32" ? root.replace(/[\\/]+$/, "") : root === "/" ? "System disk" : root;
  };
  return {
    store: new JsonStore(path.join(config.DATA_DIR, "untouched.json"), () => ({})),
    settingsData: () => settingsStore.data,
    saveSettings: () => settingsStore.save(),
    now: () => Date.now(),
    log: (m) => console.log(m),
    norm,
    people: () => profiles.list().map((p) => ({ id: p.id, name: p.name })),
    progressView: (pid) => { try { return profiles.getProgressView(pid); } catch { return {}; } },
    titles: (pid) => { try { return (profiles.stateOf(pid) || {}).titles || {}; } catch { return {}; } },
    streamItems: (pid) => { try { return profiles.getStreamItems(pid) || {}; } catch { return {}; } },
    titleKeyFor: (itemId, meta) => identity().titleKeyFor(itemId, meta),
    accessLast: (pid) => { try { return profiles.lastSeenBefore(pid) || 0; } catch { return 0; } },
    sessionsLast: (pid) => {
      try { return (require("../lib/sessions").listFor(pid) || []).reduce((m, s) => Math.max(m, s.lastSeenAt || 0), 0); } catch { return 0; }
    },
    watchlist: (pid) => { try { return listed(profiles, pid); } catch { return new Set(); } },
    jobs: () => {
      let list = [];
      try { list = require("./downloads").rawJobs(); } catch {}
      const ms = (v) => (typeof v === "number" ? v : Date.parse(v) || 0);
      const who = (j) => {
        if (j.profileName) return j.profileName;
        const p = j.profile ? profiles.list().find((x) => x.id === j.profile) : null;
        return p ? p.name : ID.test(String(j.profile || "")) ? null : j.profile || null;
      };
      return list.map((j) => ({
        status: j.status, smart: !!j.smart, auto: j.auto || null, destPath: j.destPath || null, imdbId: j.imdbId || null,
        type: j.type, season: j.season ?? null, episode: j.episode ?? null, at: ms(j.at), doneAt: ms(j.doneAt), by: who(j),
      }));
    },
    soon: (now) => require("./smartclean").coming(now),
    // the id a title has today that once had this one, or null
    idNow: (id) => {
      const scanner = require("./scanner");
      const it = scanner.findById(id);
      if (it) return it.copyOf || id;
      const there = (e) => { const f = scanner.resolve(e.id); return !!f && scanner.showIdAt(f.path) === id; };
      const show = scanner.index.shows.find((s) => s.seasons.some((se) => se.episodes.some(there)));
      return show ? show.id : null;
    },
    // (from where it was put, also when it is somewhere else by now)
    idOf: (abs) => scannerLib().idForPath(abs) || scannerLib().ownIdOf(abs),
    uploadsDone: () => {
      try {
        const up = require("./uploads");
        return up._internals.jobs().filter((j) => j.status === "done" && j.dest).map((j) => {
          const roots = (j.type === "show" ? config.LIBRARIES.shows : config.LIBRARIES.movies) || [];
          const root = roots[j.rootIdx];
          return root ? { path: path.join(root, j.dest), at: j.finishedAt || 0 } : null;
        }).filter(Boolean);
      } catch { return []; }
    },
    bornAt: (abs) => (scannerLib().walkedStat(abs) || {}).born || 0,
    items: () => {
      const scanner = require("./scanner");
      const inuse = require("../lib/inuse");
      const busy = require("../lib/busyfiles");
      let keys = new Map();
      try { keys = require("./identity").ensureStamped(); } catch {}
      const out = [];
      const add = (base, id) => {
        const entry = scanner.resolve(id);
        if (!entry || entry.kind !== "video" || !entry.path) return;
        out.push({
          ...base, addedAt: cameAt(scanner, { id, addedAt: base.addedAt }), id, path: entry.path, key: keys.get(id) || null,
          inUse: inuse.streamingNow(id), drive: driveName(entry.path), down: isDown(entry.path), busy: busy.busyWhy(entry.path),
        });
      };
      for (const m of scanner.index.movies) {
        add({ kind: "movie", name: m.title + (m.year ? ` (${m.year})` : ""), title: m.title, sizeBytes: m.sizeBytes || 0, addedAt: m.addedAt || 0, cover: m.cover || null, show: null, copies: m.copies || null }, m.id);
      }
      for (const s of scanner.index.shows) {
        const show = { id: s.id, title: s.title, cover: s.cover || null };
        for (const se of s.seasons || []) for (const e of se.episodes || []) {
          add({ kind: "episode", name: `${s.title} S${pad(e.season)}E${pad(e.episode)}`, title: e.title || null, sizeBytes: e.sizeBytes || 0, addedAt: e.addedAt || 0, cover: s.cover || null, show, season: e.season, episode: e.episode }, e.id);
        }
      }
      return out;
    },
  };
};

let live = null;
let liveDeps = null;
const instance = () => {
  if (live) return live;
  live = make((liveDeps = realDeps()));
  live.followPins();
  require("./scanner").events.on("scanned", ({ changed }) => { if (changed) live.followPins(); });
  return live;
};

// The hooks never throw into their callers (a progress save, a heartbeat).
const safe = (fn) => (...a) => { try { return fn(...a); } catch (e) { console.warn("[cleanup] note failed:", (e && e.message) || e); return undefined; } };

module.exports = {
  gather: () => instance().gather(),
  gathering: () => instance().gathering(), // a few at a time
  seen: safe((pid, t) => instance().seen(pid, t)),
  notePlay: safe((pid, itemId, prev, position, meta) => instance().notePlay(pid, itemId, prev, position, meta)),
  noteUpload: safe((p) => instance().noteUpload(p)),
  moved: safe((paths) => instance().moved(paths)),
  noteRemoved: safe((rows) => instance().noteRemoved(rows)),
  pin: (id, on, about) => instance().pin(id, on, about),
  setSettings: (body) => instance().setSettings(body),
  settings: () => instance().settings(),
  cameAt,
  isDown,
  listed,
  // "Always keep it": is this film, show or episode (library id) pinned by the admin?
  isPinned: (id) => !!(id && instance()._data().pins[id]),
  totalsOf,
  make,
  _internals: {
    use: (over) => { instance(); Object.assign(liveDeps, over); return liveDeps; },
    data: () => instance()._data(),
    DEFAULTS, LIMITS, readSettings, parseSettings, judge, realPlay, dayText, jobKey, jobsOf, RETURN_GAP_MS, PLAY_MIN_S, DAY,
  },
};
