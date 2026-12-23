// Telemetry: watch sessions + server time-series for the admin dashboard.
//
// One session = one continuous viewing of one title by one client: the ground truth
// for "who watched what, when, for how long". The player reports position/duration
// with its activity pings, so it also knows how far the viewer got.
//
// The sampler records a point every SAMPLE_MS (connected clients, watching count,
// memory) into a 24h in-memory ring: what the healer reads trends from.
const path = require("path");
const crypto = require("crypto");
const config = require("./config");
const { JsonStore } = require("./lib/jsonstore");
const watchtime = require("./lib/watchtime");
const { dayKey } = require("./lib/util");
const { wallOf } = require("./lib/wallclock");

const sessions = new JsonStore(path.join(config.DATA_DIR, "watch-sessions.json"), []);

const MAX_SESSIONS = 8000;
// A live session is written when it starts, when it ends, on a seek, and otherwise
// at most this often (writing the whole viewing history at every 5 s report is ~730
// rewrites per viewer-hour). Memory always holds the latest; a hard kill loses at
// most this much of a live session's end time and position.
const LIVE_WRITE_MS = 60 * 1000;
const SEEK_SEC = 30; // a position this far off where playback would be is a seek
const SAMPLE_MS = 30 * 1000;
const RING_HOURS = 24;
const RING_MAX = Math.ceil((RING_HOURS * 3600 * 1000) / SAMPLE_MS);

// A server restart leaves live sessions dangling: close them at the last moment they
// actually played (lastPlayAt; older records: their last update). The stored watch
// time is the credited play, so nothing is added here.
let closedAtBoot = 0;
for (const s of sessions.data) {
  if (s.live) {
    s.live = false;
    s.endedAt = s.lastPlayAt || s.updatedAt || s.startedAt;
    s.endReason = "restart";
    closedAtBoot++;
  }
}
// Written only when something was closed, or when the file is not there yet (a fresh
// data folder): not the whole viewing history at every boot.
// (A store kept in SQLite has no file: lib/sqlitestore.js.)
if (closedAtBoot || (sessions.backend !== "sqlite" && !require("fs").existsSync(sessions.filePath))) sessions.save();

// ---------- real watch time (lib/watchtime.js has the rules) ----------
// Every time here is the SERVER's clock. Replaceable: the tests drive it by hand.
const clock = { now: () => Date.now() };
const iso = (ms) => new Date(ms).toISOString();
// A live session that hears nothing for this long is closed at its last report (nine reports missed).
const STALE_MS = 45 * 1000;
// …and one that is not playing, for this long: a browser wakes a silent tab that is out of sight once a minute.
const STALE_STILL_MS = 2 * 60 * 1000;
// A session that has stood paused this long is over: it is closed at the last
// moment it played; playing again starts a new one (a new sitting).
const PAUSE_CLOSE_MS = 30 * 60 * 1000;
// A person+title's bank (watchtime.js) not touched for this long is dropped.
const BANK_KEEP_MS = 10 * 60 * 1000;
const SWEEP_MS = 15 * 1000;

// clientId -> live session object (also present in sessions.data)
const liveByClient = new Map();
// session id -> its accounting { lastAt, lastPos, credited, duration } (memory only)
const acct = new Map();
// "<person>|<title>" -> bank { at, sec }: shared by every device of that
// person playing that title, so two screens of one episode count it once
const banks = new Map();
// clientId -> { content, st }: a session closed for standing paused; its
// reports are not a new play until the media moves again
const pausedOut = new Map();

const personOf = (x) => x.profileId || x.profile || `client:${x.clientId || x.id}`;
const bankFor = (x, content, nowMs) => {
  const key = `${personOf(x)}|${content}`;
  let b = banks.get(key);
  if (!b) { b = watchtime.newBank(nowMs); banks.set(key, b); }
  return b;
};

