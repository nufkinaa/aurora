// One search, step by step, the same on the TV (tv-native/src/searchFlow.ts mirrors this word
// for word; test/search-flow.test.js runs both). No imports.
// 
//  1. what the server has in memory, painted at once
//  2. `pending`: the waiting ask, for the live catalogue; the local cards stay
//     under "Searching the catalogue…", then "Still searching…"
//  3. `catalogFailed`, or the ask failed: a short pause and ONE more ask (the
//     late answer is kept on the server, so this one usually finds it)
//  4. settled: the cards, or what to say. A failure is said as a failure, with
//     a button, never as "No results"

const RETRY_AFTER_MS = 1500; // the pause before the one retry
const STILL_AFTER_MS = 3000; // "Searching the catalogue…" → "Still searching…"

export const SEARCH_TEXT = {
  searching: "Searching…",
  catalogue: "Searching the catalogue…",
  still: "Still searching…",
  unreachable: "Couldn't reach the catalogue — try again",
  partial: "Couldn't reach the catalogue — there may be more.",
  offline: "Couldn't reach the server — check the connection and try again.",
  retry: "Try again",
};
export const noResultsText = (q) => `No results for “${q}”`;
export const shortText = (q) => `Nothing in the library for “${q}”.`;

const hits = (r) => !!r && ((r.results || []).length > 0 || (r.related || []).length > 0);

// What the screen says once a search has settled:
//   null           the cards say it all
//   "offline"      the server itself did not answer
//   "unreachable"  nothing found, and the catalogue could not be asked
//   "partial"      cards, but the catalogue could not be asked
//   "short"        too few letters yet to ask the catalogue
//   "none"         a real "No results"
export const settleNote = ({ answer, failed = false, offline = false, committed = false, q = "", minLen = 3 }) => {
  if (offline || !answer) return "offline";
  if (failed) return hits(answer) ? "partial" : "unreachable";
  if (hits(answer)) return null;
  return !committed && String(q).length < minLen ? "short" : "none";
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// runSearch(steps) -> { answer, note, failed }, or null when `live()` says the search is no
// longer the one on screen.
//   ask({ wait, pin })   the server's search; throws when it fails
//   paint(answer, step)  step: "local" | "catalogue"
//   busy(text | null)    the line under the cards
export const runSearch = async ({
  ask, paint, busy, live, committed = false, q = "", minLen = 3,
  retryAfterMs = RETRY_AFTER_MS, stillAfterMs = STILL_AFTER_MS, sleep = pause,
}) => {
  busy(SEARCH_TEXT.searching);
  let r = null;
  try {
    r = await ask({ wait: false, pin: null });
  } catch {
    if (!live()) return null;
    busy(null);
    return { answer: null, note: "offline", failed: true };
  }
  if (!live()) return null;
  paint(r, "local");
  let failed = false;
  if (r && r.pending) {
    busy(hits(r) ? SEARCH_TEXT.catalogue : SEARCH_TEXT.searching);
    const still = setTimeout(() => { if (live()) busy(SEARCH_TEXT.still); }, stillAfterMs);
    try {
      for (let attempt = 0; ; attempt++) {
        let bad = false;
        let next = null;
        const pin = r.results && r.results[0] ? r.results[0].key || null : null;
        try {
          next = await ask({ wait: true, pin });
        } catch {
          bad = true;
        }
        if (!live()) return null;
        if (next) {
          r = next;
          paint(r, "catalogue");
          bad = !!r.catalogFailed;
        }
        if (!bad || attempt >= 1) {
          failed = bad;
          break;
        }
        busy(SEARCH_TEXT.still);
        await sleep(retryAfterMs);
        if (!live()) return null;
      }
    } finally {
      clearTimeout(still);
    }
  }
  busy(null);
  return { answer: r, note: settleNote({ answer: r, failed, committed, q, minLen }), failed };
};
