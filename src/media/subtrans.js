// Translating a subtitle's cues with a language model — the PURE half of
// "Hebrew subtitles for anything" (media/subai.js does the I/O: which track,
// the model call, the file, the queue).
//
// What it must not break, and how:
//   TIMING   every cue keeps its start and end exactly: the model only ever
//            sees text keyed by the cue's number, and its answer is put back
//            on the same cue. A cue it left out is asked for again, alone;
//            still missing, it keeps the source text (counted: too many and
//            the whole translation is thrown away, media/subai.js).
//   LINES    at most two lines of LINE_MAX characters; a two-speaker cue
//            ("- Hi.\n- Hello.") keeps one line per speaker.
//   TAGS     <i> <b> <u> are kept (a cue that is italic as a whole comes back
//            italic as a whole); anything else — <font>, <c.x>, <v Name>,
//            SubStation {\…} overrides, a {\an8} position too — is dropped:
//            no player of ours reads them; the website and the TV would print "{\an8}" as text.
//   RTL      a Hebrew line that would START with a Latin word ("OK, בוא נלך")
//            is laid out left-to-right by every renderer that takes the
//            direction from the first strong letter (browsers' WebVTT, Android),
//            and its punctuation lands at the wrong end. Such a line gets a
//            RIGHT-TO-LEFT MARK in front; a line that starts in Hebrew needs
//            nothing and gets nothing.
//
// PURE: no requires of the server, no I/O (test/subtrans.test.js).
"use strict";

const LINE_MAX = 40;
// What the translated track is called, on every device (the library's label),
// and the file it is kept in beside the video ("<video>.Hebrew (AI).srt").
const AI_LABEL = "עברית (AI)";
const AI_FILE_LABEL = "Hebrew (AI)";
const isAiFile = (name) => /\.hebrew \(ai\)\.(?:srt|vtt)$/i.test(String(name || ""));
const RLM = "‏";
const HEB = /[֐-׿]/;
const LETTER = /\p{L}/u;
// a strong right-to-left / left-to-right letter
const STRONG = /[֐-ࣿיִ-﷿ﹰ-ﻼ]|[A-Za-zÀ-ɏͰ-ϿЀ-ӿ]/;
const RTL_CHAR = /[֐-ࣿיִ-﷿ﹰ-ﻼ]/;

// ---------- the source text, ready to be sent ----------

const decodeEntities = (s) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&nbsp;/g, " ").replace(/&lrm;|&rlm;/g, "").replace(/&amp;/g, "&");

const KEEP_TAG = /^<\/?[ibu]>$/i;

// Only <i> <b> <u>, lower case, balanced (an unclosed one is closed at the end,
// a stray closing one dropped).
const cleanTags = (s) => {
  const open = [];
  let out = "";
  const re = /<[^>]*>/g;
  let last = 0;
  let m;
  while ((m = re.exec(s))) {
    out += s.slice(last, m.index);
    last = re.lastIndex;
    const tag = m[0].toLowerCase().replace(/\s+/g, "");
    if (!KEEP_TAG.test(tag)) continue;
    const name = tag.replace(/[<>/]/g, "");
    if (tag[1] === "/") {
      const at = open.lastIndexOf(name);
      if (at < 0) continue;
      // close what was opened inside it too
      for (let k = open.length - 1; k >= at; k--) out += `</${open[k]}>`;
      const reopen = open.slice(at + 1);
      open.length = at;
      for (const r of reopen) { out += `<${r}>`; open.push(r); }
    } else {
      out += `<${name}>`;
      open.push(name);
    }
  }
  out += s.slice(last);
  for (let k = open.length - 1; k >= 0; k--) out += `</${open[k]}>`;
  // an empty pair is nothing
  return out.replace(/<([ibu])>(\s*)<\/\1>/g, "$2");
};

const plain = (s) => String(s || "").replace(/<[^>]*>/g, "").replace(/\{[^}]*\}/g, "");

