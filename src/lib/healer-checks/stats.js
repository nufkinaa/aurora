// The healer looking at STATISTICS, not log lines: how playback is really going, who
// is watching, what the encoders are doing, how downloads end, where memory is
// heading, and whether a helper process has been left behind.
//
// Every `judge…` function is pure. The `check…` functions gather numbers other
// modules already keep and phrase the result; nothing here starts a sampler of its
// own.
"use strict";
const path = require("path");
const { fmtAge, fmtMs, plural, median, pct, dayKey, lookSoon, pressFor } = require("./util");

const MIN = 60 * 1000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const DAYS_KEPT = 21;

const rate = (a, b) => (b > 0 ? a / b : 0);
const pc = (r) => `${Math.round(r * 100)}%`;

// ------------------------------------------------------------ playback

// today: playmarks.summarize() over 24 h, plus watchHours.
// base:  earlier days' saved numbers [{ plays, started, startFailures, stalls,
// errors, ttffP50, watchSec }]
// Findings when a number is well outside ITS OWN recent baseline (with none yet:
// outside a generous absolute line), or one title is most of it.
const judgePlayback = (today, base = [], nameOf = (id) => id) => {
  const findings = [];
  const days = base.filter((d) => d && d.plays >= 5);
  const have = days.length >= 3;
  const sum = (k) => days.reduce((n, d) => n + (d[k] || 0), 0);
  const bFail = have ? rate(sum("startFailures"), sum("plays")) : 0.05;
  const bErr = have ? rate(sum("errors"), sum("plays")) : 0.05;
  const bStall = have ? rate(sum("stalls"), sum("watchSec") / 3600) : 1;
  const bTtff = have ? median(days.map((d) => d.ttffP50).filter((v) => v > 0)) : null;
  const versus = (v) => (have ? ` (usual: ${v})` : " (no baseline yet)");

  const failRate = rate(today.startFailures, today.plays);
  if (today.plays >= 5 && today.startFailures >= 3 && failRate >= Math.max(0.25, 2 * bFail + 0.1)) {
    findings.push({ level: "warn", title: "Movies are failing to start", text: `${today.startFailures} of the last ${today.plays} plays never showed a first frame — people pressed Play and got nothing.`, evidence: `${pc(failRate)} failed to start${versus(pc(bFail))}` });
  }
  const p50 = today.ttff && today.ttff.p50;
  if (today.started >= 5 && p50 != null && p50 >= (bTtff ? Math.max(4000, 2 * bTtff) : 8000)) {
    const slowest = Object.entries(today.byPath || {}).filter(([, v]) => v.n >= 2).sort((a, b) => b[1].p50 - a[1].p50)[0];
    findings.push({ level: "warn", title: "Movies are slow to start", text: `Half of all plays now take ${fmtMs(p50)} or more to show a picture${slowest ? `; the slowest path is “${slowest[0]}” at ${fmtMs(slowest[1].p50)}` : ""}.`, evidence: `first frame: ${fmtMs(p50)} median, ${fmtMs(today.ttff.p90)} p90${versus(bTtff ? fmtMs(bTtff) : "–")}` });
  }
  const hours = (today.watchSec || 0) / 3600;
  const stallRate = rate(today.stalls, Math.max(hours, 0.5));
  if (today.stalls >= 5 && stallRate >= Math.max(3, 2 * bStall + 1)) {
    findings.push({ level: "warn", title: "Playback keeps stalling", text: `${today.stalls} stalls in ${hours.toFixed(1)} hours of watching — the picture is freezing more than it should.`, evidence: `${stallRate.toFixed(1)} stalls per hour watched${versus(bStall.toFixed(1))}` });
  }
  const errRate = rate(today.errors, today.plays);
  if (today.errors >= 3 && today.plays >= 3 && errRate >= Math.max(0.2, 2 * bErr + 0.1)) {
    findings.push({ level: "warn", title: "Playback errors", text: `${today.errors} playback errors in the last ${today.plays} plays.`, evidence: `${errRate.toFixed(2)} errors per play${versus(bErr.toFixed(2))}` });
  }
  // one title behind most of it: name it — the file, not the server
  const fails = Object.entries(today.failuresByTitle || {}).sort((a, b) => b[1] - a[1]);
  const total = fails.reduce((n, [, c]) => n + c, 0);
  if (total >= 4 && fails[0][1] / total >= 0.6) {
    findings.push({ level: "warn", title: "One title is behind most failures", text: `“${nameOf(fails[0][0])}” accounts for ${fails[0][1]} of the ${total} playback failures in the last day. The file is the likely cause, not the server.`, evidence: `${pc(fails[0][1] / total)} of all failures`, setting: "Replace the file with another copy.", press: pressFor("jit-forget-changed") });
  }
  // one kind of device behind most of it
  const devs = Object.entries(today.byDevice || {});
  if (devs.length > 1 && total >= 4) {
    const bad = devs.map(([k, v]) => [k, v.startFailures + v.errors]).sort((a, b) => b[1] - a[1])[0];
    const all = devs.reduce((n, [, v]) => n + v.startFailures + v.errors, 0);
    if (all >= 4 && bad[1] / all >= 0.8) findings.push({ level: "info", title: "Mostly one kind of device", text: `${bad[1]} of ${all} failures were on ${bad[0] === "tv" ? "the TV app" : bad[0] === "phone" ? "phones" : "desktop browsers"}.`, evidence: devs.map(([k, v]) => `${k}: ${v.plays} plays, ${v.startFailures + v.errors} failed`).join(" · ") });
  }
  return findings;
};

