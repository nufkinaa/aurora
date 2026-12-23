// Long work in slices (lib/slices.js): all of it is done, one slice a turn, and one job
// that breaks takes nobody else's with it.
const { test } = require("node:test");
const assert = require("node:assert");
const slices = require("../src/lib/slices");

const busy = (ms) => { const until = performance.now() + ms; while (performance.now() < until); };
const work = function* (n, ms = 1) { for (let i = 0; i < n; i++) { busy(ms); yield; } return n; };

test("two jobs together finish, and the event loop turns at least once per slice", async () => {
  let turns = 0;
  const t = setInterval(() => turns++, 1);
  const got = await Promise.all([slices.slowly(work(40)), slices.slowly(work(40))]);
  clearInterval(t);
  assert.deepEqual(got, [40, 40]);
  assert.ok(turns >= 4, `the loop turned ${turns} times in 80 ms of work`);
});

test("a job that throws is rejected; one it started, and the others, still end", async () => {
  let inner;
  const bad = (function* () { inner = slices.slowly(work(5)); yield; throw new Error("no"); })();
  const other = slices.slowly(work(30));
  await assert.rejects(slices.slowly(bad), /no/);
  assert.deepEqual(await Promise.all([inner, other]), [5, 30]);
});

test("finish() takes over what a slow run has begun", async () => {
  const gen = work(200);
  const slow = slices.slowly(gen);
  await slices.breathe();
  slices.finish(gen);
  assert.equal(await slow, undefined); // (who finished it has the value)
});
