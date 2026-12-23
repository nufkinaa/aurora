// AI recommender: "tell me the vibe, get titles back". The model proposes titles
// from its OWN knowledge and is never shown the library (handed a catalogue, it
// ranks what you own above better matches); a title the server cannot resolve is
// dropped, so a made-up one never reaches a card. The code checks every rule again
// afterwards.
//
// The prompt is laid out for the prompt cache (lib/llm.js), most stable first:
// SYSTEM (the same bytes for every search), VIEWER (the same until that person's
// history changes), REQUEST (never cached). The cache lives an hour: a household
// searches in bursts, sometimes an hour apart.
const config = require("../config");
const { titleKey, listEntry } = require("../lib/util");
const lazy = require("../lib/lazy");
// a title as plain words: "Amélie" is "Amelie", "Lilo & Stitch" is "Lilo and Stitch"
const norm = (s) => titleKey(String(s || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/&/g, " and "));

// (discover and the scanner are asked for when a search runs, not at load:
// loading this file for its prompt must not open the stores)

const TIMEOUT_MS = 45000;
const WANT = 16;          // how many we aim to show

// Generation time is dominated by output length, so FOUR small requests run in
// parallel (they share the cached prefix): the same tokens, a quarter of the wall
// clock. Each gets a different steer, four tiers of fame, so the merged list has
// real spread instead of the same ten famous films.
//
// How many to ask for (per call) depends on how much will be thrown away: "2010 or
// later AND under 100 minutes" rejected 12 of 22 proposals. With no chips set only
// the overlap between neighbouring tiers is lost, so we ask for less and answer
// faster.
const ASK_LOOSE = 7;
const ASK_TIGHT = 10;
const MAX_VIBE = 300;

// AURORA_AI_MOCK=1 (a TEST aid, never set in production): the recommender works
// without a key and the "model" answers a fixed list.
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

// profile|mix|era|length|vibe -> { cards, until }. The vibe is the asker's own words, so
// the map is bounded: the 500 most recently used answers, none older than a day.
const CACHE_MS = 24 * 60 * 60 * 1000;
const PART_MS = 10 * 60 * 1000; // …and one that something is missing from
const cache = new (require("../lib/caches").BoundedMap)({ max: 500, ttlMs: CACHE_MS, name: "AI picks: answers" });
// (per person: the answer is shaped by who asked)
const cacheKey = (vibe, mix, era, len, profileId = null) =>
  `${profileId || "-"}|${mix}|${era}|${len}|${vibe.trim().toLowerCase()}`;

// ------------------------------------------------------------------ taste
// Era. Each window is enforced twice: as an instruction, and afterwards as a filter
// on the resolved release year. The newest band is "last five years" and not "this
// year" on purpose: the model can only name what it was trained on, so a tighter
// window returns titles that don't exist.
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

// Length. The search results we resolve against carry no runtime or season count,
// and a second lookup per title is several more seconds. Instead the model must
// STATE both for every title it names, and we filter on that, before resolution. It
// works because the two failures are separable: asked for films under 100 minutes it
// still offers Manchester by the Sea, but labels it 137 minutes.
const LENGTHS = {
  movie: {
    any: {},
    // `hint`: said in the request only (the cached SYSTEM has `ask`). Without thinking
    // the length rule is the one most often broken, because most films are longer than
    // people remember.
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

// Does a resolved title sit inside the requested era? Unknown years pass: dropping a
// good match over missing metadata is the worse failure. One year of grace at each
// edge, because sources disagree on festival vs. wide release.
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
// The four steers the parallel calls get. None reaches for obscurity for its own
// sake (that gives lists that feel dusty and random): every tier has to clear a
// quality bar, and they differ only in how famous the answer may be. All four are
// spelled out in the cached SYSTEM prompt; a request only names its letter. The
// merge keeps A's picks first, then B's, C's, D's.
const FLAVOURS = ["A", "B", "C", "D"];

const eraLine = (id) => `- "${id}": ${ERAS[id].ask}`;
const lenLine = (kind, id) => `- "${id}" (${kind === "show" ? "series" : "films"}): ${LENGTHS[kind][id].ask}`;

// The stable instructions. FROZEN: built once, the same bytes for every search (a
// byte changed here is a cache miss for the whole house). Nothing per-request, no
// clock beyond the year the module loaded in.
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
  "- At most three reasons may mention a title they loved (\"As tense as Heat, which you loved\"). Never mention what they disliked.",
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
          // In this ORDER: the reply is written in it. With no thinking, a title written
          // before its year is a title chosen before the era was looked at. Type and year
          // first, then a title of that year.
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

// The person, in words (recs.tasteSummary -> text). The same summary gives the same
// bytes: it is the second cached piece. null when there is nothing to say.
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
  // (what they have seen goes in the REQUEST, next to where the picks are written: at
  // the end of this cached piece a model without thinking walks past it)
  if (!lines.length) return null;
  return ["THE VIEWER ASKING", ...lines].join("\n");
};

// The per-request part: never cached, so everything that varies lives here. `mix` is
// 0..100: 0 = only films, 100 = only series. It shapes the prompt AND is enforced
// again on the way out, because a model told "mostly films" still slips a series in.
// (The year is told: a model takes "this year" for the last one it read about.)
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
    `REQUEST\nMood / request: ${vibe}\nIt is ${new Date().getFullYear()} now.\nFlavour: ${flavour}\n${split}` +
    (rules ? `\nHard requirements — a title that breaks one is wrong; check each pick against them:\n${rules}` : "") +
    (seen.length ? `\nThe viewer has already seen these — not one of them: ${seen.join("; ")}.` : "") +
    (avoid.length ? `\nAlready shown for this request — choose different titles: ${avoid.join("; ")}.` : "") +
    `\nReturn exactly ${askFor} picks.`
  );
};