// ---------- whose a sitting is ----------
// The one rule, for everything that adds up what a person ({ id, name }) watched: by the profile's
// id, whatever it is called now. Rows from before 4 November 2026 kept only the name, and go by it.
const whoseOf = (s) => (s.profileId ? `id ${s.profileId}` : s.profile ? `name ${s.profile}` : null);
const keysOf = ({ id, name }) => [id && `id ${id}`, name && `name ${name}`].filter(Boolean);
const sittingsOf = (person) => {
  const keys = keysOf(person);
  return sessions.data.filter((s) => keys.includes(whoseOf(s)));
};
// A profile that was called `was` has another name from now on (profiles.js update): its rows that
// kept only the name get its id, while it is still known whose they are.
const renamed = (id, was) => {
  const old = sessions.data.filter((s) => !s.profileId && s.profile === was);
  for (const s of old) s.profileId = id;
  if (!old.length) return;
  board = null; // (secondsOf: the hours it holds are filed under the old name)
  sessions.save();
};

// ---------- session lifecycle ----------

// `opts.at` (ms): when it ended, if not now (the sweeper closes a session at its last report).
const closeSession = (clientId, opts = {}) => {
  const s = liveByClient.get(clientId);
  if (!s) return;
  liveByClient.delete(clientId);
  const st = acct.get(s.id);
  acct.delete(s.id);
  s.live = false;
  const endMs = Math.min(clock.now(), opts.at || clock.now());
  // It ended when it last PLAYED; a session that never played ends at its last report.
  s.endedAt = s.lastPlayAt || iso(Math.max(Date.parse(s.startedAt), Math.min(endMs, Date.parse(s.updatedAt) || endMs)));
  if (opts.reason) s.endReason = opts.reason;
  if (st) s.watchedSec = Math.round(st.credited);
  if (opts.reason === "paused" && st) pausedOut.set(clientId, { content: s.content, st: { lastAt: st.lastAt, lastPos: st.lastPos } });
  else pausedOut.delete(clientId);
  // Did it end in trouble? A viewer who vanished mid-film with a stall that never
  // ended (or an error) just before is an abnormal end, which the healer's sessions
  // check counts (lib/playmarks.js has the marks).
  try {
    const unfinished = !(s.duration > 0 && s.position != null && s.position / s.duration > 0.93);
    if (unfinished && require("./lib/playmarks").troubledJustNow(s.ip)) s.abnormal = true;
  } catch {}
  // Discard accidental blips: opened and closed within a few seconds, and
  // never really played
  const spanSec = (Date.parse(s.updatedAt) - Date.parse(s.startedAt)) / 1000;
  if (spanSec < 5 && (s.watchedSec || 0) < 5) {
    const i = sessions.data.indexOf(s);
    if (i !== -1) sessions.data.splice(i, 1);
  }
  sessions.save({ keys: [s] });
};

// A jump of the position away from where steady playback (or a pause) would
// have it. Pure.
const isSeek = (prevPos, prevAtMs, pos, nowMs) => {
  if (typeof prevPos !== "number" || typeof pos !== "number") return false;
  const elapsed = Math.max(0, (nowMs - prevAtMs) / 1000);
  const moved = pos - prevPos;
  return moved < -SEEK_SEC || moved > elapsed + SEEK_SEC;
};

// The report a player sends, tidied. `played` / `state` / `rate` come from newer clients only.
const tidyReport = (r = {}) => {
  const n = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const out = { position: n(r.position), duration: n(r.duration) };
  if (n(r.played) != null) out.played = Math.max(0, Math.min(watchtime.BEAT_MAX_SEC * 4, r.played));
  if (["playing", "paused", "buffering", "ended"].includes(r.state)) out.state = r.state;
  if (n(r.rate) != null && r.rate > 0 && r.rate <= 4) out.rate = r.rate;
  return out;
};

