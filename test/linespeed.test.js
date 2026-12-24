// lib/linespeed.js: the internet line on Admin → Server → Network. The measurement runs for
// real, in its own process, against a line of a known speed on this machine.
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const http = require("http");
const path = require("path");
const { execFile } = require("child_process");
const linespeed = require("../src/lib/linespeed");

const { deps, ofProc, ofNetsh, room, ownRates, thisMoment, round, keepBusiest, busiest, reset } = linespeed._internals;
const kept = () => linespeed._internals.kept().data;
const real = { ...deps };
const CHILD = path.join(__dirname, "..", "src", "lib", "linespeed-child.js");
const MIN = 60 * 1000;
const DAY = 24 * 60 * MIN;
const near = (x, want, off) => assert.ok(x > want * (1 - off) && x < want * (1 + off), `${x} is not about ${want}`);

let t = Date.UTC(2026, 11, 24, 2, 0);
test.beforeEach(() => {
  Object.assign(deps, { now: () => t, measures: () => true, watching: () => 0, busyWhy: () => null, downloading: () => false, quietHours: () => true, library: () => ({ movies: [], shows: [] }) });
  reset();
  Object.assign(kept(), { last: null, failed: null, busiest: {} });
});
test.afterEach(() => { Object.assign(deps, real); reset(); });

