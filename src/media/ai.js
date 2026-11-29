// AI recommender: "tell me the vibe, get titles back".
//
// The model proposes titles from its OWN knowledge of film and TV — it is never
// shown the library. That is deliberate: the moment you hand it a catalog it
// starts ranking what you happen to own, and a downloaded film gets picked over
// a better match purely because it was in the list. So selection is pure vibe,
// and the server afterwards resolves each proposed title to something Aurora can
// actually play. Anything that won't resolve is dropped, which is also what
// stops a hallucinated title ever reaching a card.
//
// What it IS shown (2026-11-29, Claude Haiku 5.5): the person asking — their
// taste in words from the recommender's own person model (recs.tasteSummary:
// loved and disliked titles with the reason each counts, themes, genres) and
// the titles they have already seen, which it must not suggest. Haiku follows
// that kind of instruction closely; the code still checks it afterwards (seen
// titles are dropped, the order is nudged by the person's fit, exactly as
// "More like this" does), as it checks every other rule.
//
// The prompt is laid out for the prompt cache (lib/llm.js):
//   1. SYSTEM    the instructions, the rules, every chip's meaning, the two
//                flavours, examples. Frozen — the same bytes for every search
//                in the house this year (only the era years move, on 1 Jan).
//                ~1,100-1,200 tokens (4,800 characters): past Haiku 5.5's 512-token minimum. Cached.
//   2. VIEWER    the person (above). The same bytes for every search they make
//                until their history changes. Cached, per person.
//   3. REQUEST   the mood, the film/series split, the chips as hard rules,
//                the flavour, how many. Never cached.
// The cache lives an hour (writes cost 2x instead of 1.25x; a household
// searches in bursts, sometimes an hour apart). A cache read is a tenth of
// the input price, so the big stable part costs almost nothing after the
// first search.
//
// Cost shape: four parallel requests per search, each ~1,300-3,500 tokens in
// (mostly cache reads) and ~400-700 out, no thinking, at Haiku 5.5's $0.10 /
// $0.50 a million: about a sixth of a cent per search, nearly all of it the
// output (Gemini 2.5 Flash was about half a cent). Identical
// questions from the same person are kept for a day.
const config = require("../config");
// (discover and the scanner are asked for when a search runs, not at load:
// tools/ai-eval loads this file for its prompt and must not open the stores)

const TIMEOUT_MS = 45000;
const WANT = 16;          // how many we aim to show

// Generation time is dominated by output length, so a single 28-item request
// would take roughly four times as long as a 7-item one. Instead we fire FOUR
// requests in parallel (they share the cached prefix, so the extra calls cost
// next to nothing): the same tokens, a quarter of the wall clock, and because
// each gets a different steer — four tiers of fame, from the crowd-pleasers
// down to the hidden gems — the merged list has real spread instead of the
// same ten famous films every time. (Two calls of 14-20 with thinking on took
// a median 17 s on Haiku 5.5, measured on nufurora 2026-11-29; this is the fix.)
//
// How many to ask for depends on how much we expect to throw away. Titles now
// almost all resolve, so the only real loss is the taste chips: measured, "2010
// or later AND under 100 minutes" rejected 12 of 22 proposals. With no chips set
// there is nothing to reject, so we ask for less and answer faster.
// Even with nothing to reject there is overlap to absorb: on a broad request
// neighbouring tiers agree on more than you'd think. Per call, so 28 / 40
// proposals in all, as before.
const ASK_LOOSE = 7;
const ASK_TIGHT = 10;
const MAX_VIBE = 300;

