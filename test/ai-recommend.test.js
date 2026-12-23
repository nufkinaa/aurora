// The mood recommender (src/media/ai.js) with every outside call stood in:
// the model (lib/llm.js ask), the title search, the person's taste. What is
// held:
//   * the request: Claude Haiku 5.5 through lib/llm.js — no temperature, no
//     thinking, the strict schema, the cache breakpoints after the frozen
//     instructions and after the person;
//   * the cached prefix is BYTE-STABLE: the same bytes for two different
//     moods, both flavours, and (the viewer piece) the same person twice;
//   * it is long enough to be cached at all (Haiku 5.5: 512 tokens);
//   * the reply: parsed object, fenced text, malformed, refused, one call down
//     or late;
//   * the rules checked in code afterwards: films/series, era, length, what
//     the person has already seen; the person's fit nudges the order.
const test = require("node:test");
const assert = require("node:assert");
const config = require("../src/config");
const llm = require("../src/lib/llm");
const ai = require("../src/media/ai");

const I = ai._internals;
const D = I.deps;
const REAL = { ...D };

const TASTE = {
  profileId: "p1",
  cold: false,
  loved: [
    { id: "tt0113277", title: "Heat", year: 1995, type: "movie", why: "you rated Heat 5★" },
    { id: "tt2543164", title: "Arrival", year: 2016, type: "movie", why: "you finished Arrival" },
  ],
  disliked: [{ id: "tt0000001", title: "Loud Film", year: 2010, type: "movie", why: "you gave up on Loud Film" }],
  themes: { more: ["heist", "slow-burn"], less: ["slasher"] },
  genres: ["Crime", "Thriller"],
  picked: ["Sci-Fi"],
  seen: ["tt0113277", "tt2543164", "tt0240772"],
  seenTitles: [
    { title: "Arrival", year: 2016, type: "movie" },
    { title: "Heat", year: 1995, type: "movie" },
    { title: "Ocean's Eleven", year: 2001, type: "movie" },
  ],
};

// a title search that knows every title it is asked about, as tt + a hash
const idFor = (title) => `tt${String([...title].reduce((n, c) => (n * 31 + c.charCodeAt(0)) % 9999999, 7)).padStart(7, "0")}`;
const YEARS = {};
const search = async (q) => {
  const year = YEARS[q] || 2015;
  const card = { title: q, year, imdbId: q === "Ocean's Eleven" ? "tt0240772" : idFor(q), poster: "/p.jpg" };
  return { movies: [{ ...card, type: "movie" }], shows: [{ ...card, type: "show" }] };
};

const pick = (title, year, type = "movie", why = `A concrete reason about ${title} here.`) => ({ title, year, type, mins: type === "movie" ? 110 : 0, seasons: type === "show" ? 2 : 0, why });

let asked = [];
const stubAsk = (byFlavour) => async (o) => {
  asked.push(o);
  const f = /Flavour: ([A-D])/.exec(o.variable)[1];
  const r = byFlavour[f] || { picks: [] };
  if (r instanceof Error) throw r;
  if (typeof r === "function") return r(o);
  return { json: r, text: JSON.stringify(r), refused: false, model: "anthropic/claude-haiku-5.5", usage: {}, usd: 0, ms: 5 };
};

const setup = (byFlavour, { taste = TASTE } = {}) => {
  asked = [];
  Object.assign(D, REAL, {
    ask: stubAsk(byFlavour),
    search,
    known: () => null,
    mark: (cards) => cards,
    findById: () => null,
    taste: () => taste,
    personalise: (items) => ({ items: [...items].reverse(), personalised: true }),
  });
  I.cache.clear();
};
const quiet = async (fn) => {
  const real = { log: console.log, warn: console.warn };
  console.log = () => {};
  console.warn = () => {};
  try { return await fn(); } finally { Object.assign(console, real); }
};
test.before(() => { config.OPENROUTER_KEY = "sk-or-test-not-real"; });
test.after(() => { config.OPENROUTER_KEY = null; Object.assign(D, REAL); I.cache.clear(); });

const A = { picks: [pick("Inside Man", 2006), pick("The Town", 2010), pick("Thief", 1981)] };
const B = { picks: [pick("Sexy Beast", 2000), pick("The Nice Guys", 2016), pick("Inside Man", 2006)] };