// Called on every "Watching" activity report. Starts a session on first sight, rolls
// to a new one when the content changes, credits real play otherwise
// (lib/watchtime.js). Returns { session, started, credit, state }. `report` is {
// position, duration, played?, state?, rate? } (an older caller passes position,
// duration).
const onWatch = (client, content, report, durationArg) => {
  const r = tidyReport(typeof report === "object" && report !== null ? report : { position: report, duration: durationArg });
  const nowMs = clock.now();
  let s = liveByClient.get(client.id);
  let started = false;
  // the same socket, now in another profile: that viewing is over
  if (s && (s.content !== content || (client.profile && s.profile && s.profile !== client.profile))) {
    closeSession(client.id, { reason: s.content !== content ? "next" : "profile" });
    s = null;
  }
  if (!s) {
    // paused out earlier: a report that still stands paused is not a new play
    const out = pausedOut.get(client.id);
    if (out && out.content === content) {
      const { claim } = watchtime.claimOf(out.st, r, nowMs);
      out.st.lastAt = nowMs;
      if (r.position != null) out.st.lastPos = r.position;
      if (!(claim > 0)) return { session: null, started: false, credit: 0, state: r.state || "paused" };
    }
    pausedOut.delete(client.id);
    started = true;
    s = {
      id: crypto.randomBytes(6).toString("hex"),
      clientId: client.id,
      profile: client.profile,
      profileId: client.profileId || null,
      ip: client.ip,
      device: client.device,
      content,
      startedAt: iso(nowMs),
      updatedAt: iso(nowMs),
      lastPlayAt: null,
      endedAt: null,
      watchedSec: 0,
      position: r.position != null ? Math.round(r.position) : null,
      duration: r.duration != null ? Math.round(r.duration) : null,
      state: r.state || null,
      acct: 2, // watch time = credited play (lib/watchtime.js), not wall time
      live: true,
    };
    if (r.rate && r.rate !== 1) s.rate = r.rate;
    const st = { lastAt: nowMs, lastPos: null, credited: 0, duration: r.duration };
    acct.set(s.id, st);
    // The first report of a viewing credits what a newer client says it played since its
    // last report, out of the person+title's bank: empty for a first play, holding the
    // real wall time when the same title goes on after a moment (a player remade, a
    // socket back). An older client's first report has nothing to compare and credits
    // nothing.
    let credit0 = 0;
    if (r.played > 0) {
      credit0 = watchtime.credit(st, bankFor(s, content, nowMs), r, nowMs).credit;
      s.watchedSec = Math.round(st.credited);
      if (credit0 > 0) s.lastPlayAt = iso(nowMs);
    } else bankFor(s, content, nowMs); // the bank starts accruing now
    st.lastPos = r.position;
    liveByClient.set(client.id, s);
    sessions.data.unshift(s);
    if (sessions.data.length > MAX_SESSIONS) sessions.data.length = MAX_SESSIONS;
    sessions.save({ keys: [s] });
    return { session: s, started, credit: credit0, state: s.state };
  }
  let st = acct.get(s.id);
  if (!st) { st = { lastAt: Date.parse(s.updatedAt), lastPos: s.position, credited: s.watchedSec || 0, duration: s.duration }; acct.set(s.id, st); }
  const prevAt = st.lastAt;
  const prevPos = st.lastPos;
  const res = watchtime.credit(st, bankFor(s, content, nowMs), r, nowMs);
  s.updatedAt = iso(nowMs);
  s.watchedSec = Math.round(st.credited);
  if (res.credit > 0) s.lastPlayAt = iso(nowMs);
  if (res.state) s.state = res.state;
  if (!s.profile && client.profile) s.profile = client.profile;
  if (!s.profileId && client.profileId) s.profileId = client.profileId;
  if (r.position != null) s.position = Math.round(r.position);
  if (r.duration != null) s.duration = Math.round(r.duration);
  if (r.rate) { if (r.rate !== 1) s.rate = r.rate; else delete s.rate; }
  sessions.save({ keys: [s], within: isSeek(prevPos, prevAt, r.position, nowMs) ? 0 : LIVE_WRITE_MS });
  return { session: s, started, credit: res.credit, state: s.state };
};

// Called when a client's activity moves away from Watching, or it disconnects.
const onStopWatching = (clientId, reason) => closeSession(clientId, reason ? { reason } : {});

// The live session of a client (the admin's "watching now" reads its state).
const liveSessionOf = (clientId) => liveByClient.get(clientId) || null;

