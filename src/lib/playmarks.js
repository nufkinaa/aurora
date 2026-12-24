// Playback marks, kept as numbers.
//
// The web player and the TV app post a mark at every step of a play — mount,
// which path was taken, the first frame, a stall, the end of a stall, an
// error (routes/api.js /api/play-mark/:id, which also writes the "[play] …"
// log line, unchanged). Here the same marks are folded into ONE small record
// per play, in a bounded list, so the healer can answer with statistics —
// how long films take to start by path, how often a start fails, stalls per
// hour watched, which title is behind most failures — without re-reading the
// text log. Memory only: a day's worth at most; the healer keeps the daily
// totals it compares against (healer-checks/stats.js).
"use strict";
const { pct } = require("./util");

const MAX_PLAYS = 1500;
const KEEP_MS = 26 * 3600 * 1000;
const SAME_PLAY_MS = 6 * 3600 * 1000; // marks this long after a mount still belong to it
const START_GRACE_MS = 60 * 1000; // a mount with no first frame after this long failed to start
const CARD_AGAIN_MS = 60 * 1000; // the website tries again every 30 s behind its error card: one failure

const plays = []; // oldest first
const latest = new Map(); // `${ip}|${id}|${user agent}` -> play (two devices of one home, one film: two plays)

// The apps say what they are (their requests carry okhttp's user-agent,
// which reads as a TV below): "tv" the TV app, "phone" the phone app.
const appOf = (app) => (app === "tv" || app === "phone" ? app : "web");
const deviceOf = (ua, app) => {
  const s = String(ua || "");
  if (app === "phone") return "phone";
  if (app === "tv" || /Android TV|AFT[A-Z]|BRAVIA|SmartTV|Smart-TV|Tizen|Web0S|GoogleTV|okhttp/i.test(s)) return "tv";
  if (/Mobi|iPhone|iPad|iPod|Android/i.test(s)) return "phone";
  return "desktop";
};

const prune = (now) => {
  let drop = 0;
  while (drop < plays.length && (plays.length - drop > MAX_PLAYS || now - plays[drop].at > KEEP_MS)) drop++;
  if (!drop) return;
  for (const p of plays.splice(0, drop)) if (latest.get(p.key) === p) latest.delete(p.key);
};

const gaveUp = (p, now) => { p.errors++; p.errMsg = "playback stopped after a stall"; p.stallOpenAt = now; };

// One mark from a client. `extra` is the rest of the posted body.
const record = ({ id, name, ms = 0, extra = {}, ip = "", ua = "", now = Date.now() }) => {
  if (!id || !name) return null;
  const key = `${ip}|${id}|${ua || ""}`;
  let p = latest.get(key);
  if (name === "mount" || !p || now - p.at > SAME_PLAY_MS) {
    p = {
      key, id: String(id), ip, ua, at: now - (name === "mount" ? 0 : ms || 0), mounted: name === "mount",
      app: appOf(extra.app), device: deviceOf(ua, extra.app), path: appOf(extra.app) !== "web" ? appOf(extra.app) : null,
      ffMs: null, stalls: 0, stallOpenAt: 0, cardAt: 0, errors: 0, errMsg: null, lastAt: now, lastName: name,
    };
    plays.push(p);
    latest.set(key, p);
    prune(now);
    if (name === "mount") return p;
  }
  p.lastAt = now;
  p.lastName = name;
  // (the native player — TV or phone — is its own path: it plays the file
  // itself, so the site's direct/jit/transcode split does not apply)
  if (extra.app === "tv" || extra.app === "phone") { p.app = extra.app; p.device = extra.app; p.path = extra.app; }
  if (name === "path" && typeof extra.path === "string" && p.app === "web") p.path = extra.path.slice(0, 12);
  else if (name === "first-frame") {
    if (p.ffMs == null) p.ffMs = Math.max(0, Number(ms) || 0);
    if (!p.path) p.path = String(extra.jit) === "true" ? "jit" : String(extra.transcode) === "true" ? "transcode" : "direct";
    else if (p.app === "web" && p.path === "direct" && String(extra.transcode) === "true") p.path = "transcode";
    p.stallOpenAt = 0;
  } else if (name === "stall") {
    // the web player reports the stages of ONE stall (nudge → rebuild → card);
    // only the first is a new stall, and "card" means it gave up
    const stage = extra.stage ? String(extra.stage) : "";
    // (`seek`: a slow seek, which the TV app tells apart — a wait, not a stall)
    const bySeek = String(extra.seek) === "true";
    if (!stage || stage === "nudge") { if (!bySeek) p.stalls++; p.stallOpenAt = now; }
    if (stage === "card") gaveUp(p, now);
  } else if (name === "stall-card") gaveUp(p, now); // (the apps' word for that stage)
  else if (name === "stall-end") p.stallOpenAt = 0;
  else if (name === "media-error" && extra.did === "card" && p.app === "web") {
    // the website's word for "gave up" (the apps say "error")
    if (!(now - p.cardAt < CARD_AGAIN_MS)) { p.errors++; p.errMsg = "the player gave up"; }
    p.cardAt = now;
    p.stallOpenAt = p.stallOpenAt || now;
  } else if (name === "error") { p.errors++; p.errMsg = String(extra.m || "error").slice(0, 60); p.stallOpenAt = p.stallOpenAt || now; }
  return p;
};

