// What a search's answer becomes on the page (public/js/finds.js): who or what
// was meant stands first, and a later answer never moves what is shown.
const test = require("node:test");
const assert = require("node:assert/strict");

const it = (key, tier, over = {}) => ({ key, title: key, type: "movie", year: 2020, imdbId: `tt-${key}`, match: { tier, kind: "title" }, ...over });
const keys = (l) => l.map((x) => x.key);
const load = () => import("../public/js/finds.js");

test("the title that was typed stands large, the rest under it", async () => {
  const { viewOf, isSure } = await load();
  const r = { results: [it("dune", 1000), it("dune2", 900), it("drifter", 900)] };
  const v = viewOf(r);
  assert.equal(v.lead.key, "dune");
  assert.deepEqual(keys(v.list), ["dune2", "drifter"]);
  assert.equal(isSure(r), true);
  assert.equal(isSure({ results: [it("x", 650)] }), false);
  assert.deepEqual(keys(viewOf({ results: [it("dune", 1000), it("nameless", 900, { year: null }), it("drawn", 900, { year: null, cover: "/x.jpg" })] }).list), ["drawn"], "a name with neither a picture nor a year is left out");
  assert.equal(viewOf({ results: [it("x", 200, { match: { tier: 200, kind: "synopsis" } })] }).lead, null, "a word in a story is not the title that was meant");
});

test("while the catalogue is asked, only what is called that stands under the title; the rest comes after it", async () => {
  const { viewOf, added } = await load();
  const weak = [it("destroyer", 700), it("coda", 360)];
  const first = viewOf({ pending: true, results: [it("troy", 1000), it("troy2", 900), ...weak] });
  assert.deepEqual([first.lead.key, keys(first.list)], ["troy", ["troy2"]]);
  assert.deepEqual(keys(added(first, viewOf({ results: [it("troy", 1000), it("fall", 900), it("troy2", 900), ...weak] })).list), ["fall", "destroyer", "coda"]);
  assert.deepEqual(keys(viewOf({ pending: true, results: weak }).list), ["coda"], "nothing is called that: what there is");
});

test("a question about shows is one that names them: not \"show me\", not a title it is to be like", async () => {
  const { wantsShows } = await load();
  for (const [q, shows] of [
    ["A crime show like Breaking Bad", true],
    ["a short TV series about chefs", true],
    ["סדרת מתח ישראלית טובה", true],
    ["show me a funny movie tonight", false],
    ["a film like the show Dark", false],
    ["something like The Truman Show", false],
    ["משהו כמו הסדרה פאודה", false],
    ["I'd like a show about chess", true],
    ["סדרה על רופאים שמטפלים בסרטן", true],
    ["which shows are good right now", true],
    ["something funny to watch on TV tonight", false],
    ["something to show the kids tonight", false],
    ["a thriller about a series of murders", false],
    ["a film, not a series", false],
    ["משהו אפל על רוצח סדרתי", false],
    ["כמו הסדרה פאודה אבל מצחיק", false],
  ]) assert.equal(wantsShows(q), shows, q);
});

test("a person stands first with their titles; what only carries the name comes after", async () => {
  const { viewOf } = await load();
  const v = viewOf({ person: { name: "Tom Hanks", first: true, count: 2 }, results: [it("gump", 420), it("castaway", 420), it("docu", 820)] });
  assert.deepEqual([v.person.name, keys(v.theirs), v.lead, keys(v.list)], ["Tom Hanks", ["gump", "castaway"], null, ["docu"]]);
});

test("the later answer only adds: nothing shown moves or goes, nothing comes twice", async () => {
  const { viewOf, added } = await load();
  const shown = viewOf({ results: [it("dune", 1000), it("dune2", 900)] });
  let a = added(shown, viewOf({ results: [it("dune", 1000), it("new", 950), it("dune2", 900)] }));
  assert.deepEqual([a.lead, keys(a.list)], [null, ["new"]]);
  // a guess stands large and the catalogue has the title itself: that one place changes
  const guess = viewOf({ results: [it("guess", 600), it("b", 600)] });
  a = added(guess, viewOf({ results: [it("real", 1000), it("guess", 600), it("b", 600), it("c", 580)] }));
  assert.equal(a.lead.key, "real");
  assert.deepEqual(keys(a.list), ["guess", "c"]);
  // a person the first answer did not know: their titles come below, too
  a = added(viewOf({ results: [it("docu", 900)] }), viewOf({ person: { name: "A B", first: true, count: 1 }, results: [it("film", 400), it("docu", 900)] }));
  assert.deepEqual([a.lead, a.row.person.name, keys(a.row.items), keys(a.list)], [null, "A B", ["film"], []]);
});

test("Play: what is here plays, what is not opens its page with Play pressed; an episode is that episode", async () => {
  const { playHref, pageHref } = await load();
  assert.equal(playHref({ type: "movie", inLibrary: "m1" }), "#/play/m1");
  assert.equal(playHref({ type: "movie", imdbId: "tt1" }), "#/discover/movie/tt1?save=1");
  assert.equal(playHref({ type: "show", imdbId: "tt2", inLibrary: "s1" }), null);
  assert.equal(playHref({ type: "show", imdbId: "tt2" }, { season: 2, episode: 5, play: null }), "#/discover/series/tt2?s=2&e=5&save=1");
  assert.equal(playHref({ type: "show", imdbId: "tt2", inLibrary: "s1" }, { season: 2, episode: 5, play: { id: "e9" } }), "#/play/e9");
  assert.equal(pageHref({ type: "show", imdbId: "tt2", inLibrary: "s1" }, { season: 2, episode: null }), "#/discover/series/tt2?s=2&e=1");
});

test("what nobody knows comes after what people know, and only a little of it; an episode stands alone", async () => {
  const { viewOf } = await load();
  const odd = Array.from({ length: 12 }, (_, i) => it(`odd${i}`, 900));
  const v = viewOf({ results: [it("dune", 1000), ...odd, it("dune2", 900, { rating: 8.4 })] });
  assert.deepEqual([keys(v.list).slice(0, 2), v.list.length], [["dune2", "odd0"], 8]);
  // …but not in front of what is called that: an episode with the word in its name
  assert.deepEqual(keys(viewOf({ results: [it("silo", 1000), it("silo2019", 900), it("chicago", 420, { rating: 8 })] }).list), ["silo2019", "chicago"]);
  const e = viewOf({ episode: { season: 2, episode: 5 }, results: [it("bb", 1000, { type: "show" }), it("wolf", 900)] });
  assert.deepEqual([e.lead.key, e.episode.season, e.list.length], ["bb", 2, 0]);
});

test("a sentence is a question, a name or an episode is not", async () => {
  const { isSentence, viewOf } = await load();
  assert.equal(isSentence("something funny for the family", { results: [it("x", 500)] }), true);
  assert.equal(isSentence("the lord of the rings", { results: [it("x", 1000)] }), false);
  assert.equal(isSentence("heat", { results: [] }), false);
  assert.deepEqual(keys(viewOf({ results: [it("funny", 480), it("family", 800)] }, { sentence: true }).list), []);
});
