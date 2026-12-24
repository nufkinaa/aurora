// ONE search for the website and the apps. Every title (library, cached catalogue,
// live catalogue) is one document, scored by HOW WELL IT MATCHES, in one list:
//
//   tier  what matched                                   example ("dune")
//   1000  the title, exactly: case, accents, punctuation, a leading the/a/an,
//         spacing ("walle"), numerals ("part 2", "se7en", "rocky 5"), dr / doctor
//         and an optional year ("dune 2021") aside       Dune
//    995  its start and its number                       John Wick: Chapter 2 ("john wick 2")
//    900  the title starts with the query                Dune: Part Two, Dunkirk ("dun")
//    890  one slip away from a title in the library, or from the catalogue's
//         own first answer for these letters             "tory" → Troy
//    820  the query is a run of whole words inside the title    Children of Dune
//    800  every query word is a whole word of the title, any order
//    760  every query word starts a word of the title    "thursday club"
//    700  the title contains the query mid-word (3+ letters)
//    650  a typo of the whole title (Damerau-Levenshtein 1; 2 from 8 letters)
//    600  every query word is a typo of / is inside a title word
//    580  a typo in a title you are still typing ("incpet")
//    520  an episode is called exactly that     500 starts with / 480 contains the words
//    420  a cast or crew name, exactly          400 part of the name / 380 a typo of it
//    360  a character's name
//    200  every query word is in the synopsis or the genres
//   the right name with the wrong year ("dune 1984" → Dune 2021): tier − 250
//   the right name with a number it does not have ("shrek 1" → Shrek): 650, its start 600
//   an alternate title (the official Hebrew name too): the same
// A query in Hebrew letters is also compared with the English titles by SOUND (media/hebrew.js):
//    870  the whole title, sound for sound            "בריקינג בד" → Breaking Bad
//    850  the start of the title                      "ספייד" → Spider-Man
//    780  a later word of the title                   "פוטר" → Harry Potter
//    640 / 600  the whole title / its start, with a slip
//
// Inside a tier: the year you typed, the library before the catalogue, popularity,
// the literal spelling, the shorter title, the newer one.
//
// WHILE TYPING, a half-typed word is often a real title nobody means ("reach" is two
// obscure films, and the library has Reacher). So an exact name that is NOT notable
// moves down from 1000, behind the notable titles that start with the letters.
// NOTABLE = in the library, in the trending cache, well known (media/wellknown.js),
// or 1,000+ TMDB votes.
//
// When the title was named exactly, typo and synopsis matches are dropped, and a
// RELATED tail follows, kept apart in the answer (the franchise, "more like this",
// the cast's other titles).
const path = require("path");
const config = require("../config");
const scanner = require("./scanner");
const discover = require("./discover");
const { JsonStore } = require("../lib/jsonstore");
const slices = require("../lib/slices");
const { listEntry } = require("../lib/util");
// Imports that have to stay inside functions (circular), asked for once
// instead of on every call — lib/lazy.js has the why.
const lazy = require("../lib/lazy");
const identityLib = lazy(require, "./identity");
const imdbLib = lazy(require, "./imdb");
const wellknownLib = lazy(require, "./wellknown");
const powerLib = lazy(require, "../lib/power");
const similarLib = lazy(require, "./similar");
const { norm: baseNorm } = require("./searchindex")._internals;
const heb = require("./hebrew");
const scores = require("./scores");
const hetitlesLib = lazy(require, "./hetitles");