// What each call is sent: { stable: [SYSTEM, viewer?], variable }.
const seenOf = (taste) => ((taste && taste.seenTitles) || []).map(named);
const promptFor = (vibe, mix, eraId, lenId, flavour, askFor, { taste = null, avoid = [] } = {}) => ({
  stable: [SYSTEM, viewerBlock(taste)].filter(Boolean),
  variable: requestFor(vibe, mix, eraId, lenId, flavour, askFor, avoid, seenOf(taste)),
});

// (tests replace these)
const deps = {
  patienceMs: 6000,
  ask: (o) => require("../lib/llm").ask(o),
  search: (q, kind) => require("./discover").searchKind(q, kind),
  known: (s) => knownCard(s),
  mark: (cards) => require("./identity").markLibrary(cards), // -> with inLibrary
  idOf: (item) => require("./identity").imdbIdFor(item),
  findById: (id) => require("./scanner").findById(id),
  taste: (profileId) => recs().tasteSummary(profileId),
  personalise: (items, profileId, o) => recs().personaliseSimilar(items, profileId, o),
};

// How each call is asked (lib/llm.js): no temperature (Haiku 5.5 rejects one; the
// four flavours give the spread) and NO thinking (naming titles for a mood is
// recall, not reasoning: even effort "low" thinks for up to 4,000 tokens, 10-24 s,
// and cuts answers off). max_tokens: ~65 tokens a pick with room to spare; too low
// and the last object arrives half-written.
const optionsFor = (askFor) => ({
  schema: PICKS_SCHEMA,
  effort: "none",
  maxTokens: askFor * 110 + 400,
  ttl: "1h",
  timeoutMs: TIMEOUT_MS,
  log: "[ai]",
});

// Every call one search makes: [{ flavour, prompt, options }].
const requestsFor = (vibe, mix, eraId, lenId, { taste = null, avoid = [] } = {}) => {
  const askFor = eraId === "any" && lenId === "any" ? ASK_LOOSE : ASK_TIGHT;
  return FLAVOURS.map((flavour, i) => ({
    flavour,
    askFor,
    prompt: promptFor(vibe, mix, eraId, lenId, flavour, askFor, { taste, avoid }),
    options: { ...optionsFor(askFor), tag: ` #${i + 1}` },
  }));
};

// -> { picks, cut }: cut when it broke off, or was no JSON
const callModel = async (req) => {
  if (MOCK) {
    await new Promise((r) => setTimeout(r, 1200)); // a visible "thinking" moment
    return { picks: req.flavour === "A" ? parseSuggestions(MOCK_ANSWER) : [] };
  }
  const r = await deps.ask({ ...req.prompt, ...req.options });
  if (r.refused) throw new Error(`the model refused (${r.model})`);
  return { picks: parseSuggestions(r.json || r.text), cut: r.truncated || !r.json };
};

// The reply -> suggestions. With the strict schema it arrives parsed ({picks:
// [...]}, lib/llm.js); a fallback model, the mock or a reply that did not parse
// arrive as text, in prose or a ```json fence however often you ask them not to:
// pull out the first array and parse that.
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

