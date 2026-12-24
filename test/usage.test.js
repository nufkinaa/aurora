// Usage stats: what the server keeps from a batch, what it throws away, and
// that the summary and its text form say the same thing.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const usage = require("../src/lib/usage");

const batch = (events, extra = {}) => ({ profile: "p1", sid: "abcd1234", device: "phone", look: "glass", events, ...extra });

test("a batch is cleaned: bad names, keys and values drop, times are re-stamped", () => {
  const now = Date.now();
  const v = usage.validate(
    batch([
      { n: "route", t: now, p: { r: "/movie/:id", ms: 812.4, junk: { a: 1 }, "Bad Key": 1 } },
      { n: "Nope!", t: now, p: {} },
      { n: "feat", t: 5, p: { f: "peek" } },
      "garbage",
    ]),
    now,
  );
  assert.ok(v);
  assert.strictEqual(v.events.length, 2);
  assert.deepStrictEqual(v.events[0].p, { r: "/movie/:id", ms: 812.4 });
  assert.strictEqual(v.events[1].t, now, "a 1970 timestamp is re-stamped to now");
  assert.strictEqual(usage.validate(batch([{ n: "route", t: now, p: {} }], { profile: "../x" })), null);
  assert.strictEqual(usage.validate({}), null);
});

test("the aggregate counts routes, features, plays and errors and renders as text", () => {
  usage._reset();
  const now = Date.now();
  usage.record(batch([
    { n: "route", t: now, p: { r: "/", ms: 300 } },
    { n: "route", t: now, p: { r: "/", ms: 900 } },
    { n: "route", t: now, p: { r: "/movie/:id", ms: 1200 } },
    { n: "feat", t: now, p: { f: "peek" } },
    { n: "nav", t: now, p: { to: "#/movies" } },
    { n: "play", t: now, p: { kind: "library", path: "jit", ms: 1500 } },
    { n: "error", t: now, p: { m: "boom" } },
  ]), { persist: false });
  usage.record(batch([{ n: "feat", t: now, p: { f: "peek" } }], { device: "desktop", sid: "zzzz9999" }), { persist: false });
  const s = usage.summary();
  assert.strictEqual(s.events, 8);
  assert.strictEqual(s.routes[0].route, "/");
  assert.strictEqual(s.routes[0].n, 2);
  assert.ok(s.routes[0].p50 >= 300 && s.routes[0].p90 <= 900);
  assert.strictEqual(s.features[0].feature, "peek");
  assert.strictEqual(s.features[0].n, 2);
  assert.deepStrictEqual(s.features[0].byDevice, { phone: 1, desktop: 1 });
  assert.strictEqual(s.plays[0].path, "library/jit");
  assert.strictEqual(s.errors[0].message, "boom");
  assert.strictEqual(s.activeByDay.length, 1);
  assert.strictEqual(s.activeByDay[0].sessions, 2);
  const t = usage.text();
  assert.match(t, /8 events in 2 batches/);
  assert.match(t, /\/movie\/:id  1 · 1\.2s/);
  assert.match(t, /peek  2 · phone 1, desktop 1/);
  assert.match(t, /library\/jit  1 · 1\.5s/);
});

test("a start reads the month's file beside everything else, and counts what comes in meanwhile once", async () => {
  const now = Date.now();
  const line = JSON.stringify(batch([{ n: "route", t: now, p: { r: "/", ms: 300 } }, { n: "feat", t: now, p: { f: "peek" } }]));
  const file = path.join(usage.DIR, `events-${new Date(now).toISOString().slice(0, 7)}.jsonl`);
  fs.mkdirSync(usage.DIR, { recursive: true });
  fs.writeFileSync(file, `${`${line}\n`.repeat(3000)}{"cut off by a power`);
  try {
    const done = usage.boot();
    assert.strictEqual(usage.summary().batches, 0, "the server goes on starting");
    usage.record(batch([{ n: "feat", t: now, p: { f: "peek" } }]), { persist: false });
    fs.appendFileSync(file, `\n${line}\n`); // (written after it began: that one was counted as it came)
    await done;
    const s = usage.summary();
    assert.strictEqual(s.batches, 3001);
    assert.strictEqual(s.routes[0].n, 3000);
    assert.strictEqual(s.features[0].n, 3001);
    assert.deepStrictEqual(s.activeByDay.map((d) => d.day), [new Date(now).toISOString().slice(0, 10)]);
  } finally {
    fs.unlinkSync(file);
    usage._reset();
  }
});

test("a server that is up when a month ends begins the new one from nothing", (t) => {
  usage._reset();
  t.mock.timers.enable({ apis: ["Date"], now: Date.parse("2026-12-31T23:59:00Z") });
  try {
    const plays = (n) => usage.record(batch(Array.from({ length: n }, () => ({ n: "play", t: Date.now(), p: { kind: "library", path: "h264-720", ms: 1500 } }))), { persist: false });
    plays(20);
    assert.strictEqual(usage.summary().plays[0].n, 20);
    t.mock.timers.setTime(Date.parse("2027-01-01T00:01:00Z"));
    plays(3);
    const s = usage.summary();
    assert.deepStrictEqual([s.plays[0].n, new Date(s.since).toISOString().slice(0, 7)], [3, "2027-01"], "what a restart would count, too");
  } finally {
    t.mock.timers.reset();
    usage._reset();
  }
});