const PATH_ORDER = ["direct", "jit", "ladder", "transcode", "tv", "phone"];
const pathLine = (byPath) =>
  Object.entries(byPath || {})
    .sort((a, b) => (PATH_ORDER.indexOf(a[0]) + 99) % 99 - (PATH_ORDER.indexOf(b[0]) + 99) % 99)
    .map(([k, v]) => `${k} ${fmtMs(v.p50)}/${fmtMs(v.p90)} (${v.n})`)
    .join(" · ");

// Seconds watched by sessions that started inside the window.
const watchSecIn = (sessions, now, windowMs) => {
  let sec = 0;
  for (const s of sessions || []) {
    const at = Date.parse(s.startedAt);
    if (now - at > windowMs) break; // newest first
    sec += s.watchedSec || 0;
  }
  return sec;
};

const baselineDays = (days, today) => Object.entries(days || {}).filter(([k]) => k < today).sort().slice(-14).map(([, v]) => v);
const pruneDays = (days, now) => {
  const cutoff = dayKey(now - DAYS_KEPT * DAY);
  for (const k of Object.keys(days)) if (k < cutoff) delete days[k];
};

// The day's numbers for the record. The play marks live in memory only: what the day had
// before the server was started again is what is on record when this process first looks.
let earlier = null; // { st, key, had }
const dayNumbers = (st, key, mine, watchSec) => {
  if (!earlier || earlier.st !== st) earlier = { st, key, had: st.data.days[key] || {} };
  const had = earlier.key === key ? earlier.had : {};
  const out = { ttffP50: (had.started || 0) > mine.started ? had.ttffP50 : mine.ttff.p50, watchSec };
  for (const k of ["plays", "started", "startFailures", "stalls", "errors"]) out[k] = (had[k] || 0) + mine[k];
  return out;
};

const nameOfId = (id) => {
  try {
    const scanner = require("../../media/scanner");
    const it = scanner.findById(id);
    if (it) return it.showTitle ? `${it.showTitle} S${it.season}E${it.episode}` : it.title;
    const e = scanner.resolve(id);
    if (e) return path.basename(e.path);
  } catch {}
  return id;
};