// One cue's text as it goes to the model, and what to put back afterwards.
//   -> { send, pos, italic, dialogue, skip }
//   send      the text to translate ("" when there is nothing to translate)
//   pos       a leading SubStation position ("{\an8}"), or ""
//   italic    the whole cue was in <i>…</i> (sent without it)
//   dialogue  two or more lines that each start with a dash (one per speaker)
//   skip      nothing to translate (no letters: "♪", "…", a blank cue)
const prepare = (text) => {
  let s = decodeEntities(String(text || "").replace(/\r/g, ""));
  s = s.replace(/[‎‏‪-‮⁦-⁩]/g, "");
  const posM = /^\s*(\{\\an\d\})/.exec(s);
  const pos = posM ? posM[1] : "";
  s = s.replace(/\{[^}]*\}/g, "");
  s = cleanTags(s);
  s = s.split("\n").map((l) => l.replace(/[ \t]+/g, " ").trim()).filter((l) => plain(l).trim()).join("\n");
  let italic = false;
  const whole = /^<i>([\s\S]*)<\/i>$/.exec(s);
  if (whole && !/<\/?i>/.test(whole[1])) { italic = true; s = whole[1]; }
  else if (s && s.split("\n").every((l) => /^<i>[^<]*<\/i>$/.test(l))) { italic = true; s = s.replace(/<\/?i>/g, ""); }
  const lines = s.split("\n");
  const dialogue = lines.length >= 2 && lines.every((l) => /^\s*(?:<[ibu]>)*\s*[-–—]/.test(l));
  const skip = !LETTER.test(plain(s));
  return { send: skip ? "" : s, pos, italic, dialogue, skip, source: s };
};

// ---------- the answer, made into a readable cue ----------

// Two lines at most, LINE_MAX each where a break can be found: the break goes
// at the space nearest the middle (the lower line may be the longer one).
const wrap = (text, max = LINE_MAX) => {
  const s = text.replace(/\s*\n\s*/g, " ").replace(/\s+/g, " ").trim();
  if (plain(s).length <= max) return s;
  const spaces = [];
  for (let i = 0; i < s.length; i++) if (s[i] === " ") spaces.push(i);
  if (!spaces.length) return s;
  // never break inside a tag
  const inTag = (i) => s.lastIndexOf("<", i) > s.lastIndexOf(">", i);
  const ok = spaces.filter((i) => !inTag(i));
  if (!ok.length) return s;
  const mid = s.length / 2;
  let best = ok[0];
  for (const i of ok) if (Math.abs(i - mid) < Math.abs(best - mid)) best = i;
  return `${s.slice(0, best)}\n${s.slice(best + 1)}`;
};

// The first strong letter of a line (tags and marks aside) is Latin while the
// line has Hebrew in it: a mark in front makes every renderer lay it out
// right to left. A line that starts in Hebrew gets nothing.
const rtlLine = (line) => {
  const p = plain(line);
  if (!RTL_CHAR.test(p)) return line;
  const first = STRONG.exec(p);
  if (!first || RTL_CHAR.test(first[0])) return line;
  return RLM + line;
};

// The model's text for one cue -> the cue's new text.
//   prep: what prepare() said about the source cue
const finish = (answer, prep, { max = LINE_MAX } = {}) => {
  let s = decodeEntities(String(answer || "").replace(/\r/g, ""));
  s = s.replace(/[‎‏‪-‮⁦-⁩]/g, "").replace(/\{[^}]*\}/g, "");
  // a "<" that is not one of the kept tags would break the WebVTT
  s = s.replace(/<(?!\/?[ibu]>)[^<>]*>/gi, "");
  s = s.split(/(<\/?[ibu]>)/i).map((part, i) => (i % 2 ? part : part.replace(/[<>]/g, ""))).join("");
  s = cleanTags(s);
  if (prep.italic) s = s.replace(/<\/?i>/g, "");
  let lines = s.split("\n").map((l) => l.trim()).filter((l) => plain(l).trim());
  if (prep.dialogue && lines.length >= 2) {
    // one line per speaker, each led by a dash
    lines = lines.map((l) => (/^(?:<[ibu]>)*\s*[-–—]/.test(l) ? l : `- ${l}`));
  } else if (prep.dialogue && lines.length === 1) {
    // the speakers came back on one line: split them at the second dash
    const m = /^(.*?\S)\s+([-–—]\s*\S.*)$/.exec(lines[0].replace(/^\s*[-–—]\s*/, ""));
    lines = m ? [`- ${m[1]}`, `- ${m[2].replace(/^[-–—]\s*/, "")}`] : [wrap(lines[0], max)];
    lines = lines.join("\n").split("\n");
  } else {
    lines = wrap(lines.join(" "), max).split("\n");
  }
  let out = lines.map(rtlLine).join("\n");
  if (prep.italic && out) out = out.split("\n").map((l) => `<i>${l}</i>`).join("\n");
  return out;
};

