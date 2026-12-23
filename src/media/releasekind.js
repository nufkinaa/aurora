// What kind of copy a release is, read off its name. Two things make it a poor pick:
//   PRE-RELEASE  filmed in a cinema (CAM, TS / TELESYNC), copied off a cinema
//                print (TC), an awards screener (SCR), or an early "HC" copy.
//                Never started by itself; listed last, marked, asked first.
//   BURNED-IN    subtitles painted into the picture (HC, HARDSUB, KORSUB…).
//                Below every clean copy and marked.
// The name is cut into tokens. When a year is there, only what comes AFTER the last
// one counts: a film may be called "Cam" or "TS Eliot". Short markers that are also
// ordinary letters count only in capitals, and never a piece of a word: "Camille",
// "DTS", ".ts" are not markers.
"use strict";

const SPLIT = /[\s._\-[\](){}+,~/\\|]+/;
const YEAR = /^(?:19|20)\d{2}$/;

// kind → the badge and the sentence every client shows (one wording on the
// website and on the TV — the server sends them, the clients print them)
const WORDS = Object.freeze({
  cam: { badge: "CAM", warning: "CAM — filmed in a cinema" },
  telesync: { badge: "TS", warning: "TS — recorded in a cinema" },
  telecine: { badge: "TC", warning: "TC — copied from a cinema reel" },
  screener: { badge: "SCREENER", warning: "Screener — an early preview copy" },
  hc: { badge: "HC", warning: "HC — an early copy with subtitles burned in" },
});
const HARDSUB_WORDS = Object.freeze({ badge: "BURNED-IN SUBS", warning: "Subtitles burned into the picture" });

// token → pre-release kind. `cs`: capitals only. `strong`: a word no film's title
// uses, so it counts even before the year; the others only after it.
const PRE = [
  { kind: "cam", cs: /^CAM$/ },
  { kind: "cam", ci: /^(?:HD|HQ|NEW)?CAM(?:RIP)?$/i, not: /^CAM$/i, strong: true },
  { kind: "telesync", cs: /^TS$/ },
  { kind: "telesync", ci: /^(?:HD|HQ)TS(?:RIP)?$/i, strong: true },
  { kind: "telesync", ci: /^TSRIP$/i, strong: true },
  { kind: "telesync", ci: /^TELESYNCH?$/i, strong: true },
  { kind: "telesync", ci: /^P(?:RE)?DVD(?:RIP)?$/i, strong: true },
  { kind: "telecine", cs: /^TC$/ },
  { kind: "telecine", ci: /^HDTC$/i, strong: true },
  { kind: "telecine", ci: /^TELECINE$/i, strong: true },
  { kind: "screener", ci: /^SCR$/i },
  { kind: "screener", ci: /^(?:DVD|BD|WEB|HD)SCR$/i, strong: true },
  { kind: "screener", ci: /^(?:DVD|BD|WEB)?SCREENERS?$/i, strong: true },
];
// burned-in subtitles: one token that says it (strong: anywhere)…
const HARD_ONE = /^(?:HARDSUBS?|HARDSUBBED|HARDCODED|HARDCODE|HARDCODEDSUBS?|KORSUBS?|KORSUBBED|HCSUBS?)$/i;
// …or two that say it together ("Hard Sub", "KOR SUB"), after the year
const HARD_TWO = [
  [/^HARD$/i, /^(?:SUBS?|SUBBED|CODED)$/i],
  [/^KOR$/i, /^(?:SUBS?|SUBBED)$/i],
];

// Every line of a Torrentio `title` that is a name (not the 👤 / 💾 / ⚙️ line
// or the flags), plus the quality line of `name` ("CAM", "SCR", "TeleSync").
const namesOf = (name, title) => {
  const lines = String(title || "").split("\n").map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/[\u{1F464}\u{1F4BE}⚙]/u.test(l) && !/^[\u{1F1E6}-\u{1F1FF}\s/|]+$/u.test(l));
  const quality = String(name || "").split("\n").slice(1).map((l) => l.trim()).filter(Boolean);
  return { lines, quality };
};

// One name → its tokens, and where the film's own title ends (just after the
// last year token; 0 when there is no year — then every token counts fully).
const tokensOf = (line) => {
  const tokens = String(line || "").split(SPLIT).filter(Boolean);
  let last = -1;
  tokens.forEach((t, i) => { if (YEAR.test(t)) last = i; });
  return { tokens, from: last + 1 };
};