test("the request: through lib/llm.js, no temperature, no thinking, the strict schema, two breakpoints, four calls", async () => {
  setup({ A, B });
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1" }));
  assert.equal(asked.length, 4, "four flavours in parallel");
  assert.deepEqual(asked.map((o) => /Flavour: ([A-D])/.exec(o.variable)[1]), ["A", "B", "C", "D"]);
  for (const o of asked) {
    assert.equal(o.effort, "none", "no thinking: it made a search 17 s on nufurora");
    assert.equal(o.ttl, "1h");
    assert.equal(o.schema, I.PICKS_SCHEMA);
    assert.match(o.variable, /Return exactly 7 picks\.$/);
    assert.ok(o.maxTokens >= 7 * 100 && o.maxTokens <= 1500, `room for 7 picks, no more (${o.maxTokens})`);
    assert.equal(o.stable.length, 2, "the instructions, then the viewer");
    assert.equal(o.stable[0], I.SYSTEM);
  }
  // the body lib/llm.js makes of it
  const body = llm.bodyFor(asked[0]);
  for (const k of ["temperature", "top_p", "top_k"]) assert.ok(!JSON.stringify(body).includes(`"${k}"`), `no ${k}`);
  assert.deepEqual(body.reasoning, { effort: "none", exclude: true });
  assert.match(body.session_id, /^aurora-[0-9a-f]{32}$/, "one sticky key: the same host and its cache");
  assert.equal(new Set(asked.map((o) => llm.bodyFor(o).session_id)).size, 1);
  assert.equal(body.response_format.type, "json_schema");
  assert.equal(body.response_format.json_schema.strict, true);
  assert.equal(body.messages[0].role, "system");
  assert.deepEqual(body.messages[0].content[0].cache_control, { type: "ephemeral", ttl: "1h" });
  const user = body.messages[1].content;
  assert.match(user[0].text, /^THE VIEWER ASKING/);
  assert.deepEqual(user[0].cache_control, { type: "ephemeral", ttl: "1h" });
  assert.match(user[1].text, /^REQUEST\nMood \/ request: a clever heist/);
  assert.equal("cache_control" in user[1], false, "the request is never cached");
  assert.equal(body.messages.at(-1).role, "user", "no prefill");
  // the strict schema only uses what strict structured outputs accept
  const s = JSON.stringify(I.PICKS_SCHEMA.schema);
  assert.doesNotMatch(s, /minimum|maximum|minItems|maxItems|minLength|maxLength|pattern|format/);
  assert.equal((s.match(/"additionalProperties":false/g) || []).length, 2);
});

test("the cached prefix is byte-stable: two moods, all four flavours, the same person twice — the same bytes up to the request", async () => {
  setup({ A, B });
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1" }));
  await quiet(() => ai.recommend("melancholy autumn in Lisbon", 50, "modern", "short", { profileId: "p1" }));
  assert.equal(asked.length, 8);
  const prefixes = asked.map((o) => JSON.stringify(llm.messagesFor({ ...o, variable: "" }).map((m) => m.content)));
  for (const p of prefixes) assert.equal(p, prefixes[0]);
  const variables = new Set(asked.map((o) => o.variable));
  assert.equal(variables.size, 8, "only the request part differs");
  assert.equal(new Set(asked.map((o) => llm.bodyFor(o).session_id)).size, 1, "…and so does not move the sticky key");
  // nothing per-request leaked into the stable part
  for (const piece of asked[0].stable) assert.doesNotMatch(piece, /a clever heist|Lisbon|Flavour: [AB]\n|Return exactly/);
  // no viewer: the same instructions, alone
  setup({ A, B }, { taste: null });
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: null }));
  assert.deepEqual(asked[0].stable, [I.SYSTEM]);
});

// Rough token count, no tokenizer on this machine: English runs ~4 characters
// a token for Claude models, and ~0.75 words a token. Both must clear Haiku
// 5.5's 512-token minimum with room (the cache silently does nothing below).
test("the frozen instructions are long enough to cache: well past 512 tokens by two rough counts", () => {
  const S = I.SYSTEM;
  const byChars = S.length / 4;
  const byWords = S.split(/\s+/).filter(Boolean).length / 0.75;
  assert.ok(byChars >= 900 && byWords >= 900, `~${Math.round(byChars)} (chars) / ~${Math.round(byWords)} (words) tokens`);
  // …and frozen: nothing in it that changes between searches
  assert.doesNotMatch(S, /\d{1,2}:\d{2}|T\d{2}:\d{2}|Date|undefined|null/);
});