// ---------- batches ----------

// Cues to send, in batches of at most `size` cues and `chars` characters of
// text, each with the few lines before it as context (for meaning only — a
// pronoun's gender, who "he" is; they are not translated again).
//   items: [{ id, send }] (only the ones with text)
const batches = (items, { size = 40, chars = 2400, context = 3 } = {}) => {
  const out = [];
  let cur = [];
  let n = 0;
  const flush = (at) => {
    if (!cur.length) return;
    const first = at - cur.length;
    out.push({
      context: items.slice(Math.max(0, first - context), first).map((x) => x.send),
      items: cur,
    });
    cur = [];
    n = 0;
  };
  items.forEach((it, i) => {
    if (cur.length && (cur.length >= size || n + it.send.length > chars)) flush(i);
    cur.push(it);
    n += it.send.length;
  });
  flush(items.length);
  return out;
};

const LANG_NAMES = { en: "English", ru: "Russian", es: "Spanish", fr: "French", de: "German", it: "Italian", pt: "Portuguese", ar: "Arabic", tr: "Turkish", nl: "Dutch", ja: "Japanese", ko: "Korean", zh: "Chinese" };
const langName = (code) => LANG_NAMES[String(code || "").toLowerCase()] || "the original language";

// The instructions. The same bytes for every batch of every film from one
// language — the first cached piece of every request (lib/llm.js), so
// nothing per-film or per-batch may ever be added here. ~3,000 characters
// with the examples, some of them Hebrew (more tokens a character than
// English): roughly 750-850 tokens, past Claude Haiku 5.5's 512-token cache
// minimum on its own.
const SYSTEM = (from) =>
  [
    `You translate film and TV subtitles from ${from} into Hebrew, the way a professional Israeli subtitler would: ` +
      "natural spoken Hebrew, short and easy to read, faithful to the meaning and the tone (jokes, swearing and slang included).",
    "",
    "WHAT YOU GET",
    "Before the request you may get THIS FILM: its title, the names in it with the Hebrew spelling to use, and its whole " +
      "subtitle track, numbered, for context only — who speaks to whom, the speakers' genders, running jokes. " +
      "Then a JSON object: \"lines\": {id: text}, the lines to translate now, and sometimes \"before\": the lines just before them.",
    "",
    "WHAT YOU ANSWER",
    "A JSON object {\"lines\": [{\"id\": number, \"text\": hebrew}]} with EVERY id of \"lines\" exactly once and nothing else — " +
      "no prose, no notes. Translate only the ids you were asked for; never translate the context.",
    "",
    "RULES",
    "- Translate each id on its own; never merge or split ids, never move words between them.",
    "- At most two lines (\\n) of about 40 characters each. Shorten wordy speech the way subtitles do; keep the meaning.",
    "- A line that starts with \"-\" is a second speaker: keep one line per speaker, each starting with \"-\".",
    "- Keep <i>, <b>, <u> tags around the matching words.",
    "- Keep names; write them exactly as THIS FILM spells them in Hebrew, every time.",
    "- Translate sounds in brackets: [laughs] -> [צוחק], [door slams] -> [דלת נטרקת].",
    "- Gender: work out WHO says each line from the lines around it in THIS FILM's track — a line that answers the one before " +
      "is usually said by the other person in the scene; a name in a line is usually the listener's. Then use that speaker's gender " +
      "for every word about themselves (a man: \"אני מוכן\", a woman: \"אני מוכנה\") and the listener's for words about them. " +
      "When the track does not tell, masculine.",
    "- Write numbers as digits. Keep song lyrics short and singable.",
    "- Spoken register, the way people talk now: \"אני לא יודע\", not \"איני יודע\"; no literary forms like \"הנך\" or \"אנוכי\".",
    "- Keep the strength of swearing and slang: a mild word stays mild, a strong one stays strong; never clean it up, never add any.",
    "- Idioms are translated by meaning, never word for word: \"break a leg\" -> \"בהצלחה\".",
    "- A line cut mid-sentence (it goes on in the next one) stays cut at the same place; do not finish it.",
    "- Never answer in the source language, never transliterate a whole English sentence, never add a translator's note.",
    "",
    "EXAMPLES",
    "{\"lines\": {\"12\": \"- Where were you?\\n- Out.\", \"13\": \"<i>I told you not to call me here.</i>\", \"14\": \"[phone buzzing]\"}}",
    "-> {\"lines\": [{\"id\": 12, \"text\": \"- איפה היית?\\n- בחוץ.\"}, {\"id\": 13, \"text\": \"<i>אמרתי לך לא להתקשר אליי לכאן.</i>\"}, {\"id\": 14, \"text\": \"[טלפון מזמזם]\"}]}",
    "{\"lines\": {\"40\": \"Are you out of your goddamn mind?\", \"41\": \"We've got 20 minutes, tops.\"}}",
    "-> {\"lines\": [{\"id\": 40, \"text\": \"יצאת מדעתך לגמרי?\"}, {\"id\": 41, \"text\": \"יש לנו 20 דקות, מקסימום.\"}]}",
    "With THIS FILM saying \"Walter = וולטר\", and the line before telling us Dana is a woman:",
    "{\"before\": [\"Dana, you came!\"], \"lines\": {\"7\": \"I wasn't sure you would.\", \"8\": \"Walter, get in the car.\"}}",
    "-> {\"lines\": [{\"id\": 7, \"text\": \"לא הייתי בטוח שתבואי.\"}, {\"id\": 8, \"text\": \"וולטר, תיכנס לאוטו.\"}]}",
    "{\"lines\": {\"90\": \"♪ The night is long and the road is mine ♪\", \"91\": \"So, uh... you wanna...\"}}",
    "-> {\"lines\": [{\"id\": 90, \"text\": \"♪ הלילה ארוך והדרך שלי ♪\"}, {\"id\": 91, \"text\": \"אז, אה... אתה רוצה...\"}]}",
  ].join("\n");