const preKindOf = (token, strongOnly) => {
  for (const r of PRE) {
    if (strongOnly && !r.strong) continue;
    if (r.cs && r.cs.test(token)) return r.kind;
    if (r.ci && r.ci.test(token) && !(r.not && r.not.test(token))) return r.kind;
  }
  return null;
};

// One name → { prerelease: kind | null, hardsub: boolean }
const readName = (line) => {
  const { tokens, from } = tokensOf(line);
  let prerelease = null;
  let hardsub = false;
  // the first marker wins, but a real cinema copy outranks "HC"
  const take = (k) => { if (k && (!prerelease || prerelease === "hc")) prerelease = k; };
  tokens.forEach((t, i) => {
    if (HARD_ONE.test(t)) { hardsub = true; return; }
    if (i < from) { take(preKindOf(t, true)); return; } // still the film's own name
    if (t === "HC") { hardsub = true; take("hc"); return; }
    const next = tokens[i + 1];
    if (next && HARD_TWO.some(([a, b]) => a.test(t) && b.test(next))) { hardsub = true; return; }
    // (also as two words: "Cam Rip", "Pre-DVDRip", "Tele-Sync"; "Film 2020 HD.ts" is a file's ending)
    take(preKindOf(t, false) || (next && t.length > 1 && next !== "ts" ? preKindOf(t + next, true) : null));
  });
  return { prerelease, hardsub };
};

// Torrentio's `name` (provider \n quality) and `title` (release \n file …) → what kind of copy it is.
//   { prerelease: "cam" | "telesync" | "telecine" | "screener" | "hc" | null,
//     hardsub, cam (any pre-release: the field clients read),
//     badge, warning }
const classify = (name, title) => {
  const { lines, quality } = namesOf(name, title);
  let prerelease = null;
  let hardsub = false;
  for (const line of lines) {
    const r = readName(line);
    if (r.hardsub) hardsub = true;
    if (r.prerelease && (!prerelease || prerelease === "hc")) prerelease = r.prerelease;
  }
  // Torrentio's own quality word ("CAM", "SCR", "TeleSync", "TeleCine") is
  // never a film's title: read whole, in any case
  for (const q of quality) {
    for (const t of q.split(SPLIT).filter(Boolean)) {
      const k = /^cam$/i.test(t) ? "cam" : /^ts$/i.test(t) ? "telesync" : /^tc$/i.test(t) ? "telecine" : preKindOf(t);
      if (k && (!prerelease || prerelease === "hc")) prerelease = k;
    }
  }
  const words = prerelease ? WORDS[prerelease] : hardsub ? HARDSUB_WORDS : null;
  return {
    prerelease,
    hardsub,
    cam: !!prerelease,
    badge: words ? words.badge : null,
    warning: words ? words.warning : null,
  };
};

// Sort weight: 0 a clean copy, 1 burned-in subtitles, 2 a pre-release copy.
const tierOf = (s) => (s && (s.cam || s.prerelease) ? 2 : s && s.hardsub ? 1 : 0);

// Can this source be the one picked FOR someone (the ★ Best, a download that
// starts by itself, "Save & watch")? Never a pre-release copy, never a dub.
const pickable = (s) => !!s && !s.cam && !s.prerelease && !s.dubbed;

// The lists hold other films too, put under this one by mistake ("Megamind … Button of Doom, 2010" among the
// copies of "The Curious Case of Benjamin Button", 2008). One is told by both signs together: fewer than half
// of the title's words in its names, and a year that is not the film's (a year's difference is none). A
// translated name with the right year, or with no year at all, stays.
const SMALL_WORDS = new Set(["the", "a", "an", "of", "and", "in", "on", "at", "to", "for", "with"]);
const plainWords = (s) => String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const isOtherFilm = (names, { titles = [], year = null } = {}) => {
  const words = new Set(plainWords(names));
  const wanted = titles.map((t) => { const all = [...new Set(plainWords(t))]; const own = all.filter((w) => !SMALL_WORDS.has(w)); return own.length ? own : all; }).filter((w) => w.length);
  if (!wanted.length || !year) return false;
  if (wanted.some((w) => w.filter((x) => words.has(x)).length * 2 >= w.length)) return false;
  const years = [...words].filter((w) => /^(19|20)\d\d$/.test(w)).map(Number);
  return years.length > 0 && !years.some((y) => Math.abs(y - year) <= 1);
};

module.exports = { classify, tierOf, pickable, isOtherFilm, WORDS, _internals: { tokensOf, readName, namesOf } };