// ---------- normalisation ----------
// (Hebrew: no vowel points or geresh, final letters folded — media/hebrew.js)
// (most names are plain words and need none of it: tens of thousands an index)
const PLAIN = /^[A-Za-z0-9]+(?: [A-Za-z0-9]+)*$/;
const norm = (s) => {
  const text = String(s || "");
  return PLAIN.test(text) ? text.toLowerCase() : baseNorm(heb.fold(text).replace(/&|(?<=\s)\+(?=\s)/g, " and "));
};
const ARTICLES = new Set(["the", "a", "an"]);
const ROMAN = { __proto__: null, ii: "2", iii: "3", iv: "4", vi: "6", vii: "7", viii: "8", ix: "9" };
// (no prototype: people do type "constructor")
const SHORT = { __proto__: null, dr: "doctor", mr: "mister", st: "saint", vol: "volume", pt: "part", vs: "versus", v: "versus" };
const LEET = { 0: "o", 1: "i", 3: "e", 4: "a", 5: "s", 7: "v" };
// "ii" → 2, "two" → 2, "se7en" → seven → 7: applied to the query AND the title, so
// either spelling finds either. A digit only reads as a letter INSIDE a word (r2d2,
// 3d and 10th stay as they are).
// (a name does not begin with a Roman numeral: "vi" is somebody typing "Vikings"; and a short form
// stands before a word: "st" alone is somebody typing "Stranger Things")
const canonWord = (w, i, all) => {
  if (ROMAN[w] && i !== 0) return ROMAN[w];
  const x = /^[a-z]+\d[a-z]+$/.test(w) ? w.replace(/\d/, (d) => LEET[d] || d) : w;
  return SHORT[x] && i < all.length - 1 && (x !== "v" || i > 0) ? SHORT[x] : x;
};
// A number of several words is one number ("twenty eight", "one hundred and one", "nineteen eighty four"),
// read as the microphone's are (media/spoken.js).
const canonWords = (words) => {
  const all = words.map(canonWord);
  const { enNumber } = spokenLib()._internals;
  const out = [];
  for (let i = 0; i < all.length;) {
    const n = enNumber(all, i) || (all[i] === "hundred" ? { value: 100, end: i + 1 } : null); // ("a hundred years")
    out.push(n ? String(n.value) : all[i]);
    i = n ? n.end : i + 1;
  }
  return out;
};
// What only the capitals and the dots of a title say, gone once it is words: a V, an X or an I at the
// end of a name, or of its part before a colon or a dash, is a number ("Rocky V", "Star Wars: Episode
// I - …"), and initials are one word ("E.T.", "S.H.I.E.L.D.").
const LONE = { I: "1", V: "5", X: "10" };
const spellOut = (text) => text
  .replace(/(?<![\p{L}\p{N}])(?:\p{L}\.)+\p{L}(?![\p{L}\p{N}])\.?/gu, (m) => m.replace(/\./g, ""))
  .replace(/(?<=[^\s&] )[IVX](?=$|[:,]| [-–—(])/g, (c) => LONE[c]);
// One spelling of a title or a query, ready to compare:
//   s the words, w the word list, a without a leading article,
//   q squashed (no spaces), aq squashed without the article
//   m which letters it has (a bit each), am the same without the article,
//   wm the same per word, d its digits
// The masks answer "can this even be a typo of that?" without the edit distance: an
// edit adds at most one letter the other side does not have.
const maskOf = (str) => {
  let m = 0;
  for (let i = 0; i < str.length; i++) {
    const c = str.charCodeAt(i);
    m |= c >= 97 && c <= 122 ? 1 << (c - 97) : c >= 48 && c <= 57 ? 1 << (26 + ((c - 48) % 5))
      // (a Hebrew letter: a bit of its own among Hebrew words — it may share one
      // with a Latin letter, which only ever makes the "can this match" test looser)
      : c >= 0x5d0 && c <= 0x5ea ? 1 << ((c - 0x5d0) % 26) : 1 << 31;
  }
  return m;
};
const bits = (x) => {
  x = x - ((x >>> 1) & 0x55555555);
  x = (x & 0x33333333) + ((x >>> 2) & 0x33333333);
  return (((x + (x >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
};
// The Hebrew article is a letter, not a word: "הסנדק" is "the Godfather". Set aside
// like "the", but not when a vowel letter follows the ה: that is an h ("הארי" is
// Harry, not "the Arry").
const HE_ARTICLE = /^ה[^אועי]/;
const mkView = (words) => {
  let aw = words.length > 1 && ARTICLES.has(words[0]) ? words.slice(1) : words;
  if (aw === words && words.length && words[0].length >= 4 && HE_ARTICLE.test(words[0])) aw = [words[0].slice(1), ...words.slice(1)];
  const s = words.join(" ");
  const q = words.join("");
  const m = maskOf(q);
  const same = aw === words; // (no article: one string for both, not two)
  const aq = same ? q : aw.join("");
  return { s, w: words, a: same ? s : aw.join(" "), q, aq, m, am: same ? m : maskOf(aq), wm: words.map(maskOf), d: q.replace(/\D+/g, ""), slips: -1 };
};
// "se7" is the start of Se7en / Seven: the digit read as its letter, with the word
// left a word (canonWord goes on to "7", which only a finished word can match).
// Compared without typo tolerance.
const leetWord = (w) => (/^[a-z]{2,}\d[a-z]*$/.test(w) ? w.replace(/\d/, (d) => LEET[d] || d) : w);
const scriptOf = (n) => {
  const he = /[א-ת]/.test(n);
  const la = /[a-z]/.test(n);
  if (/[^\x00-\x7f֐-׿]/.test(n)) return he || la ? null : "xx";
  return he && !la ? "he" : la && !he ? "la" : null;
};
const FORMS_MAX = 30000;
const formsCache = new Map(); // a title's spellings never change; the index is rebuilt every minute
const forms = (text) => {
  const key = String(text == null ? "" : text);
  const hit = formsCache.get(key);
  if (hit) return hit;
  const n = norm(key);
  const words = n ? n.split(" ") : [];
  const plain = spellOut(key);
  const cw = canonWords(plain === key ? words : norm(plain).split(" "));
  const lw = words.map(leetWord);
  const canon = cw.length !== words.length || cw.some((w, i) => w !== words[i]) ? mkView(cw) : null;
  const out = {
    raw: mkView(words),
    canon,
    other: canon && cw.filter((w) => !words.includes(w)), // (its words that the text writes in another way)
    leet: lw.some((w, i) => w !== words[i]) ? mkView(lw) : null,
    // the script: "he" Hebrew letters only, "la" Latin only, "xx" only others, null mixed or none
    sc: scriptOf(n),
  };
  if (formsCache.size >= FORMS_MAX) formsCache.clear();
  formsCache.set(key, out);
  return out;
};

const budget = (len) => (len >= 8 ? 2 : len >= 4 ? 1 : 0);
// How many letters a title may lack and still be a typo of this query, over
// every tier there is: a slip in each word, or in the whole of it.
const slipsOf = (q) => {
  if (q.slips < 0) {
    let words = 0;
    for (const w of q.w) words += budget(w.length);
    q.slips = Math.max(words, budget(q.q.length), q.q.length >= 5 ? 1 : 0);
  }
  return q.slips;
};

// Damerau-Levenshtein "is the distance ≤ max?": the same answer as searchindex.js's
// editWithin, without allocating: this runs for every title on every keystroke.
const ROWS = [new Int16Array(96), new Int16Array(96), new Int16Array(96)];
const editWithin = (a, b, max) => {
  if (a === b) return true;
  const la = a.length;
  const lb = b.length;
  if (la - lb > max || lb - la > max || lb >= 95 || la >= 95) return false;
  let prev2 = ROWS[0];
  let prev = ROWS[1];
  let cur = ROWS[2];
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = i;
    const ai = a.charCodeAt(i - 1);
    for (let j = 1; j <= lb; j++) {
      const bj = b.charCodeAt(j - 1);
      let v = prev[j - 1] + (ai === bj ? 0 : 1);
      if (prev[j] + 1 < v) v = prev[j] + 1;
      if (cur[j - 1] + 1 < v) v = cur[j - 1] + 1;
      if (i > 1 && j > 1 && ai === b.charCodeAt(j - 2) && a.charCodeAt(i - 2) === bj && prev2[j - 2] + 1 < v) v = prev2[j - 2] + 1;
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return false;
    const t = prev2;
    prev2 = prev;
    prev = cur;
    cur = t;
  }
  return prev[lb] <= max;
};
// Does ONE query word land on a word of the title? Starts it, is inside it (4+
// letters), or is a typo of it, with searchindex.js's limits: a digit word only as a
// prefix ("2016" must not reach 2019), three letters only with two neighbours
// swapped ("teh"), one edit from four letters, two from eight.
const wordHits = (qw, qm, t) => {
  const n = qw.length;
  const digits = /^\d+$/.test(qw);
  const b = digits ? 0 : budget(n);
  for (let i = 0; i < t.w.length; i++) {
    const tw = t.w[i];
    if (tw.startsWith(qw)) return true;
    if (digits) continue;
    if (bits(qm & ~t.wm[i]) > b) continue; // letters the title word does not have: more than the budget
    if (b > 0 && bits(t.wm[i] & ~qm) <= b && editWithin(qw, tw, b)) return true;
    if (n === 3 && tw.length === 3 &&
      ((qw[0] === tw[1] && qw[1] === tw[0] && qw[2] === tw[2]) || (qw[0] === tw[0] && qw[1] === tw[2] && qw[2] === tw[1]))) return true;
    if (n >= 4 && tw.includes(qw)) return true;
  }
  return false;
};
// How well one spelling of the query matches one spelling of a title.
// `fuzzy: false` stops at the exact tiers (episode and character names).
const tierView = (q, t, fuzzy = true) => {
  // Most titles are told apart here, before any string is looked at: letters the query
  // has (its article aside) that the title does not. Any at all rules out every tier
  // but a typo, and a typo allows only so many.
  const lacks = q.am & ~t.m;
  if (lacks && (!fuzzy || bits(lacks) > slipsOf(q))) return 0;
  if (!q.s || !t.s) return 0;
  if (q.s === t.s || q.a === t.a || (q.q.length >= 3 && q.q === t.q)) return 1000;
  // (the TITLE's article never counts: "sopr" → The Sopranos. The QUERY's is only set
  // aside once three letters follow it: "the o" is the start of "The Office", not of
  // everything beginning with O)
  if (t.s.startsWith(q.s) || t.a.startsWith(q.s) || (q.aq.length >= 3 && (t.a.startsWith(q.a) || t.aq.startsWith(q.aq))) ||
    (q.q.length >= 3 && (t.q.startsWith(q.q) || t.aq.startsWith(q.q)))) return 900;
  const L = q.q.length;
  if (L < 2) return 0; // one letter: what starts with it, nothing looser
  return tierInside(q, t, fuzzy, L);
};
// Asked of every title on every keystroke, ~15,000 times: tierView above ends nine
// calls in ten without allocating anything, and a closure here would cost each of
// them a context.
const hasWords = (text, words) => {
  for (let i = text.indexOf(words); i >= 0; i = text.indexOf(words, i + 1)) {
    if ((i === 0 || text.charCodeAt(i - 1) === 32) && (i + words.length === text.length || text.charCodeAt(i + words.length) === 32)) return true;
  }
  return false;
};
const hasEvery = (text, words) => { for (const w of words) if (!hasWords(text, w)) return false; return true; };
const everyIsWord = (qw, tw) => { for (const w of qw) if (!tw.includes(w)) return false; return true; };
const startsOne = (w, tw) => { for (const x of tw) if (x.startsWith(w)) return true; return false; };
const everyStarts = (qw, tw) => { for (const w of qw) if (!startsOne(w, tw)) return false; return true; };
const everyHits = (q, t) => {
  for (let i = 0; i < q.w.length; i++) if (bits(q.wm[i] & ~t.m) > budget(q.w[i].length) || !wordHits(q.w[i], q.wm[i], t)) return false;
  return true;
};
// "thexmen" in "All the X-Men": words run together, from the start of one. Not letters picked
// up across several: "silo" is no part of "P.S. I Love You".
const runTogether = (qq, t) => {
  const edges = [0];
  for (const w of t.w) edges.push(edges[edges.length - 1] + w.length);
  return t.w.some((w, i) => t.q.startsWith(qq, edges[i]) && (w.length > 1 || edges.includes(edges[i] + qq.length)));
};
// (one slip apart, two strings share one of their first two letters)
const nearStart = (a, b) => a[0] === b[0] || a[1] === b[1] || a[0] === b[1] || a[1] === b[0];
const tierInside = (q, t, fuzzy, L) => {
  if ((q.m & ~t.m) === 0) {
    // (every letter of the query is in the title: the only way these can hold)
    if (hasWords(t.s, q.s)) return 820;
    if (everyIsWord(q.w, t.w)) return 800;
    if (everyStarts(q.w, t.w)) return 760;
    if (L >= 3 && (t.s.includes(q.s) || (L >= 4 && t.q.includes(q.q) && runTogether(q.q, t)))) return 700;
  }
  if (L < 3 || !fuzzy) return 0;
  const b = budget(L);
  const missing = bits(q.m & ~t.m);
  // (a slip is in the letters: "toy story 2" is not a typo of "Toy Story 3")
  const sameDigits = q.d === t.d;
  if (b && sameDigits && missing <= b && bits(t.m & ~q.m) <= b && (editWithin(q.q, t.q, b) || editWithin(q.aq, t.aq, b))) return 650;
  // every word a typo of (or inside) a title word
  if (everyHits(q, t)) return 600;
  if (L >= 5 && missing <= 1 && t.d.startsWith(q.d)) {
    for (const full of [t.q, t.aq]) {
      if (!nearStart(q.q, full)) continue;
      for (const n of [L, L - 1, L + 1])
        if (full.length > n && editWithin(q.q, full.slice(0, n), 1)) return 580;
    }
  }
  return 0;
};

const tierForms = (qf, tf) => {
  let t = tierView(qf.raw, tf.raw);
  // the numeral spellings ("ii", "two", "se7en" → digits) are compared exactly:
  // as digits "one" and "two" are a single edit apart, and they are not a typo;
  // and as whole numbers: "one" is 1, not the start of 1917
  if (t < 1000 && (qf.canon || tf.canon)) {
    const as = tf.canon || tf.raw;
    if (!qf.other || everyIsWord(qf.other, as.w)) t = Math.max(t, tierView(qf.canon || qf.raw, as, false));
  }
  if (t < 900 && (qf.leet || tf.leet)) t = Math.max(t, tierView(qf.leet || qf.raw, tf.leet || tf.raw, false));
  return t;
};
const FUZZY_WHOLE = 650; // one slip from the whole title
const LIFTED = 890; // …of a title in the library / the catalogue's first answer
const NUMBERED = 995; // the start of the title, and its number further on: "john wick 2" → John Wick: Chapter 2
const OTHER_NUMBER = 650; // …under all that has the number, and gone when something is called just that

// ---------- the query ----------
const NO_NAME = new Set([...ARTICLES, "season", "episode", "chapter", "part"]); // ("the 1" is somebody typing The 100)
const parseQuery = (q) => {
  const text = String(q || "").slice(0, 80).trim();
  const f = forms(text.toLowerCase()); // (a capital somebody types says nothing: "The X" goes on as X-Files)
  const words = f.raw.w;
  let base = null;
  let yq = null;
  const last = words[words.length - 1];
  // "dune 2021", "dune 20" (still typing the year), "arrival 2", "shrek 1"
  if (words.length >= 2 && /^(?:[12]\d{3}|\d{1,3})$/.test(last)) {
    yq = last;
    base = forms(words.slice(0, -1).join(" "));
  }
  return {
    text, f, base, yq, len: f.raw.q.length, words,
    num: !!base && yq.length < 4 && !NO_NAME.has(base.raw.s) && !/\d$/.test(base.raw.s), // (a name and a number, not "33 1/3")
    // the name without the year, when a whole year was typed ("her 2013" → "her")
    baseText: base && yq.length === 4 ? words.slice(0, -1).join(" ") : null,
    // Hebrew letters: what they SOUND like, to compare with English titles
    // ("פרנדס" → Friends — media/hebrew.js)
    snd: heb.hasHebrew(text) ? heb.hebrewKey(base && yq.length === 4 ? text.replace(/\s*\d{4}\s*$/, "") : text) : null,
  };
};

// The same keys typed on the other keyboard layout ("vtrh puyr" = "הארי פוטר",
// "ןמאקרדאקךךשר" = "interstellar"). Asked only when the query as typed matched
// nothing as well as a typo of a whole title; only a strong match counts
// (LAYOUT_MIN: "shreck" is a typo of Shrek, not the start of "Dark Wolf" in Hebrew
// keys), scored LAYOUT_COST under what the same letters typed right would score.
const LAYOUT_COST = 50;
const LAYOUT_BELOW = 650;
const LAYOUT_MIN = 850;
const layoutOf = (Q) => {
  if (Q.lay !== undefined) return Q.lay;
  const other = heb.latinToHebrew(Q.text.toLowerCase()) || heb.hebrewToLatin(Q.text);
  Q.lay = other ? parseQuery(other) : null;
  return Q.lay;
};

// The title tiers for one title, year reading included (`ym`: how well the year typed fits,
// 1 to -1). The answer is ONE object, used again by the next call: read it before calling again.
const TS = { tier: 0, ym: 0, lit: 0 };
const titleScore = (Q, tf, year) => {
  TS.tier = TS.ym = TS.lit = 0;
  // Hebrew (or Russian…) letters never spell a Latin title (soundScore's job), nor the other way
  if (Q.f.sc && tf.sc && Q.f.sc !== tf.sc) return TS;
  let tier = tierForms(Q.f, tf);
  let ym = 0;
  if (Q.base && tier < 1000) {
    const b = tierForms(Q.base, tf);
    if (b) {
      const y = year ? String(year) : "";
      let alt = 0;
      let m = 0;
      // the catalogues disagree by a year all the time (festival vs release):
      // one off still counts, behind the exact year
      const near = Q.yq.length === 4 && year && Math.abs(Number(Q.yq) - year) === 1;
      // (a number that the title goes on to have is that number before it is the start of a year)
      if (Q.num && b >= 900 && (tf.canon || tf.raw).w.includes(Q.yq)) alt = NUMBERED;
      else if (y && y.startsWith(Q.yq)) { alt = Q.yq.length === 4 ? b : b - 10; m = y === Q.yq ? 1 : 0; }
      else if (near) { alt = b; m = 0.5; }
      else if (Q.yq.length === 4 && b >= 900) { alt = b - 250; m = -1; } // the name, another year
      // the name, and a number it does not have ("shrek 1", "harry potter 3"), not a year half typed
      else if (Q.num && !/^(?:19|20)/.test(Q.yq) && (b === 1000 || (b === 900 && Q.base.raw.aq.length >= 3))) { alt = OTHER_NUMBER - (b === 1000 ? 0 : 50); m = -1; }
      if (alt > tier) {
        tier = alt;
        ym = m;
      }
    }
  }
  TS.tier = tier;
  TS.ym = ym;
  TS.lit = Q.f.raw.s === tf.raw.s ? 1 : 0;
  return TS;
};

// Every letter in any name of a title. Most titles are ruled out on this one number,
// before their names are looked at one by one. Asked only once the index is built:
// the names don't change after that.
const lettersOf = (d) => {
  if (d.letters === undefined) {
    let m = 0;
    const add = (tf) => { m |= tf.raw.m | (tf.canon ? tf.canon.m : 0) | (tf.leet ? tf.leet.m : 0); };
    add(d.tf);
    for (const aka of d.akas) add(aka.tf);
    d.letters = m;
  }
  return d.letters;
};
// Can any name of this title match at all? (A Hebrew query is also compared by sound.)
const canName = (Q, d, exact = false) => {
  if (Q.snd) return true;
  if (!Q.spelled) Q.spelled = [Q.f, Q.base].flatMap((f) => (f ? [f.raw, f.canon, f.leet].filter(Boolean) : []));
  const has = lettersOf(d);
  for (const v of Q.spelled) {
    const lacks = v.am & ~has;
    if (!lacks || (!exact && bits(lacks) <= slipsOf(v))) return true;
  }
  return false;
};

const NOTHING = { tier: 0, ym: 0, lit: 0, kind: "title", label: null };
const STOP = new Set("the a an of and in on at to for with from by is it as or be this that his her their about into".split(" "));
// (names that say no more than which one it is: "Episode 3", "Episode #1.3", "TBA")
const GENERIC_EPISODE = /^(?:(?:episode|chapter|part|ep|pilot)(?: ?\d+){0,2}|\d+|tb[ad])$/;

// Which of the index's people the query names, and how well: worked out once
// per query over the distinct names (thousands), not once per title per name.
// `Q.ptIn`: the titles that have any of them.
const personTiers = (Q) => {
  if (Q.pt && Q.ptOf === index) return Q.pt;
  const out = new Map();
  Q.ptIn = new Set();
  const L = Q.len;
  if (index && L >= 3) {
    const q = Q.f.raw;
    const fuzzy = L >= 6;
    for (const p of index.people.values()) {
      // (a name missing letters the query has cannot match; two may be typos)
      const missing = q.m & ~p.v.m;
      if (missing && (!fuzzy || bits(missing) > 2)) continue;
      const e = tierView(q, p.v, fuzzy);
      const t = e >= 1000 ? 420 : L >= 4 && e >= 760 ? 400 : L >= 6 && e >= 600 && e < 700 ? 380 : 0;
      if (!t) continue;
      out.set(p.v.s, t);
      for (const key of p.keys) Q.ptIn.add(key);
    }
  }
  Q.pt = out;
  Q.ptOf = index;
  return out;
};

// A title's sounds (media/hebrew.js), kept on its spellings (which outlive
// the index's rebuilds): null for a title in Hebrew letters.
const soundOf = (tf) => {
  // (the numeral spellings: "Gladiator II" is "Gladiator 2", not "Gladiator" and two vowels)
  if (tf.snd === undefined) tf.snd = tf.raw.w.length && !heb.hasHebrew(tf.raw.s) ? heb.englishKey(tf.raw.w.map((w) => ROMAN[w] || w)) : null;
  return tf.snd;
};
// A Hebrew query against the English title and its English other names, by sound.
const soundScore = (Q, d, strong = false) => {
  let best = heb.soundTier(Q.snd, soundOf(d.tf), strong);
  if (best >= heb.TIERS.SOUND_WHOLE) return best;
  for (const aka of d.akas) {
    if (aka.he) continue;
    const t = heb.soundTier(Q.snd, soundOf(aka.tf), strong);
    if (t > best) best = t;
  }
  return best;
};

// An episode's name, as little of it as there can be (a library has tens of
// thousands): the name, what it is compared as, its letters. The rest of what
// tierView reads is made for the few a query could be the start of, or has all its
// words in. "Episode 3" is not a name (GENERIC_EPISODE).
const episodeNames = (list) => {
  const out = [];
  const have = new Set();
  for (const e of list) {
    const n = e.title ? norm(e.title) : "";
    if (!n || GENERIC_EPISODE.test(n) || have.has(n)) continue;
    have.add(n);
    out.push({ s: e.s, e: e.e, title: e.title, n, m: maskOf(n.replace(/ /g, "")) });
  }
  return out;
};
const seasonEpisodes = (seasons) => (seasons || []).flatMap((se) => (se.episodes || []).map((e) => ({ s: e.season || se.number, e: e.episode, title: e.title })));
// Does `n` go on from `i` with these letters, its spaces aside?
const goesOn = (n, i, letters) => {
  for (let k = 0; k < letters.length; i++) {
    const c = n.charCodeAt(i);
    if (c !== 32 && c !== letters.charCodeAt(k++)) return false;
  }
  return true;
};
// (0 as well for what scoreDoc has no use for: anything under 800)
const episodeTier = (q, { n }) => {
  const at = n.startsWith("the ") ? 4 : n.startsWith("an ") ? 3 : n.startsWith("a ") ? 2 : n.charCodeAt(0) === 0x5d4 ? 1 : 0;
  if (!goesOn(n, 0, q.q) && !goesOn(n, at, q.q) && !goesOn(n, at, q.aq) && !hasEvery(n, q.w)) return 0;
  return tierView(q, mkView(n.split(" ")), false);
};

// A synopsis (and the genres) as "word word word", kept for as long as the
// title's synopsis stays the same: the index is rebuilt far more often.
const synCache = new Map(); // doc key -> { of, g, text }
const synOf = (d) => {
  if (d.syn !== null) return d.syn;
  const g = (d.genres || []).join(" ");
  let hit = synCache.get(d.key);
  if (!hit || hit.of !== d.synopsis || hit.g !== g) {
    hit = { of: d.synopsis, g, text: norm(`${d.synopsis || ""} ${g}`) };
    if (synCache.size >= FORMS_MAX) synCache.clear();
    synCache.set(d.key, hit);
  }
  d.syn = hit.text;
  return d.syn;
};
const inSynopsis = (Q, d) => {
  if (!Q.synWords) Q.synWords = Q.f.raw.w.filter((w) => !STOP.has(w));
  if (!Q.synWords.length) return false;
  return hasEvery(synOf(d), Q.synWords);
};

// Everything that can match in one document. Returns null for no match.
const scoreDoc = (Q, d, titlesOnly = false) => {
  let best = NOTHING;
  if (canName(Q, d)) {
    const { tier, ym, lit } = titleScore(Q, d.tf, d.year);
    const snd = Q.snd && tier < 1000 ? soundScore(Q, d) : 0;
    if (tier) best = { tier, ym, lit, kind: "title", label: null };
    for (const aka of d.akas) {
      const a = titleScore(Q, aka.tf, d.year);
      const t = a.tier;
      if (t > best.tier) best = { tier: t, ym: a.ym, lit: 0, kind: "aka", label: aka.title };
    }
    // the English title spelled in Hebrew letters: under its official Hebrew name
    if (snd > best.tier) best = { tier: snd, ym: 0, lit: 0, kind: "aka", label: null, sound: true };
  }
  if (titlesOnly) return best === NOTHING ? null : best;
  const L = Q.len;
  if (L >= 3 && best.tier < 520 && d.eps) {
    const q = Q.f.raw;
    const letters = d.epLetters || (d.epLetters = Int32Array.from(d.eps, (ep) => ep.m));
    for (let i = 0; i < letters.length; i++) {
      if (q.am & ~letters[i]) continue;
      const ep = d.eps[i];
      const e = episodeTier(q, ep);
      const t = e >= 1000 ? 520 : L >= 4 && e >= 900 ? 500 : L >= 4 && e >= 800 ? 480 : 0;
      if (t > best.tier) {
        best = { tier: t, ym: 0, lit: 0, kind: "episode", label: `S${ep.s} E${ep.e} · ${ep.title}` };
        if (t === 520) break;
      }
    }
  }
  if (L >= 3 && best.tier < 420 && d.people.length) {
    const hits = personTiers(Q);
    if (Q.ptIn.has(d.key)) {
      for (const p of d.people) {
        const t = hits.get(p.v.s);
        if (t > best.tier) best = { tier: t, ym: 0, lit: 0, kind: "person", label: p.name };
      }
    }
    if (L >= 4 && best.tier < 360) {
      for (const r of d.roles) {
        if (tierView(Q.f.raw, r.v, false) >= 820) {
          best = { tier: 360, ym: 0, lit: 0, kind: "role", label: `${r.name} as ${r.role}` };
          break;
        }
      }
    }
  }
  if (L >= 4 && best.tier < 200 && d.synopsis && inSynopsis(Q, d)) best = { tier: 200, ym: 0, lit: 0, kind: "synopsis", label: null };
  return best === NOTHING ? null : best;
};

const cmp = (a, b) =>
  b.tier - a.tier ||
  (b.grp || 0) - (a.grp || 0) ||
  b.ym - a.ym ||
  (b.doc.inLibrary ? 1 : 0) - (a.doc.inLibrary ? 1 : 0) ||
  b.pop - a.pop ||
  b.lit - a.lit ||
  a.doc.title.length - b.doc.title.length ||
  (b.doc.year || 0) - (a.doc.year || 0) ||
  (a.doc.title < b.doc.title ? -1 : a.doc.title > b.doc.title ? 1 : 0) ||
  (a.doc.key < b.doc.key ? -1 : 1);

// two neighbouring letters swapped, nothing else ("tory" / "troy")
const swapped = (a, b) => {
  if (a.length !== b.length || a === b) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i + 1 < a.length && a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2);
};
const NOTABLE_VOTES = 1000; // TMDB votes, for a title only the recommender's index knows
// Where a scored candidate goes: the typo lift, then (while typing) the
// groups inside "starts with". Mutates the match; returns its group.
const G_NOTABLE = 3, G_SLIP = 2, G_EXACT = 1;
const place = (Q, d, m, livePop, typing) => {
  if (m.kind !== "title" && m.kind !== "aka") return 0;
  const slip = m.tier === FUZZY_WHOLE && m.ym >= 0; // (650 is also the start of a name, with another year)
  // one slip from a title the household owns, or from the catalogue's own
  // first answer for these letters: it goes right under "starts with"
  if (slip && (d.inLibrary || livePop >= 0.9)) m.tier = LIFTED;
  if (!typing) return 0;
  if (m.tier === NUMBERED && !d.notable) m.tier = 900; // ("apollo 1" is somebody typing Apollo 13)
  if (m.tier === 900) return d.notable ? G_NOTABLE : 0;
  if (m.tier === 1000) {
    if (d.notable || m.ym) return 0;
    m.tier = 900;
    m.exact = true;
    return G_EXACT;
  }
  if (slip && d.notable) {
    const q = Q.f.raw;
    if (d.inLibrary || d.trending ||
      [d.tf, ...d.akas.map((a) => a.tf)].some((tf) => swapped(q.q, tf.raw.q) || swapped(q.aq, tf.raw.aq))) {
      m.tier = 900;
      return G_SLIP;
    }
  }
  return 0;
};

// ---------- documents ----------
const typeOf = (t) => (t === "show" || t === "series" ? "show" : "movie");
const personCache = new Map();
const personOf = (name) => {
  let p = personCache.get(name);
  if (!p) {
    p = { name, v: mkView(norm(name).split(" ").filter(Boolean)) };
    if (personCache.size >= FORMS_MAX) personCache.clear();
    personCache.set(name, p);
  }
  return p;
};

const libraryDoc = (item, imdbId) => ({
  key: `lib:${item.id}`,
  libId: item.id,
  imdbId: imdbId || item.imdbId || null,
  type: typeOf(item.type),
  title: String(item.title || ""),
  year: item.year || null,
  cover: item.cover || null,
  rating: item.rating || null,
  genres: item.genres || [],
  synopsis: item.synopsis || "",
  inLibrary: true,
  notable: true,
  trending: false,
  pop: 0.6 + Math.min(10, item.rating || 0) / 25,
  item,
  tf: forms(item.title),
  akas: [],
  eps: null,
  people: [],
  roles: [],
  syn: null,
});
const catalogDoc = (m, pop) => ({
  key: m.imdbId,
  libId: null,
  imdbId: m.imdbId,
  type: typeOf(m.type),
  title: String(m.title || ""),
  year: m.year || null,
  cover: m.poster || m.cover || null,
  rating: scores.scoreOf(m),
  genres: m.genres || [],
  synopsis: m.synopsis || "",
  inLibrary: false,
  notable: false,
  trending: false,
  pop,
  item: m,
  tf: forms(m.title),
  akas: [],
  eps: null,
  people: [],
  roles: [],
  syn: null,
});

// ---------- what the engine reads (swapped out whole in the tests) ----------
const TMDB_PERSON_TTL = 30 * 24 * 3600 * 1000;
let seenStore = null;
const seen = () =>
  seenStore ||
  (seenStore = new JsonStore(path.join(config.CACHE_DIR, "search-seen.json"), { v: 1, titles: {}, people: {} }));
const SEEN_MAX = 3000;

// The well-known list is in popularity order per type (k: its place): the
// first 1,200 films and the first 800 series.
let lowKnown = { from: null, list: [] };
const lowPowerKnown = (all) => {
  if (lowKnown.from === all) return lowKnown.list;
  const films = all.filter((t) => t.type === "movie").sort((a, b) => (a.k || 0) - (b.k || 0)).slice(0, 1200);
  const series = all.filter((t) => t.type !== "movie").sort((a, b) => (a.k || 0) - (b.k || 0)).slice(0, 800);
  lowKnown = { from: all, list: [...films, ...series] };
  return lowKnown.list;
};
let src = {
  stamp: () => scanner.index.version,
  libraryItems: () => scanner.allItems(),
  imdbIdFor: (item) => {
    try { return identityLib().imdbIdFor(item); } catch { return null; }
  },
  markLibrary: (items) => {
    try { return identityLib().markLibrary(items); } catch { return items; }
  },
  trending: () => discover.trendingCached(),
  // titles the live catalogue named in earlier searches (kept on disk)
  seenTitles: () => Object.values(seen().data.titles || {}),
  seenPeople: () => Object.values(seen().data.people || {}),
  // what the title pages already fetched, by id:
  // [{ imdbId, title, cast: [name], director: [name], genres, synopsis, roles: [{name, role}], episodes: [{s, e, title}] }]
  facts: function* () { yield* pageFacts(); yield* castFacts(); },
  // the catalogue's most popular titles, kept on disk (media/wellknown.js); on a
  // low-power machine the 2,000 best known of them (lib/power.js), films and series in
  // the proportion the list has
  knownTitles: () => {
    const all = wellknownLib().all();
    let low = false;
    try { low = powerLib().low(); } catch {}
    return low && all.length > 2000 ? lowPowerKnown(all) : all;
  },
  knownStamp: () => `${wellknownLib().stamp()}|he${hetitlesLib().stamp()}`,
  // the official Hebrew name of a title (media/hetitles.js), or null
  hebrewTitle: (imdbId) => hetitlesLib().get(imdbId),
  // moves when any of the rest moved: a trending refresh, a title page, a
  // title or a person met in a search, the recommender's index, which film one of the library's is
  learned: () => `${discover.stamp()}|${seen().rev}|${require("./recs/titleindex").stamp()}|${imdbLib().version()}`,
  // the recommender's title index (media/recs/titleindex.js): full records only
  recTitles: function* () {
    for (const r of require("./recs/titleindex").all()) {
      if (!r || r.lite || !r.id || !r.title || !r.poster || r.adult) continue;
      const names = (list, n) => (Array.isArray(list) ? list : []).slice(0, n).map((p) => p && p[1]).filter(Boolean);
      yield {
        imdbId: r.id, type: r.k === "tv" ? "show" : "movie", title: r.title, year: r.year || null, poster: r.poster,
        rating: r.va ? Math.round(r.va * 10) / 10 : null, genres: [], synopsis: r.ov || "", votes: r.vc || 0,
        cast: names(r.cast, 4),
        director: names(r.dir),
      };
    }
  },
  liveCached: (q) => discover.searchCached(q),
  live: (q) => discover.search(q, { waiting: true }), // (a person typing: the page waits ~2.5 s at most)
  similarCached: (type, imdbId) => similarLib().similarCached(type === "show" ? "series" : "movie", imdbId),
  collectionCached: (imdbId) => similarLib().collectionCached(imdbId),
  canFetchSimilar: () => !!config.TMDB_KEY,
  similarFetch: async (type, imdbId) => (await similarLib().similar(type === "show" ? "series" : "movie", imdbId)).items || [],
  canFetchPeople: () => !!config.TMDB_KEY,
  personFetch: (name) => tmdbPerson(name),
  personCached: (name) => {
    const hit = (seen().data.people || {})[norm(name)];
    return hit && hit.photo !== undefined && Date.now() - hit.at < TMDB_PERSON_TTL ? hit : null;
  },
  remember: (items) => rememberSeen(items),
};

// What a title page's metadata says that the index reads, kept while that entry
// stays as it is (the entries themselves are on disk: discover.js).
const factCache = new Map(); // key -> { at, facts }
const pageFacts = function* () {
  const live = new Set();
  for (const { key, id, at } of discover.metaIndex()) {
    live.add(key);
    let hit = factCache.get(key);
    if (!hit || hit.at !== at) {
      try {
        const m = discover.metaOnFile(key);
        if (!m) continue;
        hit = {
          at,
          facts: {
            imdbId: id, title: m.title, cast: m.cast || [], director: m.director ? String(m.director).split(/,\s*/) : [],
            genres: m.genres || [], synopsis: m.synopsis || "",
            eps: episodeNames(seasonEpisodes(m.seasons)),
          },
        };
      } catch { continue; } // (a damaged one)
      factCache.set(key, hit);
    }
    yield hit.facts;
  }
  if (factCache.size > live.size) for (const k of factCache.keys()) if (!live.has(k)) factCache.delete(k);
};
// the first-billed: a search for "tom" is not for every Tom with one line
const castFacts = () => {
  try {
    return require("./xray").titleCasts().map((t) => ({ imdbId: t.imdbId, cast: t.cast.map((p) => p.name), roles: t.cast.filter((p) => p.role) }));
  } catch { return []; }
};

// One already kept is noted again once a day: the oldest go when there are too many, and that
// must not be what is searched for every week. Its poster and rating are of that day too.
const SEEN_AGAIN_MS = 24 * 3600 * 1000;
const rememberSeen = (items) => {
  const store = seen();
  const titles = store.data.titles || (store.data.titles = {});
  let changed = false;
  items.forEach((m) => {
    if (!m || !m.imdbId || !(m.poster || m.cover) || !m.title) return;
    const had = titles[m.imdbId];
    const r = typeof m._rank === "number" ? m._rank : 13;
    if (had && had.r <= r && Date.now() - (had.at || 0) < SEEN_AGAIN_MS) return;
    titles[m.imdbId] = {
      imdbId: m.imdbId, type: typeOf(m.type), title: m.title, year: m.year || null,
      poster: m.poster || m.cover, rating: m.rating || (had && had.rating) || null,
      genres: (m.genres && m.genres.length ? m.genres : had && had.genres) || [],
      synopsis: String(m.synopsis || (had && had.synopsis) || "").slice(0, 300), r: had && had.r < r ? had.r : r, at: Date.now(),
    };
    changed = true;
  });
  if (!changed) return;
  const keys = Object.keys(titles);
  if (keys.length > SEEN_MAX) {
    keys.sort((a, b) => (titles[a].at || 0) - (titles[b].at || 0)).slice(0, keys.length - SEEN_MAX + 200).forEach((k) => delete titles[k]);
  }
  store.save({ within: 60 * 1000 }); // (some megabytes, written whole: not at every pause in the typing)
};

// ---------- the index ----------
// A title's official Hebrew name joins its other names (`he`: compared as letters, never by sound).
const withHebrew = (d) => {
  if (!d || !d.imdbId) return d;
  let he = null;
  try { he = src.hebrewTitle ? src.hebrewTitle(d.imdbId) : null; } catch {}
  if (he && !d.akas.some((a) => a.title === he)) d.akas.push({ title: he, tf: forms(he), he: true });
  return d;
};
let index = null;
const REBUILD_MS = 60000;
const GENRE_ALIASES = {
  "sci fi": "Sci-Fi", scifi: "Sci-Fi", "science fiction": "Sci-Fi", romcom: "Romance", "rom com": "Romance",
  romantic: "Romance", animated: "Animation", cartoon: "Animation", cartoons: "Animation", docs: "Documentary",
  documentaries: "Documentary", scary: "Horror", funny: "Comedy", comedies: "Comedy", thrillers: "Thriller",
  westerns: "Western", musicals: "Musical", kids: "Family",
};

// In steps, a title each (lib/slices.js). -> the index
// What it is made of comes off the disk and from outside: a record that cannot be read costs
// itself and never the index (every search would fail); a list that breaks off, what came after.
let badSaid = null;
const each = function* (list, fn) {
  let bad = null;
  try {
    let i = 0;
    for (const x of list() || []) {
      try { fn(x, i++); } catch (e) { bad = e; }
      yield;
    }
  } catch (e) { bad = e; }
  if (bad && bad.message !== badSaid) console.warn(`[search] a damaged record was passed over: ${(badSaid = bad.message)}`);
};
// The library's title of this name and year. Not when both have an IMDb id and they are two:
// Beast (2022) is one film with Idris Elba and another from India.
const namesake = (byTitle, m) => {
  const d = byTitle.get(`${typeOf(m.type)}|${forms(m.title).raw.s}|${m.year || ""}`);
  return d && !(d.imdbId && m.imdbId && d.imdbId !== m.imdbId) ? d : null;
};
const building = function* () {
  const made = { stamp: src.stamp(), knownStamp: knownStamp(), learned: learnedStamp() }; // (what comes in meanwhile is for the next one)
  const docs = [];
  const byLib = new Map();
  const byImdb = new Map();
  const byTitle = new Map(); // type|title|year → library doc (the belt under the id match)
  yield* each(() => src.libraryItems(), (item) => {
    const d = libraryDoc(item, src.imdbIdFor(item));
    // the library's own episode names, when they are names ("Episode 3" is not)
    if (d.type === "show" && Array.isArray(item.seasons)) {
      const eps = episodeNames(seasonEpisodes(item.seasons));
      if (eps.length) d.eps = eps;
    }
    docs.push(d);
    byLib.set(d.libId, d);
    if (d.imdbId && !byImdb.has(d.imdbId)) byImdb.set(d.imdbId, d);
    byTitle.set(`${d.type}|${d.tf.raw.s}|${d.year || ""}`, d);
  });
  // what another list calls the same title ("…the Sorcerer's Stone" is "…the Philosopher's Stone" at TMDB)
  const alsoCalled = (d, title) => {
    const { s } = forms(title).raw;
    if (s && s !== d.tf.raw.s && !d.akas.some((a) => a.tf.raw.s === s)) d.akas.push({ title, tf: forms(title) });
  };
  // a catalogue twin of a library title folds INTO it: one card, the library's
  const absorb = (lib, m, pop) => {
    alsoCalled(lib, m.title);
    if (!lib.imdbId && m.imdbId) {
      lib.imdbId = m.imdbId;
      if (!byImdb.has(m.imdbId)) byImdb.set(m.imdbId, lib);
    }
    if (!lib.genres.length && m.genres && m.genres.length) lib.genres = m.genres;
    if (!lib.synopsis && m.synopsis) lib.synopsis = m.synopsis;
    lib.pop = Math.max(lib.pop, pop);
    lib.fame = Math.max(lib.fame || 0, pop); // (how known it is, whether or not it is here)
  };
  const addCatalog = (m, pop) => {
    if (!m || !m.imdbId || !m.title) return;
    const lib = (m.inLibrary && byLib.get(m.inLibrary)) ||
      (byImdb.get(m.imdbId) && byImdb.get(m.imdbId).inLibrary ? byImdb.get(m.imdbId) : null) ||
      namesake(byTitle, m);
    if (lib) {
      absorb(lib, m, pop);
      return lib;
    }
    const had = byImdb.get(m.imdbId);
    if (had) {
      alsoCalled(had, m.title);
      had.pop = Math.max(had.pop, pop);
      if (!had.genres.length && m.genres && m.genres.length) had.genres = m.genres;
      if (!had.synopsis && m.synopsis) had.synopsis = m.synopsis;
      return had;
    }
    if (!(m.poster || m.cover)) return null;
    const d = catalogDoc(m, pop);
    docs.push(d);
    byImdb.set(d.imdbId, d);
    return d;
  };
  const trending = src.trending();
  for (const list of trending ? [trending.movies || [], trending.shows || []] : []) {
    yield* each(() => list, (m, i) => {
      const d = addCatalog(m, 0.3 + 0.3 * (1 - i / Math.max(1, list.length)));
      if (d) d.notable = d.trending = true;
    });
  }
  // the well-known set: the catalogue's most popular titles, in its order
  const knownCast = [];
  let known = [];
  try { known = src.knownTitles() || []; } catch {}
  const depth = { movie: 1, show: 1 };
  for (const m of known) if (m && m.k >= depth[typeOf(m.type)]) depth[typeOf(m.type)] = m.k + 1;
  yield* each(() => known, (m) => {
    const d = m && addCatalog(m, 0.05 + 0.2 * (1 - (m.k || 0) / depth[typeOf(m.type)]));
    if (!d) return;
    d.notable = true;
    if ((m.cast && m.cast.length) || (m.director && m.director.length)) knownCast.push([d, m]);
  });
  // …and what the recommender's title index knows, with its vote counts
  yield* each(() => src.recTitles(), (m) => {
    const d = addCatalog(m, Math.min(0.25, Math.log10((m.votes || 0) + 1) / 20));
    if (!d) return;
    if ((m.votes || 0) >= NOTABLE_VOTES) d.notable = true;
    if (m.cast && m.cast.length) knownCast.push([d, m]);
  });
  yield* each(() => src.markLibrary(src.seenTitles().map((m) => ({ ...m }))), (m) => { addCatalog(m, 0.28 * (1 - Math.min(13, m.r || 0) / 14)); });

  // people, characters, episode names and the catalogue's spelling, by id
  const people = new Map(); // normalised name → { name, v, keys:Set }
  const notePerson = (name, d) => {
    const p = personOf(name);
    if (!p.v.s || p.v.s.length < 3) return;
    if (!d.people.some((x) => x.v.s === p.v.s)) d.people.push(p);
    const hit = people.get(p.v.s) || { name, v: p.v, keys: new Set() };
    hit.keys.add(d.key);
    people.set(p.v.s, hit);
  };
  // (each may be a read of its own)
  yield* each(() => src.facts(), (f) => {
    const d = byImdb.get(f.imdbId);
    if (!d) return;
    alsoCalled(d, f.title);
    if (!d.genres.length && f.genres && f.genres.length) d.genres = f.genres;
    if (!d.synopsis && f.synopsis) d.synopsis = f.synopsis;
    for (const name of [...(f.cast || []), ...(f.director || [])]) if (name) notePerson(String(name), d);
    for (const r of f.roles || []) {
      const n = norm(String(r.role || "").replace(/\([^)]*\)|^(?:self|himself|herself)\b.*/gi, " ")); // ("Woody (voice)", "Self - Host")
      if (n && n.length >= 3 && !d.roles.some((x) => x.v.s === n)) d.roles.push({ name: r.name, role: r.role, v: mkView(n.split(" ")) });
    }
    const named = d.type !== "show" ? null : f.eps || episodeNames(f.episodes || []);
    if (named && named.length) {
      // (the library's own names come first; the list itself is shared with factCache)
      const have = d.eps && new Set(d.eps.map((e) => e.n));
      d.eps = have ? [...d.eps, ...named.filter((e) => !have.has(e.n))] : named;
    }
  });
  yield* each(() => knownCast, ([d, m]) => {
    if (d.people.length) return; // a title page's own cast list is the better one
    for (const name of [...(m.cast || []), ...(m.director || [])]) if (name) notePerson(String(name), d);
  });
  // people TMDB named in earlier searches: their titles are in the seen pool
  yield* each(() => src.seenPeople(), (p) => {
    if (!p || !p.name) return;
    for (const id of p.ids || []) {
      const d = byImdb.get(id);
      if (d) notePerson(p.name, d);
    }
  });
  const genres = new Map(); // normalised → display
  const spelled = new Set(); // (some thirty spellings, on every title)
  yield* each(() => docs, (d) => {
    withHebrew(d); // the official Hebrew names (media/hetitles.js): another name of the title
    for (const g of d.genres) {
      if (!g || spelled.has(g)) continue;
      spelled.add(g);
      if (!genres.has(norm(g))) genres.set(norm(g), g);
    }
  });
  for (const [alias, g] of Object.entries(GENRE_ALIASES)) if (genres.has(norm(g)) && !genres.has(alias)) genres.set(alias, genres.get(norm(g)));

  return { docs, byLib, byImdb, byTitle, people, genres, ...made, at: Date.now() };
};
let making = null; // { stamp, steps }: one on its way in the background
// The index now: somebody is waiting for it (the rest of the one on its way, if that is it).
const build = () => {
  const steps = making && making.stamp === src.stamp() ? making.steps : building();
  making = null;
  return (index = slices.finish(steps));
};
const buildSoon = async () => {
  if (making) return;
  const own = (making = { stamp: src.stamp(), steps: building() });
  try {
    const next = await slices.slowly(own.steps);
    if (making === own) index = next;
  } catch { return; } finally { if (making === own) making = null; }
  warm(); // (a scan that ended meanwhile found this one on its way, and left it at that)
};

const knownStamp = () => {
  try { return src.knownStamp(); } catch { return ""; }
};
const learnedStamp = () => {
  try { return src.learned ? src.learned() : String(Date.now()); } catch { return ""; }
};
// A scan that changed the library is in the index of the next search (a title that just
// landed must be found): made ahead when the scan ends (warm), or by the search that
// comes before that is done. The once-a-minute refresh and a new well-known set are
// built behind the request that noticed.
// NOT rebuilt for every title the live catalogue names: that would be a rebuild per
// keystroke, and the search that brought them already has them.
const ensureIndex = () => {
  if (!index || index.stamp !== src.stamp()) return build();
  if (index.knownStamp !== knownStamp() || (Date.now() - index.at > REBUILD_MS && index.learned !== learnedStamp())) buildSoon();
  return index;
};
// At boot (server.js) and after a scan: so that no search pays for it.
const warm = () => { if (!index || index.stamp !== src.stamp()) buildSoon(); };
scanner.events.on("scanned", () => { if (index) warm(); });

// ---------- ranking ----------
// The live catalogue's answer for THIS query, as documents: a twin of a title
// already indexed lends it its name and its place in the catalogue's order; anything
// new becomes a document for this one query.
// Popularity is what the index knows PLUS half the catalogue's place for this query:
// the catalogue's order alone is not popularity while a word is half typed
// ("interste" → "Interstellar Ella" ahead of Interstellar).
const withLive = (idx, live) => {
  const extra = [];
  const pops = new Map(); // doc.key → popularity for this query
  const akas = new Map(); // doc → [{title, tf}]
  const first = []; // the film and the show it answers first
  if (!live) return { extra, pops, akas, first };
  const lists = [live.movies || [], live.shows || []];
  const fresh = new Map();
  for (const list of lists) {
    list.forEach((m, i) => {
      if (!m || !m.title) return;
      const pop = 0.9 * (1 - Math.min(i, 17) / 18);
      const lib = (m.inLibrary && idx.byLib.get(m.inLibrary)) || namesake(idx.byTitle, m);
      const twin = lib || (m.imdbId && (idx.byImdb.get(m.imdbId) || fresh.get(m.imdbId)));
      if (twin) {
        pops.set(twin.key, Math.max(pops.get(twin.key) || 0, pop));
        if (!i) first.push(twin);
        if (norm(m.title) !== twin.tf.raw.s) {
          const list2 = akas.get(twin) || [];
          list2.push({ title: m.title, tf: forms(m.title) });
          akas.set(twin, list2);
        }
        return;
      }
      if (!m.imdbId || !(m.poster || m.cover)) return;
      const d = withHebrew(catalogDoc(m, 0));
      pops.set(d.key, pop);
      fresh.set(d.imdbId, d);
      extra.push(d);
      if (!i) first.push(d);
    });
  }
  return { extra, pops, akas, first };
};

// The other keyboard layout (layoutOf): when nothing matched the query as typed
// better than LAYOUT_BELOW, the documents are scored once more with the keys read
// the other way, LAYOUT_COST lower, and a document keeps the better of its two
// scores. `make(LQ, d, match)` makes a candidate. Only the matches LAYOUT_MIN lets
// through, without trying the looser tiers.
const strongScore = (Q, d) => {
  if (!canName(Q, d, true)) return null;
  let best = null;
  const t = titleScore(Q, d.tf, d.year);
  if (t.tier >= LAYOUT_MIN) best = { tier: t.tier, ym: t.ym, lit: t.lit, kind: "title", label: null };
  for (const aka of d.akas) {
    const a = titleScore(Q, aka.tf, d.year);
    if (a.tier >= LAYOUT_MIN && (!best || a.tier > best.tier)) best = { tier: a.tier, ym: a.ym, lit: 0, kind: "aka", label: aka.title };
  }
  if (Q.snd && (!best || best.tier < heb.TIERS.SOUND_WHOLE)) {
    const s = soundScore(Q, d, true);
    if (s >= LAYOUT_MIN && (!best || s > best.tier)) best = { tier: s, ym: 0, lit: 0, kind: "aka", label: null, sound: true };
  }
  return best;
};
const layoutPass = (Q, cands, lists, keep, make) => {
  let top = 0;
  for (const c of cands) if (c.tier > top) top = c.tier;
  if (top >= LAYOUT_BELOW) return;
  const LQ = layoutOf(Q);
  if (!LQ || !LQ.len) return;
  const at = new Map(cands.map((c, i) => [c.doc.key, i]));
  for (const list of lists) {
    for (const d of list) {
      if (!keep(d)) continue;
      const m = strongScore(LQ, d);
      if (!m) continue;
      m.tier -= LAYOUT_COST;
      if (m.kind === "title") { m.kind = "aka"; m.label = null; }
      m.layout = true;
      const i = at.get(d.key);
      if (i !== undefined && cands[i].tier >= m.tier) continue;
      const c = make(LQ, d, m);
      if (!c) continue;
      if (i !== undefined) cands[i] = c;
      else { at.set(d.key, cands.length); cands.push(c); }
    }
  }
};

// What the words match among the index's titles, before the live catalogue has its say:
// [[doc, match]]. The same words are asked two to four times within seconds (the
// suggestions, the answer at once, the one that waited), so the last few are kept, on the
// index they were read from.
const MATCHES_KEPT = 8;
const matchesOf = (Q, idx) => {
  const kept = idx.matches || (idx.matches = new Map());
  let list = kept.get(Q.text);
  if (list) kept.delete(Q.text);
  else {
    list = [];
    for (const d of idx.docs) {
      const m = scoreDoc(Q, d);
      if (m) list.push([d, m]);
    }
    if (kept.size >= MATCHES_KEPT) kept.delete(kept.keys().next().value);
  }
  kept.set(Q.text, list);
  return list;
};

const rank = (Q, idx, { live = null, allow = null, pin = null, limit = 60, type = null, noSynopsis = false, typing = false } = {}) => {
  const { extra, pops, akas, first } = withLive(idx, live);
  const cands = [];
  const consider = (d, m) => {
    if (type && d.type !== type) return;
    for (const aka of akas.get(d) || []) {
      const a = titleScore(Q, aka.tf, d.year);
      if (!m || a.tier > m.tier) m = { tier: a.tier, ym: a.ym, lit: 0, kind: "aka", label: aka.title };
    }
    if (!m || !m.tier) return; // (the catalogue answers loosely: neither of the two names has the words)
    const livePop = pops.get(d.key) || 0;
    const c = { doc: d, ...m, grp: 0, pop: d.pop + 0.5 * livePop }; // (place writes on its own copy: the match is kept)
    c.grp = place(Q, d, c, livePop, typing);
    cands.push(c);
  };
  for (const [d, m] of matchesOf(Q, idx)) consider(d, m);
  for (const d of extra) consider(d, scoreDoc(Q, d));
  // (what only the catalogue's name for it can match)
  for (const d of akas.keys()) if (!extra.includes(d) && !scoreDoc(Q, d)) consider(d, null);
  layoutPass(Q, cands, [idx.docs, extra], (d) => !type || d.type === type, (LQ, d, m) => {
    const livePop = pops.get(d.key) || 0;
    return { doc: d, ...m, grp: place(LQ, d, m, livePop, typing), pop: d.pop + 0.5 * livePop };
  });
  // The name it has in another language: "der untergang", "la casa de papel". The catalogue answers
  // Downfall and Money Heist first, by their English names; here only something obscure is called
  // that. (A film if that is one; the other kind only when neither answer begins with what is.)
  const called = Q.len >= 5 ? cands.filter((c) => c.tier >= 900) : [];
  if (called.length && !cands.some((c) => known(c.doc) && c.tier >= 360)) {
    const meant = first.filter((d) => known(d) && called.some((c) => c.doc.type === d.type));
    const itself = first.some((d) => called.some((c) => c.doc === d));
    for (const d of meant.length || itself ? meant : first.filter(known)) {
      const i = cands.findIndex((c) => c.doc === d);
      if (i >= 0) cands.splice(i, 1);
      consider(d, { tier: 900, ym: 0, lit: 0, kind: "aka", label: null, foreign: true });
    }
  }
  cands.sort(cmp);
  // the title was named exactly: no near-misses under it (one that a child may not see names nothing)
  let named = false;
  const out = [];
  let solid = 0;
  for (const c of cands) {
    const fuzzy = (c.kind === "title" || c.kind === "aka") && c.tier >= 560 && c.tier <= FUZZY_WHOLE;
    if ((named && (fuzzy || c.grp === G_SLIP)) || (c.kind === "synopsis" && (named || noSynopsis))) continue;
    if (c.kind === "synopsis" && solid >= 12) continue;
    if (allow && !allow(cardItem(c.doc))) continue;
    if (!out.length) named = c.tier >= 1000;
    if (c.kind !== "synopsis") solid++;
    out.push(c);
    if (out.length >= limit) break;
  }
  // The card that was first when the local answer was painted stays first
  // when the catalogue's answer arrives — unless something matches BETTER.
  if (pin && out.length > 1 && out[0].doc.key !== pin) {
    const i = out.findIndex((c) => c.doc.key === pin);
    if (i > 0 && out[i].tier === out[0].tier && out[i].grp === out[0].grp && out[i].ym === out[0].ym) out.unshift(...out.splice(i, 1));
  }
  return out;
};

// ---------- cards ----------
// what the kids gate judges (and what a card is built from)
const cardItem = (d) => (d.inLibrary ? d.item : { imdbId: d.imdbId, type: d.type, title: d.title, year: d.year });
const WHY = {
  episode: (c) => c.label,
  person: (c) => `With ${c.label}`,
  role: (c) => c.label,
  aka: () => null,
};
const card = (d, extra = {}) =>
  d.inLibrary
    ? { ...listEntry(d.item), imdbId: d.imdbId || d.item.imdbId || undefined, inLibrary: d.libId, source: "downloaded", key: d.key, ...extra }
    : {
        imdbId: d.imdbId, type: d.type, title: d.title, year: d.year, poster: d.cover, cover: d.cover,
        rating: scores.scoreOf(d), genres: d.genres, synopsis: d.synopsis, inLibrary: null, source: "stream", key: d.key, ...extra,
      };
const resultCard = (c) => {
  const meta = WHY[c.kind] ? WHY[c.kind](c) : null;
  return card(c.doc, { match: { tier: c.tier, kind: c.kind, ...(c.label ? { label: c.label } : {}), ...(c.exact ? { exact: true } : {}) }, ...(meta ? { meta } : {}) });
};

// ---------- the related tail ----------
const RELATED_MAX = 18;
// Is the top match something to build a "More like …" on? An exact title always; a
// looser match only when it is nearly alone (typing "incep" with one film left is a
// decision, typing "th" with forty is not).
const anchorOf = (ranked) => {
  const top = ranked[0];
  if (!top || (top.kind !== "title" && top.kind !== "aka")) return null;
  if (top.tier >= 1000) return top;
  if (top.tier < 580) return null;
  return ranked.filter((c) => (c.kind === "title" || c.kind === "aka") && c.tier >= 580).length <= 3 ? top : null;
};

const neighbours = (anchor, idx) => {
  const ag = new Set(anchor.genres || []);
  // who shares its cast: straight from the people index, not a scan
  const shared = new Map(); // doc key → { n, name }
  for (const p of anchor.people) {
    const hit = idx.people.get(p.v.s);
    if (!hit) continue;
    for (const key of hit.keys) {
      const cur = shared.get(key);
      if (cur) cur.n++;
      else shared.set(key, { n: 1, name: p.name });
    }
  }
  const out = [];
  for (const d of idx.docs) {
    if (d === anchor || !d.cover) continue;
    const sh = shared.get(d.key);
    let g = 0;
    for (const x of d.genres) if (ag.has(x)) g++;
    if (!sh && (g < 2 && !(ag.size === 1 && g === 1))) continue;
    if (!sh && d.type !== anchor.type) continue;
    const union = ag.size + d.genres.length - g;
    const score = 3 * (sh ? sh.n : 0) + 2 * (union ? g / union : 0) + (d.type === anchor.type ? 0.5 : 0) + (d.rating || 0) / 20 + (d.inLibrary ? 0.3 : 0);
    out.push({ d, score, sh });
  }
  out.sort((a, b) => b.score - a.score || (a.d.title < b.d.title ? -1 : 1));
  return out.slice(0, 60).map(({ d, score, sh }) => ({
    d, score,
    why: sh ? { kind: "cast", label: `With ${sh.name}` } : { kind: "genre", label: anchor.genres.filter((x) => d.genres.includes(x)).slice(0, 2).join(" · ") },
  }));
};

// catalogue-shaped rows (a franchise, a "more like this" row, a person's
// credits) → documents, the library's copy standing in where there is one
const docsFromItems = (items, idx) => {
  let marked = [];
  try { marked = src.markLibrary((items || []).filter((m) => m && m.title).map((m) => ({ ...m }))); } catch { marked = items || []; }
  const out = [];
  for (const m of marked) {
    const d = (m.inLibrary && idx.byLib.get(m.inLibrary)) || (m.imdbId && idx.byImdb.get(m.imdbId)) ||
      namesake(idx.byTitle, m) ||
      (m.imdbId && (m.poster || m.cover) ? catalogDoc(m, 0) : null);
    if (d) out.push(d);
  }
  return out;
};

const buildRelated = (idx, { anchor = null, similarItems = null, genre = null, exclude, allow }) => {
  const out = [];
  const have = new Set(exclude);
  const push = (d, why) => {
    if (out.length >= RELATED_MAX || have.has(d.key)) return;
    if (allow && !allow(cardItem(d))) return;
    have.add(d.key);
    out.push(card(d, { why }));
  };
  if (anchor) {
    const d0 = anchor.doc;
    if (d0.imdbId) {
      let coll = null;
      try { coll = d0.type === "movie" ? src.collectionCached(d0.imdbId) : null; } catch {}
      if (coll && coll.collection && Array.isArray(coll.collection.items)) {
        for (const d of docsFromItems(coll.collection.items, idx)) push(d, { kind: "collection", label: coll.collection.name });
      }
      let sim = similarItems;
      if (!sim) { try { sim = src.similarCached(d0.type, d0.imdbId); } catch {} }
      for (const d of docsFromItems(sim || [], idx)) push(d, { kind: "similar", label: `Like ${d0.title}` });
    }
    for (const n of neighbours(d0, idx)) push(n.d, n.why);
    return { label: `More like ${d0.title}`, kind: "similar", items: out };
  }
  if (genre) {
    const pool = idx.docs.filter((d) => d.cover && d.genres.includes(genre));
    pool.sort((a, b) => (b.inLibrary ? 1 : 0) - (a.inLibrary ? 1 : 0) || (b.rating || 0) - (a.rating || 0) || b.pop - a.pop || (a.title < b.title ? -1 : 1));
    for (const d of pool) push(d, { kind: "genre", label: genre });
    return { label: genre, kind: "genre", items: out };
  }
  return { label: null, kind: null, items: [] };
};

// ---------- people from TMDB (a name the local index does not know) ----------
const personMiss = new Map(); // normalised query → at
const personInFlight = new Map();
const tmdbPerson = async (name) => {
  const key = norm(name);
  const store = seen();
  const people = store.data.people || (store.data.people = {});
  const hit = people[key];
  if (hit && hit.photo !== undefined && Date.now() - hit.at < TMDB_PERSON_TTL) return hit; // (no `photo`: kept before faces were)
  if (personMiss.has(key) && Date.now() - personMiss.get(key) < 6 * 3600 * 1000) return null;
  if (personInFlight.has(key)) return personInFlight.get(key);
  const p = (async () => {
    const { tmdb, addImdbIds, mapItems } = similarLib();
    const failures = require("../lib/upstream").failureCount();
    const found = ((await tmdb("search/person", `&query=${encodeURIComponent(name)}`)).results || [])
      .sort((a, b) => (b.popularity || 0) - (a.popularity || 0));
    const qv = mkView(key.split(" "));
    const person = found.find((x) => {
      const t = tierView(qv, mkView(norm(x.name).split(" ").filter(Boolean)));
      return t >= 1000 || (qv.w.length >= 2 && t >= 600);
    });
    if (!person) {
      personMiss.set(key, Date.now());
      if (personMiss.size > 500) personMiss.delete(personMiss.keys().next().value);
      return null;
    }
    const credits = await tmdb(`person/${person.id}/combined_credits`);
    const rows = [...(credits.cast || []), ...(credits.crew || []).filter((c) => c.job === "Director")]
      .filter((c) => c.poster_path && (c.media_type === "movie" || c.media_type === "tv") && !(c.genre_ids || []).includes(10767) && !(c.genre_ids || []).includes(10763))
      .sort((a, b) => (b.vote_count || 0) - (a.vote_count || 0));
    const seenIds = new Set();
    const top = rows.filter((c) => (seenIds.has(`${c.media_type}${c.id}`) ? false : seenIds.add(`${c.media_type}${c.id}`))).slice(0, 14);
    const movies = await addImdbIds(mapItems(top.filter((c) => c.media_type === "movie"), "movie"), "movie");
    const shows = await addImdbIds(mapItems(top.filter((c) => c.media_type === "tv"), "series"), "series");
    const order = new Map(top.map((c, i) => [c.id, i]));
    const items = [...movies, ...shows].filter((m) => m.imdbId).sort((a, b) => order.get(a.tmdbId) - order.get(b.tmdbId));
    const entry = {
      name: person.name, id: person.id, dept: person.known_for_department || null,
      photo: person.profile_path ? `https://image.tmdb.org/t/p/w185${person.profile_path}` : null, items, ids: items.map((m) => m.imdbId), at: Date.now(),
    };
    // (a film whose id TMDB would not say just now is missing here: good for this answer, not for a month)
    if (require("../lib/upstream").failureCount() === failures) {
      people[key] = entry;
      if (norm(person.name) !== key) people[norm(person.name)] = entry;
      const keys = Object.keys(people);
      if (keys.length > 300) keys.sort((a, b) => people[a].at - people[b].at).slice(0, 60).forEach((k) => delete people[k]);
      store.save();
    }
    rememberSeen(items.map((m, i) => ({ ...m, _rank: 6 + Math.min(7, i) })));
    return entry;
  })().finally(() => personInFlight.delete(key));
  personInFlight.set(key, p);
  return p;
};

// Who the words name, when they name a person of the index: the closest name, then
// the one with the most titles. `first`: the person is what was meant, not a film,
// unless a title people know says it better ("Rocky" is a film, "World War II with
// Tom Hanks" is no answer to "tom hanks").
const known = (d) => d.inLibrary || d.notable;
const personMeant = (Q, idx, title) => {
  let best = null;
  for (const [s, t] of personTiers(Q)) {
    const p = idx.people.get(s);
    if (p && (!best || t > best.t || (t === best.t && p.keys.size > best.n))) best = { name: p.name, s, t, n: p.keys.size };
  }
  if (!best || (best.t < 420 && (Q.len < 5 || best.n < 3))) return null;
  const bar = best.t === 420 ? 1000 : best.t === 400 ? 820 : 800;
  best.first = !(title && title.tier >= bar && known(title.doc));
  return best.first || best.t === 420 || Q.words.length > 1 ? best : null;
};
const PERSON_MAX = 40;
// Their titles, most watched first (TMDB's own order when it was asked).
const personDocs = (idx, who, entry) => {
  const out = new Set(entry ? docsFromItems(entry.items, idx) : []);
  const mine = who && idx.people.get(who.s);
  const rest = mine ? [...mine.keys].map((k) => (k.startsWith("lib:") ? idx.byLib.get(k.slice(4)) : idx.byImdb.get(k))).filter(Boolean) : [];
  const fame = (d) => (d.inLibrary ? d.fame || 0.1 : d.pop);
  for (const d of rest.sort((a, b) => fame(b) - fame(a) || (a.title < b.title ? -1 : 1))) out.add(d);
  return [...out];
};

// ---------- the search ----------
const spokenLib = lazy(require, "./spoken");
const episodeAsk = lazy(require, "./episodeask");
// Hebrew that matched this well is placed: a title's official Hebrew name (900+), or
// the whole English title by its sounds. Below it the Hebrew Wikipedia is asked for
// the English name (search below).
const HE_STRONG = heb.TIERS.SOUND_WHOLE;
const LIVE_MIN = 3; // while typing; a committed search asks at any length
const LIVE_BUDGET = 6000;
const RELATED_BUDGET = 3000;
const liveText = (text) => String(text).replace(/[^\p{L}\p{N}'\u2019&]+/gu, " ").replace(/\s+/g, " ").trim() || String(text);
// several answers for one kind, interleaved by their own order (first of each, second of each…)
const mergeRanked = (lists) => {
  const out = [];
  const seenIds = new Set();
  const n = Math.max(0, ...lists.map((l) => l.length));
  for (let i = 0; i < n; i++) for (const l of lists) {
    const m = l[i];
    const k = m && (m.imdbId || `${m.type}|${m.title}|${m.year}`);
    if (!m || seenIds.has(k)) continue;
    seenIds.add(k);
    out.push(m);
  }
  return out;
};
const within = (p, ms) => Promise.race([p, new Promise((r) => { const t = setTimeout(() => r(undefined), ms); if (t.unref) t.unref(); })]);

// search(q, opts) → {
//   q, results: [card], related: [card + why], relatedLabel, relatedKind,
//   anchor, pending, catalogFailed, tookMs }
// opts.wait: also wait (on a budget) for the live catalogue and for a related row
// that has to be fetched; without it `pending` says a second call with wait would
// add to the answer. opts.ahead: nothing outside is asked at all (never with wait).
//
// This one: the words name an episode ("breaking bad s2e5"). The answer for the
// show's name, with `episode` { key, season, episode, title, play }. Null when a
// title is really called that ("Star Wars: Episode IV"), or no show answers to the
// name.
const episodeSearch = async (asked, Q, idx, opts) => {
  const whole = opts.asked ? null : rank(Q, idx, { allow: opts.allow || null, limit: 1 })[0];
  if (whole && (whole.kind === "title" || whole.kind === "aka") && whole.tier >= 900) return null;
  const r = await search(asked.title.slice(0, 80), { ...opts, noEpisode: true });
  const bar = asked.season == null || asked.episode == null ? 1000 : 760; // ("house of dragon s2e1")
  const i = r.results.findIndex((x) => x.type === "show" && x.match && (x.match.tier >= bar || (x.match.tier >= 560 && x.inLibrary) || x.match.kind === "aka"));
  if (i < 0) {
    if (r.pending) return { ...r, results: [], related: [], relatedLabel: null, relatedKind: null, anchor: null };
    if (opts.asked) return null;
    // no show is called that: what has all the words, or else what the name finds without the numbers
    const all = await search(Q.text, { ...opts, noEpisode: true });
    return all.results.length || all.pending ? all : r;
  }
  const [show] = r.results.splice(i, 1);
  r.results.unshift(show);
  const now = ensureIndex();
  const d = (show.inLibrary && now.byLib.get(show.inLibrary)) || now.byImdb.get(show.imdbId) || null;
  const season = asked.season == null ? 1 : asked.season;
  const number = asked.episode;
  const here = d && d.inLibrary && number != null
    ? (d.item.seasons || []).flatMap((se) => (se.episodes || []).map((e) => ({ ...e, season: e.season || se.number }))).find((e) => e.season === season && e.episode === number)
    : null;
  const named = d && d.eps && number != null ? d.eps.find((e) => e.s === season && e.e === number) : null;
  const { person, ...rest } = r;
  return { ...rest, episode: { key: show.key, season, episode: number, title: named ? named.title : null, play: here && here.id ? { id: here.id } : null } };
};

const search = async (q, opts = {}) => {
  const started = process.hrtime.bigint();
  const Q = parseQuery(q);
  const empty = { q: Q.text, results: [], related: [], relatedLabel: null, relatedKind: null, anchor: null, pending: false, catalogFailed: false, tookMs: 0 };
  if (!Q.len) return empty;
  const idx = ensureIndex();
  const allow = typeof opts.allow === "function" ? opts.allow : null;
  const asked = opts.noEpisode ? null : opts.asked || episodeAsk().ask(Q.text); // (`asked`: media/spoken.js heard one)
  if (asked) {
    const r = await episodeSearch(asked, Q, idx, { ...opts, allow });
    if (r) return { ...r, q: Q.text };
  }
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || 60, 1), 80);
  const wantLive = !opts.localOnly && (opts.commit || Q.len >= LIVE_MIN);
  let pending = false;
  let catalogFailed = false;
  let waited = 0;

  // What the live catalogue is asked: the words (it finds nothing for "WALL·E",
  // everything for "WALL E"), and, when a year was typed, the name without it too (it
  // does not understand "her 2013").
  const asks = [liveText(Q.text)];
  if (Q.baseText) asks.push(asks[0].replace(/ \d{4}$/, "")); // (as written: Q's own words have no final letters, "ספיידרמנ")
  // "WALL·E", "wall-e 2008": the catalogue knows it as one word (its year is none of it)
  const name = asks[asks.length - 1].split(" ");
  const joined = /[\p{L}\p{N}][·•.\-][\p{L}\p{N}]/u.test(Q.text) && name.length <= 3 ? name.join("").replace(/['’&]/g, "").toLowerCase() : null;
  if (joined && !asks.includes(joined)) asks.push(joined);
  const lives = [];
  for (const ask of asks) {
    let hit = null;
    try { hit = src.liveCached(ask); } catch {}
    if (!hit && wantLive) {
      // (`ahead`: asked at every letter, from what is in memory; the catalogue is
      // left to the ask that comes when the typing stops)
      const p = opts.ahead ? null : Promise.resolve().then(() => src.live(ask)).catch(() => null);
      if (opts.wait) hit = p; // awaited together, below
      else pending = true;
    }
    if (hit) lives.push(hit);
  }
  // (somebody's name: their face and films are asked for beside the catalogue, not after it)
  const asking = new Map(); // name → their entry, on its way
  const askPerson = (name) => {
    if (!asking.has(name)) asking.set(name, Promise.resolve().then(() => src.personFetch(name)).catch(() => null));
    return asking.get(name);
  };
  if (opts.wait && src.canFetchPeople()) {
    const w = personMeant(Q, idx, null);
    if (w && w.t === 420) askPerson(w.name);
  }
  // (and a title named in full: what is like it; similar.js makes a row once, whoever asks)
  if (opts.wait && lives.some((x) => typeof x.then === "function") && src.canFetchSimilar()) {
    const a = anchorOf(rank(Q, idx, { live: null, allow, pin: opts.pin || null, limit, type: opts.type || null, noSynopsis: true, typing: false }));
    if (a && a.tier >= 1000 && a.doc.imdbId) Promise.resolve().then(() => src.similarFetch(a.doc.type, a.doc.imdbId)).catch(() => {});
  }
  let live = null;
  if (lives.length) {
    const t0 = Date.now();
    const got = lives.some((x) => typeof x.then === "function")
      ? await within(Promise.all(lives), LIVE_BUDGET)
      : lives;
    waited += Date.now() - t0;
    const ok = (got || []).filter(Boolean);
    // An answer made while the catalogue failed or was too slow for the page
    // (`degraded`, media/discover.js) is NOT "the catalogue has nothing": it is a
    // failure, said as one, so the screen offers to try again instead of "No results".
    // The late answer is kept upstream and the next ask finds it.
    if (ok.length < lives.length || ok.some((x) => x.degraded)) catalogFailed = true;
    if (ok.length) live = { movies: mergeRanked(ok.map((x) => x.movies || [])), shows: mergeRanked(ok.map((x) => x.shows || [])) };
  }
  if (live) {
    try {
      const rows = [];
      for (const list of [live.movies, live.shows]) list.forEach((m, i) => rows.push({ ...m, _rank: i }));
      src.remember(rows);
    } catch {}
  }

  // the query IS a genre ("comedy"): its titles are the related tail's job,
  // not forty synopsis matches
  const genreName = idx.genres.get(Q.f.raw.s) || null;
  const ranked = rank(Q, idx, { live, allow, pin: opts.pin || null, limit, type: opts.type || null, noSynopsis: !!genreName, typing: !opts.commit });
  const exclude = ranked.map((c) => c.doc.key);
  const bestTitle = ranked.find((c) => (c.kind === "title" || c.kind === "aka") && !c.foreign);
  const anchor = anchorOf(ranked);
  const genre = !bestTitle || bestTitle.tier < 1000 ? genreName : null;
  // a person: someone the index knows, or a name TMDB knows (asked only when no
  // title people know really matched — a title search never costs a lookup)
  let who = genre ? null : personMeant(Q, idx, bestTitle);
  let entry = null;
  const looksLikeName = Q.len >= 5 && !/\d/.test(Q.f.raw.s) && (Q.words.length >= 2 || !!who);
  const titled = bestTitle && bestTitle.tier >= LIFTED && (known(bestTitle.doc) || bestTitle.tier >= 1000);
  if (!genre && looksLikeName && (who ? who.first || who.t === 420 : !titled) && src.canFetchPeople()) {
    const name = who ? who.name : Q.text;
    try { entry = src.personCached(name); } catch {}
    if (!entry && opts.wait) {
      const t0 = Date.now();
      entry = (await within(askPerson(name), RELATED_BUDGET)) || null;
      waited += Date.now() - t0;
    } else if (!entry) pending = true;
    if (entry && !who && (entry.items || []).length) who = { name: entry.name, s: norm(entry.name), t: 400, first: true };
  }
  let person = null;
  let list = ranked;
  if (who) {
    const theirs = personDocs(idx, who, entry)
      .filter((d) => (!opts.type || d.type === opts.type) && (!allow || allow(cardItem(d)))).slice(0, PERSON_MAX)
      .map((doc) => ({ doc, tier: who.t, kind: "person", label: who.name }));
    if (theirs.length) {
      const face = entry ? { name: entry.name, id: entry.id ? `tmdb:${entry.id}` : null, photo: entry.photo || null, dept: entry.dept || null } : { name: who.name, id: null, photo: null, dept: null };
      person = { ...face, first: who.first, count: who.first ? theirs.length : 0, items: who.first ? [] : theirs.map(resultCard) };
      if (who.first) {
        const mine = new Set(theirs.map((c) => c.doc.key));
        list = [...theirs, ...ranked.filter((c) => !mine.has(c.doc.key) && !(c.kind === "person" && c.label === who.name))].slice(0, Math.max(limit, theirs.length));
      }
    }
  }

  let related = { label: null, kind: null, items: [] };
  if (person && person.first) {
    // (their titles lead the results; nothing is "more like" a person)
  } else if (anchor) {
    let similarItems = null;
    const d0 = anchor.doc;
    let cached = null;
    try { cached = d0.imdbId ? src.similarCached(d0.type, d0.imdbId) : null; } catch {}
    // a row that has to be FETCHED is fetched only for a title named in full
    // (never per keystroke), only in the waiting call, and on a budget
    if (!(cached && cached.length) && d0.imdbId && anchor.tier >= 1000 && src.canFetchSimilar()) {
      if (opts.wait) {
        const t0 = Date.now();
        similarItems = (await within(Promise.resolve().then(() => src.similarFetch(d0.type, d0.imdbId)).catch(() => null), RELATED_BUDGET)) || null;
        waited += Date.now() - t0;
      } else pending = true;
    }
    related = buildRelated(idx, { anchor, similarItems, exclude, allow });
  } else if (genre) {
    related = buildRelated(idx, { genre, exclude, allow });
  } else if (person) {
    related = { label: `With ${person.name}`, kind: "person", items: person.items.filter((x) => !exclude.includes(x.key)).slice(0, RELATED_MAX) };
  }

  // Hebrew the index could not place: its English name from the Hebrew Wikipedia
  // (media/spoken.js: one call on a budget, remembered for a day), searched in its
  // place when that finds better. A committed search only (Enter, a recent), never per
  // keystroke, and asked in the waiting call.
  const top = ranked[0] ? ranked[0].tier : 0;
  if (opts.commit && !opts.noHebrewFallback && Q.snd && top < HE_STRONG) {
    let sp = null;
    try { sp = spokenLib()._internals; } catch {}
    const cached = sp ? sp.englishTitleCached(Q.text) : null;
    let en = cached ? cached.title : undefined;
    if (sp && en === undefined && opts.wait) {
      const t0 = Date.now();
      try { en = await sp.englishTitle(Q.text); } catch { en = null; }
      waited += Date.now() - t0;
    } else if (sp && en === undefined) pending = true; // the waiting call asks
    if (en && !heb.hasHebrew(en)) {
      const t0 = Date.now();
      const r2 = await search(en.slice(0, 80), { ...opts, noHebrewFallback: true });
      waited += Date.now() - t0;
      const t2 = r2.results[0] && r2.results[0].match ? r2.results[0].match.tier : 0;
      if (t2 > top) {
        return {
          ...r2, q: Q.text, hebrewTitle: en, pending: !!r2.pending || pending, catalogFailed: !!r2.catalogFailed || catalogFailed,
          tookMs: Math.max(0, Math.round((Number(process.hrtime.bigint() - started) / 1e6 - waited) * 100) / 100),
        };
      }
    }
  }

  return {
    q: Q.text,
    results: list.map(resultCard),
    // { name, id, photo, dept, first, count, items }: the first `count` results
    // are this person's; not `first`: a title was meant, theirs are in `items`
    ...(person ? { person } : {}),
    related: related.items,
    relatedLabel: related.items.length ? related.label : null,
    relatedKind: related.items.length ? related.kind : null,
    anchor: anchor && !(person && person.first) ? { key: anchor.doc.key, title: anchor.doc.title } : null,
    pending,
    catalogFailed,
    // the engine's own time: what it waited for outside (the catalogue, TMDB) is not in it
    tookMs: Math.max(0, Math.round((Number(process.hrtime.bigint() - started) / 1e6 - waited) * 100) / 100),
  };
};

// ---------- suggestions ----------
// Which characters of the title the query matched: [[start, end), …] in the title as
// it is printed. Empty for a typo match: nothing to underline.
const highlight = (display, Q) => {
  const chars = [];
  const at = [];
  const starts = [];
  let sep = true;
  const s = String(display || "");
  for (let i = 0; i < s.length; i++) {
    const f = s[i] === "&" ? "" : norm(s[i]).replace(/ /g, "");
    if (!f) {
      if (!/['’׳״\p{M}]/u.test(s[i])) sep = true; // (these stand inside a word)
      continue;
    }
    for (const c of f) {
      if (sep) starts.push(chars.length);
      sep = false;
      chars.push(c);
      at.push(i);
    }
  }
  const sq = chars.join("");
  const out = [];
  const add = (a, n) => out.push([at[a], at[a + n - 1] + 1]);
  const whole = Q.f.raw.q;
  const first = starts.find((st) => sq.startsWith(whole, st));
  if (first !== undefined) add(first, whole.length);
  else {
    for (const w of Q.f.raw.w) {
      const st = starts.find((x) => sq.startsWith(w, x));
      if (st !== undefined) add(st, w.length);
    }
  }
  out.sort((a, b) => a[0] - b[0]);
  return out.filter((r, i) => i === 0 || r[0] >= out[i - 1][1]);
};

// suggest(q, {limit, type, allow}) → [
//   { kind: "title", id?, imdbId?, type, title, year, cover, inLibrary, hl },
//   { kind: "person", name, count, hl },
//   { kind: "genre", name, hl } ]
// Titles that start with what was typed come first (library, then catalogue), then
// people and a genre, then looser and typo'd titles. The order inside a tier does
// not depend on the query, so the first row stays where it is while it still matches
// as well as anything else.
const SUGGEST_MAX = 8;
const suggest = (q, opts = {}) => {
  const Q = parseQuery(q);
  if (!Q.len) return [];
  const idx = ensureIndex();
  const limit = Math.min(Math.max(parseInt(opts.limit, 10) || SUGGEST_MAX, 1), 10);
  const type = opts.type === "movie" || opts.type === "show" ? opts.type : null;
  const allow = typeof opts.allow === "function" ? opts.allow : null;
  const floor = Q.len === 1 ? 900 : Q.len === 2 ? 760 : 580;
  // what the live catalogue already answered for these very letters is in
  // memory: its titles can be suggested too (never fetched for a suggestion)
  let live = null;
  try { live = src.liveCached(liveText(Q.text)); } catch {}
  const { extra, pops } = withLive(idx, live);
  const cands = [];
  const consider = (d, m) => {
    if (type && d.type !== type) return;
    if (!d.cover && !d.inLibrary) return;
    if (!m || m.tier < floor || (m.kind !== "title" && m.kind !== "aka")) return;
    const livePop = pops.get(d.key) || 0;
    const c = { doc: d, ...m, grp: 0, pop: d.pop + 0.5 * livePop };
    c.grp = place(Q, d, c, livePop, true);
    cands.push(c);
  };
  const kept = idx.matches && idx.matches.get(Q.text); // (searched for already: nothing is read again)
  if (kept) for (const [d, m] of kept) consider(d, m);
  else for (const d of idx.docs) if (!type || d.type === type) consider(d, scoreDoc(Q, d, true));
  for (const d of extra) consider(d, scoreDoc(Q, d, true));
  layoutPass(Q, cands, [idx.docs, extra], (d) => (!type || d.type === type) && !!(d.cover || d.inLibrary), (LQ, d, m) => {
    const livePop = pops.get(d.key) || 0;
    const grp = place(LQ, d, m, livePop, true);
    if (m.tier < (LQ.len === 1 ? 900 : LQ.len === 2 ? 760 : 580)) return null;
    return { doc: d, ...m, grp, pop: d.pop + 0.5 * livePop };
  });
  cands.sort(cmp);
  const all = [];
  for (const c of cands) {
    if (allow && !allow(cardItem(c.doc))) continue;
    if (c.ym < 0 && c.tier <= OTHER_NUMBER && all.length && all[0].tier >= 1000) continue; // (as in rank: the one with that number is here)
    all.push(c);
    if (all.length >= limit) break;
  }
  // letters found in the MIDDLE of a word ("rea" in Scream) are a result, not
  // a suggestion — unless there is next to nothing else to offer
  const solid = all.filter((c) => c.tier !== 700);
  const titles = solid.length >= 3 ? solid : all;
  const people = [];
  // people from three letters; a surname (any word but the first) from four
  if (Q.len >= 3 && !type) {
    for (const p of idx.people.values()) {
      if (Q.f.raw.m & ~p.v.m) continue; // letters the name does not have
      const t = tierView(Q.f.raw, p.v, false);
      if (t < (Q.len >= 4 ? 760 : 900)) continue;
      let count = 0;
      for (const key of p.keys) {
        const d = key.startsWith("lib:") ? idx.byLib.get(key.slice(4)) : idx.byImdb.get(key);
        if (d && (!allow || allow(cardItem(d)))) count++;
      }
      if (count) people.push({ t, count, name: p.name });
    }
    people.sort((a, b) => b.t - a.t || b.count - a.count || (a.name < b.name ? -1 : 1));
  }
  const genres = [];
  if (Q.len >= 3 && !type) {
    const seenG = new Set();
    for (const [k, name] of idx.genres) {
      if (!k.startsWith(Q.f.raw.s) || seenG.has(name)) continue;
      seenG.add(name);
      genres.push(name);
    }
    genres.sort();
    // (as with people: a genre with nothing in it that a child may see is not offered)
    if (allow) while (genres.length && !idx.docs.some((d) => d.cover && d.genres.includes(genres[0]) && allow(cardItem(d)))) genres.shift();
  }
  const strong = titles.filter((c) => c.tier >= 900);
  const weak = titles.filter((c) => c.tier < 900);
  const nPeople = Math.min(people.length, strong.length >= 4 ? 2 : 3);
  const nGenre = Math.min(genres.length, 1);
  const exactPerson = people.length && people[0].t >= 1000 && !(strong[0] && strong[0].tier >= 1000);
  const titleOut = (c) => ({
    kind: "title",
    id: c.doc.libId || undefined,
    imdbId: c.doc.imdbId || undefined,
    type: c.doc.type,
    title: c.doc.title,
    year: c.doc.year,
    cover: c.doc.cover || (c.doc.item && c.doc.item.cover), // (identity.js finds one later for a title without)
    inLibrary: c.doc.inLibrary,
    hl: c.tier >= 700 && c.kind === "title" ? highlight(c.doc.title, Q) : [],
    ...(c.kind === "aka" && c.label ? { aka: c.label } : {}),
  });
  const personOut = (p) => ({ kind: "person", name: p.name, count: p.count, hl: highlight(p.name, Q) });
  const genreOut = (g) => ({ kind: "genre", name: g, hl: highlight(g, Q) });
  const room = Math.max(1, limit - nPeople - nGenre);
  const head = strong.slice(0, room).map(titleOut);
  const mid = [...people.slice(0, nPeople).map(personOut), ...genres.slice(0, nGenre).map(genreOut)];
  const out = exactPerson ? [...mid, ...head] : [...head, ...mid];
  for (const c of weak) {
    if (out.length >= limit) break;
    out.push(titleOut(c));
  }
  return out.slice(0, limit);
};

// The old answer of /api/search, for older clients: the library items that matched,
// and the cached catalogue's matches, in ranked order.
const legacy = (q, { allow = null } = {}) => {
  const Q = parseQuery(q);
  if (!Q.len) return { results: [], catalog: [] };
  const ranked = rank(Q, ensureIndex(), { allow, limit: 80 });
  return {
    results: ranked.filter((c) => c.doc.inLibrary).slice(0, 40).map((c) => c.doc.item),
    catalog: ranked.filter((c) => !c.doc.inLibrary && c.kind !== "synopsis").slice(0, 24).map((c) => ({
      imdbId: c.doc.imdbId, type: c.doc.type, title: c.doc.title, year: c.doc.year,
      poster: c.doc.cover, rating: scores.scoreOf(c.doc), genres: c.doc.genres, score: c.tier / 10,
    })),
  };
};

const stats = () => {
  const idx = ensureIndex();
  let hebrew = 0;
  for (const d of idx.docs) if (d.akas.some((a) => a.he)) hebrew++;
  return { docs: idx.docs.length, library: idx.byLib.size, people: idx.people.size, genres: idx.genres.size, hebrew };
};

// The titles whose official Hebrew names are worth knowing (media/hetitles.js asks
// TMDB for them a round at a time), most wanted first: the library, the trending
// titles, then the rest by popularity.
const hebrewWants = () => {
  const idx = ensureIndex();
  const rankOf = (d) => (d.inLibrary ? 2 : d.trending ? 1 : 0);
  return idx.docs
    .filter((d) => d.imdbId)
    .sort((a, b) => rankOf(b) - rankOf(a) || b.pop - a.pop || (a.key < b.key ? -1 : 1))
    .map((d) => ({ imdbId: d.imdbId, type: d.type }));
};

// test hooks: replace what the engine reads, drop the index
const _setSources = (next) => {
  src = { ...src, ...next };
  index = null;
  making = null;
  formsCache.clear();
  personCache.clear();
};
const _reset = () => { index = making = null; };

module.exports = {
  search, suggest, legacy, stats, warm, hebrewWants,
  _internals: { norm, forms, tierView, tierForms, parseQuery, titleScore: (...a) => ({ ...titleScore(...a) }), scoreDoc, rank, highlight, build, ensureIndex, anchorOf, _setSources, _reset, layoutOf },
};
