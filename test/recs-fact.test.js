// The plain fact Home's large picture says about a title when nothing can be said of the person's
// taste (src/media/recs/fact.js): each is true, helps to decide, and fits one line of a small phone.
const test = require("node:test");
const assert = require("node:assert/strict");
const { worldOf, factsOf, pickOf, prizeOf, letters, FITS } = require("../src/media/recs/fact");
const titleindex = require("../src/media/recs/titleindex");

const NOW = Date.parse("2026-12-24T12:00:00Z");
const DAY = 86400000;
let n = 1;
const film = (title, more = {}) => ({
  id: `tt${String(n++).padStart(7, "0")}`, k: "movie", title, year: 2010, rel: "2010-05-01", st: "Released", g: ["Drama"], gid: [18], kw: [], dir: [], cre: [], cast: [],
  col: null, lang: "en", cc: ["US"], rt: 110, va: 6.5, vc: 5000, ...more, ...(more.kw ? { kw: more.kw.map((k, i) => [i, k]) } : {}),
});
const show = (title, more = {}) => film(title, { k: "tv", st: "Ended", eps: 80, rt: null, vc: 2000, ...more });
const told = (...slugs) => ({ told: slugs, themes: Object.fromEntries(slugs.map((s) => [s, 2])) });
const linesOf = (rec, others = [], opts = {}) => { const { good, weak } = factsOf(rec, { world: worldOf([rec, ...others].map((r) => ({ id: r.id, rec: r }))), now: NOW, ...opts }); return [...good, ...weak]; };
const says = (rec, line, others, opts) => assert.ok(linesOf(rec, others, opts).includes(line), `${rec.title}: ${line} (${linesOf(rec, others, opts).join(" | ") || "nothing"})`);
const never = (rec, what, others, opts) => assert.ok(!linesOf(rec, others, opts).some((l) => what.test(l)), `${rec.title}: ${linesOf(rec, others, opts).join(" | ")}`);

const ANN = [1, "Ann"];
const BOB = [2, "Bob"];

test("by the maker of a good one that is better known, of the same kind of story: not of a bad one, nor of its own series", () => {
  const thriller = { g: ["Thriller", "Crime"], dir: [ANN] };
  const it = film("Quiet Street", thriller);
  const heat = film("Night Heat", { ...thriller, va: 8, vc: 9000 });
  says(it, "By the director of Night Heat", [heat]);
  never(it, /^By/, [film("Flop", { ...thriller, va: 5.1, vc: 9000 })]);
  never(it, /^By/, [film("Party Time", { g: ["Comedy", "Drama"], gid: [35], dir: [ANN], va: 8, vc: 9000 })]); // (The Hangover, by the director of Joker)
  never(it, /^By/, [film("Night Heat", { ...thriller, dir: [ANN, BOB], va: 8 })]); // (one of the two is not "the director")
  never(film("Quiet Street 2", { ...thriller, col: [7, "Q"] }), /^By/, [film("Heat", { ...thriller, va: 8, col: [7, "Q"] })]);
  const by = { g: ["Crime"], cre: [ANN], va: 8.4 };
  never(show("Dexter: Resurrection", by), /^By/, [show("Dexter: New Blood", by)]);
  never(show("Star Trek: Picard", by), /^By/, [show("Star Trek", by)]);
  never(film("Quiet Street", { ...thriller, dir: [ANN] }), /^By/, [show("The Wire Room", by)]);
  says(show("Dark House", { ...by, cre: [ANN, BOB] }), "By the creators of The Wire Room", [show("The Wire Room", { ...by, cre: [BOB, ANN] })]);
});

test("one they have seen goes before the best known; one they did not like is never named; to a child, a family's film it may see", () => {
  const g = { g: ["Family", "Comedy"], dir: [ANN], va: 7.6 };
  const [it, big, seen] = [film("Snow Day", g), film("Big One", { ...g, vc: 20000 }), film("Small One", { ...g, va: 6, vc: 3500 })];
  says(it, "By the director of Big One", [big, seen]);
  says(it, "By the director of Small One", [big, seen], { loved: [seen.id] });
  never(it, /Big One/, [big, seen], { not: new Set([big.id]) });
  says(it, "By the director of Big One", [big], { child: true });
  never(it, /^By/, [big], { child: true, may: () => false });
  const grown = { g: ["Thriller"], dir: [ANN], va: 8 };
  never(film("Quiet", grown), /^By/, [film("Loud", grown)], { child: true });
});