const checkPlayback = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const pm = ctx.playmarks || require("../playmarks");
  const st = ctx.store || require("./store").get();
  const sessions = ctx.sessions || require("../../telemetry").sessions.data;
  const today = pm.summarize(pm.list(), now, DAY);
  today.watchSec = watchSecIn(sessions, now, DAY);
  // today's numbers, saved under today's date: tomorrow they are baseline
  const key = dayKey(now);
  const days = st.data.days;
  const prev = days[key] || {};
  const sinceMidnight = now - new Date(now).setHours(0, 0, 0, 0);
  const next = { ...prev, ...dayNumbers(st, key, pm.summarize(pm.list(), now, sinceMidnight), watchSecIn(sessions, now, sinceMidnight)) };
  if (JSON.stringify(prev) !== JSON.stringify(next)) { days[key] = next; pruneDays(days, now); st.save(); }
  if (!today.plays && !today.stalls && !today.errors) return { status: "ok", summary: "nothing has been played in the last day" };
  const findings = judgePlayback(today, baselineDays(days, key), ctx.nameOf || nameOfId);
  const hours = today.watchSec / 3600;
  const bits = [
    `${plural(today.plays, "play")} in 24 h`,
    today.ttff.p50 != null ? `first frame ${fmtMs(today.ttff.p50)} median, ${fmtMs(today.ttff.p90)} p90` : null,
    `${today.startFailures} failed to start`,
    `${rate(today.stalls, Math.max(hours, 0.5)).toFixed(1)} stalls per hour watched`,
    today.errors ? plural(today.errors, "error") : null,
  ].filter(Boolean);
  const devs = Object.entries(today.byDevice).map(([k, v]) => `${k} ${v.plays}`).join(", ");
  return {
    status: findings.some((f) => f.level === "warn") ? "warn" : "ok",
    summary: bits.join(" · "),
    detail: [pathLine(today.byPath) && `By path (median/p90, plays): ${pathLine(today.byPath)}`, devs && `By device: ${devs}`].filter(Boolean).join(" ‖ ") || null,
    findings,
  };
};

// ------------------------------------------------------------ sessions

// recent / base: { ended, abnormal } — sessions that ended in the last day,
// and in the week before it.
const judgeSessions = (recent, base) => {
  const r = rate(recent.abnormal, recent.ended);
  const b = base && base.ended >= 10 ? rate(base.abnormal, base.ended) : 0.05;
  if (recent.abnormal >= 3 && r >= Math.max(0.2, 2 * b + 0.1)) {
    return [{ level: "warn", title: "Viewers are being cut off", text: `${recent.abnormal} of the last ${recent.ended} viewings ended in the middle of the movie right after a stall or an error — people gave up, or the player did.`, evidence: `${pc(r)} ended abnormally (usual: ${base && base.ended >= 10 ? pc(b) : "no baseline yet"})`, setting: "The Playback line and Server → Server log (find: play) say which titles." }];
  }
  return [];
};

const checkSessions = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const telemetry = ctx.telemetry || require("../../telemetry");
  const ring = telemetry.ring || [];
  const last = ring[ring.length - 1] || { watching: 0, clients: 0 };
  const midnight = new Date(now); midnight.setHours(0, 0, 0, 0);
  let peak = 0;
  for (let i = ring.length - 1; i >= 0 && ring[i].t >= midnight.getTime(); i--) peak = Math.max(peak, ring[i].watching || 0);
  const recent = { ended: 0, abnormal: 0 };
  const base = { ended: 0, abnormal: 0 };
  for (const s of telemetry.sessions.data) {
    if (s.live || !s.endedAt) continue;
    const age = now - Date.parse(s.endedAt);
    if (age > 8 * DAY) break; // newest first
    const bucket = age <= DAY ? recent : base;
    bucket.ended++;
    if (s.abnormal) bucket.abnormal++;
  }
  const findings = judgeSessions(recent, base);
  return {
    status: findings.length ? "warn" : "ok",
    summary: `${plural(last.watching || 0, "viewer")} now · peak today ${peak} · ${plural(recent.ended, "viewing")} ended in 24 h, ${recent.abnormal} of them abnormally`,
    findings,
  };
};

// ------------------------------------------------------------ transcoding

// A declined key of the ordinary fast path: not of one kind of encode, one cut, or the
// graphics card alone (the processor does those instead, and the file is sound).
const slowFile = (d) => !/\|(enc|hw|cut-[kg])$/.test(d.key);