// AURORA_AI_MOCK=1 (a TEST aid, never set in production): the recommender
// works without a key and the "model" answers a fixed list, so the pages that
// show its picks can be exercised on a device without spending anything.
const MOCK = process.env.AURORA_AI_MOCK === "1";
const MOCK_ANSWER = JSON.stringify([
  { title: "Knives Out", year: 2019, type: "movie", why: "A whodunit with a wink — sharp, warm and very funny." },
  { title: "Inception", year: 2010, type: "movie", why: "Big, loud and clever; a heist inside a dream." },
  { title: "Arrival", year: 2016, type: "movie", why: "Quiet science fiction that lands emotionally." },
  { title: "The Northman", year: 2022, type: "movie", why: "Mud, fire and revenge, told like a saga." },
  { title: "Palmer", year: 2021, type: "movie", why: "Small, kind and better than its poster." },
  { title: "Night Hunter", year: 2018, type: "movie", why: "A cold, twisty thriller for a dark evening." },
  { title: "Silo", year: 2023, type: "show", why: "A mystery that keeps paying off, one level at a time." },
  { title: "Severance", year: 2022, type: "show", why: "Office life as a puzzle box; deadpan and eerie." },
  { title: "Slow Horses", year: 2022, type: "show", why: "Spies who are bad at their jobs, written brilliantly." },
  { title: "Ted Lasso", year: 2020, type: "show", why: "Relentlessly decent; the comfort watch." },
  { title: "The Pitt", year: 2025, type: "show", why: "One shift, in real time; it does not let go." },
  { title: "Reacher", year: 2022, type: "show", why: "Big man, simple plan, great fun." },
  { title: "About Time", year: 2013, type: "movie", why: "A love story that sneaks up on you." },
  { title: "Greenland", year: 2020, type: "movie", why: "Disaster film with its feet on the ground." },
  { title: "Project Hail Mary", year: 2026, type: "movie", why: "Science, friendship and a very good alien." },
  { title: "Troy", year: 2004, type: "movie", why: "Swords, sandals and a cast having a great time." },
]);
const enabled = () => MOCK || !!config.OPENROUTER_KEY;

// profile|mix|era|length|vibe -> {at, items}. The vibe is the asker's own words, so
// the map is bounded (perf-server 2026-11-10): the 500 most recently used
// answers, none older than a day.
const CACHE_MS = 24 * 60 * 60 * 1000;
const cache = new (require("../lib/caches").BoundedMap)({ max: 500, ttlMs: CACHE_MS, name: "AI picks: answers" });
// (per person since 2026-11-29: the answer is shaped by who asked)
const cacheKey = (vibe, mix, era, len, profileId = null) =>
  `${profileId || "-"}|${mix}|${era}|${len}|${vibe.trim().toLowerCase()}`;

// ------------------------------------------------------------------ taste
// Era. Each window is enforced twice: as an instruction, and afterwards as a
// filter on the resolved release year — asking nicely is not the same as being
// obeyed. The newest band is "last five years" rather than "this year" on
// purpose: the model can only name what it was trained on, so a tighter window
// returns titles that don't exist and get dropped at resolution, leaving the
// viewer with a short list for no reason.
const NOW_YEAR = new Date().getFullYear();
const ERAS = {
  any: { ask: "" },
  fresh: {
    min: NOW_YEAR - 5,
    ask: `Only titles first released in ${NOW_YEAR - 5} or later. Nothing older.`,
  },
  modern: {
    min: NOW_YEAR - 16,
    ask: `Only titles first released in ${NOW_YEAR - 16} or later. Nothing older.`,
  },
  classic: {
    max: NOW_YEAR - 26,
    ask:
      `Only established classics released in ${NOW_YEAR - 26} or earlier — ` +
      "films and series that are still talked about. Nothing recent.",
  },
};

// Length. The search results we resolve against carry a year but no runtime or
// season count, so there is nothing authoritative to filter on without a second
// metadata lookup per title — several more seconds of waiting. Instead the model
// is made to STATE the runtime and season count for every title it names, and we
// filter on what it said.
//
// That works because the two failures are separable: asked for films under 100
// minutes it will still offer Manchester by the Sea, but it labels it 137
// minutes rather than lying about it. Declared numbers were accurate on every
// title spot-checked, so filtering on them drops exactly the titles that break
// the rule — and it happens before resolution, so the dropped ones cost nothing.
const LENGTHS = {
  movie: {
    any: {},
    // `hint`: said in the request only (the cached SYSTEM has `ask`). Without
    // thinking the length rule was the one most often broken (measured on
    // nufurora: Jojo Rabbit, Zootopia, Chef offered as "under 100 minutes"),
    // because most films are simply longer than people remember.
    short: {
      ask: "Every film must run under 100 minutes.", maxMins: 100,
      hint: "Most comedies, family and animated films run 100-120 minutes, so most are ruled out: name only films you are sure run under 100.",
    },
    standard: {
      ask: "Every film must run under two hours.", maxMins: 120,
      hint: "Many acclaimed films run past two hours: name only films you are sure run under 120 minutes.",
    },
    epic: {
      ask: "Every film must run over two and a half hours — pick the long ones.",
      minMins: 150,
      hint: "Most films run well under 150 minutes: name only films you are sure run longer.",
    },
  },
  show: {
    any: {},
    limited: {
      ask: "Only limited series, miniseries, or shows that ran one or two seasons.",
      maxSeasons: 2,
      hint: "Only series you are sure ended after one or two seasons; one that went on to a third is ruled out.",
    },
    meaty: {
      ask: "Only shows with at least four seasons, so there's plenty to get through.",
      minSeasons: 4,
      hint: "Only series you are sure ran four seasons or more; many acclaimed shows ran fewer.",
    },
  },
};

