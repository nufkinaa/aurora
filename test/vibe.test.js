// "More like this" by vibe: the ranking rules, pinned on synthetic TMDB
// profiles — no network, no key.
const test = require("node:test");
const assert = require("node:assert");

const { rankCandidates, profileOf, hardMismatch, qualityOf } = require("../src/media/vibe")._internals;

let nextId = 100;
// a TMDB-ish detail payload, enriched with keywords
const movie = (over = {}) => {
  const { keywords = [], genres = [18, 878], pools = ["rec"], ...rest } = over;
  return profileOf(
    {
      id: nextId++,
      title: "T",
      release_date: "2014-11-05",
      genres: genres.map((id) => ({ id })),
      keywords: { keywords: keywords.map((name, i) => ({ id: i, name })) },
      runtime: 150,
      original_language: "en",
      vote_average: 7.8,
      vote_count: 4000,
      popularity: 40,
      poster_path: "/p.jpg",
      external_ids: { imdb_id: `tt${nextId}000` },
      ...rest,
    },
    "movie",
    pools,
  );
};

// Interstellar-ish: cerebral, emotional space epic
const SRC = movie({
  id: 1,
  genres: [12, 18, 878],
  keywords: ["space travel", "wormhole", "black hole", "father daughter relationship", "time dilation", "based on novel or book"],
  popularity: 45,
});

test("shared VIBE keywords beat a merely popular same-genre film", () => {
  const vibe = movie({ title: "Contact", genres: [18, 878], keywords: ["space travel", "wormhole", "first contact"], popularity: 20 });
  const popular = movie({ title: "Blockbuster", genres: [12, 878], keywords: ["alien invasion", "explosion"], popularity: 900, vote_count: 20000 });
  const ranked = rankCandidates(SRC, [popular, vibe]);
  assert.equal(ranked[0].title, "Contact");
});

test("stop-listed paperwork keywords count for nothing", () => {
  const paperwork = movie({ title: "Same Source Novel", genres: [18, 878], keywords: ["based on novel or book", "father daughter relationship"] });
  const vibe = movie({ title: "Black Hole Film", genres: [18, 878], keywords: ["black hole"] });
  const ranked = rankCandidates(SRC, [paperwork, vibe]);
  assert.equal(ranked[0].title, "Black Hole Film");
  const p = ranked.find((r) => r.title === "Same Source Novel");
  assert.ok(!/based on novel/.test(p.why || ""), "the why never cites a stop-listed keyword");
});

test("a rare shared keyword outweighs one the whole neighbourhood shares", () => {
  const common = Array.from({ length: 6 }, (_, i) => movie({ title: `Space ${i}`, keywords: ["space travel"] }));
  const rare = movie({ title: "Tesseract", keywords: ["time dilation"] });
  const ranked = rankCandidates(SRC, [...common, rare]);
  assert.equal(ranked[0].title, "Tesseract");
});

test("hard rules: no cartoons under live action, no documentaries under fiction, no kids' TV", () => {
  assert.equal(hardMismatch(SRC, movie({ genres: [16, 878] })), "animation vs live action");
  assert.equal(hardMismatch(SRC, movie({ genres: [99] })), "documentary vs fiction");
  const cartoon = movie({ genres: [16, 878] });
  assert.equal(hardMismatch(cartoon, movie({ genres: [16, 12] })), null, "animation under animation is fine");
  const ranked = rankCandidates(SRC, [movie({ title: "Cartoon", genres: [16, 878], keywords: ["wormhole", "black hole"] })]);
  assert.equal(ranked.length, 0, "even a perfect keyword match can't cross the rule");
});

test("the source's own franchise is excluded (it has its own shelf), and one per other franchise", () => {
  const src = movie({ id: 2, belongs_to_collection: { id: 77 }, keywords: ["space travel"] });
  const sameFranchise = movie({ title: "Part II", belongs_to_collection: { id: 77 }, keywords: ["space travel"] });
  const trek1 = movie({ title: "Trek 1", belongs_to_collection: { id: 88 }, keywords: ["space travel"] });
  const trek2 = movie({ title: "Trek 2", belongs_to_collection: { id: 88 }, keywords: ["space travel"] });
  const solo = movie({ title: "Solo", keywords: ["space travel"] });
  const titles = rankCandidates(src, [sameFranchise, trek1, trek2, solo]).map((r) => r.title);
  assert.ok(!titles.includes("Part II"));
  assert.equal(titles.filter((t) => t.startsWith("Trek")).length, 1);
  assert.ok(titles.includes("Solo"));
});

test("quality is shrunk: a 9.5 from 12 votes is not better than an 8.2 from 30k", () => {
  const tiny = movie({ vote_average: 9.5, vote_count: 12 });
  const proven = movie({ vote_average: 8.2, vote_count: 30000 });
  assert.ok(qualityOf(proven) > qualityOf(tiny));
});