// x: { refused15, refused24, segSlow, segAll, newDeclined: [names], slots: { active, max }, producers }
const judgeTranscoding = (x) => {
  const findings = [];
  if (x.refused15 >= 5) {
    findings.push({ level: "warn", title: "Viewers are being refused", text: `${x.refused15} requests for a converted stream were refused in the last 15 minutes because every encoder was busy. Those viewers were moved to another quality or told the server is busy.`, evidence: `${x.refused15} in 15 min, ${x.refused24} in 24 h · ${x.slots.active} of ${x.slots.max} encoders in use`, setting: "It clears when a converting viewer stops. If it happens daily, more people are converting at once than this machine can serve." });
  }
  if (x.segAll >= 20 && x.segSlow >= 10 && x.segSlow / x.segAll >= 0.2) {
    findings.push({ level: "warn", title: "Stream pieces are slow to arrive", text: `${x.segSlow} of the last ${x.segAll} pieces of repackaged video reached the player late (after four seconds, or after as long as the piece plays). That is what a spinning wheel in the middle of a movie is.`, evidence: `${pc(x.segSlow / x.segAll)} slow in 15 min`, setting: "Usually a busy or sleeping disk, or the CPU taken by encoders — see the Process and Disk lines." });
  }
  if (x.newDeclined && x.newDeclined.length) {
    findings.push({ level: "info", title: "Files newly sent down the slow path", text: `${x.newDeclined.slice(0, 5).map((n) => `“${n}”`).join(", ")}${x.newDeclined.length > 5 ? ` and ${x.newDeclined.length - 5} more` : ""} could not be repackaged the fast way since yesterday and now play through the slower stream.`, evidence: `${plural(x.newDeclined.length, "file")} in 24 h`, setting: "A damaged copy does this. Replace the file; the healer retries it by itself once the file has changed.", press: pressFor("jit-forget-changed") });
  }
  return findings;
};

// When the library file of `id` was last changed; null when that cannot be seen (it is
// gone, or its drive is away), undefined when the disk did not answer in time.
const fileChangedAt = async (id) => {
  const e = require("../../media/scanner").resolve(id);
  if (!e || require("../drives").isDown(e.path)) return null;
  const st = await lookSoon(e.path, (p) => require("fs").promises.stat(p));
  return st ? Math.floor(st.mtimeMs) : st;
};

const checkTranscoding = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const config = require("../../config");
  if (!config.ffmpegAvailable && !ctx.force) return { status: "info", summary: "no ffmpeg — nothing is repackaged or converted" };
  const signals = ctx.signals || require("../signals");
  const jit = ctx.jit || require("../../media/jit");
  const remux = ctx.remux || require("../../media/remux");
  const seg = signals.byKey("seg-wait", 15 * MIN, now);
  const declined = jit.declinedList();
  const fresh = declined.filter((d) => now - d.at < DAY && slowFile(d));
  const nameOf = ctx.nameOf || nameOfId;
  const x = {
    refused15: signals.count("no-encoder", 15 * MIN, now),
    refused24: signals.count("no-encoder", DAY, now),
    segSlow: (seg.get("slow") || 0) + (seg.get("none") || 0),
    segAll: [...seg.values()].reduce((a, b) => a + b, 0),
    newDeclined: fresh.map((d) => nameOf(d.key.slice(0, 12))),
    slots: remux.encodeLoad(),
    producers: jit.liveCount(),
  };
  const findings = judgeTranscoding(x);
  // a declined file that has since been replaced: forget that ONE entry
  let healed = null;
  try {
    const actions = ctx.actions || require("../adminactions");
    const changedAt = new Map();
    for (const { key } of declined) {
      const id = key.slice(0, 12);
      if (changedAt.has(id)) continue;
      changedAt.set(id, await (ctx.mtimeOf || fileChangedAt)(id));
      if (changedAt.get(id) === undefined) break;
    }
    const stale = actions._internals.staleDeclined(declined, (id) => changedAt.get(id));
    const done = [];
    for (const s of stale.slice(0, 3)) {
      if (!ctx.repair) break;
      const r = ctx.repair("jit-forget-changed", { subject: s.key, why: `“${nameOf(s.id)}” changed on disk since it was declined` });
      if (r.ran) done.push(`retrying “${nameOf(s.id)}” on the fast path (its file changed)`);
      else if (r.state === "limit") findings.push({ level: "warn", title: "A replaced file is still declined", text: `“${nameOf(s.id)}” was replaced but is still marked unplayable on the fast path.`, did: r.sentence, press: r.press });
    }
    healed = done.join("; ") || null;
  } catch {}
  const segLine = x.segAll ? ` · ${x.segSlow} of ${x.segAll} pieces slow in 15 min` : "";
  return {
    status: findings.some((f) => f.level === "warn") ? "warn" : "ok",
    summary: `${plural(x.producers, "repackager")} running · ${x.slots.active} of ${x.slots.max} encoders in use · ${x.refused24} refused for lack of an encoder in 24 h${segLine} · ${plural(declined.filter(slowFile).length, "file")} on the slow path`,
    findings, healed,
  };
};

