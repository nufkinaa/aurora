// "Wrong language": which of a title's other sources are worth offering. PURE: no
// store, no network. Known are the copy's audio tags, the title's original language,
// the audio language the person last picked, and what a source's NAME says (flags, a
// language word after the title). Most releases name no language, so nothing is
// promised:
//   right     names a language this person wants: first, may be ★
//   unknown   says nothing (most of them): next, may be ★
//   other     names another language or says it is a dub: last, never ★
//   same      names only the language(s) of the copy being replaced, or was
//             reported here for its language: left out
"use strict";
const { iso1 } = require("../lib/lang");
const { tierOf, _internals: { tokensOf } } = require("./releasekind");

// A language word in a release name → its ISO 639-1 code. The three-letter ones
// count only after the film's own title (see tagsOf), like the markers in
// media/releasekind.js.
const WORDS = {
  english: "en", eng: "en",
  hebrew: "he", heb: "he",
  russian: "ru", rus: "ru", ukrainian: "uk", ukr: "uk",
  hindi: "hi", tamil: "ta", telugu: "te", malayalam: "ml", kannada: "kn", bengali: "bn", marathi: "mr", punjabi: "pa",
  italian: "it", ita: "it",
  french: "fr", truefrench: "fr", vff: "fr", vfq: "fr", vfi: "fr",
  german: "de", ger: "de", deutsch: "de",
  spanish: "es", spa: "es", esp: "es", castellano: "es", latino: "es",
  portuguese: "pt", por: "pt", dublado: "pt",
  korean: "ko", kor: "ko", japanese: "ja", jpn: "ja",
  chinese: "zh", chi: "zh", mandarin: "zh", cantonese: "zh",
  turkish: "tr", tur: "tr", arabic: "ar", ara: "ar", polish: "pl", pol: "pl", dutch: "nl", nld: "nl",
  thai: "th", vietnamese: "vi", tagalog: "tl", filipino: "tl", indonesian: "id", persian: "fa", farsi: "fa",
};
// …and these in a release's name only (a track called "Swedish Auto" is that film's, in any language)
const IN_NAMES = {
  ...WORDS,
  hungarian: "hu", hun: "hu", czech: "cs", cze: "cs", slovak: "sk", greek: "el", romanian: "ro", bulgarian: "bg",
  serbian: "sr", croatian: "hr", swedish: "sv", swe: "sv", danish: "da", norwegian: "no", finnish: "fi", icelandic: "is",
  urdu: "ur", gujarati: "gu", malay: "ms", catalan: "ca",
};
// "KOR SUB", "HEB SUBS": that language's SUBTITLES, not its audio
const SUBS_AFTER = /^(?:subs?|subbed|subtitles?)$/i;
// With no year in the name the film's title ends at the first technical word.
const TECH = /^(?:\d{3,4}p|4k|uhd|web|webrip|webdl|web-dl|hdrip|bluray|blu-ray|bdrip|brrip|remux|dvdrip|hdtv|x26[45]|h26[45]|hevc|avc|av1)$/i;

const EPISODE = /^(?:s\d{1,2}(?:-?e\d{1,3})*|\d{1,2}x\d{2,3})$/i;
const MORE = /^(?:s\d{1,2}(?:-?e\d{1,3})*|e\d{1,3})$/i; // "S01-S03", "S01 E02", "S01E01-E02"
const VO_MARKS = /^(?:mvo|dvo|avo)$/i;
const ABOUT = /^(?:dl|dub|dubbed|dual|multi|audio|subs?|subbed)$/i;
// what a release puts between its language and the technical words
const AMONG = /^(?:e?ac3|aac\d?|dts|ddp?\d?|truehd|atmos|\d|proper|repack|internal|uncut|extended|remastered|hdr\d*|dv|sdr|\d+bit|amzn|nf|dsnp|hmax|atvp|hulu)$/i;

const uniq = (list) => [...new Set(list.filter(Boolean))];