test("every pick says why: shared keywords first, else the collaborative vote", () => {
  const byKw = movie({ keywords: ["wormhole", "black hole"] });
  const byRec = movie({ keywords: ["heist"], pools: ["rec"] });
  const [a, b] = rankCandidates(SRC, [byKw, byRec]);
  assert.match(a.why, /^Same vibe: /);
  assert.match(a.why, /wormhole|black hole/);
  assert.equal(b.why, "People who loved this loved this too");
});

test("never returns the source itself, anything without a poster, or more than the limit", () => {
  const self = movie({ id: SRC.tmdbId, keywords: ["wormhole"] });
  const noPoster = movie({ poster_path: null, keywords: ["wormhole"] });
  const many = Array.from({ length: 30 }, () => movie({ keywords: ["space travel"] }));
  const ranked = rankCandidates(SRC, [self, noPoster, ...many], { limit: 14 });
  assert.equal(ranked.length, 14);
  assert.ok(!ranked.some((r) => r.tmdbId === SRC.tmdbId));
  assert.ok(ranked.every((r) => r.poster));
});

test("tone: same keywords, but a comedy or an action spectacle under a contemplative drama loses", () => {
  const drama = movie({ title: "Drama twin", genres: [18, 878], keywords: ["wormhole", "black hole"] });
  const comedy = movie({ title: "Comedy twin", genres: [35, 878], keywords: ["wormhole", "black hole"] });
  const action = movie({ title: "Action twin", genres: [28, 878], keywords: ["wormhole", "black hole"] });
  const titles = rankCandidates(SRC, [comedy, action, drama]).map((r) => r.title);
  assert.equal(titles[0], "Drama twin");
});

test("speculative vs grounded is a tone axis: at equal shared vibe, Washington loses to a sci-fi dystopia", () => {
  // as in the real Silo row: both share TWO keywords — tone has to decide
  const silo = movie({ id: 3, genres: [10765, 18], keywords: ["dystopia", "politics", "corruption", "post-apocalyptic future"] });
  const houseOfCards = movie({ title: "House of Cards", genres: [18], keywords: ["politics", "corruption", "washington dc"] });
  const snowpiercer = movie({ title: "Snowpiercer", genres: [10765, 18], keywords: ["dystopia", "post-apocalyptic future", "train"] });
  assert.equal(rankCandidates(silo, [houseOfCards, snowpiercer])[0].title, "Snowpiercer");
});

test("a candidate with barely any keywords can't vouch for its vibe (NOS4A2 had one)", () => {
  const sparse = movie({ title: "Sparse", genres: [18, 878, 12], keywords: ["ghost"] });
  const rich = movie({ title: "Rich", genres: [18, 878], keywords: ["space travel", "grief", "astronaut", "nasa"] });
  assert.equal(rankCandidates(SRC, [sparse, rich])[0].title, "Rich");
});

test("TMDB's own recommendation order counts: rank 0 beats rank 15, all else equal", () => {
  const a = movie({ title: "Rank 15", keywords: ["wormhole"] });
  const b = movie({ title: "Rank 0", keywords: ["wormhole"] });
  a.recRank = 15;
  b.recRank = 0;
  assert.equal(rankCandidates(SRC, [a, b])[0].title, "Rank 0");
});

// The row cache around it (media/similar.js): what counts as fresh.
test("row cache: a failed vibe build retries within the hour, and any older-version row rebuilds", () => {
  const { fresh, ALGO, FAIL_TTL, ROW_TTL } = require("../src/media/similar")._internals;
  const now = Date.now();
  const good = { items: [{}], source: "tmdb", algo: ALGO, at: now - ROW_TTL + 60e3 };
  assert.ok(fresh(good), "a good row lives out its week");
  assert.ok(!fresh({ ...good, failed: true, source: "genre", at: now - FAIL_TTL - 1 }), "a stopgap row goes stale fast");
  assert.ok(fresh({ ...good, failed: true, source: "genre", at: now - 60e3 }), "…but not instantly");
  assert.ok(!fresh({ ...good, source: "genre", algo: ALGO - 1, at: now }), "a pre-upgrade genre fallback rebuilds");
  assert.ok(!fresh(undefined));
  // made while the server had no TMDB key, a week old at most: with a key, asked for again the next day
  const config = require("../src/config");
  const was = config.TMDB_KEY;
  try {
    const keyless = { ...good, source: "index", at: now - 25 * 3600e3 };
    config.TMDB_KEY = null;
    assert.ok(fresh(keyless));
    config.TMDB_KEY = "k";
    assert.ok(!fresh(keyless));
    assert.ok(fresh({ ...good, at: now - 25 * 3600e3 }));
  } finally { config.TMDB_KEY = was; }
});