// ------------------------------------------------------------ downloads

// Jobs (downloads.rawJobs()) -> the numbers for the last `days`.
const downloadNumbers = (jobs, now, days = 7) => {
  const win = days * DAY;
  const t = (v) => Date.parse(v) || 0;
  const out = { done: 0, failed: 0, took: [], raced: 0, secondWon: 0, pending: 0, pendingOld: 0, oldestPendingMs: 0, lastError: null };
  let lastErrorAt = 0; // (the list goes by when a download was asked for, not when it failed)
  for (const j of jobs || []) {
    if (j.status === "done" && now - t(j.doneAt) <= win) {
      out.done++;
      const from = t(j.approvedAt) || t(j.at);
      if (from && t(j.doneAt) > from) out.took.push(t(j.doneAt) - from);
      if ((j.raceCount || 0) > 0) out.raced++;
      if (j.secondSourceWon) out.secondWon++;
    } else if (j.status === "error" && now - t(j.resolvedAt || j.at) <= win) {
      out.failed++;
      const at = t(j.resolvedAt || j.at);
      if (j.error && at > lastErrorAt) { lastErrorAt = at; out.lastError = String(j.error).slice(0, 120); }
    } else if (j.status === "pending") {
      out.pending++;
      const age = now - t(j.at);
      if (age > DAY) out.pendingOld++;
      out.oldestPendingMs = Math.max(out.oldestPendingMs, age);
    }
  }
  out.medianMs = median(out.took);
  return out;
};

const judgeDownloads = (n) => {
  const findings = [];
  const all = n.done + n.failed;
  if (n.failed >= 3 && n.failed / all >= 0.4) {
    findings.push({ level: "warn", title: "Many downloads are failing", text: `${n.failed} of the last ${all} downloads failed${n.lastError ? ` — the most recent said: ${n.lastError}` : ""}.`, evidence: `${pc(n.failed / all)} failed over 7 days`, setting: "Library → All downloads → Stopped: each says why, and “Try again” picks another source." });
  }
  if (n.pendingOld > 0) {
    findings.push({ level: "warn", title: "Requests are waiting for you", text: `${plural(n.pendingOld, "download request has", "download requests have")} been waiting more than a day for your approval; the oldest for ${fmtAge(n.oldestPendingMs)}.`, evidence: `${n.pending} waiting in all`, setting: "Home → Waiting for you: Allow or No." });
  }
  return findings;
};

const checkDownloadStats = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  if (!ctx.force && !require("../torrentgate").enabled()) return { status: "info", summary: "switched off in config.json (torrents: false)" };
  const jobs = ctx.jobs || require("../../media/downloads").rawJobs();
  const n = downloadNumbers(jobs, now);
  const findings = judgeDownloads(n);
  const all = n.done + n.failed;
  return {
    status: findings.length ? "warn" : "ok",
    summary: all
      ? `7 days: ${n.done} finished, ${n.failed} failed${all ? ` (${pc(n.done / all)} succeeded)` : ""}${n.medianMs ? ` · ${fmtAge(n.medianMs)} median to finish` : ""} · ${n.raced} needed a second source${n.raced ? `, which won ${n.secondWon} time${n.secondWon === 1 ? "" : "s"}` : ""}${n.pending ? ` · ${n.pending} waiting for approval` : ""}`
      : `no downloads finished or failed in 7 days${n.pending ? ` · ${n.pending} waiting for approval` : ""}`,
    findings,
  };
};