// Was a device at this address in trouble moments ago — a stall that never ended, or an
// error — when its session closed? (telemetry asks, to mark an abnormal end.) Each device
// stands where its newest play stands: another one's film says nothing about it.
const troubledJustNow = (ip, now = Date.now(), withinMs = 120000) => {
  const seen = new Set();
  for (let i = plays.length - 1; i >= 0 && now - plays[i].lastAt <= SAME_PLAY_MS; i--) {
    const p = plays[i];
    if (p.ip !== ip || seen.has(p.ua)) continue;
    seen.add(p.ua);
    if (now - p.lastAt <= withinMs && (p.stallOpenAt || p.lastName === "error")) return true;
  }
  return false;
};

// PURE: a list of play records -> the numbers. `sinceMs` is the window.
const summarize = (list, now = Date.now(), sinceMs = 24 * 3600 * 1000) => {
  const inWin = list.filter((p) => now - p.at <= sinceMs);
  const out = {
    plays: 0, started: 0, startFailures: 0, stalls: 0, errors: 0,
    byPath: {}, // path -> { n, p50, p90 }
    byDevice: {}, // tv|phone|desktop -> { plays, startFailures, stalls, errors }
    failuresByTitle: {}, // id -> failures (start failures + errors)
    ttff: { p50: null, p90: null },
  };
  const ms = {};
  const all = [];
  for (const p of inWin) {
    const dev = (out.byDevice[p.device] = out.byDevice[p.device] || { plays: 0, startFailures: 0, stalls: 0, errors: 0 });
    out.stalls += p.stalls;
    out.errors += p.errors;
    dev.stalls += p.stalls;
    dev.errors += p.errors;
    let failed = p.errors;
    if (p.mounted) {
      out.plays++;
      dev.plays++;
      if (p.ffMs != null) {
        out.started++;
        const k = p.path || "direct";
        (ms[k] = ms[k] || []).push(p.ffMs);
        all.push(p.ffMs);
      } else if (now - p.at > START_GRACE_MS) {
        out.startFailures++;
        dev.startFailures++;
        failed++;
      }
    }
    if (failed) out.failuresByTitle[p.id] = (out.failuresByTitle[p.id] || 0) + failed;
  }
  for (const [k, arr] of Object.entries(ms)) out.byPath[k] = { n: arr.length, p50: pct(arr, 50), p90: pct(arr, 90) };
  out.ttff = { p50: pct(all, 50), p90: pct(all, 90) };
  return out;
};