// (no word cut in two: a model that was told twelve words writes twenty)
const whole = (why) => (why.length > 115 ? `${why.slice(0, 114).replace(/\s+\S*$/, "")}…` : why);
const clean = (arr) => {
  if (!Array.isArray(arr)) return [];
  return arr
    .filter((x) => x && typeof x.title === "string" && x.title.trim())
    .map((x) => ({
      title: x.title.trim().slice(0, 160),
      year: Number(x.year) || null,
      type: x.type === "show" || x.type === "series" || x.type === "tv" ? "show" : "movie",
      // The model's own claim about its length, for the length chip. Never shown to anyone.
      mins: Number(x.mins) || 0,
      seasons: Number(x.seasons) || 0,
      // Collapse whitespace runs: models emit double spaces and stray newlines mid-sentence.
      why: whole(String(x.why || "")
        .replace(/\s+/g, " ")
        // Told that lengths are checked, it sometimes shows its working at the end of the
        // reason, "(Note: 102 minutes)": not something the viewer needs on their card.
        .replace(/\s*\((?:note|runtime|approx)\b[^)]*\)\s*$/i, "")
        .replace(/\s*\(\s*\d+\s*(?:mins?|minutes?|h)\b[^)]*\)\s*$/i, "")
        .trim()),
    }));
};

// ---------------------------------------------------------------- resolution