test("a prize, in the words of the page's source, and it outlives the record it was noted on", () => {
  assert.equal(prizeOf("Won 4 Oscars. 160 wins & 220 nominations total"), "Won 4 Oscars");
  assert.equal(prizeOf("Won 1 Oscar. 10 wins"), "Won an Oscar");
  assert.equal(prizeOf("Won 10 Primetime Emmys. 87 wins & 200 nominations total"), "Won 10 Emmys");
  assert.equal(prizeOf("Nominated for 1 BAFTA Award. 3 wins"), "Nominated for a BAFTA");
  for (const nothing of ["3 wins & 5 nominations total", "", null, "N/A"]) assert.equal(prizeOf(nothing), null);
  says(film("A", { aw: "Won an Oscar" }), "Won an Oscar");

  titleindex._internals.useMemory();
  const rec = film("Prized", { id: "tt7000001" });
  titleindex.put(rec);
  const stamp = titleindex.stamp();
  titleindex.noteAwards(rec.id, "Won 2 Oscars. 9 wins");
  titleindex.noteAwards(rec.id, undefined);
  titleindex.noteAwards("tt7999999", "Won 2 Oscars"); // (one it does not know)
  assert.equal(titleindex.get(rec.id).aw, "Won 2 Oscars");
  assert.equal(titleindex.stamp(), stamp, "nothing is built anew for it");
  titleindex.put(film("Prized", { id: "tt7000001" }));
  assert.equal(titleindex.get(rec.id).aw, "Won 2 Oscars");
});

test("new here: a film or a series that came lately; a series that was here has new episodes", () => {
  const own = (...days) => ({ addedAt: NOW - Math.min(...days) * DAY, seasons: [{ episodes: days.map((d) => ({ addedAt: NOW - d * DAY })) }] });
  says(film("A"), "New on Aurora", [], { own: { addedAt: NOW - 2 * DAY } });
  never(film("A"), /Aurora/, [], { own: { addedAt: NOW - 40 * DAY } });
  says(show("B"), "New on Aurora", [], { own: own(3, 5) });
  says(show("B"), "New episodes on Aurora", [], { own: own(3, 400) });
  never(show("B"), /Aurora/, [], { own: own(300, 400) });
  says(film("A"), "New to watch at home", [], { homeAt: NOW - 5 * DAY });
  never(film("A"), /^New/, [], { homeAt: NOW + 5 * DAY });
  says(show("B", { rel: "2026-12-10" }), "New this month");
});

test("a whole short series, and how long a finished one is; not of an anthology, nor of a part of something larger", () => {
  says(show("A", { eps: 6, kw: ["miniseries"] }), "The whole story in 6 episodes");
  says(show("B", { eps: 24 }), "Complete in 24 episodes");
  for (const st of ["Returning Series", "Canceled"]) never(show("C", { eps: 24, st }), /episodes/);
  never(show("D", { eps: 24, kw: ["anthology"] }), /episodes/); // (Fargo: each season its own story)
  never(show("E", { eps: 9, kw: ["miniseries", "marvel cinematic universe (mcu)"] }), /whole/); // (WandaVision)
});

test("who is in it: the first name, when nearly everybody knows it, and the second only beside it", () => {
  const [TOM, UMA, NEW] = [[11, "Tom Hanks"], [12, "Uma Thurman"], [13, "Somebody New"]];
  const others = Array.from({ length: 4 }, (_, i) => film(`Known ${i}`, { cast: [TOM, UMA] }));
  says(film("A", { cast: [TOM, UMA] }), "With Tom Hanks and Uma Thurman", others);
  says(film("B", { cast: [TOM, NEW] }), "With Tom Hanks", others);
  never(film("C", { cast: [NEW, UMA] }), /^With/, others); // (alone she would pass for its lead)
  never(film("D", { g: ["Animation"], cast: [TOM, UMA] }), /^With/, others); // (nobody sees who lends a voice)
  never(show("E", { cast: [TOM], kw: ["anthology"] }), /^With/, others);
});

test("true stories and what it is based on: only where the title is plainly that", () => {
  const kw = ["based on true story"];
  says(film("A", { g: ["Drama", "History"], kw }), "Based on a true story");
  for (const g of [["Horror", "History"], ["Comedy"], ["Documentary", "History"]]) never(film("B", { g, kw }), /true story/);
  says(film("C", { kw: ["based on novel or book"] }), "Based on a book");
  says(film("D", { kw: ["based on comic"] }), "Based on a comic");
  never(film("Batman", { kw: ["based on comic"] }), /comic/, [], { v: told("superhero") });
});

test("what it is and where it is from: said by its keywords, one country and its language, and not by its own name", () => {
  const spy = { g: ["Thriller"], gid: [53] };
  says(show("Rain", { ...spy, lang: "ko", cc: ["KR"] }), "A Korean spy show", [], { v: told("espionage") });
  says(film("Rain", { ...spy, cc: ["US", "GB"] }), "A spy movie", [], { v: told("espionage") });
  says(film("Rain", { g: ["Comedy"], gid: [35], cc: ["GB"] }), "A British comedy");
  never(film("Parasite", { g: ["Comedy", "Thriller", "Drama"], gid: [35], lang: "ko", cc: ["KR"] }), /comedy/);
  never(film("Two Lands", { cc: ["DK", "SE"], lang: "da" }), /Danish|Swedish/);
  says(show("Kenji", { g: ["Animation"], gid: [16], lang: "ja", cc: ["JP"] }), "An anime show");
  const zombies = { g: ["Horror"], gid: [27], cc: ["US"] };
  says(film("The Long Night", zombies), "A zombie movie", [], { v: told("zombies") });
  never(film("Zombieland", zombies), /zombie/, [], { v: told("zombies") });
  // (that somebody travels in time is what Interstellar keeps for its end)
  never(film("Far Out", { g: ["Sci-Fi"], gid: [878] }), /time travel/, [], { v: told("time-travel", "space") });
  says(film("Snow", { g: ["Animation", "Family"], gid: [16], kw: ["christmas"] }), "A Christmas movie", [], { v: told("holiday") });
  says(film("The Tramp", { year: 1925, kw: ["silent film"] }), "A silent movie");
});