test("the viewer piece: loved, disliked, themes, genres, seen — in words; nothing when there is nothing to say", () => {
  const v = ai.viewerBlock(TASTE);
  assert.match(v, /^THE VIEWER ASKING\nLoved: Heat \(1995\) — you rated Heat 5★; Arrival \(2016\) — you finished Arrival\./);
  assert.match(v, /Put them off: Loud Film \(2010\) — you gave up on Loud Film\./);
  assert.match(v, /Leans toward: heist, slow-burn\.\nLeans away from: slasher\./);
  assert.match(v, /Genres they picked in their settings: Sci-Fi\.$/);
  assert.doesNotMatch(v, /Already seen/, "what they have seen goes in the request, beside the picks");
  const req = I.promptFor("x", 0, "any", "any", "A", 7, { taste: TASTE }).variable;
  assert.match(req, /The viewer has already seen these — not one of them: Arrival \(2016\); Heat \(1995\); Ocean's Eleven \(2001\)\./);
  assert.equal(ai.viewerBlock(TASTE), v, "the same summary, the same bytes");
  assert.equal(ai.viewerBlock(null), null);
  assert.equal(ai.viewerBlock({ loved: [], disliked: [], themes: { more: [], less: [] }, genres: [], picked: [], seenTitles: [] }), null);
  // the schema is written in its order: type and year before the title
  assert.deepEqual(Object.keys(I.PICKS_SCHEMA.schema.properties.picks.items.properties), ["type", "year", "title", "mins", "seasons", "why"]);
});

test("the reply: both lists merged, repeats dropped, the person's fit applied, cached per person", async () => {
  setup({ A, B });
  const r = await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1" }));
  const titles = r.items.map((i) => i.aiTitle);
  assert.equal(new Set(titles).size, titles.length);
  assert.deepEqual([...titles].sort(), ["Inside Man", "Sexy Beast", "The Nice Guys", "The Town", "Thief"]);
  assert.equal(titles[0], "The Nice Guys", "the stand-in personalise reversed the list: it was applied");
  assert.ok(r.items.every((i) => i.why && i.source === "stream"));
  // the same person again: from the cache, no call
  const n = asked.length;
  assert.equal((await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1" }))).cached, true);
  assert.equal(asked.length, n);
  // someone else: asked afresh
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p2" }));
  assert.equal(asked.length, n + 4);
});

test("already seen: dropped by name before any lookup, and by IMDb id after it", async () => {
  setup({
    A: { picks: [pick("Heat", 1995), pick("Collateral", 2004)] },
    B: { picks: [pick("Ocean's Eleven", 1960), pick("Drive", 2011)] }, // the 1960 one by name is not the seen 2001 — but its id is
  });
  const r = await quiet(() => ai.recommend("a night in LA", 0, "any", "any", { profileId: "p1" }));
  const titles = r.items.map((i) => i.aiTitle).sort();
  assert.deepEqual(titles, ["Collateral", "Drive"]);
});

test("the rules after the reply: a series in a films-only list, the era, the stated length", async () => {
  YEARS["Old One"] = 1990;
  setup({
    A: { picks: [{ ...pick("Good Film", 2020), mins: 95 }, pick("A Series", 2021, "show"), { ...pick("Old One", 2021), mins: 90 }] },
    B: { picks: [{ ...pick("Too Long", 2022), mins: 190 }, { ...pick("Fine Film", 2023), mins: 88 }] },
  });
  const r = await quiet(() => ai.recommend("something recent", 0, "modern", "short", { profileId: "p1" }));
  assert.deepEqual(r.items.map((i) => i.aiTitle).sort(), ["Fine Film", "Good Film"], "series, too long, and the provider's 1990 all gone");
  // the hard rules went to the model as well
  assert.match(asked[0].variable, /All 10 must be MOVIES/);
  assert.match(asked[0].variable, /Hard requirements[\s\S]*Every film must run under 100 minutes/);
});

test("parsing: fenced text from a fallback model, a malformed reply, a refusal, one call down", async () => {
  // a fallback that answered in text, in a fence
  setup({ A: () => ({ json: null, text: "```json\n" + JSON.stringify(A) + "\n```", refused: false }), B: new Error("OpenRouter 503 after 1.0s: down") });
  const r1 = await quiet(() => ai.recommend("a clever heist", 0, "any", "any", {}));
  assert.equal(r1.items.length, 3, "half the answer beats none");
  // cut off mid-object: the whole ones are kept
  setup({ A: () => ({ json: null, text: '{"picks":[' + JSON.stringify(pick("Inside Man", 2006)) + ',{"title":"Half', refused: false }), B: () => ({ json: null, text: "not json at all", refused: false }) });
  const r2 = await quiet(() => ai.recommend("a clever heist", 0, "any", "any", {}));
  assert.deepEqual(r2.items.map((i) => i.aiTitle), ["Inside Man"]);
  // all refused: a plain error for the page
  const no = () => ({ json: null, text: "", refused: true, model: "anthropic/claude-haiku-5.5" });
  setup({ A: no, B: no, C: no, D: no });
  const r3 = await quiet(() => ai.recommend("a clever heist", 0, "any", "any", {}));
  assert.equal(r3.error, "The recommender didn't answer. Try again in a moment.");
  // nothing usable at all
  setup({ A: () => ({ json: { picks: [] }, text: "", refused: false }), B: () => ({ json: { picks: [{ year: 1 }] }, text: "", refused: false }) });
  assert.match((await quiet(() => ai.recommend("a clever heist", 0, "any", "any", {}))).error, /confused/);
});

test("the title it means, or none: accents and & aside, never another work whose name begins alike or is written in other letters", async () => {
  const CATALOGUE = {
    Amelie: [["Amélie", 2001]],
    "Lilo & Stitch": [["Lilo and Stitch", 2002]],
    Dune: [["Dune: Part One", 2021]],
    "The Quiet": [["The Quiet Place Beyond", 2018]], // (2005)
    It: [["Italian Job", 2017]],
    "Your Sister's Sister": [["君の名は。", 2011]],
    Us: [["Us Again", null]], // (announced, no year yet)
  };
  setup({ A: { picks: [pick("Amelie", 2001), pick("Lilo & Stitch", 2002), pick("Dune", 2021), pick("The Quiet", 2005), pick("It", 2017), pick("Your Sister's Sister", 2011), pick("Us", 2019)] } }, { taste: null });
  D.search = async (q) => ({ movies: CATALOGUE[q].map(([title, year]) => ({ title, year, imdbId: idFor(title), poster: "/p.jpg" })), shows: [] });
  const r = await quiet(() => ai.recommend("anything at all", 0, "any", "any", {}));
  assert.deepEqual(r.items.map((i) => i.title), ["Amélie", "Lilo and Stitch", "Dune: Part One"]);
});

test("each title is looked up once, as the kind it is; what the server knows by that name and year is not looked up at all", async () => {
  const titleindex = require("../src/media/recs/titleindex");
  const recs = require("../src/media/recs");
  titleindex._internals.useMemory();
  const know = (n, title, year, over = {}) => titleindex.put({ ...titleindex._internals.fromCard({ imdbId: `tt900000${n}`, title, year, type: "movie", poster: "/k.jpg" }), ...over });
  know(1, "Thief", 1981);
  know(2, "The Town", 2011); // (another year)
  know(3, "Heat", 1995);
  know(4, "Heat", 1995); // two of that name in one year
  know(5, "Ronin", 1998, { poster: null });
  know(6, "Fargo", 2014); // the film; the series is meant
  await recs.prepare();
  setup({ A: { picks: [pick("Thief", 1981), pick("The Town", 2010), pick("Heat", 1995), pick("Ronin", 1998), pick("Fargo", 2014, "show")] } }, { taste: null });
  D.known = REAL.known;
  const looked = [];
  D.search = async (q, kind) => { looked.push([q, kind]); return search(q); };
  const r = await quiet(() => ai.recommend("a clever heist", 50, "any", "any", {}));
  assert.deepEqual(looked.map((l) => l.join()).sort(), ["Fargo,show", "Heat,movie", "Ronin,movie", "The Town,movie"]);
  assert.deepEqual([r.items[0].imdbId, r.items[0].cover, r.items[0].source, r.items[0].why], ["tt9000001", "/k.jpg", "stream", pick("Thief").why]);
  assert.deepEqual(r.items.map((i) => i.aiTitle), ["Thief", "The Town", "Heat", "Ronin", "Fargo"], "in the model's order all the same");
});

const names = (r) => r.items.map((i) => i.aiTitle);
const recommend = (o = {}) => quiet(() => ai.recommend("a clever heist", 0, "any", "any", o));

test("one call that hangs does not hold the answer; what it brings later is there for the next ask", { timeout: 20000 }, async () => {
  let bring;
  const late = new Promise((r) => { bring = () => r({ json: { picks: [pick("Rififi", 1955)] }, text: "" }); });
  setup({ A, B, C: () => late }, { taste: null });
  D.patienceMs = 30;
  assert.deepEqual(names(await recommend()), ["Inside Man", "The Town", "Thief", "Sexy Beast", "The Nice Guys"]);
  bring();
  await new Promise((r) => setTimeout(r, 20));
  const again = await recommend();
  assert.deepEqual([again.cached, names(again).at(-1), asked.length], [true, "Rififi", 4]);
});

test("the same question twice at once: asked once, answered twice; another person's is their own", async () => {
  setup({ A, B });
  const [a, b, c] = await Promise.all([recommend({ profileId: "p1" }), recommend({ profileId: "p1" }), recommend({ profileId: "p2" })]);
  assert.equal(asked.length, 8);
  assert.deepEqual(names(a), names(b));
  assert.equal(names(c).length, 5);
});

test("five people at once: all their calls are on their way together, nobody is refused", { timeout: 20000 }, async (t) => {
  setup({}, { taste: null });
  D.ask = REAL.ask;
  const real = globalThis.fetch;
  t.after(() => { globalThis.fetch = real; });
  let here = 0;
  let open;
  const together = new Promise((r) => { open = r; });
  globalThis.fetch = async () => {
    if (++here === 20) open();
    await together;
    return new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(A) }, finish_reason: "stop" }] }), { headers: { "content-type": "application/json" } });
  };
  const answers = await quiet(() => Promise.all([1, 2, 3, 4, 5].map((i) => ai.recommend(`a clever heist ${i}`, 0, "any", "any", {}))));
  assert.deepEqual(answers.map((r) => r.error || r.items.length), [3, 3, 3, 3, 3]);
});

