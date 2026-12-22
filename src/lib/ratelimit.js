// Per-client rate limits on the PUBLIC endpoints that cost something: the
// ones that ask an outside provider (search, catalogue, title pages, people,
// X-Ray, trailers, pictures fetched from a picture host, the web proxy) or
// burn CPU (subtitle Resync). Never on admin authentication, never on video.
//
// One token bucket per client per group: `burst` requests at once, refilled
// at `rate` per second. Generous on purpose — a person typing a search on a
// TV, scrolling Browse or opening title after title never gets near them;
// a script hammering the server does.
//
// WHO is a client: a signed-in device by its session (so a household behind
// one address is many clients), anyone else by address. The address is the
// socket's own, or X-Forwarded-For's first hop ONLY when the socket is the
// reverse proxy on this machine (a LAN device cannot pick its own address
// by sending the header). Loopback / private-LAN addresses get LAN_FACTOR
// times the allowance (a household on its own network).
//
// MODES (config.json "rateLimits"): "enforce" (the default, owner's decision
// 2026-10-18 — 429 with Retry-After; the website and the TV wait and ask
// again by themselves), "log" (the off-switch: nothing is refused, what WOULD
// have been is counted, shown on the admin Health card and said in the log,
// rate-limited), "off". Per group:
//   "rateLimits": { "mode": "enforce", "groups": { "search": { "rate": 8, "burst": 40, "mode": "log" } } }
//
// The admission lane (lib/admission.js) is a different thing: it orders the
// heavy requests already admitted so they take turns with everything else.
// This decides whether a client gets to make that many in the first place.
"use strict";
const netaddr = require("./netaddr");

// What is limited, and how much. ONLY the endpoints whose every call costs
// the server outside-provider work or heavy CPU; never Home, the library,
// Movies/Shows/My List, title pages, playback, progress, downloads, settings
// or a picture already kept (owner, 2026-10-18: "anything that is normal use
// should not be ever refused"). The numbers sit at least three times above a
// measured "power user" (tools/resilience/poweruser.js: screens every second,
// searches typed at 10 letters a second, ten title pages and person sheets in
// a row, the Movies grid flung) on both the website's and the TV's request
// patterns — docs/qa/server-round/RESILIENCE.md has the measured peaks.
const GROUPS = {
  // per second sustained, at once
  search: { rate: 40, burst: 120, label: "Search" },
  suggest: { rate: 30, burst: 120, label: "Search suggestions" },
  catalogue: { rate: 30, burst: 90, label: "Catalogue and discover" },
  person: { rate: 10, burst: 40, label: "People" },
  xray: { rate: 20, burst: 60, label: "X-Ray and trailers" },
  "img-fetch": { rate: 150, burst: 300, label: "Pictures fetched from a picture host (misses only)" },
  resync: { rate: 10, burst: 30, label: "Subtitle Resync" },
  proxy: { rate: 50, burst: 300, label: "Web proxy (the TV's built-in browser: a page is many requests)" },
};
const LAN_FACTOR = 4;
const MAX_KEYS = 20000;
const LOG_EVERY_MS = 60 * 1000;

// Which group a request belongs to (null: not limited). Method + path only.
const groupOf = (method, p) => {
  if (method === "GET") {
    if (p === "/api/search/suggest") return "suggest";
    if (p === "/api/search" || p === "/api/discover/search") return "search";
    if (p.startsWith("/api/discover/meta/")) return null; // a title page: never limited
    if (p === "/api/catalog" || p === "/api/catalog/genres" || p === "/api/discover" || p.startsWith("/api/discover/")) return "catalogue";
    if (p.startsWith("/api/person/")) return "person";
    if (p === "/api/xray" || p === "/api/trailer") return "xray";
    if (p === "/proxy") return "proxy";
  } else if (method === "POST") {
    if (p === "/api/subtitles/resync") return "resync";
  }
  return null;
};

let settingsCache = null;
let settingsAt = 0;
const readSettings = () => {
  const now = Date.now();
  if (settingsCache && now - settingsAt < 5000) return settingsCache;
  let raw;
  try { raw = require("../config").RATE_LIMITS; } catch { raw = undefined; }
  const mode = typeof raw === "string" ? raw : raw && typeof raw === "object" && raw.mode ? raw.mode : "enforce";
  const over = (raw && typeof raw === "object" && raw.groups && typeof raw.groups === "object") ? raw.groups : {};
  const groups = {};
  for (const [name, g] of Object.entries(GROUPS)) {
    const o = over[name] && typeof over[name] === "object" ? over[name] : {};
    groups[name] = {
      ...g,
      rate: Number(o.rate) > 0 ? Number(o.rate) : g.rate,
      burst: Number(o.burst) > 0 ? Number(o.burst) : g.burst,
      mode: ["log", "enforce", "off"].includes(o.mode) ? o.mode : ["log", "enforce", "off"].includes(mode) ? mode : "enforce",
    };
  }
  settingsCache = { mode: ["log", "enforce", "off"].includes(mode) ? mode : "enforce", groups };
  settingsAt = now;
  return settingsCache;
};