test("a long series of films is whole: the newest of twenty-five are there too", () => {
  const { mapItems } = require("../src/media/similar");
  const films = Array.from({ length: 25 }, (_, i) => ({ id: i + 1, title: `Bond ${i + 1}`, release_date: `${1962 + i * 2}-01-01`, poster_path: "/p.jpg" }));
  assert.deepEqual(mapItems(films, "movie").map((m) => m.tmdbId), films.map((m) => m.id));
});

// v5: themes (recs/taxonomy.json) and makers.
test("themes: the same idea under another spelling is vibe evidence (heist ~ bank robbery ~ caper)", () => {
  const src = movie({ id: 3, genres: [80, 53], keywords: ["heist", "casino", "las vegas"] });
  const synonym = movie({ title: "Bank Job", genres: [80, 53], keywords: ["bank robbery", "caper", "getaway driver"] });
  const unrelated = movie({ title: "Courtroom", genres: [80, 53], keywords: ["trial", "lawyer", "jury"] });
  const ranked = rankCandidates(src, [unrelated, synonym], { explain: true });
  assert.equal(ranked[0].title, "Bank Job");
  assert.deepEqual(ranked[0].shared, [], "not one keyword is shared word for word");
  assert.ok(ranked[0].sharedThemes.includes("heist"));
  assert.equal(ranked[0].why, "Same vibe: heist", "and the why names the theme");
  // v4 saw two equally unrelated crime thrillers here
  const v4 = rankCandidates(src, [unrelated, synonym], { explain: true, weights: { theme: 0, maker: 0 } });
  assert.ok(ranked[0].score - ranked[1].score > v4[0].score - v4[1].score + 0.05);
});

test("themes never double-count a keyword that is literally shared", () => {
  // "space travel" is shared word for word: the keyword match pays for it,
  // weighted by how common it is here; its theme must not vote again
  const { themeSim } = require("../src/media/vibe")._internals;
  const a = movie({ keywords: ["space travel", "astronaut"] });
  const b = movie({ keywords: ["space travel", "spacecraft"] });
  assert.ok(themeSim(a, b).sim > 0.9, "on themes alone they are the same thing");
  assert.equal(themeSim(a, b, new Set(["space"])).sim, 0, "credited to the keyword: nothing left for the theme");
});

test("the same director is a vote of its own", () => {
  const withCrew = (over, director) => movie({ ...over, credits: { crew: [{ id: director, job: "Director" }], cast: [] } });
  const src = withCrew({ id: 4, keywords: ["wormhole", "black hole"] }, 525);
  const same = withCrew({ title: "Same Director", keywords: ["wormhole"] }, 525);
  const other = withCrew({ title: "Other Director", keywords: ["wormhole"] }, 999);
  const ranked = rankCandidates(src, [other, same], { explain: true });
  assert.equal(ranked[0].title, "Same Director");
  assert.equal(ranked[0].parts.maker, 1);
  assert.equal(ranked[1].parts.maker, 0);
});

test("a candidate the title index knows is described as TMDB's own answer describes it", () => {
  const { profileOf, profileOfRecord } = require("../src/media/vibe")._internals;
  const { fromTmdb } = require("../src/media/recs/titleindex")._internals;
  const film = {
    id: 603, title: "T", release_date: "1999-03-30", genres: [{ id: 28, name: "Action" }, { id: 878, name: "Science Fiction" }], runtime: 136,
    keywords: { keywords: [{ id: 1, name: "Saving The World " }, { id: 2, name: "heist" }] }, original_language: "en", vote_average: 8.2, vote_count: 24000, popularity: 80.5,
    belongs_to_collection: { id: 2344, name: "C" }, credits: { crew: [{ id: 9, name: "D", job: "Director" }], cast: [] }, external_ids: { imdb_id: "tt0133093" },
    poster_path: "/p.jpg", backdrop_path: "/b.jpg", overview: "A heist in space.",
  };
  const show = {
    id: 7, name: "S", first_air_date: "2020-01-01", genres: [{ id: 18, name: "Drama" }], episode_run_time: [50], keywords: { results: [{ id: 3, name: "prison" }] },
    created_by: [{ id: 4, name: "M" }], original_language: "he", vote_average: 7, vote_count: 90, popularity: 3, external_ids: { imdb_id: "tt9999999" }, poster_path: "/q.jpg", backdrop_path: null, overview: "Prison.",
  };
  for (const [raw, kind] of [[film, "movie"], [show, "tv"]]) assert.deepEqual(profileOfRecord(fromTmdb(raw, kind), ["kw"]), profileOf(raw, kind, ["kw"]));
  assert.equal(profileOfRecord(fromTmdb({ ...film, overview: "x".repeat(700) }, "movie")), null, "a text the index cut short is asked for again");
});