// Sessions that stopped hearing from their player, or stood paused too long, are
// closed: a device switched off at the wall never says goodbye. Returns how many
// were closed.
const sweep = (nowMs = clock.now()) => {
  let n = 0;
  for (const [clientId, s] of [...liveByClient]) {
    const last = Date.parse(s.updatedAt) || 0;
    if (nowMs - last > (s.state === "playing" ? STALE_MS : STALE_STILL_MS)) { closeSession(clientId, { at: last, reason: "silent" }); n++; continue; }
    const played = Date.parse(s.lastPlayAt || s.startedAt) || 0;
    if (s.state !== "playing" && nowMs - played > PAUSE_CLOSE_MS) { closeSession(clientId, { reason: "paused" }); n++; }
  }
  for (const [k, b] of banks) if (nowMs - b.at > BANK_KEEP_MS) banks.delete(k);
  for (const [k, o] of pausedOut) if (nowMs - (o.st.lastAt || 0) > 6 * 3600 * 1000) pausedOut.delete(k);
  return n;
};
let sweepTimer = null;
const startSweep = () => {
  if (sweepTimer) return;
  sweepTimer = setInterval(() => { try { sweep(); } catch {} }, SWEEP_MS);
  sweepTimer.unref?.();
};

// ---------- a saved copy watched with no server (the phone's offline queue) ----------
// The phone measures what it played (its watchClock) and sends it when the server
// answers again: one closed session per sitting. Bounded like a live one: by the
// wall span the phone measured (its own clock, so only the DIFFERENCE is used), by
// the media's length (x2 + 5 min) and by 6 h; dated by the phone's clock, held
// between 30 days ago and now. Sent twice, it is recorded once: `reportId`. (A sitting whose
// answer got lost is sent again with what has played since: the record grows.)
const OFFLINE_MAX_SEC = 6 * 3600;
const REPORT_ID_RE = /^[A-Za-z0-9_-]{6,40}$/;
const addOfflinePlay = (x = {}) => {
  const n = (v) => (typeof v === "number" && isFinite(v) ? v : null);
  const reportId = typeof x.reportId === "string" ? x.reportId : null;
  const content = typeof x.content === "string" ? x.content.slice(0, 120).trim() : "";
  const played = n(x.played);
  if (!reportId || !REPORT_ID_RE.test(reportId) || !content || played == null || played < 0) return { error: "bad report" };
  const nowMs = clock.now();
  const oldest = nowMs - 30 * 86400 * 1000;
  // (the span first, then the date: a phone's clock that is ahead must not shorten the sitting)
  const ended = n(x.lastAt) || n(x.firstAt) || nowMs;
  const span = Math.max(0, ended - (n(x.firstAt) || ended));
  const lastAt = Math.min(nowMs, Math.max(oldest, ended));
  const firstAt = Math.max(oldest, lastAt - span);
  const dur = n(x.duration) > 0 ? n(x.duration) : null;
  let sec = Math.min(played, span / 1000 + watchtime.BANK_MAX_SEC, OFFLINE_MAX_SEC);
  if (dur) sec = Math.min(sec, dur * watchtime.SESSION_DUR_FACTOR + watchtime.SESSION_DUR_EXTRA_SEC);
  sec = Math.max(0, Math.round(sec));
  const end = { updatedAt: iso(lastAt), lastPlayAt: iso(lastAt), endedAt: iso(lastAt), watchedSec: sec, position: n(x.position) != null ? Math.round(x.position) : null };
  const known = sessions.data.find((s) => s.reportId === reportId);
  if (known) {
    if (sec > known.watchedSec) { Object.assign(known, end); sessions.save(); }
    return { ok: true, duplicate: true };
  }
  if (sec < 5) return { ok: true, ignored: true };
  const s = {
    id: crypto.randomBytes(6).toString("hex"),
    clientId: null,
    profile: x.profile || null,
    profileId: x.profileId || null,
    ip: x.ip || null,
    device: x.device || { device: "Mobile", browser: "Aurora phone", os: "Android phone" },
    content,
    startedAt: iso(firstAt),
    ...end,
    duration: dur != null ? Math.round(dur) : null,
    acct: 2,
    offline: true,
    reportId,
    live: false,
  };
  // newest first, by start
  let i = 0;
  while (i < sessions.data.length && sessions.data[i].startedAt > s.startedAt) i++;
  sessions.data.splice(i, 0, s);
  if (sessions.data.length > MAX_SESSIONS) sessions.data.length = MAX_SESSIONS;
  sessions.save({ keys: [s] });
  return { ok: true, session: s };
};