// ------------------------------------------------------------ memory and load

// points: [{ t, memMB }] (telemetry's ring). Least-squares slope over the last
// `spanMs`; a leak is a steady climb that would reach `hardMB` within `withinH`
// hours. A sawtooth (GC, cache drops) has a flat slope.
const memTrend = (points, hardMB, now, { spanMs = 6 * HOUR, minSpanMs = 2 * HOUR, withinH = 12 } = {}) => {
  const p = (points || []).filter((x) => now - x.t <= spanMs && x.memMB > 0);
  if (p.length < 20 || p[p.length - 1].t - p[0].t < minSpanMs) return { slopeMBh: null, etaH: null, leak: false };
  const n = p.length;
  const t0 = p[0].t;
  let sx = 0, sy = 0, sxx = 0, sxy = 0;
  for (const x of p) { const h = (x.t - t0) / HOUR; sx += h; sy += x.memMB; sxx += h * h; sxy += h * x.memMB; }
  const slope = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  const third = Math.max(1, Math.floor(n / 3));
  const head = median(p.slice(0, third).map((x) => x.memMB));
  const tail = median(p.slice(-third).map((x) => x.memMB));
  const nowMB = p[n - 1].memMB;
  const etaH = slope > 0 ? (hardMB - nowMB) / slope : null;
  const leak = slope >= 10 && tail - head >= 40 && etaH != null && etaH <= withinH && etaH >= 0;
  return { slopeMBh: Math.round(slope * 10) / 10, etaH: etaH == null ? null : Math.round(etaH * 10) / 10, leak, nowMB, head, tail };
};

const checkMemTrend = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const w = ctx.watchdog || require("../watchdog").status();
  const ring = ctx.ring || require("../../telemetry").ring;
  const hist = ctx.history || require("../watchdog")._internals.history;
  const hardMB = Math.round((w.thresholds.restRss || w.thresholds.hardRss) / 1048576); // where it plans a restart
  const m = memTrend(ring, hardMB, now);
  const lags = hist.map((h) => h.lagMs);
  const lag95 = pct(lags, 95);
  const ff = hist.map((h) => h.ffmpeg);
  const ffMax = ff.length ? Math.max(...ff) : 0;
  const ffAvg = ff.length ? ff.reduce((a, b) => a + b, 0) / ff.length : 0;
  const findings = [];
  if (m.leak) {
    findings.push({ level: "warn", title: "Memory is climbing steadily", text: `Aurora's memory has been rising by about ${m.slopeMBh} MB an hour and will reach the line where it restarts itself (when nobody is watching) in roughly ${m.etaH} hours. Nothing is wrong yet.`, evidence: `${m.head} MB → ${m.tail} MB over the last hours · restart line ${hardMB} MB`, press: pressFor("restart") });
  }
  if (lags.length >= 30 && lag95 != null && lag95 >= w.thresholds.softLagMs) {
    findings.push({ level: "warn", title: "The server has been sluggish for a while", text: `In the last hour Aurora was more than ${fmtMs(lag95)} behind on one check in twenty. Pages and seeks feel slow when that happens.`, evidence: `event-loop lag p95 ${fmtMs(lag95)} over ${lags.length} samples`, press: pressFor("sweep-streams") });
  }
  const slope = m.slopeMBh == null ? "not enough history for a trend yet" : `${m.slopeMBh >= 0 ? "+" : ""}${m.slopeMBh} MB/h over the last hours`;
  return {
    status: findings.length ? "warn" : "ok",
    summary: `memory ${slope} · lag p95 ${lag95 == null ? "–" : fmtMs(lag95)} in the last hour · ffmpeg ${ffAvg.toFixed(1)} on average, ${ffMax} at most`,
    findings,
  };
};

// ------------------------------------------------------------ stuck helpers