// Sources disagree on runtime by a few minutes (credits, cuts), so the movie
// bounds get a little slack. Season counts are exact — no slack there.
const MINS_GRACE = 5;

const eraOf = (id) => ERAS[id] || ERAS.any;
const lengthOf = (kind, id) =>
  (LENGTHS[kind] && LENGTHS[kind][id]) || LENGTHS[kind].any;

// Does a resolved title sit inside the requested era? Unknown years pass —
// dropping a good match over missing metadata is the worse failure. One year of
// grace at each edge because sources disagree on festival vs. wide release.
const inEra = (year, era) => {
  if (!year) return true;
  if (era.min && year < era.min - 1) return false;
  if (era.max && year > era.max + 1) return false;
  return true;
};

// Same rule for length: a number it didn't give us can't disqualify anything.
const inLength = (s, len) => {
  if (len.maxMins || len.minMins) {
    const mins = Number(s.mins) || 0;
    if (!mins) return true;
    if (len.maxMins && mins > len.maxMins + MINS_GRACE) return false;
    if (len.minMins && mins < len.minMins - MINS_GRACE) return false;
  }
  if (len.maxSeasons || len.minSeasons) {
    const seasons = Number(s.seasons) || 0;
    if (!seasons) return true;
    if (len.maxSeasons && seasons > len.maxSeasons) return false;
    if (len.minSeasons && seasons < len.minSeasons) return false;
  }
  return true;
};

// ---------------------------------------------------------------- the ask
// The four steers the parallel calls get. None reaches for obscurity for its
// own sake — an earlier version told the model to "range across decades and
// mix well-known with lesser-known", and it dutifully returned lists that felt
// dusty and random. Every tier has to clear a quality bar; they differ only in
// how famous the answer is allowed to be. All four are spelled out in the
// cached SYSTEM prompt; a request only names its letter. The merge keeps
// A's picks first, then B's, C's, D's.
const FLAVOURS = ["A", "B", "C", "D"];

const eraLine = (id) => `- "${id}": ${ERAS[id].ask}`;
const lenLine = (kind, id) => `- "${id}" (${kind === "show" ? "series" : "films"}): ${LENGTHS[kind][id].ask}`;