// The reply's schema (lib/llm.js: response_format, strict). An array of
// {id, text} rather than {id: text}: strict structured outputs take no
// free-form keys.
const LINES_SCHEMA = {
  name: "subtitle_lines",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["lines"],
    properties: {
      lines: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["id", "text"],
          properties: { id: { type: "integer" }, text: { type: "string" } },
        },
      },
    },
  },
};

// ---------- the film, as context ----------
// Proper names worth a fixed Hebrew spelling: capitalised words that turn up
// at least `min` times and NOT only at the start of a sentence (where every
// word is capitalised). Common sentence-starters are left out. PURE.
const NOT_NAMES = new Set((
  "I I'm I'll I've I'd OK Okay Yes No Oh Hey Hi Hello Well What Why Who Where When How Come Look Listen Please Thank Thanks " +
  "Sorry Mr Mrs Ms Miss Dr Sir Mom Mum Dad God Jesus Christ Lord Yeah Yep Nope Uh Um Ah Wow Man Guys The A An And But So " +
  "Then Now Just Let Get Go Stop Wait Don't Can't It's That's There's He She We You They This That These Those My Your His Her " +
  "Our Their Is Are Was Were Do Does Did Have Has Had Will Would Could Should May Might Must All Some Any Every Not Never " +
  "Always Maybe Good Great Right Sure Fine Alright Come On Off Up Down In Out Of To For With At By From Into Over Under Again " +
  "Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April June July August September October November December"
).split(/\s+/));
const namesOf = (texts, { min = 3, max = 40 } = {}) => {
  const mid = new Map(); // capitalised mid-sentence
  const any = new Map();
  for (const t of texts) {
    const words = plain(t).replace(/\n/g, " ").split(/\s+/);
    for (let i = 0; i < words.length; i++) {
      const w = words[i].replace(/^[^A-Za-z]+|[^A-Za-z']+$/g, "").replace(/'s$/, "");
      if (!/^[A-Z][a-z]{2,}$/.test(w) || NOT_NAMES.has(w)) continue;
      any.set(w, (any.get(w) || 0) + 1);
      const prev = i ? words[i - 1] : "";
      const start = !i || /[.!?:"]$/.test(prev) || /^[-–—]$/.test(prev);
      // a capital mid-sentence is a name; so is one spoken TO at the start
      // ("Walter, listen.") — the common words that open a sentence that way
      // ("Look," "Well,") are in NOT_NAMES
      const vocative = start && /^[A-Za-z']+[,!]$/.test(words[i].replace(/^[^A-Za-z]+/, ""));
      if (!start || vocative) mid.set(w, (mid.get(w) || 0) + 1);
    }
  }
  return [...any.entries()]
    .filter(([w, n]) => n >= min && (mid.get(w) || 0) >= Math.max(1, Math.ceil(n / 3)))
    .sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? -1 : 1))
    .slice(0, max)
    .map(([w]) => w)
    .sort();
};

// The glossary: one small call per film that spells its names in Hebrew
// once (media/subai.js), so every batch writes them the same way.
const GLOSSARY_SCHEMA = {
  name: "names",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["names"],
    properties: {
      names: {
        type: "array",
        items: { type: "object", additionalProperties: false, required: ["name", "hebrew"], properties: { name: { type: "string" }, hebrew: { type: "string" } } },
      },
    },
  },
};
const glossaryPrompt = (names, from, title = "") => ({
  stable:
    `You spell names from ${langName(from)} film and TV subtitles in Hebrew letters, the way Israeli subtitlers write them ` +
    "(the usual Hebrew spelling for a famous name; otherwise as it sounds). Reply with a JSON object " +
    '{"names": [{"name": string, "hebrew": string}]} with every name you were given, once. ' +
    "If a word is not a name of a person, place or thing in the story, leave it out.",
  variable: JSON.stringify({ ...(title ? { film: title } : {}), names }),
});
// The answer -> [{ name, hebrew }]: only names it was given, only Hebrew,
// short, sorted by name (the film block's bytes must not depend on the
// order the model happened to answer in).
const glossaryOf = (json, names) =>
  (json && Array.isArray(json.names) ? json.names : [])
    .filter((x) => x && names.includes(x.name) && typeof x.hebrew === "string" && HEB.test(x.hebrew) && x.hebrew.trim().length <= 40)
    .map((x) => ({ name: x.name, hebrew: x.hebrew.trim() }))
    .filter((x, i, all) => all.findIndex((y) => y.name === x.name) === i)
    .sort((x, y) => (x.name < y.name ? -1 : x.name > y.name ? 1 : 0));

