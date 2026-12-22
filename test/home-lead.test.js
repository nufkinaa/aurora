// Which title the website's Home opens on, and the titles it goes on to while nobody touches it.
const test = require("node:test");
const assert = require("node:assert/strict");

const film = (id, more = {}) => ({ id, title: id, type: "movie", source: "downloaded", ...more });
const home = (watching, picks = []) => ({
  hero: picks.map((x) => film(x)),
  rows: [{ id: "continue", title: "Continue Watching", items: watching.map((x) => film(x)) }, { id: "new", title: "New", items: [film("n")] }],
});
const ids = (r) => r.items.map((x) => x.id);

test("it opens on the newest thing you are watching; the row below is the rest; what is kept is the server's own answer", async () => {
  const { openOn, whole } = await import("../public/js/homeLead.js");
  const answer = home(["a", "b"], ["p"]);
  const shown = openOn(answer);
  assert.equal(shown.lead.id, "a");
  assert.equal(shown.pick, null);
  assert.deepEqual([shown.rows[0].title, ids(shown.rows[0])], ["Also watching", ["b"]]);
  assert.deepEqual(whole(shown), answer);
  assert.equal(openOn(home([], ["p", "q"])).pick.id, "p");
  assert.equal(openOn(home([])).pick, null);
});

test("nobody touches it: the picks one after another and back, and nothing you are watching is lost meanwhile", async () => {
  const { openOn, whole, nextOf } = await import("../public/js/homeLead.js");
  const { itemKey } = await import("../public/js/homeMerge.js");
  const answer = home(["a", "b"], ["p", "b", "q"]); // (b: watched already, so it is not offered)
  let shown = openOn(answer);
  const seen = [];
  for (let i = 0; i < 4; i++) {
    const to = nextOf(shown);
    shown = openOn(whole(shown), { turned: to && itemKey(to), full: true });
    seen.push((shown.lead || shown.pick).id);
    assert.deepEqual([shown.rows[0].title, ids(shown.rows[0])], ["Continue Watching", ["a", "b"]]);
    assert.deepEqual(whole(shown), answer);
  }
  assert.deepEqual(seen, ["p", "q", "a", "p"]);
  // begun meanwhile, or no longer offered: the page's own title again
  assert.equal(openOn(home(["p", "a"], ["q"]), { turned: shown.turned, full: true }).lead.id, "p");
  // a new answer drew its picks anew, without the one on show: it stays, under the finger of who reads it
  const p = openOn(whole(shown), { turned: "p", on: film("p"), full: true });
  const anew = openOn(home(["a"], ["q", "r"]), { turned: p.turned, on: p.pick, full: true });
  assert.deepEqual([anew.lead, anew.pick.id, anew.turned], [null, "p", "p"]);
  assert.equal(nextOf(anew), null); // (and from there it goes on as ever)
  assert.equal(openOn(home(["p"], ["q"]), { turned: "p", on: p.pick, full: true }).lead.id, "p"); // (begun meanwhile)
  // the page opened on the first pick: the others follow; a single one stays
  assert.equal(nextOf(openOn(home([], ["p", "q"]))).id, "q");
  assert.equal(nextOf(openOn(home([], ["p"]))), undefined);
  assert.equal(nextOf(openOn(home(["a"]))), undefined);
});