// The stable instructions. FROZEN: built once, the same bytes for every
// search (a byte changed here is a cache miss for the whole house). Nothing
// per-request, no clock beyond the year the module loaded in.
const SYSTEM = [
  "You recommend films and TV series for the people of one household, who watch on their own home media server. " +
    "Each request is a mood or a wish in the asker's own words — \"something cosy for a rainy Sunday\", " +
    "\"a heist that is actually clever\", \"like Severance but funnier\". You answer with titles that serve " +
    "exactly that request, for exactly that person.",
  "",
  "HOW TO ANSWER",
  "Reply with a JSON object {\"picks\": [...]} and nothing else. Each pick is " +
    '{"type": "movie" | "show", "year": number, "title": string, "mins": number, "seasons": number, "why": string}, ' +
    "in that order: decide the type and the year first, so they meet the request, then name a title that really is " +
    "of that type and first released in that year.",
  "- `title`: the work's common English title, spelled exactly as it is listed, so it can be looked up. " +
    "No translations of your own, no subtitles you made up, no \"(film)\" or \"Season 2\".",
  "- `year`: the year it was first released (a series: the year its first season aired).",
  "- `type`: \"movie\" for a film, \"show\" for a series, miniseries or limited series.",
  "- `mins`: a film's full runtime in minutes; 0 for a series. `seasons`: how many seasons a series ran; 0 for a film. " +
    "State both accurately — they are checked, and a title whose real length breaks a stated requirement is thrown away.",
  "- Only real, released titles that can be watched at home today. Never invent a title. Never list the same title twice.",
  "- Give exactly the number of picks the request asks for, best first.",
  "",
  "THE REASON (`why`)",
  "`why` is 8 to 12 words — never more than 12 — on why THIS request is served by THIS title. It sits under the poster in a small " +
    "card, three short lines at most. Name something concrete: its tone, its pace, its length, a specific thing " +
    "it does, the feeling it leaves. Every reason must be different from the others.",
  "Good: \"A con within a con, and the last twenty minutes pay off.\" — " +
    "\"Warm, low-stakes and short; ideal when you are tired.\" — " +
    "\"Dread builds slowly in one house; no cheap jump scares.\"",
  "Useless: \"witty humor\", \"great acting\", \"a must-watch classic\", \"you will love it\" — they describe nothing and fit anything.",
  "Never put notes, runtimes in brackets or bookkeeping in a reason; it is read by the viewer, not by us.",
  "",
  "THE FOUR FLAVOURS",
  "Each request names one flavour: a tier of fame. The same request is asked in all four at once and the household " +
    "sees the lists merged, so keep to your tier and they will not overlap much.",
  "- Flavour A: the strongest, most widely loved answers to the request — the ones someone would be glad to be reminded of.",
  "- Flavour B: strong, popular answers just below the most famous — the second shelf of a good video shop.",
  "- Flavour C: avoid the obvious picks. Well-regarded titles that a good recommendation would surface " +
    "but a top-ten list would miss.",
  "- Flavour D: hidden gems — genuinely good, admired by those who found them, little known. Never obscure for the sake of it.",
  "",
  "FILMS AND SERIES",
  "The request says how many of each to give. \"All must be MOVIES\" means not one series; \"All must be TV SERIES\" means not one film.",
  "",
  "HARD REQUIREMENTS",
  "A request may carry hard requirements. A title that breaks one is wrong, however good it is. They are always one of these:",
  ...["fresh", "modern", "classic"].map(eraLine),
  ...["short", "standard", "epic"].map((id) => lenLine("movie", id)),
  ...["limited", "meaty"].map((id) => lenLine("show", id)),
  "Check every pick against the requirements BEFORE you write it — its first-release year against an era, its runtime " +
    "or season count against a length — and replace any that fails. A requirement outranks the flavour: when your tier " +
    "has too few titles that meet it, take strong ones from a more famous tier instead. Never break a requirement to fill the list.",
  "",
  "THE VIEWER",
  "Before the request you may be told about the person asking, from what they have watched and rated here. Use it like this:",
  "- Titles the request says they have already seen must never be suggested, not even a different cut of the same work.",
  "- The request always comes first. Their taste breaks ties and shapes the choice inside the request — " +
    "it never turns a request for a comedy into their favourite thriller.",
  "- Lean toward what they loved and the themes they lean toward; steer clear of what put them off.",
  "- At most three reasons may mention a title they loved (\"As tense as Heat, which you rated 5★\"). Never mention what they disliked.",
  "- Without a viewer section, answer for a thoughtful general audience.",
  "",
  "AN EXAMPLE",
  "Request: \"a funny heist\", flavour A, all films, 3 picks. A good answer:",
  JSON.stringify({ picks: [
    { type: "movie", year: 2001, title: "Ocean's Eleven", mins: 116, seasons: 0, why: "Effortlessly cool crew, a perfect plan, and it is mostly charm." },
    { type: "movie", year: 2017, title: "Logan Lucky", mins: 118, seasons: 0, why: "A hillbilly heist with a straight face and great timing." },
    { type: "movie", year: 2011, title: "Tower Heist", mins: 104, seasons: 0, why: "Working staff rob the Ponzi schemer upstairs, played for laughs." },
  ] }),
].join("\n");

// The schema the reply must follow (lib/llm.js: response_format, strict).
// Kept to what strict structured outputs accept: no min/max, every field required.
const PICKS_SCHEMA = {
  name: "picks",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["picks"],
    properties: {
      picks: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          // In this ORDER: the reply is written in it. With no thinking,
          // a title written first and its year after was a title chosen
          // before the era was looked at (measured: "fresh" sci-fi from
          // 2004-2019). Type and year first, then a title of that year.
          required: ["type", "year", "title", "mins", "seasons", "why"],
          properties: {
            type: { type: "string", enum: ["movie", "show"] },
            year: { type: "integer" },
            title: { type: "string" },
            mins: { type: "integer" },
            seasons: { type: "integer" },
            why: { type: "string" },
          },
        },
      },
    },
  },
};