// The second cached piece: this film. Built ONCE per film and sent unchanged
// with every batch, so after the first batch it is read from the cache at a
// tenth of the price. The whole track goes in when it fits (SCRIPT_MAX: a
// three-hour film is ~120,000 characters, ~30,000 tokens — far below where
// Haiku 5.5's price for long prompts starts, 100,000 tokens).
//   film: { title, names: [{ name, hebrew }], items: [{ id, send }] }
const SCRIPT_MAX = 140000;
const filmContext = (film) => {
  if (!film) return "";
  const out = ["THIS FILM"];
  if (film.title) out.push(`Title: ${film.title}`);
  const names = (film.names || []).filter((n) => n && n.name && n.hebrew);
  if (names.length) out.push(`Names, and how to write them in Hebrew — use exactly these, every time: ${names.map((n) => `${n.name} = ${n.hebrew}`).join("; ")}`);
  const items = film.items || [];
  const script = items.map((x) => `${x.id}: ${x.send.replace(/\n/g, " / ")}`).join("\n");
  if (items.length && script.length <= SCRIPT_MAX) {
    out.push("The whole subtitle track, for context only — translate only the lines you are asked for:", script);
  }
  return out.length > 1 ? out.join("\n") : "";
};

// The request for one batch, as lib/llm.js takes it:
//   stable    [the instructions, this film] — the same bytes for every batch
//   variable  the lines (and the few before them), never cached
const promptFor = (batch, from, context = "") => ({
  stable: [SYSTEM(langName(from)), context].filter(Boolean),
  variable: JSON.stringify({
    ...(batch.context && batch.context.length ? { before: batch.context } : {}),
    lines: Object.fromEntries(batch.items.map((x) => [String(x.id), x.send])),
  }),
});

// The messages for one batch (without the film: the old shape, kept for
// what reads it).
const messagesFor = (batch, from) => {
  const p = promptFor(batch, from);
  return [
    { role: "system", content: p.stable[0] },
    { role: "user", content: p.variable },
  ];
};