// ---------- time-series sampler ----------

const ring = []; // [{t, clients, watching, memMB}]
let sampleTimer = null;

const start = (getGauges) => {
  startSweep(); // (sessions whose player went quiet are closed by the server)
  if (sampleTimer) return;
  const sample = () => {
    let g = {};
    try {
      g = getGauges() || {};
    } catch {}
    ring.push({
      t: Date.now(),
      clients: g.clients || 0,
      watching: g.watching || 0,
      memMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
    });
    if (ring.length > RING_MAX) ring.shift();
  };
  sample();
  sampleTimer = setInterval(sample, SAMPLE_MS);
  sampleTimer.unref?.(); // the server is kept up by its port, not by this
};

// ---------- analytics (computed from sessions) ----------

const analytics = (days = 14) => {
  const cutoff = iso(Date.now() - days * 86400 * 1000);
  // (these times compare as text; opened and never played is no play: lib/activity.js, the same)
  const inRange = sessions.data.filter((s) => s.startedAt >= cutoff && (s.live || s.watchedSec >= 5));
  // One person is one row under the name of now, whatever they were called at the time.
  const nameNow = new Map();
  try { for (const p of require("./profiles").list()) nameNow.set(p.id, p.name); } catch {}
  const nameOf = (s) => nameNow.get(s.profileId) || s.profile;

  const byDay = {};
  const heatmap = Array.from({ length: 7 }, () => Array(24).fill(0)); // [weekday][hour] watch seconds
  const byProfile = Object.create(null); // (a person or a film may be called "constructor")
  const byDevice = {};
  const byTitle = Object.create(null);

  for (const s of inRange) {
    const started = new Date(s.startedAt);
    const watched = s.watchedSec || 0;
    const name = nameOf(s);

    const dk = dayKey(started);
    const day = byDay[dk] || (byDay[dk] = { watchSec: 0, plays: 0 });
    day.watchSec += watched;
    day.plays++;

    // (over the hours it took: a film begun at nine is not two hours watched at nine)
    let from = started.getTime();
    const to = Math.max(from + 1, Date.parse(s.endedAt || s.updatedAt) || 0);
    for (const perMs = watched / (to - from); from < to;) {
      const d = new Date(from);
      const next = Math.min(to, from + (60 - d.getMinutes()) * 60000 - d.getSeconds() * 1000 - d.getMilliseconds());
      heatmap[d.getDay()][d.getHours()] += (next - from) * perMs;
      from = next;
    }

    const pk = name || "(no profile)";
    const p = byProfile[pk] || (byProfile[pk] = { watchSec: 0, plays: 0, titles: new Set() });
    p.watchSec += watched;
    p.plays++;
    p.titles.add(s.content);

    const dvk = (s.device && s.device.device) || "Other";
    byDevice[dvk] = (byDevice[dvk] || { watchSec: 0, plays: 0 });
    byDevice[dvk].watchSec += watched;
    byDevice[dvk].plays++;

    const t = byTitle[s.content] || (byTitle[s.content] = { watchSec: 0, plays: 0, viewers: new Set(), completions: [] });
    t.watchSec += watched;
    t.plays++;
    t.viewers.add(name || s.ip);
    if (s.duration > 0 && s.position != null) t.completions.push(Math.min(1, s.position / s.duration));
  }

  // Fill every day in range so the bar chart has no gaps (by the calendar: a day the clocks change has 23 hours, or 25)
  const daysOut = [];
  const today = new Date();
  for (let i = days - 1; i >= 0; i--) {
    const dk = dayKey(new Date(today.getFullYear(), today.getMonth(), today.getDate() - i));
    daysOut.push({ day: dk, watchSec: byDay[dk]?.watchSec || 0, plays: byDay[dk]?.plays || 0 });
  }

  const mostFirst = (a, b) => b.watchSec - a.watchSec;
  return {
    days,
    totals: {
      watchSec: inRange.reduce((n, s) => n + (s.watchedSec || 0), 0),
      plays: inRange.length,
      uniqueViewers: new Set(inRange.map((s) => s.ip)).size,
    },
    byDay: daysOut,
    heatmap: heatmap.map((day) => day.map(Math.round)),
    byProfile: Object.entries(byProfile)
      .map(([name, p]) => ({ name, watchSec: p.watchSec, plays: p.plays, titles: p.titles.size }))
      .sort(mostFirst),
    byDevice: Object.entries(byDevice)
      .map(([name, d]) => ({ name, ...d }))
      .sort(mostFirst),
    topTitles: Object.entries(byTitle)
      .map(([content, t]) => ({
        content,
        watchSec: t.watchSec,
        plays: t.plays,
        viewers: t.viewers.size,
        avgCompletion: t.completions.length
          ? t.completions.reduce((a, b) => a + b, 0) / t.completions.length
          : null,
      }))
      .sort(mostFirst)
      .slice(0, 30),
  };
};