// One release name → its words after the title. An episode's own name may stand behind its
// number ("S06E15.The.French.Mistake.1080p"): of that part only the words right before the
// technical ones count, when nothing else is there or they cannot be its last word: in capitals
// ("S01E01.Pilot.GERMAN.1080p"; "iTALiAN" is), several, or with "DL", "Dubbed" beside them.
// A whole season has no such name.
const tagsOf = (line) => {
  const { tokens, from } = tokensOf(line);
  let ep = tokens.findIndex((t, i) => i >= from && EPISODE.test(t));
  const tech = tokens.findIndex((t, i) => i > ep && TECH.test(t));
  if (ep < 0 || tech < 0) return from > 0 ? tokens.slice(from) : tech < 0 ? [] : tokens.slice(tech);
  const front = from > 0 ? tokens.slice(from, ep) : [];
  while (MORE.test(tokens[ep + 1])) ep++;
  const word = (t) => !!IN_NAMES[t.toLowerCase()] || VO_MARKS.test(t);
  let i = tech;
  while (i > ep + 1 && (word(tokens[i - 1]) || ABOUT.test(tokens[i - 1]) || AMONG.test(tokens[i - 1]))) i--;
  if (i > ep + 1 && !/^s\d+$/i.test(tokens[ep])) {
    const run = tokens.slice(i, tech);
    const sure = run.some((t) => ABOUT.test(t)) || run.filter(word).length > 1 || run.filter(word).every((t) => !/[a-hj-z]/.test(t));
    if (!sure) i = tech;
  } else i = ep + 1;
  return [...front, ...tokens.slice(i)];
};

// The language words after the film's own title in one release name.
const namedIn = (line) => {
  const tokens = tagsOf(line);
  const out = [];
  for (let i = 0; i < tokens.length; i++) {
    const code = IN_NAMES[tokens[i].toLowerCase()];
    if (code && !(tokens[i + 1] && SUBS_AFTER.test(tokens[i + 1]))) out.push(code);
  }
  return out;
};

// The language words in an audio track's title ("Russian Dub", "Hebrew AC3"): every
// word counts, the three-letter ones too, as there is no film title in front to be
// mistaken for.
const wordsIn = (text) => uniq(String(text || "").toLowerCase().split(/[^a-z]+/).map((w) => WORDS[w]).filter(Boolean));

// Every language a source's name and flags say it has, as ISO 639-1 codes.
const languagesOf = (s) => {
  if (!s) return [];
  const flags = (Array.isArray(s.languages) ? s.languages : []).map(iso1);
  return uniq([...flags, ...namedIn(s.release), ...namedIn(s.filename)]);
};

// A VOICE-OVER release: a Russian TV channel's or studio's voice over the film. Its
// flags ("🇷🇺 / 🇬🇧") read as English, but the main sound is Russian; its NAME
// says so:
//   * written in Cyrillic (with і ї є ґ: Ukrainian);
//   * a voice-over studio or channel (LostFilm, Кураж-Бамбей, Sony Sci-Fi, …);
//   * the trackers' marks MVO, DVO, AVO, "дубляж" after the film's own title.
// → its language (ISO 639-1), or null.
const CYRILLIC = /[Ѐ-ӿ]/;
const UKRAINIAN = /[іїєґІЇЄҐ]/;
const STUDIOS = /(?:^|[^a-z0-9])(?:lostfilm|newstudio|novafilm|baibako|alexfilm|coldfilm|hdrezka|jaskier|amedia|ideafilm|kuraj[\s._-]*bambey|kurazh[\s._-]*bambey|sony[\s._-]*sci[\s._-]*fi|viruse[\s._-]*project|gears[\s._-]*media|rudub|kerob)(?:$|[^a-z0-9])/i;
const voiceOverOf = (s) => {
  if (!s) return null;
  for (const name of [s.release, s.filename]) {
    const line = String(name || "");
    if (!line) continue;
    if (CYRILLIC.test(line)) return UKRAINIAN.test(line) ? "uk" : "ru";
    if (STUDIOS.test(line)) return "ru";
    if (tagsOf(line).some((t) => VO_MARKS.test(t))) return "ru";
  }
  return null;
};
// "Russian voice-over"
const voiceOverLabel = (code) => `${nameOf(code)} voice-over`;