// The model's reply -> { id: text }. Models wrap JSON in a fence or prose
// however often they are told not to, and a cut-off reply still has whole
// pairs in it: those are kept.
const parseReply = (text) => {
  let raw = String(text || "").trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  const a = raw.indexOf("{");
  const b = raw.lastIndexOf("}");
  let obj = null;
  if (a >= 0 && b > a) { try { obj = JSON.parse(raw.slice(a, b + 1)); } catch {} }
  if (obj && typeof obj === "object" && !Array.isArray(obj)) {
    // the schema's shape: {"lines": [{"id": 1, "text": "..."}]}
    if (Array.isArray(obj.lines)) {
      const out = {};
      for (const x of obj.lines) if (x && (typeof x.id === "number" || typeof x.id === "string") && typeof x.text === "string") out[String(x.id)] = x.text;
      return out;
    }
    // {"lines": {...}} back as it was sent: the inner object
    if (obj.lines && typeof obj.lines === "object") obj = obj.lines;
    const out = {};
    for (const [k, v] of Object.entries(obj)) if (typeof v === "string") out[k] = v;
    return out;
  }
  const out = {};
  const re = /"(\d+)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
  let m;
  while ((m = re.exec(raw))) {
    try { out[m[1]] = JSON.parse(`"${m[2]}"`); } catch {}
  }
  // …and the whole {"id": n, "text": "..."} pairs of a cut-off array reply
  const re2 = /\{\s*"id"\s*:\s*(\d+)\s*,\s*"text"\s*:\s*"((?:[^"\\]|\\.)*)"\s*\}/g;
  while ((m = re2.exec(raw))) {
    try { out[m[1]] = JSON.parse(`"${m[2]}"`); } catch {}
  }
  return out;
};

// Is this answer a translation of `src` into Hebrew? (A model sometimes hands
// a line back untranslated, or answers about something else.)
const acceptable = (answer, src) => {
  if (typeof answer !== "string") return false;
  const p = plain(answer).trim();
  if (!p) return false;
  if (p.length > plain(src).length * 3 + 40) return false;
  // a line of names or a number may stay as it is; anything with words must be Hebrew
  const srcWords = (plain(src).match(/\p{L}{3,}/gu) || []).length;
  if (srcWords >= 2 && !HEB.test(p)) return false;
  return true;
};

// ---------- cost ----------

// What a translation of these cues should cost, before it is made — on the
// cautious side, as a budget check should be. Assumed, not yet measured
// against a real model (no key on the machine this was built on): English in
// at ~3.6 characters a token with its JSON keys; Hebrew out at ~0.62 tokens
// per character of English (Hebrew text is ~0.85 the length, ~2.5 characters
// a token), plus THINK_TOKENS a call for the model's thinking at low effort.
// The stable part of every call — the instructions (SYSTEM_TOKENS) and the
// film (`contextTokens`: its names and whole track) — is written to the
// cache once and read back by every later batch at a tenth of the price.
// A 1,500-line film with its track as context: ~$0.05 at Claude Haiku 5.5
// prices ($0.10 in, $0.50 out, $0.01 cached, $0.125 written, per million).
const SYSTEM_TOKENS = 850;
const THINK_TOKENS = 300;
const estimate = (items, { batchCount = 1, priceIn = 0.1, priceOut = 0.5, priceRead = null, priceWrite = null, contextTokens = 0 } = {}) => {
  const chars = items.reduce((n, x) => n + x.send.length + 12, 0);
  const calls = Math.max(1, batchCount);
  const stable = SYSTEM_TOKENS + contextTokens;
  const fresh = Math.round(chars / 3.6 + chars / 3.6 * 0.08 + calls * 40);
  const cachedTok = stable * (calls - 1);
  const inTok = fresh + stable * calls;
  const outTok = Math.round(chars * 0.62 + calls * THINK_TOKENS);
  const read = priceRead != null ? priceRead : priceIn / 10;
  const write = priceWrite != null ? priceWrite : priceIn * 1.25;
  const usd = (fresh * priceIn + stable * write + cachedTok * read + outTok * priceOut) / 1e6;
  return { chars, inTok, cachedTok, outTok, usd: Math.round(usd * 10000) / 10000 };
};
// A rough token count of a stable piece (for the estimate): ~3.6 characters a token.
const tokensOf = (text) => Math.round(String(text || "").length / 3.6);

module.exports = {
  AI_LABEL, AI_FILE_LABEL, isAiFile, LINE_MAX, RLM, prepare, finish, wrap, rtlLine, cleanTags, batches, messagesFor, parseReply, acceptable, estimate, langName, plain, SYSTEM,
  LINES_SCHEMA, promptFor, filmContext, namesOf, tokensOf, SCRIPT_MAX, SYSTEM_TOKENS, GLOSSARY_SCHEMA, glossaryPrompt, glossaryOf,
};