// ---------- Aurora Wrapped: one profile's viewing, aggregated ----------
// One year of it (`year`, the one the apps name: wrapYear), by the clock on that person's
// wall (`wall`, lib/wallclock.js). The session store is a ring buffer of MAX_SESSIONS, so
// `since` is the oldest surviving session of that year: the UI says "since <date>".
// What the story draws:
//   byWeekday  seconds per weekday, Sunday first (the week as seven columns)
//   byHour     seconds per hour the sittings STARTED in, 0–23 (the day as a dial)
//   nights     every day with any watching, oldest first, as [days after
//              nightsFrom, minutes]: the sky of stars (at most WRAP_NIGHTS,
//              the most recent)
//   streak     the best streak's span { from, to } (the latest one when two
//              are as long): those stars are joined into a constellation
//   topTitles[].show  true when it was an episode of a show
// The fun ones (each is null when the year has none):
//   binge       the most episodes of one show in one day { title, day, episodes }
//               (3 or more different episodes; the later day of equals)
//   rewatch     the title watched the most times over { title, episode, times }:
//               its watched time against its own length, 1.8 lengths or more (an
//               episode names its show and "S1 E2")
//   abandoned   the film given the most time and never finished
//               { title, watchedSec, pct }: 10 minutes or more of a film of
//               40 or more, never past 60 %, not touched for ABANDON_DAYS
//   earliest    the earliest start of a morning (04:00–11:59) { h, m, title }
//   latestStart the latest start after midnight (00:00–03:59) { h, m, title }
const ABANDON_DAYS = 14;
const WRAP_NIGHTS = 400;
// ("Silo · S3 E1", and "Silo S3E1" as some streams were called: one show)
const showOf = (content) => String(content || "").replace(/(?:\s*·\s*|\s+)S\d{1,3}\s*E\d+.*$/i, "").trim() || "?";
// The year a Wrapped is about: January still looks back (tv-native play/wrapped/story.ts yearOf, the site's screens/wrapped.js).
const wrapYear = (wall = wallOf(), now = clock.now()) => {
  const at = wall(now);
  return at.getUTCFullYear() - (at.getUTCMonth() === 0 ? 1 : 0);
};
// `person`: { id, name }. `allows(title, isShow)`: Children mode's word on each title; what it refuses was never watched here.
// `year` left out: every year there is.
const wrappedFor = (person, allows = null, { wall = wallOf(), year = null } = {}) => {
  let mine = sittingsOf(person).filter((s) => s.watchedSec > 0);
  if (allows) mine = mine.filter((s) => allows(showOf(s.content), showOf(s.content) !== String(s.content || "").trim()));
  const startOf = new Map(mine.map((s) => [s, wall(Date.parse(s.startedAt))]));
  const later = new Set(); // what was played again after that year
  if (year != null) {
    for (const s of mine) if (startOf.get(s).getUTCFullYear() > year) later.add(String(s.content || "").trim());
    mine = mine.filter((s) => startOf.get(s).getUTCFullYear() === year);
  }
  if (!mine.length) return { empty: true };

  const byDay = new Map();
  const byTitle = new Map();
  const byWeekday = Array(7).fill(0);
  const byHour = Array(24).fill(0);
  const shows = new Set();
  const byDevice = new Map();
  let totalSec = 0;
  let lateNightSessions = 0; // starting between midnight and 5am
  let latestFinishHour = null; // {hour, title}
  let longest = null;
  let oldest = mine[0].startedAt;
  let newest = mine[0].startedAt;
  const byContent = new Map(); // the exact thing played (a film, one episode)
  const epsByDay = new Map(); // "show|day" -> the episodes of it that day
  let earliest = null;
  let latestStart = null;

  for (const s of mine) {
    if (s.startedAt < oldest) oldest = s.startedAt;
    if (s.startedAt > newest) newest = s.startedAt;
    totalSec += s.watchedSec;
    const started = startOf.get(s);
    const day = started.toISOString().slice(0, 10);
    byDay.set(day, (byDay.get(day) || 0) + s.watchedSec);
    // shows log as "Title · S1 E2" — fold episodes into their show
    const title = showOf(s.content);
    if (title !== String(s.content || "").trim()) shows.add(title);
    byTitle.set(title, (byTitle.get(title) || 0) + s.watchedSec);
    const hour = started.getUTCHours();
    byWeekday[started.getUTCDay()] += s.watchedSec;
    byHour[hour] += s.watchedSec;
    const dev = (s.device && s.device.device) || "?";
    byDevice.set(dev, (byDevice.get(dev) || 0) + s.watchedSec);
    if (hour < 5) lateNightSessions++;
    const content = String(s.content || "").trim();
    const isEp = title !== content;
    const cRow = byContent.get(content) || { title, episode: isEp ? (content.match(/S\d+\s*E\d+/i) || [""])[0].replace(/\s+/g, " ").toUpperCase() : null, sec: 0, dur: 0, pos: 0, last: s.startedAt };
    cRow.sec += s.watchedSec;
    if (s.duration > cRow.dur) cRow.dur = s.duration;
    if (s.position > cRow.pos) cRow.pos = s.position;
    if (s.startedAt > cRow.last) cRow.last = s.startedAt;
    byContent.set(content, cRow);
    if (isEp) {
      const k = `${title}|${day}`;
      if (!epsByDay.has(k)) epsByDay.set(k, new Set());
      epsByDay.get(k).add(content);
    }
    const m = started.getUTCMinutes();
    const mins = hour * 60 + m;
    if (mins >= 240 && mins < 720 && (!earliest || mins < earliest.h * 60 + earliest.m)) earliest = { h: hour, m, title };
    if (mins < 240 && (!latestStart || mins > latestStart.h * 60 + latestStart.m)) latestStart = { h: hour, m, title };
    const fh = wall(Date.parse(s.startedAt) + s.watchedSec * 1000).getUTCHours();
    if (fh < 6 && (latestFinishHour == null || ((fh + 24) % 24) > latestFinishHour.hour)) {
      latestFinishHour = { hour: fh, title };
    }
    if (!longest || s.watchedSec > longest.watchedSec) {
      longest = { title, watchedSec: s.watchedSec, at: s.startedAt };
    }
  }

  // longest run of consecutive days with ANY watching
  const days = [...byDay.keys()].sort();
  // (the gap in whole days: a span over a clock change is 23 or 25 hours)
  const gapOf = (a, b) => Math.round((new Date(b) - new Date(a)) / 86400000);
  let streak = 1;
  let bestStreak = days.length ? 1 : 0;
  let bestEnd = 0; // index of the best streak's last day (the latest of equals)
  for (let i = 1; i < days.length; i++) {
    streak = gapOf(days[i - 1], days[i]) === 1 ? streak + 1 : 1;
    if (streak >= bestStreak) { bestStreak = streak; bestEnd = i; }
  }
  const recent = days.slice(-WRAP_NIGHTS);
  const nightsFrom = recent[0];
  const nights = recent.map((d) => [gapOf(nightsFrom, d), Math.round(byDay.get(d) / 60)]);
  let biggestDay = null;
  for (const [day, sec] of byDay) if (!biggestDay || sec > biggestDay.sec) biggestDay = { day, sec };

  let binge = null;
  for (const [k, set] of epsByDay) {
    const cut = k.lastIndexOf("|");
    const day = k.slice(cut + 1);
    if (set.size >= 3 && (!binge || set.size > binge.episodes || (set.size === binge.episodes && day > binge.day))) binge = { title: k.slice(0, cut), day, episodes: set.size };
  }
  let rewatch = null;
  let abandoned = null;
  const quietSince = Date.now() - ABANDON_DAYS * 86400000;
  for (const [content, c] of byContent) {
    if (!(c.dur >= 600)) continue;
    const times = Math.round(c.sec / c.dur); // (1.8 lengths and up is "twice": nobody watches every second)
    if (c.sec >= c.dur * 1.8 && (!rewatch || times > rewatch.times || (times === rewatch.times && c.sec > rewatch.sec))) rewatch = { title: c.title, episode: c.episode, times, sec: c.sec };
    if (!c.episode && c.dur >= 2400 && c.sec >= 600 && c.sec < c.dur * 0.6 && c.pos < c.dur * 0.6 && new Date(c.last).getTime() < quietSince && !later.has(content) && (!abandoned || c.sec > abandoned.watchedSec)) {
      abandoned = { title: c.title, watchedSec: c.sec, pct: Math.max(1, Math.round((c.pos / c.dur) * 100)) };
    }
  }
  if (rewatch) delete rewatch.sec;

  const top = (m, n) => [...m.entries()].sort((a, b) => b[1] - a[1]).slice(0, n)
    .map(([name, sec]) => ({ name, sec }));
  const topTitles = top(byTitle, 5).map((t) => (shows.has(t.name) ? { ...t, show: true } : t));

  return {
    since: oldest,
    lastWatchedAt: newest, // the greeting's "long time no see" / "up late" cues
    totalSec,
    plays: mine.length,
    distinctTitles: byTitle.size,
    topTitles,
    titlesFull: top(byTitle, 500), // for route-side genre attribution; stripped from the response
    topWeekday: byWeekday.indexOf(Math.max(...byWeekday)),
    byDevice: top(byDevice, 3),
    biggestDay,
    bestStreak,
    lateNightSessions,
    latestFinish: latestFinishHour,
    longestSession: longest,
    activeDays: byDay.size,
    byWeekday,
    byHour,
    nightsFrom,
    nights,
    streak: days.length ? { from: days[bestEnd - bestStreak + 1], to: days[bestEnd] } : null,
    binge,
    rewatch,
    abandoned,
    earliest,
    latestStart,
  };
};