// Best candidate for a proposed title: same type, title match, year close by. A name that
// only holds the other one ("Dune: Part One") counts by whole words and in the same year or
// the next: any further, or no year, and it is another work, under a reason written for this one.
const startsWith = (a, b) => `${a} `.startsWith(`${b} `);
const holds = (a, b) => ` ${a} `.includes(` ${b} `);
const bestMatch = (suggestion, results) => {
  const want = norm(suggestion.title);
  if (!want) return null;
  let best = null;
  let bestScore = -1;
  for (const r of results) {
    if (!r || !r.imdbId) continue;
    const rt = norm(r.title);
    if (!rt) continue; // (a name in other letters says nothing about this one)
    let score = 0;
    if (rt === want) score += 10;
    else if (!r.year || Math.abs(Number(r.year) - suggestion.year) > 1) continue;
    else if (startsWith(rt, want) || startsWith(want, rt)) score += 6;
    else if (holds(rt, want) || holds(want, rt)) score += 3;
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

// At most this many lookups at a time, however many people are asking: all at once hammers
// the metadata provider.
const LOOKUPS = 10;
let looking = 0;
const queue = [];
const inTurn = async (fn) => {
  if (looking < LOOKUPS) looking++;
  else await new Promise((go) => queue.push(go));
  try {
    return await fn();
  } finally {
    const next = queue.shift();
    if (next) next();
    else looking--;
  }
};

// What the server knows without asking (recs/titleindex.js: what it shows, what people
// watched and what is like it, up to 5,000 titles): the one title of that very name and year.
// Most of what the model names.
const recs = lazy(require, "./recs");
const titleindex = lazy(require, "./recs/titleindex");
const NO_LIBRARY = new Map();
const names = { at: null, of: null }; // "movie|2001|Ocean's Eleven" -> its record (null: two of them)
const knownCard = (s) => {
  if (!s.year || !recs().ready()) return null;
  const at = titleindex().stamp();
  if (names.at !== at) {
    names.at = at;
    names.of = new Map();
    for (const r of titleindex().all()) {
      const name = `${r.k}|${r.year}|${r.title}`;
      names.of.set(name, names.of.has(name) ? null : r);
    }
  }
  const r = names.of.get(`${s.type === "show" ? "tv" : "movie"}|${s.year}|${s.title}`);
  return r && r.poster && !r.adult ? recs().cardOf(r, NO_LIBRARY) : null;
};

// The title a suggestion means, as a catalogue card, or null.
const resolveOne = async (s) => {
  const known = deps.known(s);
  if (known) return known;
  const found = await inTurn(() => deps.search(s.title, s.type));
  return bestMatch(s, (s.type === "show" ? found.shows : found.movies) || []);
};

// Catalogue cards -> what is sent. A local copy means instant playback, so prefer it as the
// SOURCE. This happens after selection: owning a film never makes it more likely to be chosen.
// Done when an answer goes out, not kept with it: a film may come or go in the meantime.
// (The library is matched by name where it has no number, and by the beginning of one: a copy
// known to be another film is not this one, and no copy stands for two.)
const dressed = (cards) => {
  const taken = new Set();
  return deps.mark(cards.slice(0, WANT).map((c) => ({ ...c }))).map((c) => {
    const local = c.inLibrary ? deps.findById(c.inLibrary) : null;
    if (!local || taken.has(local.id) || (deps.idOf(local) || c.imdbId) !== c.imdbId) return { ...c, inLibrary: null, source: "stream", cover: c.poster || null };
    taken.add(local.id);
    return { ...listEntry(local), imdbId: c.imdbId, source: "downloaded", why: c.why, aiTitle: c.aiTitle };
  });
};

// "A crime show like Breaking Bad" asks for shows, "a sad movie set in space" for films; the
// apps send an even mix with every question. -> "show" | "movie" | null (both, or it does not
// say). What names neither goes first ("show me", "on TV tonight", "a series of murders", "not a
// series"), then what stands after "like": that is a title. (js/finds.js and the app's finds.ts
// have the same for their heading. סדרתי is a serial killer's, סרטן is cancer.)
const ASIDE = /\b(to show|show (me|us|some\w*|any\w*))\b|\b(that|which|who|it) shows\b|\bon ((the|my|our) )?tv\b|\bseries of\b|\b(not|no) (an? )?(tv )?(movies?|films?|shows?|series)\b|(^|\s)(לא|בלי) (סדר(ה|ת|ות)|סרט)|(['’]d|\bwould|\bfeels?) like\b/gi;
const LIKE = /\b(like|similar to)\b|(^|\s)כמו\s/i;
const SHOWS = /\b(shows?|(mini)?series|sitcoms?|tv)\b|סדר(ה|ת|ות)(?!י)/i;
const FILMS = /\b(movies?|films?)\b|סרט(?![ןנ])/i;
const kindNamed = (vibe) => {
  const asked = vibe.replace(ASIDE, " ").split(LIKE)[0];
  const shows = SHOWS.test(asked);
  return shows === FILMS.test(asked) ? null : shows ? "show" : "movie";
};

// ---------------------------------------------------------------- public
// `fresh`: "Try again": the kept answer to this exact question is skipped (the
// device's budget still applies), and the titles it showed last time are named as ones
// to avoid.
// `profileId`: who is asking (routes/ai.js has checked they may be asked about):
// their taste goes into the prompt, what they have seen is dropped.
const recommend = async (vibeRaw, mixRaw, eraRaw, lenRaw, { fresh = false, profileId = null } = {}) => {
  if (!enabled()) return { error: "The recommender isn't configured on this server." };
  // Must actually be a string: an array arrives as "a,b" once stringified, which
  // clears the length check and spends a real API call on nonsense.
  if (typeof vibeRaw !== "string") return { error: "Tell me a bit more about what you're after." };
  const vibe = vibeRaw.trim().slice(0, MAX_VIBE);
  if (vibe.length < 3) return { error: "Tell me a bit more about what you're after." };
  let mix = Math.max(0, Math.min(100, Math.round(Number(mixRaw) || 0)));
  if (mix > 5 && mix < 95) mix = { show: 100, movie: 0 }[kindNamed(vibe)] ?? mix;
  // Unknown ids fall back to "no constraint" rather than erroring: a stale
  // client sending a chip we've renamed should still get recommendations.
  const eraId = ERAS[eraRaw] ? eraRaw : "any";
  const kind = mix >= 95 ? "show" : "movie";
  // A length that belongs to the other kind ("meaty" while asking for films)
  // falls back to no constraint rather than being applied nonsensically.
  const lenId = LENGTHS[kind][lenRaw] ? lenRaw : "any";

  // The person (recs: in memory, no I/O). Never a reason to fail the search.
  let taste = null;
  if (profileId && !MOCK) { try { taste = deps.taste(profileId); } catch {} }
  const seenIds = new Set((taste && taste.seen) || []);

  const key = cacheKey(vibe, mix, eraId, lenId, profileId);
  const hit = cache.get(key);
  if (!fresh && hit && Date.now() < hit.until) {
    const cards = hit.cards.filter((c) => !seenIds.has(c.imdbId)); // (watched since)
    if (cards.length) return { items: dressed(cards), cached: true };
  }
  // The same question on its way already (pressed twice, a second device, an app that stopped
  // waiting and asks again): one answer for all of them.
  if (!asking.has(key)) {
    const avoid = fresh && hit ? hit.cards.slice(0, WANT).map((c) => c.aiTitle) : [];
    asking.set(key, answer({ key, vibe, mix, eraId, lenId, kind, profileId, taste, seenIds, avoid }).finally(() => asking.delete(key)));
  }
  return asking.get(key);
};
const asking = new Map(); // key -> Promise of what recommend() returns

const answer = async ({ key, vibe, mix, eraId, lenId, kind, profileId, taste, seenIds, avoid }) => {
  const seenNames = new Set(((taste && taste.seenTitles) || []).map((t) => `${t.type}|${norm(t.title)}|${t.year || ""}`));

  const started = Date.now();
  const era = eraOf(eraId);
  const len = lengthOf(kind, lenId);
  // Every rule again on what the model says of each title, before a lookup is spent on it: a
  // model told "all films" still sneaks a series in, or a title they have seen.
  const suits = (s) =>
    !(mix <= 5 && s.type !== "movie") && !(mix >= 95 && s.type !== "show") &&
    !seenNames.has(`${s.type}|${norm(s.title)}|${s.year || ""}`) && inEra(s.year, era) && inLength(s, len);

  // All four at once, and each one's titles are looked up as soon as it answers, not when the
  // last one has. One that fails costs a quarter of the list, not the whole answer.
  let named = 0;
  let failed = 0; // calls
  let missed = 0; // lookups that failed, answers that broke off
  const parts = requestsFor(vibe, mix, eraId, lenId, { taste, avoid }).map((req) => {
    const part = { picks: [] };
    part.done = callModel(req).then(async ({ picks, cut }) => {
      named += picks.length;
      if (cut) missed++;
      part.picks = picks.filter(suits);
      await Promise.all(part.picks.map(async (s) => { try { s.card = await resolveOne(s); } catch { missed++; } }));
    }).catch((e) => {
      failed++;
      console.warn(`[ai] one call failed after ${((Date.now() - started) / 1000).toFixed(1)}s:`, e && e.message);
    });
    return part;
  });

  // What has come so far. In the model's order, which puts the first call's
  // crowd-pleasers ahead of the later calls' deeper cuts. Each work once (two calls name the
  // same film, or one film by two names), none they have seen (the id knows better than the
  // name), the era by the catalogue's own year.
  const found = () => {
    const once = new Set();
    const cards = [];
    for (const { card, why, title } of parts.flatMap((p) => p.picks)) {
      if (!card || once.has(card.imdbId) || seenIds.has(card.imdbId) || !inEra(Number(card.year) || null, era)) continue;
      once.add(card.imdbId);
      cards.push({ ...card, why, aiTitle: title });
    }
    return cards;
  };
  const list = () => {
    const cards = found();
    // Nudged by the person's fit, the way "More like this" is (recs: 70% the list's own
    // order, 30% how well each title fits them; a title close to something they disliked
    // goes to the back). Only with real evidence.
    if (profileId && taste && !taste.cold && cards.length > 1) {
      try {
        const p = deps.personalise(cards, profileId, { limit: cards.length });
        if (p && Array.isArray(p.items) && p.items.length) return p.items;
      } catch {}
    }
    return cards;
  };

  // Once the first of them has something to show, the others get a few seconds more: one that
  // hangs held everything for its 45 s. What it still brings is there for the next ask.
  let whole = false;
  let timer = null;
  const all = Promise.all(parts.map((p) => p.done)).then(() => { whole = true; });
  const enough = new Promise((go) => {
    for (const p of parts) p.done.then(() => { if (!timer && found().length) timer = setTimeout(go, deps.patienceMs); });
  });
  await Promise.race([all, enough]);
  clearTimeout(timer);

  if (failed === parts.length) {
    return { error: "The recommender didn't answer. Try again in a moment." };
  }
  if (!named) {
    console.warn("[ai] model returned nothing usable");
    return { error: "The recommender got confused. Try rephrasing that." };
  }
  if (!parts.some((p) => p.picks.length)) {
    return { error: "Nothing it offered fits those filters. Try loosening one." };
  }

  // Kept for a day when nothing is missing from it: a quarter that failed, broke off or is late, a
  // lookup that failed, somebody whose taste was not read yet (the server had just started).
  const keep = () => {
    const cards = list();
    const good = whole && !failed && !missed && (!profileId || taste || MOCK);
    if (cards.length) cache.set(key, { cards, until: Date.now() + (good ? CACHE_MS : PART_MS) });
    return cards;
  };
  const items = dressed(keep());
  if (!whole) all.then(keep);

  if (!items.length) {
    return { error: "Nothing it suggested could be found. Try a different angle." };
  }
  console.log(
    `[ai] "${vibe.slice(0, 50)}" (${kind}, era ${eraId}, len ${lenId}${taste ? ", for a viewer" : ""}) -> ` +
      `${items.length} of ${named} proposed, ${((Date.now() - started) / 1000).toFixed(1)}s`
  );
  return { items };
};

module.exports = {
  enabled, recommend, viewerBlock,
  _internals: { cache, deps, SYSTEM, PICKS_SCHEMA, promptFor, requestFor, requestsFor, optionsFor, parseSuggestions, ERAS, LENGTHS, ASK_LOOSE, ASK_TIGHT, FLAVOURS },
};