// helpers: [{ kind, name, startedAt, idleMs }] from jit.helpers() / remux.helpers().
// The idle reapers stop a converter 2½ minutes after its last reader; one alive long
// after that has been left behind.
const stuckHelpers = (helpers, now, { idleMs = 15 * MIN, oldMs = 6 * HOUR } = {}) =>
  (helpers || []).filter((h) => h.idleMs >= idleMs || (h.startedAt && now - h.startedAt >= oldMs && h.idleMs >= 5 * MIN));

const checkHelpers = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  let helpers = ctx.helpers;
  if (!helpers) {
    helpers = [];
    try { helpers.push(...require("../../media/jit").helpers(now)); } catch {}
    try { helpers.push(...require("../../media/remux").helpers(now)); } catch {}
  }
  const stuck = stuckHelpers(helpers, now);
  const findings = [];
  let healed = null;
  if (stuck.length) {
    const oldest = stuck.reduce((m, h) => Math.max(m, h.idleMs), 0);
    const f = { level: "warn", title: "Converters left running", text: `${plural(stuck.length, "ffmpeg process has", "ffmpeg processes have")} been running with nobody watching — the longest for ${fmtAge(oldest)}. They use CPU and hold an encoder slot.`, evidence: stuck.slice(0, 4).map((h) => `${h.kind} ${h.name} idle ${fmtAge(h.idleMs)}`).join(" · ") };
    if (ctx.repair) {
      const r = ctx.repair("sweep-streams", { subject: "stuck helpers", why: `${plural(stuck.length, "converter")} running with no viewer for ${fmtAge(oldest)}` });
      f.did = r.sentence;
      if (r.ran) healed = "stopped converters nobody was watching";
      else f.press = r.press;
    } else f.press = pressFor("sweep-streams");
    findings.push(f);
  }
  // a download the engine is working on that no job owns
  let orphans = ctx.orphanDownloads;
  if (orphans == null && ctx.slowly) {
    orphans = await ctx.slowly("orphan-downloads", async () => {
      try {
        if (!require("../torrentgate").enabled()) return 0;
        const aria2 = require("../../media/aria2");
        if (!aria2.available() || !aria2.running()) return 0;
        const owned = require("../../media/downloads").liveInfoHashes();
        const active = await Promise.race([aria2.activeDownloads(), new Promise((r) => setTimeout(() => r([]), 4000))]);
        return (active || []).filter((d) => d.infoHash && !owned.has(String(d.infoHash).toLowerCase())).length;
      } catch { return 0; }
    });
  }
  if (orphans == null) orphans = 0;
  if (orphans > 0) findings.push({ level: "warn", title: "The download engine has work nobody asked for", text: `The download engine is busy with ${plural(orphans, "download")} that no job in the queue owns. Their staging folders are purged by the Staging check after an hour.`, evidence: `${orphans} unowned`, setting: "If they stay: Server → Restart." });
  return {
    status: findings.length ? "warn" : "ok",
    summary: helpers.length ? `${plural(helpers.length, "converter")} running, ${stuck.length ? `${stuck.length} with nobody watching` : "all with a viewer"}` : "no helper processes running",
    findings, healed,
  };
};

// ------------------------------------------------------------ TV trailers