// ---------- hours watched: the page You, and Wrapped's leaderboard ----------
// One walk of the sessions for everyone, held for BOARD_MS, so opening either does
// not count the whole house again on the event loop. The same sittings as wrappedFor's
// totalSec, so a place on the board always agrees with the hours beside it. Who is
// in the field, and what may leave the server: lib/wrappedrank.js and the route
// (routes/profiles.js).
const BOARD_MS = 5 * 60 * 1000;
let board = null; // { at, year, all: whoseOf -> seconds, in: the same, of that year alone }
// (`year`: Wrapped's, whose place on the board is of that year; left out: all there is)
const secondsOf = (person, now = Date.now(), year = null) => {
  if (!board || now - board.at < 0 || now - board.at >= BOARD_MS || (year != null && board.year !== year)) {
    board = { at: now, year, all: new Map(), in: new Map() };
    const [from, to] = year == null ? ["", ""] : [iso(new Date(year, 0, 1)), iso(new Date(year + 1, 0, 1))];
    const add = (map, who, sec) => map.set(who, (map.get(who) || 0) + sec);
    for (const s of sessions.data) {
      const who = s.watchedSec > 0 && whoseOf(s);
      if (!who) continue;
      add(board.all, who, s.watchedSec);
      if (s.startedAt >= from && s.startedAt < to) add(board.in, who, s.watchedSec);
    }
  }
  const map = year == null ? board.all : board.in;
  return keysOf(person).reduce((sec, k) => sec + (map.get(k) || 0), 0);
};

module.exports = {
  sessions,
  ring,
  start,
  onWatch,
  onStopWatching,
  closeSession,
  liveSessionOf,
  sweep,
  addOfflinePlay,
  analytics,
  wrappedFor,
  wrapYear,
  sittingsOf,
  secondsOf,
  renamed,
  LIVE_WRITE_MS,
  _internals: { isSeek, clock, banks, acct, liveByClient, pausedOut, tidyReport, BOARD_MS, boardReset: () => { board = null; } },
};
