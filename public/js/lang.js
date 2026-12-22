// The household's three subtitle / audio languages, told from a track. PURE.
// tv-native/src/lang.ts is this file with types; src/profiles.js has the rule in miniature.
// Change one, change all three (test/subpick.test.js).
// 
// What is remembered is the LANGUAGE, not the track's label: "Hebrew 2" would not match an
// episode that only has "Hebrew".

// Language tags as they arrive: ISO 639-1 ("he"), 639-2 ("heb"), the old "iw".
const CODES = { he: "he", heb: "he", iw: "he", en: "en", eng: "en", ru: "ru", rus: "ru" };

// "eng" → "en", "en-US" → "en", "HEB" → "he"; null for every other language.
const langCode = (tag) => {
  if (typeof tag !== "string") return null;
  const c = tag.trim().toLowerCase().split(/[-_]/)[0];
  return Object.prototype.hasOwnProperty.call(CODES, c) ? CODES[c] : null;
};

// A label in words. The names match anywhere ("Hebrew 2", "English - SDH",
// "English [Forced]", "עברית"); the three-letter codes only as a word of their
// own ("ENG", "movie.heb"), so "Belarusian" is not Russian.
const WORDS = [
  ["he", /hebrew|עבר|(?:^|[^a-z])heb(?:[^a-z]|$)/i],
  ["en", /english|(?:^|[^a-z])eng(?:[^a-z]|$)/i],
  ["ru", /russian|русск|(?:^|[^a-z])rus(?:[^a-z]|$)/i],
];
const wordLang = (text) => {
  let best = null;
  let at = Infinity;
  for (const [code, re] of WORDS) {
    const m = re.exec(text);
    if (m && m.index < at) {
      at = m.index;
      best = code;
    }
  }
  return best;
};
const CODE_SHAPED = /^[a-z]{2,3}(?:[-_][a-z0-9]+)*$/i;

// A subtitle or audio track -> "he" | "en" | "ru" | null. Its language tag decides when it has
// one (another language: null); library tracks have only a label.
export const langOf = (track) => {
  if (!track) return null;
  const tag = String(track.lang || track.language || "").trim();
  if (tag && !/^(und|mis|zxx|mul)$/i.test(tag)) {
    const c = langCode(tag);
    if (c) return c;
    if (CODE_SHAPED.test(tag)) return null; // "fre", "pt-BR": some other language
    const w = wordLang(tag); // a tag written out: "Hebrew"
    if (w) return w;
  }
  const label = String(track.label || "").trim();
  if (!label) return null;
  if (CODE_SHAPED.test(label)) {
    const c = langCode(label); // a label that is only a code: "en", "heb"
    if (c) return c;
  }
  return wordLang(label);
};

// The stored `subPick` read back: "off" | "he" | "en" | "ru" | null. Reads what older builds
// wrote too (a tag, a label).
export const normPick = (value) => {
  if (typeof value !== "string") return null;
  const v = value.trim();
  if (!v) return null;
  if (v.toLowerCase() === "off") return "off";
  return langCode(v) || langOf({ label: v });
};

// What a hand-picked subtitle is remembered as: "off", its language when it is one of the
// three, else null: a one-off that neither replaces nor clears the household language.
export const pickOf = (track) => (track ? langOf(track) : "off");

// How good a default a track is within its language: 0 full, 1 SDH, 2 forced / signs /
// commentary. The server's flags (src/media/subnames.js) count with the label's words.
export const trackRank = (track) => {
  const l = String((track && track.label) || "");
  if ((track && track.forced === true) || /forced|(?:^|[^a-z])signs?(?:[^a-z]|$)|songs|commentary/i.test(l)) return 2;
  if ((track && track.sdh === true) || /(?:^|[^a-z])(?:sdh|cc)(?:[^a-z]|$)|hearing|closed.?caption/i.test(l)) return 1;
  return 0;
};

// The index of the best track in `lang`, -1 for none: the lowest rank, then the one the server
// starred (src/media/scanner.js starBest), then the first listed. The same rule on the TV.
export const bestTrackIndex = (tracks, lang) => {
  let best = -1;
  let rank = 9;
  let star = false;
  if (!lang || lang === "off") return -1;
  for (let i = 0; i < (tracks || []).length; i++) {
    if (langOf(tracks[i]) !== lang) continue;
    const r = trackRank(tracks[i]);
    const s = tracks[i].star === true;
    if (r < rank || (r === rank && s && !star)) {
      rank = r;
      best = i;
      star = s;
    }
  }
  return best;
};

// What a picked dub is remembered as (`audioLang`): the normalised code for
// the three, else the file's own tag, lowercased — dubs in other languages
// are legitimate and carry over too.
export const audioPick = (tag) => {
  if (typeof tag !== "string" || !tag.trim()) return null;
  return langCode(tag) || tag.trim().toLowerCase();
};
// Whether a track's tag is the remembered dub: "heb" is "he" is "iw".
export const sameAudio = (tag, liked) => {
  const a = audioPick(tag);
  const b = audioPick(liked);
  return !!a && !!b && a !== "und" && a === b;
};

const OURS = { he: "Hebrew", en: "English", ru: "Russian" };
const wordFor = (code) => {
  try { return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || null; } catch { return null; }
};
// The subtitles of a title, by language: [{ code, name, ours, at: [indexes, the best one first] }]
export const byLanguage = (tracks) => {
  const groups = new Map();
  (tracks || []).forEach((t, i) => {
    const tag = String(t.lang || t.language || "").trim().toLowerCase().split(/[-_]/)[0];
    const code = langOf(t) || (/^[a-z]{2,3}$/.test(tag) && tag !== "und" ? tag : "");
    const word = OURS[code] || (code && wordFor(code)) || null;
    const name = word && word !== code ? word : t.label || `Subtitles ${i + 1}`;
    if (!groups.has(name)) groups.set(name, { code, name, ours: !!OURS[code], at: [] });
    groups.get(name).at.push(i);
  });
  for (const g of groups.values()) {
    const best = bestTrackIndex(tracks, g.code);
    g.at.sort((a, b) => (b === best) - (a === best) || trackRank(tracks[a]) - trackRank(tracks[b]) || a - b);
  }
  return [...groups.values()];
};
