// The watchdog's steps, driven by hand on a machine of the test's making:
// tidy up; restart at a moment nobody is watching; restart at once only when
// the machine itself is at risk.
const test = require("node:test");
const assert = require("node:assert");

const wd = require("../src/lib/watchdog");
const memlimits = require("../src/lib/memlimits");
const { deps, events, tick, _reset, setStore, setLag } = wd._internals;

const MB = 1048576;
const GB = 1024 * MB;
const real = { ...deps };
const machine = (o = {}) => {
  const m = { now: 1_800_000_000_000, rss: 500 * MB, heap: 200 * MB, free: 10 * GB, busy: null, supervised: "pm2", heapLimit: 4 * GB, restarts: [], ...o };
  _reset();
  setLag(0);
  setStore({ data: { lastRestartAt: 0, memory: [], restarts: [] }, flush() {}, save() {} });
  Object.assign(deps, {
    now: () => m.now,
    memory: () => ({ rss: m.rss, heapUsed: m.heap, heapTotal: m.heap, external: 0, arrayBuffers: 0 }),
    heapLimit: () => m.heapLimit,
    available: () => m.free,
    limits: () => ({ ...memlimits.limitsFor(16 * GB), container: false }),
    busyWhy: () => m.busy,
    supervised: () => m.supervised,
    shutdown: (x) => { m.restarts.push(x); },
  });
  // minutes of checks, one every 20 s
  m.run = (minutes) => { for (let i = 0; i < minutes * 3; i++) { m.now += 20000; tick(); } };
  m.restarted = () => events.filter((e) => e.kind === "restarting").length;
  return m;
};
test.after(() => { Object.assign(deps, real); setStore(null); _reset(); });

test("a server that uses 1.3 GB of a 16 GB machine is left alone", () => {
  const m = machine({ rss: 1300 * MB });
  m.run(24 * 60);
  assert.equal(m.restarted(), 0);
  assert.equal(wd.status().waiting, null);
});

test("over the line for a quiet restart: never while somebody watches, then once nobody has for ten minutes", () => {
  const m = machine({ rss: 3 * GB, busy: "someone is watching" });
  m.run(6 * 60);
  assert.equal(m.restarted(), 0);
  assert.match(wd.status().waiting, /3072 MB/);
  m.busy = null;
  m.run(8);
  assert.equal(m.restarted(), 0, "not in a pause between two episodes");
  m.run(4);
  assert.equal(m.restarted(), 1);
  // the restart did not help (it is still large): not again before half a day
  m.run(11 * 60);
  assert.equal(m.restarted(), 1);
});

test("a peak is not a reason: memory that comes back down within half an hour restarts nothing", () => {
  const m = machine({ rss: 3 * GB });
  m.run(25);
  m.rss = 800 * MB;
  m.run(5);
  m.rss = 3 * GB;
  m.run(25);
  assert.equal(m.restarted(), 0);
});

test("the machine at risk: restarted although somebody is watching", () => {
  for (const at of [{ rss: 7 * GB }, { rss: 2 * GB, free: 200 * MB }, { heap: 3.8 * GB, rss: 5 * GB }]) {
    const m = machine({ busy: "2 people are watching", ...at });
    m.run(2);
    assert.equal(m.restarted(), 1, JSON.stringify(at));
  }
  // something else filled the machine: restarting Aurora would not help
  const m = machine({ rss: 600 * MB, free: 100 * MB, busy: "someone is watching" });
  m.run(60);
  assert.equal(m.restarted(), 0);
});

test("a loop stuck for three checks is restarted, one slow check is not", () => {
  const m = machine();
  setLag(9000); m.run(1 / 3);
  m.run(5);
  assert.equal(m.restarted(), 0);
  for (let i = 0; i < 3; i++) { setLag(9000); m.run(1 / 3); }
  assert.equal(m.restarted(), 1);
});

test("nothing supervises the server: a line in the log, never an exit", () => {
  const m = machine({ rss: 7 * GB, supervised: null });
  m.run(2);
  assert.equal(m.restarted(), 0);
  assert.ok(events.some((e) => e.kind === "hard heal skipped" && /not supervised/.test(e.detail)));
});

test("tidying up calls every hook, and is not repeated every five minutes when it frees nothing", () => {
  let calls = 0;
  wd.onSoftHeal(() => { calls++; return "test cache dropped"; });
  const m = machine({ rss: 1500 * MB });
  m.run(6 * 60);
  assert.ok(events.some((e) => e.kind === "soft heal" && /test cache dropped/.test(e.detail)));
  assert.ok(calls >= 2 && calls <= 12, `${calls} in six hours`);
});

test("what memory was outlives the restart", () => {
  const m = machine();
  m.run(24 * 60);
  const week = wd.status().week;
  assert.ok(week.length >= 23 && week.length <= 25, "an hourly figure");
  assert.equal(week[week.length - 1][1], 500);
});

test("pm2's start file can be read, and its limit lies above the watchdog's last line", () => {
  const [app] = require("../ecosystem.config.js").apps;
  assert.match(app.max_memory_restart, /^\d+M$/, "with its unit: a bare number is bytes");
  assert.ok(parseInt(app.max_memory_restart, 10) * MB > memlimits.limits().hardRss);
  assert.ok(app.kill_timeout > 9000, "longer than the server gives itself (src/lib/shutdown.js HARD_MS)");
});

test("the lines follow the machine and keep their order", () => {
  let before = null;
  for (const gb of [1, 2, 4, 8, 16, 64]) {
    const l = memlimits.limitsFor(gb * GB);
    assert.ok(l.softRss < l.restRss && l.restRss < l.hardRss && l.hardRss < l.total, `${gb} GB`);
    if (before) assert.ok(l.restRss >= before.restRss && l.hardRss >= before.hardRss);
    before = l;
  }
  // a container's limit is the machine
  const read = (p) => ({ "/proc/self/cgroup": "0::/a/b\n", "/sys/fs/cgroup/a/b/memory.max": "max\n", "/sys/fs/cgroup/a/memory.max": "2147483648\n" })[p] ?? (() => { throw new Error("ENOENT"); })();
  if (process.platform === "linux") assert.equal(memlimits.cgroupLimit(read), 2 * GB);
});