test("kept for a day only when nothing is missing: a call or a lookup that failed is asked again after ten minutes", async (t) => {
  const start = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: start });
  const callsAfter = async (minutes) => { const n = asked.length; t.mock.timers.setTime(start + minutes * 60000); await recommend(); return asked.length - n; };
  setup({ A, B: new Error("OpenRouter 503"), C: new Error("OpenRouter 503"), D: new Error("OpenRouter 503") }, { taste: null });
  assert.equal(names(await recommend()).length, 3);
  assert.deepEqual([await callsAfter(5), await callsAfter(11)], [0, 4]);
  t.mock.timers.setTime(start);
  setup({ A, B }, { taste: null });
  D.search = async (q) => { if (q === "Thief") throw new Error("Cinemeta is slow"); return search(q); };
  assert.equal(names(await recommend()).length, 4);
  assert.equal(await callsAfter(11), 4);
  // …or that broke off half-way
  t.mock.timers.setTime(start);
  setup({ A, B: () => ({ json: null, text: `{"picks":[${JSON.stringify(pick("Sexy Beast", 2000))},{"title":"The Ni`, truncated: true }) }, { taste: null });
  assert.equal(names(await recommend()).length, 4);
  assert.deepEqual([await callsAfter(5), await callsAfter(11)], [0, 4]);
  t.mock.timers.setTime(start);
  setup({ A, B }, { taste: null });
  await recommend();
  assert.deepEqual([await callsAfter(11), await callsAfter(23 * 60), await callsAfter(24 * 60 + 1)], [0, 0, 4]);
});