// The person, in words (recs.tasteSummary -> text). The same summary gives
// the same bytes: it is the second cached piece. null when there is nothing
// to say (no profile, a brand-new one with no picks).
const MAX_SEEN_LISTED = 250;
const named = (t) => `${t.title}${t.year ? ` (${t.year})` : ""}`;
const viewerBlock = (taste) => {
  if (!taste) return null;
  const lines = [];
  if (taste.loved && taste.loved.length) lines.push(`Loved: ${taste.loved.map((t) => `${named(t)} — ${t.why}`).join("; ")}.`);
  if (taste.disliked && taste.disliked.length) lines.push(`Put them off: ${taste.disliked.map((t) => `${named(t)} — ${t.why}`).join("; ")}.`);
  if (taste.themes && taste.themes.more && taste.themes.more.length) lines.push(`Leans toward: ${taste.themes.more.join(", ")}.`);
  if (taste.themes && taste.themes.less && taste.themes.less.length) lines.push(`Leans away from: ${taste.themes.less.join(", ")}.`);
  if (taste.genres && taste.genres.length) lines.push(`Genres they watch most: ${taste.genres.join(", ")}.`);
  if (taste.picked && taste.picked.length) lines.push(`Genres they picked in their settings: ${taste.picked.join(", ")}.`);
  // (what they have seen goes in the REQUEST, next to where the picks are
  // written: at the end of this cached piece a model without thinking
  // walked past it — Ted Lasso and Paddington 2 came back as "cosy")
  if (!lines.length) return null;
  return ["THE VIEWER ASKING", ...lines].join("\n");
};

// The per-request part: never cached, so everything that varies lives here.
// `mix` is 0..100: 0 = only films, 100 = only series. It shapes the prompt AND
// is enforced again on the way out, because a model told "mostly films" will
// still slip a series in.
const requestFor = (vibe, mix, eraId, lenId, flavour, askFor, avoid = [], seen = []) => {
  const wantShows = Math.round((mix / 100) * askFor);
  const wantMovies = askFor - wantShows;
  const split =
    mix <= 5
      ? `All ${askFor} must be MOVIES. No series.`
      : mix >= 95
        ? `All ${askFor} must be TV SERIES. No films.`
        : `Give roughly ${wantMovies} movies and ${wantShows} TV series.`;
  // Hard constraints go last and get their own lines — buried mid-paragraph
  // they get ignored.
  const len = lengthOf(mix >= 95 ? "show" : "movie", lenId);
  const rules = [eraOf(eraId).ask, len.ask && len.hint ? `${len.ask} ${len.hint}` : len.ask]
    .filter(Boolean)
    .map((r) => `- ${r}`)
    .join("\n");
  return (
    `REQUEST\nMood / request: ${vibe}\nFlavour: ${flavour}\n${split}` +
    (rules ? `\nHard requirements — a title that breaks one is wrong; check each pick against them:\n${rules}` : "") +
    (seen.length ? `\nThe viewer has already seen these — not one of them: ${seen.join("; ")}.` : "") +
    (avoid.length ? `\nAlready shown for this request — choose different titles: ${avoid.join("; ")}.` : "") +
    `\nReturn exactly ${askFor} picks.`
  );
};

// What each call is sent: { stable: [SYSTEM, viewer?], variable }.
const seenOf = (taste) => ((taste && taste.seenTitles) || []).slice(0, MAX_SEEN_LISTED).map(named);
const promptFor = (vibe, mix, eraId, lenId, flavour, askFor, { taste = null, avoid = [] } = {}) => ({
  stable: [SYSTEM, viewerBlock(taste)].filter(Boolean),
  variable: requestFor(vibe, mix, eraId, lenId, flavour, askFor, avoid, seenOf(taste)),
});

// (tests replace these)
const deps = {
  ask: (o) => require("../lib/llm").ask(o),
  search: (q) => require("./discover").search(q),
  findById: (id) => require("./scanner").findById(id),
  taste: (profileId) => require("./recs").tasteSummary(profileId),
  personalise: (items, profileId, o) => require("./recs").personaliseSimilar(items, profileId, o),
};

// How each call is asked (lib/llm.js): no temperature (Haiku 5.5 rejects
// one; the four flavours give the spread), NO thinking (naming titles for a
// mood is recall, not reasoning: at effort "low" it still thought for up to
// 4,000 tokens, 10-24 s, and five answers were cut off thinking), the strict
// schema, the 1-hour cache, the fallback model, the timeout. max_tokens:
// ~65 tokens a pick with room to spare — too low and the last object
// arrives half-written (the parser salvages the whole ones).
const optionsFor = (askFor) => ({
  schema: PICKS_SCHEMA,
  effort: "none",
  maxTokens: askFor * 110 + 400,
  ttl: "1h",
  timeoutMs: TIMEOUT_MS,
  log: "[ai]",
});