test("what came in just before the server stopped is in the month's file", () => {
  const home = fs.mkdtempSync(path.join(require("os").tmpdir(), "usage-stop-"));
  const said = JSON.stringify(batch([{ n: "feat", t: Date.now(), p: { f: "peek" } }]));
  const r = require("child_process").spawnSync(process.execPath, ["-e", `require("./src/routes/usage"); require("./src/lib/usage").record(${said}); process.exit(0)`],
    { cwd: path.join(__dirname, ".."), env: { ...process.env, AURORA_HOME: home, NODE_OPTIONS: "" }, encoding: "utf8" });
  assert.strictEqual(r.status, 0, r.stderr);
  const dir = path.join(home, "data", "usage");
  const lines = fs.readdirSync(dir).filter((f) => f.startsWith("events-")).flatMap((f) => fs.readFileSync(path.join(dir, f), "utf8").trim().split("\n"));
  assert.deepStrictEqual(lines.map((l) => JSON.parse(l).events[0].p.f), ["peek"]);
  fs.rmSync(home, { recursive: true, force: true });
});

test("all that an app held on to while it could not send is counted; more than that is not", () => {
  usage._reset();
  const now = Date.now();
  const many = Array.from({ length: 180 }, () => ({ n: "nav", t: now, p: { to: "#/" } }));
  for (const f of ["public/js/usage.js", "tv-native/src/usage.ts"]) {
    const held = Number(/MAX_QUEUE = (\d+)/.exec(fs.readFileSync(path.join(__dirname, "..", f), "utf8"))[1]);
    assert.strictEqual(usage.record(batch(many.slice(0, held)), { persist: false }), held, f);
  }
  assert.strictEqual(usage.record(batch(many), { persist: false }), 100);
});

test("a client's word that is also JavaScript's gets a row of its own, and nothing else in the server changes", () => {
  usage._reset();
  const now = Date.now();
  const before = [Object, Object.prototype, Object.prototype.toString].map((o) => Object.getOwnPropertyNames(o).join());
  try {
    for (const word of ["constructor", "__proto__", "toString"]) {
      const events = [
        { n: "route", t: now, p: { r: word, ms: 5 } }, { n: "feat", t: now, p: { f: word } }, { n: "nav", t: now, p: { to: word } },
        { n: "error", t: now, p: { m: word } }, { n: "net", t: now, p: { tier: "ok", src: word } }, { n: "perf", t: now, p: { screen: "device", model: word } },
      ];
      for (const e of events) { try { usage.record(batch([e]), { persist: false }); } catch {} } // (the route catches too)
    }
    assert.deepStrictEqual([Object, Object.prototype, Object.prototype.toString].map((o) => Object.getOwnPropertyNames(o).join()), before);
    const s = usage.summary();
    const rows = (list, key) => list.map((x) => [x[key], x.n]).sort();
    const each = [["__proto__", 1], ["constructor", 1], ["toString", 1]];
    assert.deepStrictEqual(rows(s.routes, "route"), each);
    assert.deepStrictEqual(rows(s.features, "feature"), each);
    assert.deepStrictEqual(rows(s.nav, "to"), each);
    assert.deepStrictEqual(rows(s.errors, "message"), each);
    assert.deepStrictEqual(rows(s.perf.devices, "model"), each);
    assert.deepStrictEqual(Object.entries(s.net.sources).sort(), each);
  } finally {
    for (const o of [Object, Object.prototype, Object.prototype.toString]) for (const k of ["n", "lowram", "gpu", "mem_mb", "heap_mb"]) delete o[k];
    usage._reset();
  }
});

test("made-up words in every field: each table has an end", () => {
  usage._reset();
  const now = Date.now();
  for (let i = 0; i < 700; i++) {
    usage.record(batch([
      { n: "route", t: now, p: { r: `/x${i}` } }, { n: "feat", t: now, p: { f: `x${i}` } }, { n: "nav", t: now, p: { to: `x${i}` } }, { n: "play", t: now, p: { kind: `x${i}` } },
      { n: "error", t: now, p: { m: `x${i}` } }, { n: "net", t: now, p: { tier: "ok", src: `x${i}` } }, { n: "perf", t: now, p: { screen: "device", model: `x${i}` } }, { n: "perf", t: now, p: { screen: "home", v: `x${i}` } },
    ]), { persist: false });
  }
  const agg = usage._internals.agg();
  for (const t of [agg.routes, agg.features, agg.nav, agg.plays, agg.errors, agg.net.sources, agg.perf.devices, agg.perf.screens]) assert.ok(Object.keys(t).length <= 500, `${Object.keys(t).length} rows`);
  usage._reset();
});

test("connection reports are counted per tier, with the measured line and who was slow", () => {
  const now = Date.now();
  usage.record(batch([
    { n: "net", t: now, p: { tier: "slow", src: "measured", kbps: 800, rtt: 400 } },
    { n: "net", t: now, p: { tier: "fast", src: "measured", kbps: 40000, rtt: 20 } },
    { n: "net", t: now, p: { tier: "bogus", kbps: 1 } },
  ]), { persist: false });
  const s = usage.summary();
  assert.ok(s.net.tiers.slow >= 1 && s.net.tiers.fast >= 1);
  assert.equal(s.net.tiers.bogus, undefined);
  assert.ok(s.net.slowByDevice.phone >= 1);
  assert.ok(s.net.kbpsP10 <= s.net.kbpsP50);
  assert.match(usage.text(), /Connections \(reports per tier/);
});