// A line of so many Mbit/s each way, shared by all its connections, on this machine.
const line = async (mbps, { refuse = 0 } = {}) => {
  const seen = { headers: [], bodies: new Set(), asked: 0 };
  const downs = new Map(); // answer -> bytes still to send
  const ups = new Set();
  let upRoom = 0;
  let last = performance.now();
  const chunk = Buffer.alloc(4096, 7);
  const timer = setInterval(() => {
    const bytes = ((performance.now() - last) * mbps * 1000) / 8;
    last = performance.now();
    for (let b = bytes; b > 0 && downs.size;) for (const [res, left] of [...downs]) {
      if (left <= 0) { downs.delete(res); res.end(); continue; }
      const k = Math.min(left, chunk.length);
      res.write(chunk.subarray(0, k)); downs.set(res, left - k); b -= k;
      if (b <= 0) break;
    }
    // (going up: what was read may not go over what the time gives)
    upRoom = Math.min(upRoom + bytes, bytes * 4);
    if (upRoom > 0) for (const req of ups) req.resume();
  }, 10);
  const srv = http.createServer((req, res) => {
    seen.asked++;
    seen.headers.push(req.headers);
    if (refuse && seen.asked > refuse) { req.resume(); res.statusCode = 429; return res.end(); }
    if (req.url.startsWith("/__down?bytes=")) { downs.set(res, Number(req.url.split("=")[1])); res.on("close", () => downs.delete(res)); return; }
    ups.add(req);
    req.on("data", (d) => { seen.bodies.add(d[0]); upRoom -= d.length; if (upRoom <= 0) for (const r of ups) r.pause(); });
    req.on("end", () => { ups.delete(req); res.end("ok"); });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  return { url: `http://127.0.0.1:${srv.address().port}`, seen, stop: () => { clearInterval(timer); srv.closeAllConnections(); srv.close(); } };
};
const child = (args) => new Promise((r) => execFile(process.execPath, [CHILD, JSON.stringify(args)], (e, out) => r(JSON.parse(out))));

test("a line of a known speed is measured as that, both ways, and learns nothing about this server", async () => {
  const l = await line(24);
  try {
    const r = await child({ url: l.url, ms: 2400, skip: 700, grace: 2000 });
    assert.equal(r.ok, true, JSON.stringify(r));
    near(r.down, 24, 0.3);
    near(r.up, 24, 0.3);
    for (const h of l.seen.headers) assert.deepEqual(Object.keys(h).filter((k) => !["user-agent", "accept", "host", "connection", "content-type", "content-length"].includes(k)), []);
    assert.equal(l.seen.headers[0]["user-agent"], "speed-test/1.0");
    assert.ok(l.seen.bodies.size > 1, "random bytes: nothing on the way can make them smaller");
  } finally { l.stop(); }
});

test("its bytes used up, it ends early and still says the speed; refused at once, it is no speed", async () => {
  const l = await line(400);
  try {
    const began = Date.now();
    const r = await child({ url: l.url, ms: 20000, skip: 700, most: 60e6 });
    assert.ok(r.ok && r.bytes <= 130e6, JSON.stringify(r));
    assert.ok(Date.now() - began < 15000);
  } finally { l.stop(); }
  const no = await line(24, { refuse: -1 });
  try { assert.deepEqual(await child({ url: no.url, ms: 2000, skip: 500 }), { ok: false, error: "status 429" }); } finally { no.stop(); }
});

test("a measurement that failed says so and keeps the one before", async () => {
  const says = (o) => { deps.run = async () => ({ stdout: Buffer.from(JSON.stringify(o)), stderr: "" }); };
  says({ ok: true, down: 412.3, up: 98.1, bytes: 5e8 });
  deps.watching = () => 2;
  const both = [linespeed.measure(), linespeed.measure()];
  assert.match((await both[1]).error, /already/);
  await both[0];
  assert.deepEqual(kept().last, { at: t, down: 412.3, up: 98.1, beside: { watching: 2, downloading: false } });
  says({ ok: false, error: "ENOTFOUND" });
  await linespeed.measure();
  assert.equal(kept().last.up, 98.1);
  assert.match(kept().failed.why, /did not reach the internet/);
  says({ ok: true, down: 400, up: 90, bytes: 5e8 });
  await linespeed.measure();
  assert.deepEqual([kept().failed, kept().last.up], [null, 90]);
});

test("this moment: from the counters of the adapter the internet is reached by, on Linux and on Windows", async () => {
  const at = { in: 1e9, out: 5e9 };
  const NETSH = () => `\r\n       MTU  MediaSenseState      Bytes In     Bytes Out  Interface\r\n----------  ---------------  ------------  ------------  -------------\r\n      1500                1   ${at.in}   ${at.out}  Wi-Fi 2\r\n\r\n`;
  assert.deepEqual(ofNetsh(NETSH()), at);
  assert.equal(ofNetsh("The filename, directory name, or volume label syntax is incorrect."), null);
  assert.deepEqual(ofProc("Inter-|   Receive\n    lo: 1 2 3 4 5 6 7 8 9 10\n  eth0:77 2 0 0 0 0 0 0 99 10 0\n", "eth0"), { in: 77, out: 99 });
  const asked = [];
  Object.assign(deps, {
    platform: () => "win32", outside: async () => "192.168.1.5",
    interfaces: () => ({ Tunnel: [{ address: "100.64.0.9", family: "IPv4" }], "Wi-Fi 2": [{ address: "fe80::1", family: "IPv6" }, { address: "192.168.1.5", family: "IPv4" }] }),
    run: async (file, args) => { asked.push(args.at(-1)); return { stdout: Buffer.from(NETSH()) }; },
  });
  assert.equal(await thisMoment(), null, "one look is no speed yet");
  t += 2000; at.out += 2.5e6; at.in += 250e3;
  assert.deepEqual(await thisMoment(), { in: 1, out: 10 });
  assert.deepEqual(asked, ["interface=Wi-Fi 2", "interface=Wi-Fi 2"]);
  await thisMoment();
  assert.equal(asked.length, 2, "two pages open at once: one reading");
  t += 2000; at.out += 5e6;
  assert.deepEqual(await thisMoment(), { in: 0, out: 20 });
  t += 2000; at.out = 0; // the adapter began anew
  assert.equal(await thisMoment(), null);
});

test("room for: from the upload with a fifth kept free, by what this library's own files take", () => {
  const film = (mbps, width, height) => ({ duration: 7200, sizeBytes: (mbps * 1e6 / 8) * 7200, width, height });
  assert.deepEqual(room(100, { hd: null, uhd: null, all: null }).map((r) => [r.id, r.own, r.people]), [["hd", false, 10], ["uhd", false, 3]]);
  deps.library = () => ({ scannedAt: 1, movies: [...Array(5).fill(film(20, 3840, 1600)), film(6, 1920, 800)], shows: [{ seasons: [{ episodes: [...Array(4).fill(film(4, 1920, 1080)), film(2, 1280, 720), { duration: 0, sizeBytes: 5 }] }] }] });
  const own = ownRates();
  assert.deepEqual([own.hd, own.uhd].map((x) => Math.round(x * 10) / 10), [4.4, 20]);
  assert.deepEqual(room(100).map((r) => [r.id, r.people]), [["hd", 18], ["uhd", 4], ["all", 7]]);
});

test("by itself: once a week, at night, ten minutes after the last person, and not beside a download", async () => {
  let runs = 0;
  deps.run = async () => { runs++; return { stdout: Buffer.from('{"ok":true,"down":50,"up":10,"bytes":1}') }; };
  const minutes = async (n, watch = null) => { deps.busyWhy = () => watch; for (let i = 0; i < n; i++) { t += MIN; await round(); } };
  await minutes(30, "someone is watching");
  await minutes(9);
  assert.equal(runs, 0);
  deps.downloading = () => true; await minutes(5); deps.downloading = () => false;
  deps.quietHours = () => false; await minutes(5); deps.quietHours = () => true;
  assert.equal(runs, 0);
  await minutes(60);
  assert.equal(runs, 1);
  t += 5 * DAY; await minutes(60);
  assert.equal(runs, 1);
  t += 2 * DAY; await minutes(60);
  assert.equal(runs, 2);
});

test("what people were sent at the busiest: over the internet only, the most of the last thirty days", () => {
  const { EventEmitter } = require("events");
  const joins = (remoteAddress) => { const s = Object.assign(new EventEmitter(), { remoteAddress, bytesWritten: 0 }); linespeed.meter(s); return s; };
  const [away, proxy, home] = ["203.0.113.9", "::ffff:127.0.0.1", "::ffff:192.168.1.9"].map(joins);
  keepBusiest(t);
  for (const s of [away, proxy, home]) s.bytesWritten += 75e6; // in a minute: 10 Mbit/s each
  proxy.emit("close");
  keepBusiest(t += MIN);
  assert.deepEqual(busiest(), { mbps: 20, at: t });
  keepBusiest(t += MIN);
  assert.equal(busiest().mbps, 20);
  t += 31 * DAY;
  assert.equal(busiest(), null);
});