test("one title is a movie or a show, never a film or a series; and nobody takes a comedy for a comedian's show", () => {
  const KINDS = [["Action", 28], ["Animation", 16], ["Comedy", 35], ["Crime", 80], ["Documentary", 99], ["Fantasy", 14], ["Horror", 27], ["Mystery", 9648], ["Romance", 10749], ["Sci-Fi", 878], ["Thriller", 53], ["War", 10752], ["Western", 37], ["Drama", 18]];
  const THEMES = ["", "heist", "space", "time-travel", "espionage", "courtroom", "whodunit", "detective", "vampires-werewolves", "zombies", "survival", "holiday"];
  const kw = ["heist", "space opera", "vampire", "christmas"];
  const said = new Set();
  for (const make of [film, show]) {
    for (const [g, id] of KINDS) {
      const many = Array.from({ length: 300 }, (_, i) => make(`T${i}`, { g: [g], gid: [id], va: 6 + (i % 20) / 20, vc: 4000 }));
      const best = make("Great", { g: [g], gid: [id], va: 9, vc: 30000 });
      for (const l of linesOf(best, many, { place: { n: 3, of: 4 } })) said.add(l);
      for (const from of [{}, { lang: "es", cc: ["AR"] }, { lang: "ja", cc: ["JP"] }]) for (const t of THEMES) for (const l of linesOf(make("Rain", { g: [g], gid: [id], kw, ...from }), [], { v: t ? told(t) : {} })) said.add(l);
    }
  }
  assert.ok(said.size > 80 && said.has("An Argentinian movie set in space") && said.has("A Japanese comedy") && said.has("A detective show") && said.has("The third of 4 movies"), [...said].join(" | "));
  assert.deepEqual([...said].filter((l) => /\b(films?|series|(comedy|horror) show)\b/i.test(l)), []);
});

test("its place in a series, unless its title says that; the best of all and of a kind, once enough are known", () => {
  says(film("Fire and Ash"), "The third of 3 movies", [], { place: { n: 3, of: 3 } });
  says(film("Begins"), "The first of 3 movies", [], { place: { n: 1, of: 3 } });
  for (const t of ["Toy Story 5", "Deathly Hallows: Part 2", "The Godfather Part II"]) never(film(t), /movies$/, [], { place: { n: 2, of: 5 } });
  never(film("Twice"), /movies$/, [], { place: { n: 2, of: 2 } });
  const many = Array.from({ length: 300 }, (_, i) => film(`T${i}`, { g: ["Thriller"], gid: [53], va: 6 + (i % 20) / 20, vc: 4000 }));
  const great = film("Great", { g: ["Thriller"], gid: [53], va: 9, vc: 30000 });
  says(great, "Among the 100 best rated movies", many);
  says(great, "A top rated thriller", many);
  never(film("Few saw it", { g: ["Thriller"], gid: [53], va: 9.6, vc: 900 }), /rated/, many);
  assert.deepEqual(linesOf(great, many.slice(0, 60)), ["A top rated thriller"], "sixty films do not tell which are the best hundred");
  never(great, /rated/, many.slice(0, 20));
});

test("no line is longer than a small phone is wide", () => {
  const long = { g: ["Thriller"], dir: [ANN] };
  never(film("A", long), /^By/, [film("The Assassination of Somebody by Somebody Else", { ...long, va: 8.5 })]);
  const [a, b] = [[21, "Leonardo DiCaprio"], [22, "Kate Winslet"]];
  const others = Array.from({ length: 4 }, () => film("K", { cast: [a, b] }));
  assert.deepEqual(linesOf(film("Big Ship", { cast: [a, b] }), others), ["With Leonardo DiCaprio"]);
  for (const l of ["By the director of The Dark Knight", "Among the 100 best rated shows"]) assert.ok(letters(l) <= FITS, l);
});

test("the day's five: another sort of line each, a better one twice before a weaker one, and no line three times", () => {
  assert.equal(pickOf([], ["With A", "Won an Oscar"], []), "With A");
  assert.equal(pickOf(["With B"], ["With A", "Won an Oscar"], []), "Won an Oscar");
  assert.equal(pickOf(["With B"], ["With A"], ["Based on a book"]), "With A");
  assert.equal(pickOf(["With B", "With C"], ["With A"], ["Based on a book"]), "Based on a book");
  assert.equal(pickOf(["Popular right now"], [], ["Popular right now", "Based on a book"]), "Based on a book");
  assert.equal(pickOf(["Popular right now"], [], ["Popular right now"]), "Popular right now");
  assert.equal(pickOf(["Popular right now", "Popular right now"], [], ["Popular right now"]), null);
  assert.equal(pickOf([null], [], []), null);
});