test("a row made while half of TMDB's answers were missing is a stopgap, and does not take a whole one's place", async () => {
  const config = require("../src/config");
  const similar = require("../src/media/similar");
  const upstream = require("../src/lib/upstream");
  const { rows, ALGO, ROW_TTL, fresh } = similar._internals;
  const film = (id, more = {}) => ({
    id, title: `F${id}`, release_date: "2014-01-01", genres: [{ id: 878, name: "SF" }], runtime: 120, keywords: { keywords: [{ id: 1, name: "space travel" }] }, overview: "Space.",
    original_language: "en", vote_average: 8, vote_count: 9000, popularity: 9, poster_path: "/p.jpg", external_ids: { imdb_id: `tt${7000000 + id}` }, credits: { crew: [], cast: [] }, ...more,
  });
  const near = Array.from({ length: 6 }, (_, i) => ({ ...film(800 + i), genre_ids: [878] }));
  const real = globalThis.fetch;
  const key = config.TMDB_KEY;
  let down = true;
  globalThis.fetch = async (url) => {
    const p = new URL(String(url)).pathname;
    if (down && /discover/.test(p)) return new Response("{}", { status: 400 }); // (an answer that is none, not worth a second try)
    if (/discover/.test(p)) return Response.json({ results: [] });
    const id = Number((/movie\/(\d+)$/.exec(p) || [])[1]) || 799;
    return Response.json(film(id, id === 799 ? { external_ids: { imdb_id: "tt7000799" }, recommendations: { results: near }, similar: { results: [] } } : {}));
  };
  config.TMDB_KEY = "k";
  try {
    upstream._internals._reset();
    const row = await similar.similar("movie", "tt7000799", 799);
    assert.equal(row.items.length, 6, "what there is, is shown");
    assert.ok(rows.get("movie|tt7000799").failed, "…and asked for again within the hour, not in a week");
    // the next person sees it at once, and the whole one is made behind it
    rows.set("movie|tt7000799", { ...rows.get("movie|tt7000799"), at: Date.now() - 3600e3 });
    assert.equal((await similar.similar("movie", "tt7000799", 799)).items.length, 6);
    assert.equal(similar._internals.making.size, 1, "nobody waits for the second making");
    for (let i = 0; i < 100 && similar._internals.making.size; i++) await new Promise((r) => setTimeout(r, 20));

    const whole = { items: [{ title: "Whole", imdbId: "tt1" }], source: "tmdb", algo: ALGO, at: Date.now() - ROW_TTL - 1000 };
    rows.set("movie|tt7000799", whole);
    await similar.similar("movie", "tt7000799", 799);
    for (let i = 0; i < 100 && similar._internals.making.size; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(rows.get("movie|tt7000799").items[0].title, "Whole");

    down = false;
    rows.set("movie|tt7000799", whole);
    await similar.similar("movie", "tt7000799", 799);
    for (let i = 0; i < 100 && similar._internals.making.size; i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(rows.get("movie|tt7000799").items.length, 6);
    assert.ok(!rows.get("movie|tt7000799").failed && fresh(rows.get("movie|tt7000799")));
  } finally {
    globalThis.fetch = real;
    config.TMDB_KEY = key;
    upstream._internals._reset();
  }
});

test("a row older than its week is sent at once, and a refresh that fails does not cost it", async () => {
  const config = require("../src/config");
  const similar = require("../src/media/similar");
  const { rows, ALGO, ROW_TTL } = similar._internals;
  const items = [{ title: "Old", imdbId: "tt0000001" }];
  rows.set("movie|tt0000009", { items, source: "tmdb", algo: ALGO, at: Date.now() - ROW_TTL - 1000 });
  rows.set("coll|movie|tt0000009", { collection: { id: 1, name: "C", items }, director: null, at: Date.now() - ROW_TTL - 1000 });
  const real = globalThis.fetch;
  const key = config.TMDB_KEY;
  let asked = 0;
  let answer;
  const silent = new Promise((r) => { answer = r; }); // (TMDB says nothing until both are here)
  globalThis.fetch = async () => { asked++; await silent; throw new Error("offline"); };
  config.TMDB_KEY = "k";
  try {
    assert.equal((await similar.similar("movie", "tt0000009", 5)).items[0].title, "Old");
    assert.equal((await similar.collection("movie", "tt0000009", 5)).collection.name, "C");
    answer();
    for (let i = 0; i < 100 && similar._internals.making.size; i++) await new Promise((r) => setTimeout(r, 30));
    assert.ok(asked > 0, "it was asked behind the answer");
    assert.equal(rows.get("movie|tt0000009").items[0].title, "Old");
    assert.equal(rows.get("coll|movie|tt0000009").collection.name, "C");
  } finally {
    answer();
    globalThis.fetch = real;
    config.TMDB_KEY = key;
  }
});