// Trailers break from the outside (YouTube changes its player, Apple its catalogue
// API), so the TVs, which play them themselves (media/trailers.js), report every
// failure (signals "trailer-fail", "<source>:<stage>") and the server counts what
// Apple and Wikidata answer ("trailer-apple").
//   x: { ytResolve, ytPlay, appleResolve, applePlay, appleApi: Map(key → n) } over 24 h
const TRAILER_MIN = 5;
const judgeTrailers = (x) => {
  const findings = [];
  const extractorFix = "Update the TV's trailer extractor: bump com.github.TeamNewPipe:NewPipeExtractor in tv-native/android/app/build.gradle to its latest release (github.com/TeamNewPipe/NewPipeExtractor/releases), rebuild the TV app and publish it.";
  if (x.ytResolve >= TRAILER_MIN) {
    findings.push({
      level: "warn",
      title: `Trailers failing on TVs: ${x.ytResolve} in 24 h (YouTube resolve) — update the TV's trailer extractor`,
      text: `The TVs could not turn ${plural(x.ytResolve, "YouTube trailer")} into a playable stream in the last 24 hours. YouTube changes its player every few weeks and the extractor in the TV app has to catch up; until then those titles show no trailer (Apple trailers are not affected).`,
      evidence: `${x.ytResolve} resolve failures reported by TVs in 24 h`,
      setting: extractorFix,
    });
  }
  if (x.ytPlay >= TRAILER_MIN) {
    findings.push({
      level: "warn",
      title: `YouTube trailers stop playing on TVs: ${x.ytPlay} in 24 h`,
      text: `${plural(x.ytPlay, "YouTube trailer")} resolved but then failed in the player (typically YouTube refusing the stream part-way, HTTP 403). The TV already retries once with a fresh address.`,
      evidence: `${x.ytPlay} play failures reported by TVs in 24 h`,
      setting: extractorFix,
    });
  }
  if (x.applePlay + x.appleResolve >= TRAILER_MIN) {
    findings.push({
      level: "warn",
      title: `Apple trailers fail on TVs: ${x.applePlay + x.appleResolve} in 24 h`,
      text: "The TVs could not play Apple's trailer playlists. Apple may have changed how its trailer streams are served; the TVs fall back to YouTube meanwhile.",
      evidence: `${x.applePlay} play failures, ${x.appleResolve} other failures reported by TVs in 24 h`,
    });
  }
  const api = [...(x.appleApi || new Map())];
  const appleErr = api.filter(([k]) => k.startsWith("apple:")).reduce((n, [, c]) => n + c, 0);
  if (appleErr >= 3) {
    findings.push({
      level: "warn",
      title: "Apple's trailer catalogue answers differently",
      text: `Apple's TV catalogue refused or answered in an unexpected shape ${appleErr} times in 24 h (${api.filter(([k]) => k.startsWith("apple:")).map(([k, c]) => `${k.slice(6)} ×${c}`).join(", ")}). Titles fall back to their YouTube trailer.`,
      evidence: `${appleErr} Apple catalogue errors in 24 h`,
      setting: "Open tv.apple.com in a browser, find any movie's page, and compare the uts-api request's utsk / sf / v parameters with APPLE_QS in src/media/trailers.js.",
    });
  }
  const wdErr = api.filter(([k]) => k.startsWith("wikidata:")).reduce((n, [, c]) => n + c, 0);
  if (wdErr >= 10) {
    findings.push({ level: "info", title: "Wikidata lookups failing", text: `${wdErr} Wikidata lookups failed in 24 h; those titles try again tomorrow and play their YouTube trailer meanwhile.` });
  }
  return findings;
};

const checkTrailers = async (ctx = {}) => {
  const now = ctx.now || Date.now();
  const signals = ctx.signals || require("../signals");
  const fail = signals.byKey("trailer-fail", DAY, now);
  const x = {
    ytResolve: fail.get("youtube:resolve") || 0,
    ytPlay: fail.get("youtube:play") || 0,
    appleResolve: fail.get("apple:resolve") || 0,
    applePlay: fail.get("apple:play") || 0,
    appleApi: signals.byKey("trailer-apple", DAY, now),
  };
  const findings = judgeTrailers(x);
  const apiN = [...x.appleApi.values()].reduce((a, b) => a + b, 0);
  return {
    status: findings.some((f) => f.level === "warn") ? "warn" : "ok",
    summary: `in 24 h TVs reported ${x.ytResolve} YouTube resolve and ${x.ytPlay} YouTube play failures, ${x.applePlay + x.appleResolve} Apple failures · ${apiN} Apple/Wikidata lookup errors`,
    findings,
  };
};

module.exports = {
  checkPlayback, checkSessions, checkTranscoding, checkDownloadStats, checkMemTrend, checkHelpers, checkTrailers, fileChangedAt,
  _internals: { judgeTrailers, TRAILER_MIN, judgePlayback, judgeSessions, judgeTranscoding, downloadNumbers, judgeDownloads, memTrend, stuckHelpers, watchSecIn, baselineDays, pruneDays, pathLine },
};
