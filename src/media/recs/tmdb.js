// The recommender's one door to TMDB: paced, retried once, counted (stats()).
//
// Pacing is global: at most one request every GAP_MS however many callers are
// waiting. A first index build is a couple of thousand calls and must not look like
// a burst. Somebody who waits for one answer does not stand in that line: getNow().
const config = require("../../config");

const TMDB = "https://api.themoviedb.org/3";
const GAP_MS = 110; // ~9 requests a second, well under TMDB's limit
let nextAt = 0;
const counters = { calls: 0, ok: 0, failed: 0, since: Date.now(), byDay: {} };

const hasKey = () => !!config.TMDB_KEY;

const slot = async () => {
  const now = Date.now();
  const at = Math.max(now, nextAt);
  nextAt = at + GAP_MS;
  if (at > now) await new Promise((r) => setTimeout(r, at - now));
};

// Injectable so tests never touch the network. lib/upstream.js brings the timeout,
// TMDB's fair share and the breaker; the only retry is this module's own, below.
const defaultFetch = (url, init) => require("../../lib/upstream").fetch(url, { ...init, retries: 0 });
let fetchImpl = defaultFetch;
const setFetch = (fn) => { fetchImpl = fn || defaultFetch; };

const get = async (pathname, params = "", attempt = 0, now = false) => {
  if (!config.TMDB_KEY) throw new Error("tmdb: no key");
  if (!now) await slot();
  const day = new Date().toISOString().slice(0, 10);
  counters.calls++;
  counters.byDay[day] = (counters.byDay[day] || 0) + 1;
  let res;
  try {
    const url = `${TMDB}/${pathname}?api_key=${config.TMDB_KEY}${params}`;
    const asked = fetchImpl(url, fetchImpl === defaultFetch ? { timeoutMs: 9000 } : { signal: AbortSignal.timeout(9000) });
    if (now) require("../../lib/upstream").hurry(url);
    res = await asked;
  } catch (err) {
    if (attempt < 1) return get(pathname, params, attempt + 1, now);
    counters.failed++;
    throw err;
  }
  if (fetchImpl !== defaultFetch) { try { require("../../lib/signals").provider(TMDB, res.status); } catch {} }
  if ((res.status === 429 || res.status >= 500) && attempt < 1) {
    await new Promise((r) => setTimeout(r, 600));
    return get(pathname, params, attempt + 1, now);
  }
  if (!res.ok) {
    counters.failed++;
    const err = new Error(`tmdb ${res.status}`);
    err.status = res.status;
    throw err;
  }
  counters.ok++;
  return res.json();
};

const getNow = (pathname, params) => get(pathname, params, 0, true);

const stats = () => {
  const days = Object.keys(counters.byDay).sort();
  for (const d of days.slice(0, -7)) delete counters.byDay[d];
  return { ...counters, byDay: { ...counters.byDay } };
};

module.exports = { get, getNow, hasKey, stats, setFetch };