// ---------- start-ups, step by step (the "start-up" mark) ----------
// One per play that reached its first frame, from the website
// (public/js/startline.js) and the TV app (tv-native/src/startline.ts): the
// moments after the press on Play at which each step was done. Kept apart
// from the plays above (a torrent's start has no mount mark, a saved copy's
// none of the others), bounded like them. The admin's How well it plays → Slow
// starts reads them: how long starts take by path, and for the slow ones,
// WHICH STEP took the time.
const STEPS = ["open", "item", "history", "probe", "mount", "decide", "claim", "ask", "byte", "tracks", "sound", "picture", "frame"];
const SLOW_START_MS = 6000;
const MAX_STARTS = 600;
const starts = []; // oldest first
const parseSteps = (text) => {
  const out = [];
  let prev = 0;
  for (const part of String(text || "").split(",").slice(0, 14)) {
    const [n, v] = part.split(":");
    const ms = parseInt(v, 10);
    if (!STEPS.includes(n) || !Number.isFinite(ms) || ms < 0 || ms > 3600000) continue;
    out.push([n, Math.max(prev, ms)]);
    prev = Math.max(prev, ms);
  }
  return out;
};
// `srvSide`: what the server itself did for this start (lib/starttrace.js of)
// — kept as the few numbers the admin's line shows.
const SRV_KEYS = ["pl", "init", "k", "segAt", "seg", "n", "slow"];
const srvOf = (t) => {
  if (!t || typeof t !== "object") return null;
  const out = {};
  for (const k of SRV_KEYS) if (Number.isFinite(t[k])) out[k] = Math.max(0, Math.round(t[k]));
  if (t.made != null) out.made = !!t.made;
  if (t.top) out.top = true;
  return Object.keys(out).length ? out : null;
};
const recordStart = ({ id, extra = {}, ip = "", ua = "", srvSide = null, now = Date.now() }) => {
  const steps = parseSteps(extra.steps);
  if (!id || !steps.length) return null;
  let slow = null;
  let slowMs = -1;
  let prev = 0;
  for (const [n, ms] of steps) { if (ms - prev > slowMs) { slowMs = ms - prev; slow = n; } prev = ms; }
  const total = steps[steps.length - 1][1];
  const app = appOf(extra.app);
  const s = {
    at: now, id: String(id), ip, app, device: deviceOf(ua, extra.app),
    path: String(extra.path || "").replace(/[^a-z0-9-]/gi, "").slice(0, 12) || null,
    total, slow, slowMs, steps,
    seg: Number.isFinite(parseInt(extra.seg, 10)) ? parseInt(extra.seg, 10) : null,
    pl: Number.isFinite(parseInt(extra.pl, 10)) ? parseInt(extra.pl, 10) : null,
    ahead: Math.max(0, parseInt(extra.ahead, 10) || 0), // KB the TV's head start had brought (tv-native playback/ahead.ts)
    srvSide: srvOf(srvSide),
  };
  starts.push(s);
  while (starts.length > MAX_STARTS || (starts.length && now - starts[0].at > KEEP_MS)) starts.shift();
  return s;
};
// PURE: start records -> { n, p50, p90, byPath, slow: { n, byStep }, stepP50, recent }
const startSummary = (list = starts, now = Date.now(), sinceMs = 24 * 3600 * 1000) => {
  const win = list.filter((s) => now - s.at <= sinceMs);
  const totals = win.map((s) => s.total);
  const byPath = {};
  for (const s of win) {
    const way = (s.path || "?") + (s.ahead ? "+ahead" : "");
    (byPath[way] = byPath[way] || []).push(s.total);
  }
  const gaps = {};
  for (const s of win) {
    let prev = 0;
    for (const [n, ms] of s.steps) { (gaps[n] = gaps[n] || []).push(ms - prev); prev = ms; }
  }
  const slowOnes = win.filter((s) => s.total >= SLOW_START_MS);
  const byStep = {};
  for (const s of slowOnes) byStep[s.slow] = (byStep[s.slow] || 0) + 1;
  return {
    n: win.length,
    p50: pct(totals, 50), p90: pct(totals, 90),
    byPath: Object.fromEntries(Object.entries(byPath).map(([k, a]) => [k, { n: a.length, p50: pct(a, 50), p90: pct(a, 90) }])),
    stepP50: Object.fromEntries(STEPS.filter((k) => gaps[k]).map((k) => [k, { p50: pct(gaps[k], 50), p90: pct(gaps[k], 90) }])),
    slow: { n: slowOnes.length, overMs: SLOW_START_MS, byStep },
    recent: slowOnes.slice(-12).reverse().map((s) => ({ at: s.at, id: s.id, app: s.app, device: s.device, path: s.path, total: s.total, slow: s.slow, slowMs: s.slowMs, steps: s.steps, seg: s.seg, pl: s.pl, srvSide: s.srvSide || null })),
  };
};

const list = () => plays;
const _reset = () => { plays.length = 0; latest.clear(); starts.length = 0; };

module.exports = { record, summarize, troubledJustNow, list, _reset, recordStart, startSummary, SLOW_START_MS };