let authzLib = null;
const clientOf = (req) => {
  try {
    if (!authzLib) authzLib = require("./authz");
    const s = authzLib.sessionFor(req); // a LIVE session only: a made-up one is an address
    if (s && s.sessionKey) return { key: `s:${String(s.sessionKey).slice(0, 16)}`, lan: false, kind: "session" };
    if (s && s.profile) return { key: `p:${s.profile.id}`, lan: false, kind: "session" };
  } catch {}
  const a = netaddr.clientIp(req);
  return { key: `a:${a}`, lan: netaddr.isPrivate(a), kind: "address" };
};

const buckets = new Map(); // `${group}|${key}` -> { tokens, at }
const counts = {}; // group -> { allowed, refused, wouldRefuse, lastAt }
const said = new Map(); // group -> last log time
const countOf = (g) => counts[g] || (counts[g] = { allowed: 0, refused: 0, wouldRefuse: 0, lastRefusedAt: 0, clients: new Set() });

let clock = () => Date.now();

// Take one token. { ok, retryAfterSec, mode }
const take = (group, req) => {
  // the server asking itself (blur-up placeholders read /img/*): never counted
  try { if (require("./internalpass").ok(req)) return { ok: true, mode: "internal" }; } catch {}
  const st = readSettings();
  const g = st.groups[group];
  if (!g || g.mode === "off") return { ok: true, mode: "off" };
  const who = clientOf(req);
  const factor = who.lan ? LAN_FACTOR : 1;
  const rate = g.rate * factor;
  const burst = g.burst * factor;
  const k = `${group}|${who.key}`;
  const now = clock();
  let b = buckets.get(k);
  if (!b) {
    if (buckets.size >= MAX_KEYS) sweep(now, true);
    b = { tokens: burst, at: now };
    buckets.set(k, b);
  } else {
    b.tokens = Math.min(burst, b.tokens + ((now - b.at) / 1000) * rate);
    b.at = now;
  }
  const c = countOf(group);
  if (b.tokens >= 1) {
    b.tokens -= 1;
    c.allowed++;
    return { ok: true, mode: g.mode };
  }
  // (at most 5 s: the website waits up to 5, the TV up to 10, before asking again)
  const retryAfterSec = Math.min(5, Math.max(1, Math.ceil((1 - b.tokens) / rate)));
  c.lastRefusedAt = now;
  if (c.clients.size < 1000) c.clients.add(who.key);
  if (g.mode === "enforce") c.refused++;
  else c.wouldRefuse++;
  // one line per group per minute, whatever the flood
  if (now - (said.get(group) || 0) > LOG_EVERY_MS) {
    said.set(group, now);
    console.warn(`[ratelimit] ${g.mode === "enforce" ? "refused" : "would refuse (log mode)"} ${group}: a ${who.kind === "session" ? "signed-in device" : who.lan ? "LAN address" : "address"} over ${g.burst * factor} at once / ${g.rate * factor} a second (refused so far: ${c.refused}, would have: ${c.wouldRefuse})`);
  }
  return { ok: g.mode !== "enforce", mode: g.mode, retryAfterSec, over: true };
};

const refuse = (res, group, retryAfterSec) => {
  if (res.headersSent) return;
  res.setHeader("Retry-After", String(retryAfterSec));
  res.status(429).json({ error: `Too many requests — try again in ${retryAfterSec} s.`, retryAfter: retryAfterSec, limit: group });
};

// Express middleware: every limited group, by path.
const middleware = (req, res, next) => {
  const group = groupOf(req.method, req.path);
  if (!group) return next();
  const r = take(group, req);
  if (r.ok) return next();
  refuse(res, group, r.retryAfterSec);
};

// A full bucket is the same as no bucket: forget it.
const sweep = (now = clock(), hard = false) => {
  const st = readSettings();
  for (const [k, b] of buckets) {
    const g = st.groups[k.slice(0, k.indexOf("|"))];
    const idleSec = (now - b.at) / 1000;
    if (!g || idleSec * g.rate + b.tokens >= g.burst || (hard && idleSec > 10)) buckets.delete(k);
  }
  if (hard && buckets.size >= MAX_KEYS) buckets.clear();
};
const timer = setInterval(() => sweep(), 60 * 1000);
timer.unref?.();

const status = () => {
  const st = readSettings();
  const groups = Object.entries(st.groups).map(([name, g]) => {
    const c = counts[name] || { allowed: 0, refused: 0, wouldRefuse: 0, lastRefusedAt: 0, clients: new Set() };
    return { group: name, label: g.label, mode: g.mode, rate: g.rate, burst: g.burst, allowed: c.allowed, refused: c.refused, wouldRefuse: c.wouldRefuse, clientsOver: c.clients.size, lastRefusedAgoMs: c.lastRefusedAt ? clock() - c.lastRefusedAt : null };
  });
  return { mode: st.mode, lanFactor: LAN_FACTOR, buckets: buckets.size, groups };
};

const _reset = () => { buckets.clear(); for (const k of Object.keys(counts)) delete counts[k]; said.clear(); settingsCache = null; };

module.exports = {
  middleware, take, refuse, groupOf, status, GROUPS,
  _internals: { buckets, clientOf, sweep, readSettings, _reset, setClock: (fn) => { clock = fn || (() => Date.now()); } },
};