test("a kept answer is of this moment: a film that arrived or went since, a title watched since", async () => {
  setup({ A }, { taste: null });
  let library = { [idFor("Thief")]: { id: "m1", title: "Thief", type: "movie", cover: "/art/m1" } };
  D.mark = (cards) => { for (const c of cards) c.inLibrary = library[c.imdbId] ? library[c.imdbId].id : null; return cards; };
  D.findById = (id) => Object.values(library).find((x) => x.id === id) || null;
  const from = (r) => r.items.map((i) => `${i.aiTitle}: ${i.source} ${i.id || ""}`.trim());
  assert.deepEqual(from(await recommend({ profileId: "p1" })), ["Inside Man: stream", "The Town: stream", "Thief: downloaded m1"]);
  library = { [idFor("The Town")]: { id: "m2", title: "The Town", type: "movie", cover: "/art/m2" } };
  D.taste = () => ({ ...TASTE, cold: true, seen: [idFor("Inside Man")], seenTitles: [] });
  const again = await recommend({ profileId: "p1" });
  assert.deepEqual([asked.length, from(again)], [4, ["The Town: downloaded m2", "Thief: stream"]]);
});

test("a title of the library: by its IMDb number also while the file does not know its own, and without its episodes", async () => {
  setup({ A: { picks: [pick("Heat", 1996), pick("Fargo", 2014, "show")] } });
  const LIB = { heat: { id: "heat", title: "Heat 1995 Remastered", type: "movie" }, fargo: { id: "fargo", title: "Fargo", type: "show", episodeCount: 51, seasons: [{ number: 1, episodes: [{ id: "e1" }] }] } };
  D.search = async (q) => { const r = await search(q); for (const c of [...r.movies, ...r.shows]) { c.inLibrary = q.toLowerCase(); c.year = q === "Heat" ? 1995 : 2014; if (q === "Heat") c.imdbId = "tt0113277"; } return r; };
  D.findById = (id) => LIB[id];
  const r = await recommend({ profileId: "p1" });
  assert.match(r.error, /could be found/, "they have seen Heat: tt0113277");
  const shows = await quiet(() => ai.recommend("a clever heist", 100, "any", "any", { profileId: "p1" }));
  assert.deepEqual(names(shows), ["Fargo"]);
  assert.deepEqual([shows.items[0].id, shows.items[0].imdbId, shows.items[0].episodeCount, shows.items[0].seasons], ["fargo", idFor("Fargo"), 51, undefined]);
});