// Every call one search makes: [{ flavour, prompt, options }]. The server
// and tools/ai-eval both send exactly these.
const requestsFor = (vibe, mix, eraId, lenId, { taste = null, avoid = [] } = {}) => {
  const askFor = eraId === "any" && lenId === "any" ? ASK_LOOSE : ASK_TIGHT;
  return FLAVOURS.map((flavour, i) => ({
    flavour,
    askFor,
    prompt: promptFor(vibe, mix, eraId, lenId, flavour, askFor, { taste, avoid }),
    options: { ...optionsFor(askFor), tag: ` #${i + 1}` },
  }));
};

const callModel = async (req) => {
  if (MOCK) {
    await new Promise((r) => setTimeout(r, 1200)); // a visible "thinking" moment
    return req.flavour === "A" ? MOCK_ANSWER : "[]";
  }
  const r = await deps.ask({ ...req.prompt, ...req.options });
  if (r.refused) throw new Error(`the model refused (${r.model})`);
  return r.json || r.text || "";
};

// The reply -> suggestions. With the strict schema it arrives parsed
// ({picks: [...]}, lib/llm.js); a fallback model, the mock or a reply that did
// not parse arrive as text — models wrap JSON in prose or a ```json fence
// however often you ask them not to, so pull out the first array and parse that.
const parseSuggestions = (reply) => {
  if (!reply) return [];
  if (typeof reply === "object") return clean(Array.isArray(reply) ? reply : Array.isArray(reply.picks) ? reply.picks : []);
  let raw = String(reply).trim();
  const fence = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fence) raw = fence[1].trim();
  const start = raw.indexOf("[");
  if (start === -1) return [];
  const end = raw.lastIndexOf("]");
  let arr = null;
  if (end > start) {
    try { arr = JSON.parse(raw.slice(start, end + 1)); } catch {}
  }
  if (!arr) {
    // Truncated (or trailing-comma'd) output: take the objects that ARE whole
    // and drop the half-written one at the end. Ten good titles beat an error.
    const objects = raw.slice(start).match(/{[^{}]*}/g) || [];
    arr = objects
      .map((o) => { try { return JSON.parse(o); } catch { return null; } })
      .filter(Boolean);
    if (arr.length) console.warn(`[ai] reply was truncated — salvaged ${arr.length} items`);
  }
  if (arr && !Array.isArray(arr) && Array.isArray(arr.picks)) arr = arr.picks;
  return clean(arr);
};

const clean = (arr) => {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x) => x && typeof x.title === "string" && x.title.trim())
    .map((x) => ({
      title: x.title.trim().slice(0, 160),
      year: Number(x.year) || null,
      type: x.type === "show" || x.type === "series" || x.type === "tv" ? "show" : "movie",
      // The model's own claim about its length, used to enforce the length chip
      // before we spend a lookup on it. Never shown to anyone.
      mins: Number(x.mins) || 0,
      seasons: Number(x.seasons) || 0,
      // Collapse whitespace runs (models emit double spaces and stray newlines
      // mid-sentence). \s, not s — an earlier version of this line ate the
      // letter itself and turned "Police sitcom" into "Police itcom".
      why: String(x.why || "")
        .replace(/\s+/g, " ")
        // Now that it's told lengths are checked, it sometimes shows its working
        // at the end of the reason — "(Note: 102 minutes)". That's bookkeeping
        // aimed at us, not something the viewer needs on their card.
        .replace(/\s*\((?:note|runtime|approx)\b[^)]*\)\s*$/i, "")
        .replace(/\s*\(\s*\d+\s*(?:mins?|minutes?|h)\b[^)]*\)\s*$/i, "")
        .trim()
        .slice(0, 115),
    }));
};

