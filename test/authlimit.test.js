// lib/authlimit.js: what the counters of wrong tries keep, and what keeping them costs.
// (Who is refused when: auth-door.test.js, admin-guess.test.js.)
const test = require("node:test");
const assert = require("node:assert/strict");

const limit = require("../src/lib/authlimit");
const MIN = 60 * 1000;

test.beforeEach(() => limit.fails.clear());

test("asking whether a name has to wait keeps nothing, and a try that was right leaves nothing", async () => {
  for (let i = 0; i < 50; i++) assert.equal(limit.anyTooMany([`ip:203.0.113.${i}`, `u:nobody-${i}`]), false);
  assert.equal(limit.fails.size, 0);
  await limit.guess(["ip:203.0.113.7", "u:p-dan"], async () => true, (ok) => !ok);
  assert.equal(limit.fails.size, 0);
});

test("what has run out is forgotten, each kind after its own time", (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const DAY = 24 * 60 * MIN;
  limit.tooMany("childpass:p:p-kid", 30, DAY);
  limit.recordFail("childpass:p:p-kid");
  limit.tooMany("rs:id:dan", 5, 60 * MIN);
  limit.recordFail("rs:id:dan");
  for (let i = 0; i < 100; i++) limit.recordFail(`ip:203.0.113.${i}`);
  t.mock.timers.tick(20 * MIN);
  limit.recordFail("ip:198.51.100.1");
  assert.deepEqual([...limit.fails.keys()].sort(), ["childpass:p:p-kid", "ip:198.51.100.1", "rs:id:dan"]);
  t.mock.timers.tick(61 * MIN);
  limit.recordFail("ip:198.51.100.2");
  assert.deepEqual([...limit.fails.keys()].sort(), ["childpass:p:p-kid", "ip:198.51.100.2"]);
  t.mock.timers.tick(DAY);
  limit.recordFail("ip:198.51.100.3");
  assert.deepEqual([...limit.fails.keys()], ["ip:198.51.100.3"]);
});

test("a flood of made-up names has an end, costs no more per try as it goes, and lets nobody off", () => {
  for (let i = 0; i < limit.FAIL_MAX; i++) limit.recordFail("u:p-dan");
  const N = limit.KEEP;
  const spell = (from, n) => { const t0 = process.cpuUsage().user; for (let i = from; i < from + n; i++) limit.recordFail(`u:made-up-${i}`); return process.cpuUsage(undefined).user - t0; };
  spell(0, N - 1);
  assert.equal(limit.tooMany("u:p-dan"), true, "his ten wrong tries still count");
  const took = spell(N, 2000); // (each used to walk every one of them: minutes)
  assert.ok(took < 2e6, `2,000 tries took ${took / 1000} ms`);
  assert.equal(limit.fails.size, N);
});