test("a film of the library that only begins alike is not the one that was meant, and no copy stands on the page twice", async (t) => {
  const { index } = require("../src/media/scanner");
  const was = index.movies;
  t.after(() => { index.movies = was; });
  index.movies = [
    { id: "m1", type: "movie", title: "It Comes at Night", year: 2017 },
    { id: "m2", type: "movie", title: "Dune Part One", year: 2021 },
    { id: "m3", type: "movie", title: "Alien Romulus", year: 2024 }, // (its number is not known yet)
  ];
  const { remember } = require("../src/media/imdb");
  remember("It Comes at Night", "movie", 2017, idFor("It Comes at Night"));
  remember("Dune Part One", "movie", 2021, idFor("Dune"));
  setup({ A: { picks: [pick("It", 2017), pick("Dune", 2021), pick("Alien Romulus", 2024), pick("Alien", 2024)] } }, { taste: null });
  Object.assign(D, { mark: REAL.mark, idOf: REAL.idOf, findById: (id) => index.movies.find((m) => m.id === id) });
  D.search = async (q) => { const r = await search(q); for (const c of r.movies) c.year = { It: 2017, Dune: 2021 }[q] || 2024; return r; };
  const r = await recommend();
  assert.deepEqual(r.items.map((i) => [i.aiTitle, i.title, i.id || i.inLibrary]), [["It", "It", null], ["Dune", "Dune Part One", "m2"], ["Alien Romulus", "Alien Romulus", "m3"], ["Alien", "Alien", null]]);
});