// ---------------------------------------------------------------- resolution
const norm = (s) =>
  String(s || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

// Best candidate for a proposed title: same type, title match, year close by.
const bestMatch = (suggestion, results) => {
  const want = norm(suggestion.title);
  let best = null;
  let bestScore = -1;
  for (const r of results) {
    if (!r || !r.imdbId) continue;
    const rt = norm(r.title);
    let score = 0;
    if (rt === want) score += 10;
    else if (rt.startsWith(want) || want.startsWith(rt)) score += 6;
    else if (rt.includes(want) || want.includes(rt)) score += 3;
    else continue; // unrelated title — never accept it
    if (suggestion.year && r.year) {
      const gap = Math.abs(Number(r.year) - suggestion.year);
      if (gap === 0) score += 4;
      else if (gap <= 1) score += 3;
      else if (gap <= 3) score += 1;
      else score -= 2; // same name, wrong decade: usually a remake, not the ask
    }
    if (score > bestScore) {
      bestScore = score;
      best = r;
    }
  }
  return bestScore >= 3 ? best : null;
};

// Turn one suggestion into a playable card, or null.
const resolveOne = async (s) => {
  let found;
  try {
    found = await deps.search(s.title);
  } catch {
    return null;
  }
  const pool = s.type === "show" ? found.shows : found.movies;
  const hit = bestMatch(s, pool || []);
  if (!hit) return null;
  // A local copy means instant playback, so prefer it as the SOURCE — but note
  // this happens after selection, so owning a film never made it more likely to
  // be chosen in the first place.
  const local = hit.inLibrary ? deps.findById(hit.inLibrary) : null;
  return {
    ...(local
      ? { ...local, source: "downloaded" }
      : { ...hit, source: "stream", cover: hit.poster || null }),
    why: s.why,
    aiTitle: s.title,
  };
};

// Resolve with a bounded amount of concurrency: sequential lookups would take
// far too long, all at once hammers the metadata provider. Six measured ~3s for
// 12 titles; there are now up to 28, so this went to ten to hold the same wait.
const RESOLVE_WORKERS = 10;
const resolveAll = async (suggestions) => {
  const out = [];
  const queue = [...suggestions];
  const worker = async () => {
    while (queue.length) {
      const s = queue.shift();
      const card = await resolveOne(s);
      if (card) out.push(card);
    }
  };
  await Promise.all(Array.from({ length: RESOLVE_WORKERS }, worker));
  return out;
};

// ---------------------------------------------------------------- public
// `fresh`: "Try again" — the day-long cache for this exact question is
// skipped, so the viewer gets a different list (the per-IP budget still
// applies), and the titles it showed last time are named as ones to avoid.
// `profileId`: who is asking (routes/ai.js has checked they may be asked
// about): their taste goes into the prompt, what they have seen is dropped.
const recommend = async (vibeRaw, mixRaw, eraRaw, lenRaw, { fresh = false, profileId = null } = {}) => {
  if (!enabled()) return { error: "The recommender isn't configured on this server." };
  // Must actually be a string: an array arrives as "a,b" once stringified, which
  // clears the length check and spends a real API call on nonsense.
  if (typeof vibeRaw !== "string") return { error: "Tell me a bit more about what you're after." };
  const vibe = vibeRaw.trim().slice(0, MAX_VIBE);
  if (vibe.length < 3) return { error: "Tell me a bit more about what you're after." };
  const mix = Math.max(0, Math.min(100, Math.round(Number(mixRaw) || 0)));
  // Unknown ids fall back to "no constraint" rather than erroring: a stale
  // client sending a chip we've renamed should still get recommendations.
  const eraId = ERAS[eraRaw] ? eraRaw : "any";
  const kind = mix >= 95 ? "show" : "movie";
  // A length that belongs to the other kind ("meaty" while asking for films)
  // falls back to no constraint rather than being applied nonsensically.
  const lenId = LENGTHS[kind][lenRaw] ? lenRaw : "any";

  const key = cacheKey(vibe, mix, eraId, lenId, profileId);
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() - hit.at < CACHE_MS) return { items: hit.items, cached: true };
  const avoid = fresh && hit ? hit.items.map((i) => i.aiTitle || i.title).filter(Boolean).slice(0, 20) : [];

  // The person (recs: in memory, no I/O). Never a reason to fail the search.
  let taste = null;
  if (profileId && !MOCK) { try { taste = deps.taste(profileId); } catch {} }
  const seenIds = new Set((taste && taste.seen) || []);
  const seenNames = new Set(((taste && taste.seenTitles) || []).map((t) => `${t.type}|${norm(t.title)}|${t.year || ""}`));

  const started = Date.now();
  // All four at once. allSettled, not all: one failed call should cost us a
  // quarter of the list, not the whole answer.
  const replies = await Promise.allSettled(requestsFor(vibe, mix, eraId, lenId, { taste, avoid }).map(callModel));
  const failed = replies.filter((r) => r.status === "rejected");
  for (const f of failed) {
    console.warn(`[ai] one call failed after ${((Date.now() - started) / 1000).toFixed(1)}s:`, f.reason && f.reason.message);
  }
  if (failed.length === replies.length) {
    return { error: "The recommender didn't answer. Try again in a moment." };
  }

  let suggestions = replies
    .filter((r) => r.status === "fulfilled")
    .flatMap((r) => parseSuggestions(r.value));

  if (!suggestions.length) {
    console.warn("[ai] model returned nothing usable");
    return { error: "The recommender got confused. Try rephrasing that." };
  }

  // Enforce the toggle again — a model told "all films" will still sneak a
  // series in, and the viewer asked for one or the other.
  if (mix <= 5) suggestions = suggestions.filter((s) => s.type === "movie");
  else if (mix >= 95) suggestions = suggestions.filter((s) => s.type === "show");

  // The two calls overlap on the safest answers. Drop repeats by title BEFORE
  // resolving, so we don't spend a metadata lookup learning what we know.
  const proposed = new Set();
  suggestions = suggestions.filter((s) => {
    const k = `${s.type}|${norm(s.title)}`;
    if (proposed.has(k)) return false;
    proposed.add(k);
    return true;
  });

  // Seen already, by name (free, before any lookup): told not to, checked anyway.
  if (seenNames.size) {
    const before = suggestions.length;
    suggestions = suggestions.filter((s) => !seenNames.has(`${s.type}|${norm(s.title)}|${s.year || ""}`));
    if (before !== suggestions.length) console.log(`[ai] dropped ${before - suggestions.length} already-seen title(s) before lookup`);
  }

  // Enforce the taste chips on what the model told us about each title, while
  // it's still free to do so. The era pass runs again after resolution against
  // the metadata provider's year, which is the authoritative one; this first
  // pass just avoids paying for lookups we're going to throw away.
  const era = eraOf(eraId);
  const len = lengthOf(kind, lenId);
  const beforeChips = suggestions.length;
  suggestions = suggestions.filter(
    (s) => inEra(s.year, era) && inLength(s, len)
  );
  if (beforeChips !== suggestions.length) {
    console.log(
      `[ai] chips (era ${eraId}, len ${lenId}) rejected ${beforeChips - suggestions.length} of ${beforeChips} proposals`
    );
  }
  if (!suggestions.length) {
    return { error: "Nothing it offered fits those filters. Try loosening one." };
  }

  let items = await resolveAll(suggestions);

  // Dedupe again on the resolved id: two different proposed titles can land on
  // the same work.
  const seen = new Set();
  items = items.filter((i) => {
    const k = i.imdbId || i.id;
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  // Seen already, by the resolved IMDb id — the authoritative check.
  if (seenIds.size) {
    const before = items.length;
    items = items.filter((i) => !(i.imdbId && seenIds.has(i.imdbId)));
    if (before !== items.length) console.log(`[ai] dropped ${before - items.length} already-seen title(s)`);
  }

  // Era again, now against the provider's year rather than the model's claim.
  if (era.min || era.max) {
    const before = items.length;
    items = items.filter((i) => inEra(Number(i.year) || null, era));
    if (before !== items.length) {
      console.log(`[ai] era "${eraId}" dropped ${before - items.length} out-of-window title(s)`);
    }
  }

  // Keep the model's ordering, which puts the first call's crowd-pleasers ahead
  // of the later calls' deeper cuts.
  const order = new Map(suggestions.map((s, i) => [norm(s.title), i]));
  items.sort((a, b) => (order.get(norm(a.aiTitle)) ?? 999) - (order.get(norm(b.aiTitle)) ?? 999));
  // …nudged by the person's fit, the way "More like this" is (recs: 70% the
  // list's own order, 30% how well each title fits them; a title close to
  // something they disliked goes to the back). Only with real evidence.
  if (profileId && taste && !taste.cold && items.length > 1) {
    try {
      const p = deps.personalise(items, profileId, { limit: items.length });
      if (p && Array.isArray(p.items) && p.items.length) items = p.items;
    } catch {}
  }
  items = items.slice(0, WANT);

  if (!items.length) {
    return { error: "Nothing it suggested could be found. Try a different angle." };
  }
  cache.set(key, { at: Date.now(), items });
  console.log(
    `[ai] "${vibe.slice(0, 50)}" (${kind}, era ${eraId}, len ${lenId}${taste ? ", for a viewer" : ""}) -> ` +
      `${items.length} of ${suggestions.length} proposed, ${((Date.now() - started) / 1000).toFixed(1)}s`
  );
  return { items };
};

module.exports = {
  enabled, recommend, viewerBlock,
  _internals: { cache, deps, SYSTEM, PICKS_SCHEMA, promptFor, requestFor, requestsFor, optionsFor, parseSuggestions, ERAS, LENGTHS, ASK_LOOSE, ASK_TIGHT, FLAVOURS },
};