// What this request is after:
//   wanted  the languages to look for, in order
//   wrong   the languages of the copy being replaced
// A language that is on the copy cannot be the one they want; when that leaves
// nothing the tags cannot be trusted (a dub tagged "eng") and no source can be
// called "the same".
const fitFor = ({ copy = [], wish = null, original = null } = {}) => {
  const has = uniq(copy.map(iso1));
  const want = uniq([iso1(wish), iso1(original)]);
  const others = want.filter((l) => !has.includes(l));
  if (others.length || !want.length) return { wanted: others, wrong: has };
  return { wanted: want, wrong: [] };
};

// right | same | other | unknown — the header above.
const judge = (s, fit) => {
  const langs = languagesOf(s);
  // a voice-over in a language not wanted is never "right", whatever its
  // flags say: its sound starts in the voice-over's language
  const vo = voiceOverOf(s);
  if (vo && !fit.wanted.includes(vo)) {
    if (fit.wrong.includes(vo) || (s.badHere && s.badHere.reason === "language")) return "same";
    return "other";
  }
  if (vo || langs.some((l) => fit.wanted.includes(l))) return "right";
  if (s && s.badHere && s.badHere.reason === "language") return "same";
  if (langs.length && langs.every((l) => fit.wrong.includes(l))) return "same";
  if (langs.length || (s && s.dubbed)) return "other";
  return "unknown";
};

// "ru" → "Russian" (the code itself if this Node has no name for it).
const nameOf = (code) => {
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(code) || String(code).toUpperCase();
  } catch {
    return String(code).toUpperCase();
  }
};
const namesOf = (codes) => codes.map(nameOf).join(", ");

const RANK = { right: 0, unknown: 1, other: 2 };

// The list for a "Wrong language" request: same-language copies out, right ones
// first, each row told how it fits (`langFit`, `langLabel`), the ★ cleared (the
// caller picks it again from this order) and one sentence for the sheet. A
// pre-release copy stays last whatever its language.
const arrange = (streams, fit) => {
  const kept = [];
  let hidden = 0;
  for (const s of streams || []) {
    const v = judge(s, fit);
    if (v === "same") { hidden++; continue; }
    const langs = languagesOf(s);
    const vo = voiceOverOf(s);
    const label = v === "right"
      ? nameOf(vo && fit.wanted.includes(vo) ? vo : langs.find((l) => fit.wanted.includes(l)))
      : v === "other" ? (vo ? voiceOverLabel(vo) : langs.length ? namesOf(langs) : null) : null;
    const c = { ...s, langFit: v, langLabel: label };
    delete c.recommended;
    // the language wanted here is no dub, whatever a flag made of it
    if (v === "right") c.dubbed = false;
    kept.push(c);
  }
  const rank = (s) => (tierOf(s) === 2 ? 3 : RANK[s.langFit]);
  const list = kept.map((s, i) => ({ s, i })).sort((a, b) => rank(a.s) - rank(b.s) || a.i - b.i).map(({ s }) => s);
  const wrongNames = fit.wrong.length ? namesOf(fit.wrong) : null;
  let note = null;
  if (!list.length && hidden) note = `Every other version found is ${wrongNames ? `in ${wrongNames}, like this copy` : "reported for its language"}.`;
  else {
    const first = fit.wanted.length ? `Versions in ${namesOf(fit.wanted)} first.` : null;
    const left = hidden ? `${hidden} in ${wrongNames || "the same language"} left out.` : null;
    note = [first, left].filter(Boolean).join(" ") || null;
  }
  return { streams: list, hidden, note };
};

// Any other "Get another version" reason: a voice-over in a language this person
// does not watch in (`wanted`: their audio language and the title's own) goes below
// every other copy but the pre-release ones, never ★, and says what it is on the
// row.
const sinkVoiceOver = (streams, wanted = []) => {
  const want = uniq((wanted || []).map(iso1));
  const rows = (streams || []).map((s, i) => {
    const vo = voiceOverOf(s);
    if (!vo || want.includes(vo)) return { s, i, r: tierOf(s) === 2 ? 2 : 0 };
    const c = { ...s, voiceOver: vo, langLabel: s.langLabel || voiceOverLabel(vo) };
    delete c.recommended;
    return { s: c, i, r: tierOf(s) === 2 ? 2 : 1 };
  });
  return rows.sort((a, b) => a.r - b.r || a.i - b.i).map(({ s }) => s);
};

module.exports = { languagesOf, fitFor, judge, arrange, nameOf, wordsIn, voiceOverOf, sinkVoiceOver };
