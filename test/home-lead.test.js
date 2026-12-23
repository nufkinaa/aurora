// Which title Home's large picture suggests, and the ones it goes on to while nobody touches it.
const test = require("node:test");
const assert = require("node:assert/strict");

const film = (id, more = {}) => ({ id, title: id, type: "movie", source: "downloaded", ...more });
const home = (watching, picks = []) => ({
  hero: picks.map((x) => (typeof x === "string" ? film(x) : x)),
  rows: [{ id: "continue", title: "Continue Watching", items: watching.map((x) => (typeof x === "string" ? film(x) : x)) }, { id: "new", title: "New", items: [film("n")] }],
});
const ids = (list) => list.map((x) => x.id);
const lead = () => import("../public/js/homeLead.js");

test("only suggestions: never what is being watched under any of its names, never what was begun or put away", async () => {
  const { picksOf } = await lead();
  assert.deepEqual(ids(picksOf(home(["a"], ["a", "p", "q"]))), ["p", "q"]);
  const episode = { id: "e4", showId: "show1", imdbId: "tt9", seriesKey: "s:show1", type: "episode" };
  assert.deepEqual(ids(picksOf(home([episode], [{ id: "show1", type: "show" }, { id: "away", imdbId: "tt9", type: "show" }, "p"]))), ["p"]);
  assert.deepEqual(ids(picksOf(home([], ["p", "q"]), (x) => x.id === "p")), ["q"]);
  assert.deepEqual(picksOf(home(["a", "b"])), []); // (nothing to suggest: what is being watched does not take its place)
  assert.equal(picksOf(home([], ["1", "2", "3", "4", "5", "6"])).length, 5);
});

test("a visit opens on the one after the last once that one's picture is here, else on the last; not offered any more: from the start", async () => {
  const { opensOn, picksOf } = await lead();
  const picks = picksOf(home([], ["p", "q", "r"]));
  assert.equal(opensOn(picks).id, "p");
  assert.equal(opensOn(picks, ["p", "q"]).id, "q");
  assert.equal(opensOn(picks, ["q"]).id, "q");
  assert.equal(opensOn(picks, ["q", "gone"]).id, "q");
  assert.equal(opensOn(picks, ["yesterday", "too"]).id, "p");
  assert.equal(opensOn([], ["p", "q"]), null);
  assert.equal(opensOn([], null), null);
  assert.equal(opensOn(picks, null).id, "p");
});

test("on through them and back, by itself or under a finger", async () => {
  const { nextOf, picksOf } = await lead();
  const picks = picksOf(home([], ["p", "q", "r"]));
  assert.deepEqual([nextOf(picks, picks[0]).id, nextOf(picks, picks[2]).id, nextOf(picks, picks[0], -1).id], ["q", "p", "r"]);
  assert.equal(nextOf(picks.slice(0, 1), picks[0]), null);
  assert.equal(nextOf(picks, null), null);
  assert.equal(nextOf(picks, film("yesterday")).id, "p");
});

test("a new answer leaves the one on show alone, in its own words, until it is begun", async () => {
  const { staysOn } = await lead();
  const on = film("p", { why: "old words" });
  assert.equal(staysOn(home([], [film("q"), film("p", { why: "new words" })]), on).why, "new words");
  assert.equal(staysOn(home([], ["q", "r"]), on), on); // (tomorrow's five are others; nobody's picture is taken away for it)
  assert.equal(staysOn(home(["p"], ["q"]), on), null);
  assert.equal(staysOn(home([], ["p"]), on, (x) => x.id === "p"), null);
  assert.equal(staysOn(home([], ["p"]), null), null);
});
