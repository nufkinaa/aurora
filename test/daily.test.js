// The daily round's clock, and what the metadata refresh considers due.
// Pure checks only: nothing here saves a store (the tests share data/ with
// a running server).
const test = require("node:test");
const assert = require("node:assert");
const daily = require("../src/lib/daily");
const { _internals: d } = daily;
const { _internals: online } = require("../src/media/online");

const H = 3600 * 1000;

test("a task is due when it has never run, or last finished about a day ago", () => {
  const name = `test-${process.pid}`;
  const now = Date.now();
  try {
    assert.equal(d.due(name, now), true, "never run");
    d.store.data[name] = { at: now - 2 * H };
    assert.equal(d.due(name, now), false, "ran two hours ago");
    d.store.data[name] = { at: now - 24 * H };
    assert.equal(d.due(name, now), true, "ran yesterday");
    d.store.data[name] = { at: now - 25 * H, failedAt: now - 10 * 60 * 1000 };
    assert.equal(d.due(name, now), false, "failed ten minutes ago: wait for the hourly retry");
    d.store.data[name] = { at: now - 25 * H, failedAt: now - 2 * H };
    assert.equal(d.due(name, now), true, "failed two hours ago: try again");
    // the clock stood a month ahead for an evening and was put right
    d.store.data[name] = { at: now + 30 * 24 * H };
    assert.equal(d.due(name, now), true, "not a month without backups and fresh rows");
    d.store.data[name] = { at: now - 25 * H, failedAt: now + 30 * 24 * H };
    assert.equal(d.due(name, now), true);
    d.store.data[name] = { at: now + 60e3 };
    assert.equal(d.due(name, now), false, "a clock put back by a minute runs nothing twice");
    for (const after of [2000, 25 * 60 * 1000]) {
      d.store.data[name] = { at: now - 25 * H, failedAt: now - H + after };
      assert.equal(d.due(name, now), true, `it failed ${after / 1000} s into the last hourly check (the tasks before it took that long): this check tries again`);
    }
  } finally {
    delete d.store.data[name];
  }
});

test("the admin's \"run it now\" while the hourly round is busy: every task is run, once, after it", async (t) => {
  t.mock.method(d.store, "save", () => {});
  const ran = [];
  const names = ["round-a", "round-b"].map((n) => `${n}-${process.pid}`);
  let free;
  const busy = new Promise((r) => { free = r; });
  daily.register(names[0], async () => { ran.push("a"); await busy; });
  daily.register(names[1], async () => { ran.push("b"); });
  d.store.data[names[1]] = { at: Date.now() - H }; // (not due)
  try {
    const hourly = daily.tick();
    const forced = [daily.tick(true), daily.tick(true)];
    assert.equal(await Promise.race([...forced, new Promise((r) => setTimeout(r, 20, "still waiting"))]), "still waiting");
    await daily.tick(); // the next hourly check: one round at a time
    assert.deepEqual(ran, ["a"]);
    free();
    await Promise.all([hourly, ...forced]);
    assert.deepEqual(ran, ["a", "a", "b"]);
  } finally {
    for (const n of names) delete d.store.data[n];
  }
});

test("metadata: airing shows are re-checked daily, everything else monthly, failures left to enrich", () => {
  const now = Date.now();
  const show = { type: "show" };
  const movie = { type: "movie" };
  assert.equal(online.refreshDue(show, { status: "Running", fetchedAt: now - 21 * H }, now), true);
  assert.equal(online.refreshDue(show, { status: "Running", fetchedAt: now - 2 * H }, now), false);
  assert.equal(online.refreshDue(show, { status: "Ended", fetchedAt: now - 21 * H }, now), false);
  assert.equal(online.refreshDue(show, { status: "Ended", fetchedAt: now - 31 * 24 * H }, now), true);
  assert.equal(online.refreshDue(show, { fetchedAt: now - 21 * H }, now), true, "no status yet (older entry): look once to learn it");
  assert.equal(online.refreshDue(movie, { fetchedAt: now - 21 * H }, now), false);
  assert.equal(online.refreshDue(show, { status: "Running", fetchedAt: now - 48 * H, checkedAt: now - H }, now), false, "a check with no change still counts");
  assert.equal(online.refreshDue(show, { failed: true, fetchedAt: 0 }, now), false);
});

test("the round: the household's backup first, the task that takes hours last", () => {
  // server.js runs them in the order it names them. An evening is shorter than the last one:
  // what stood behind it was never done on a computer that is switched off for the night.
  const server = require("fs").readFileSync(require("path").join(__dirname, "..", "server.js"), "utf8");
  const names = [...server.matchAll(/daily\.register\("([^"]+)"/g)].map((m) => m[1]);
  assert.ok(names.length >= 8, names.join());
  assert.equal(names[0], "backup");
  assert.equal(names.at(-1), "skip-timestamps");
});