test("a question that names films or shows gets those: the apps ask for half and half every time", async () => {
  const want = {
    "A crime show like Breaking Bad": "show",
    "A sad movie set in space": "movie",
    "Something funny for the whole family": "movie,show",
    "show me something scary tonight": "movie,show",
    "show me a movie about chess": "movie",
    "I'd like a short TV series about chefs": "show",
    "something like The Truman Show": "movie,show",
    "משהו כמו הסדרה פאודה": "movie,show",
    "a film like the show Dark": "movie",
    "a movie or a series about chess": "movie,show",
    "the greatest showman kind of music": "movie,show",
    "סדרת מתח ישראלית טובה": "show",
    "סרט מצחיק לכל המשפחה": "movie",
    "which shows are good right now": "show",
    // words that only look like it
    "something funny to watch on TV tonight": "movie,show",
    "something to show the kids tonight": "movie,show",
    "show something really scary": "movie,show",
    "something that shows how it really was": "movie,show",
    "a thriller about a series of murders": "movie,show",
    "something short, not a series": "movie,show",
    "a film, not a series": "movie",
    "משהו אפל על רוצח סדרתי": "movie,show",
    "סדרה על רופאים שמטפלים בסרטן": "show",
    "משהו אמיתי על מחלת הסרטן": "movie,show",
    "כמו הסדרה פאודה אבל מצחיק": "movie,show",
  };
  for (const [words, kinds] of Object.entries(want)) {
    setup({ A: { picks: [pick("Heat", 1995), pick("Fargo", 2014, "show")] } }, { taste: null });
    const r = await quiet(() => ai.recommend(words, 50, "any", "any", {}));
    assert.equal(r.items.map((i) => i.type).join(), kinds, words);
    assert.match(asked[0].variable, { movie: /All 7 must be MOVIES/, show: /All 7 must be TV SERIES/, "movie,show": /roughly \d movies and \d TV series/ }[kinds], words);
  }
  setup({ A: { picks: [pick("Heat", 1995), pick("Fargo", 2014, "show")] } }, { taste: null });
  assert.equal((await quiet(() => ai.recommend("a crime show", 0, "any", "any", {}))).items[0].type, "movie", "somebody who chose films by hand gets films");
});

test("a reason longer than the card ends with a whole word", async () => {
  const long = "A quiet and patient story about two brothers who come home for one summer and find that the house was never really theirs at all.";
  setup({ A: { picks: [pick("Thief", 1981, "movie", long), pick("Heat", 1995, "movie", "Short.")] } }, { taste: null });
  assert.deepEqual((await recommend()).items.map((i) => i.why), ["A quiet and patient story about two brothers who come home for one summer and find that the house was never…", "Short."]);
});

test("the model is told which year it is, on the day of the question", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: new Date(2027, 0, 1, 0, 5) });
  setup({ A });
  await quiet(() => ai.recommend("the best films of last year", 0, "any", "any", { profileId: "p1" }));
  for (const o of asked) { assert.match(o.variable, /It is 2027 now\./); assert.doesNotMatch(o.stable.join(), /2027/); }
});

test("Try again: the cache is skipped and what was shown is named as to avoid", async () => {
  setup({ A, B });
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1" }));
  asked = [];
  await quiet(() => ai.recommend("a clever heist", 0, "any", "any", { profileId: "p1", fresh: true }));
  assert.equal(asked.length, 4);
  assert.match(asked[0].variable, /Already shown for this request — choose different titles: .*Inside Man/);
  // …and the avoid list lives in the request, never in the cached part
  assert.doesNotMatch(asked[0].stable.join("\n"), /Already shown for this request/);
});

test("no key: off, and nothing is asked", async () => {
  setup({ A, B });
  config.OPENROUTER_KEY = null;
  try {
    assert.equal(ai.enabled(), false);
    assert.match((await ai.recommend("a clever heist", 0, "any", "any", {})).error, /isn't configured/);
    assert.equal(asked.length, 0);
  } finally { config.OPENROUTER_KEY = "sk-or-test-not-real"; }
});

// ---------- the route ----------
const ask = async (port, body) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/ai/recommend`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return r.status;
};
test("ten questions a minute: somebody refused who goes on trying is let in again when the minute is over", async (t) => {
  setup({ A, B });
  const express = require("express");
  const server = express().use(express.json(), require("../src/routes/ai")).listen(0, "127.0.0.1");
  await new Promise((r) => server.once("listening", r));
  t.after(() => server.close());
  const { port } = server.address();
  const start = Date.now();
  t.mock.timers.enable({ apis: ["Date"], now: start });
  await quiet(async () => {
    for (let i = 0; i < 10; i++) assert.equal(await ask(port, { vibe: "a clever heist", mix: 0 }), 200);
    assert.equal(await ask(port, { vibe: "a clever heist", mix: 0 }), 429);
    // …and again every five seconds, as people do
    const answers = [];
    for (let s = 5; s <= 65; s += 5) { t.mock.timers.setTime(start + s * 1000); answers.push(await ask(port, { vibe: "a clever heist", mix: 0 })); }
    assert.deepEqual(answers, [...Array(11).fill(429), 200, 200]);
  });
});
