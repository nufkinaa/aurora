// A large profiles.json (made into text in slices, lib/jsonstore.js) and a server that goes
// away in the middle of a save, at every step of it: while the text is made, while the file is
// written, on either side of its rename, while its last-good copy is made, and at each step of
// the synchronous write of a shutdown. The real profiles.js in a process of its own, which
// kills itself at the very spot (kill -9 / TerminateProcess). After each: the file is a whole
// household, the old one or the new one, never a mixture and never "recovered"; whoever starts
// next reads it, saves, and has every resume point. And a full disk, two servers started at
// once, and what an older build finds.
const { test, after } = require("node:test");
const until = require("./support/until");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-killed-"));
after(() => { try { fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }); } catch {} });
const SRC = path.join(__dirname, "..", "src");
const md5 = (b) => crypto.createHash("md5").update(b).digest("hex");

const PEOPLE = 40;
const ROWS = 200;
const crowd = () => {
  const d = { profiles: [], state: {}, pending: [], access: {} };
  for (let i = 0; i < PEOPLE; i++) {
    d.profiles.push({ id: `p${i}`, name: `אורח ${i} 🍿` });
    const s = (d.state[`p${i}`] = { progress: {}, watchlist: [], ratings: {}, titles: {}, streamItems: {} });
    for (let k = 0; k < ROWS; k++) s.progress[`film-${i}-${k}`] = { position: k, duration: 7200, finished: false, updatedAt: 1700000000000 + k };
  }
  return d;
};
const folder = (name) => {
  const home = path.join(root, name);
  fs.mkdirSync(path.join(home, "data", "cache"), { recursive: true });
  fs.writeFileSync(path.join(home, "config.json"), "{}");
  fs.writeFileSync(path.join(home, "data", "profiles.json"), JSON.stringify(crowd()));
  return home;
};

// One change that touches the first person and the last (a row goes from one to the other), a
// film that is playing, and the end of the process at `at`.
const CHILD = path.join(root, "child.js");
fs.writeFileSync(CHILD, `
const profiles = require(${JSON.stringify(SRC)} + "/profiles");
const js = require(${JSON.stringify(SRC)} + "/lib/jsonstore");
const { store, journal } = profiles._internals;
const { io, aio } = js._internals;
const at = process.argv[2];
if (at === "read") {
  const s = store.data.state;
  const where = Object.keys(s).filter((id) => s[id].progress["film-39-7"]);
  const out = { people: profiles.list().length, rows: Object.values(s).reduce((n, x) => n + Object.keys(x.progress).length, 0), where, film: (s.p1.progress.playing || {}).position || 0, starred: Object.keys(s.p0.ratings), recoveries: js.status().recoveries.length };
  profiles.setRating("p2", "after", 5); // (and it saves again)
  js.flushAll();
  process.stdout.write(JSON.stringify(out) + "\\n");
  process.exit(0);
}
const die = () => { process.kill(process.pid, "SIGKILL"); for (;;); };
const isMain = (p) => /profiles\\.json$/.test(p);
const forMain = (p) => /profiles\\.json\\.\\d/.test(p);
(async () => {
  await store.idle();
  for (let k = 0; k < 3; k++) profiles.setProgress("p1", "playing", 100 + k, 7200, null); // (a tick is in the journal)
  const p = journal().store.persist();
  await p;
  const rename = aio.rename, open = aio.open;
  const step = { sliced: () => { store.data.state.p20.watchlist.push({ toJSON: die }); } };
  step["half the file"] = () => { aio.open = async (f, ...a) => { const h = await open(f, ...a); if (forMain(f)) { const w = h.writeFile.bind(h); let n = 0; h.writeFile = async (b) => { await w(b); if (++n === 2) die(); }; } return h; }; };
  step["before the rename"] = () => { aio.rename = async (a, b) => { if (isMain(b)) die(); return rename(a, b); }; };
  step["during the rename"] = () => { aio.rename = (a, b) => { const r = rename(a, b); if (isMain(b)) { const t = process.hrtime.bigint() + BigInt(Math.floor(Math.random() * 400000)); while (process.hrtime.bigint() < t); die(); } return r; }; };
  step["after the rename"] = () => { aio.rename = async (a, b) => { await rename(a, b); if (isMain(b)) die(); }; };
  step["the last-good copy, between its two renames"] = () => { store.lastGoodAt = 1; aio.rename = async (a, b) => { await rename(a, b); if (/profiles\\.json\\.good2$/.test(b)) die(); }; };
  // a shutdown (flushAll), its steps on the loop
  const sync = (what) => () => { what(); setImmediate(() => setImmediate(() => { js.flushAll(); process.exit(0); })); }; // (in the middle of the slices)
  step["shutdown: half the file"] = sync(() => { const w = io.writeSync; io.writeSync = (fd, b, from = 0) => { if (b.length > 1e5) { w(fd, b.subarray(0, 70000), from); die(); } return w(fd, b, from); }; });
  step["shutdown: before the rename"] = sync(() => { const r = io.renameSync; io.renameSync = (a, b) => { if (isMain(b)) die(); return r(a, b); }; });
  step["shutdown: after the rename"] = sync(() => { const r = io.renameSync; io.renameSync = (a, b) => { r(a, b); if (isMain(b)) die(); }; });
  step["shutdown: done"] = sync(() => {});
  const s = store.data.state;
  s.p0.progress["film-39-7"] = s.p39.progress["film-39-7"];
  delete s.p39.progress["film-39-7"];
  step[at]();
  profiles.setRating("p0", "star", 5);
  store.persist();
})();
setTimeout(() => { process.stdout.write("NOT KILLED\\n"); process.exit(3); }, 20000);
`);
const run = (home, at) => {
  const env = { ...process.env, AURORA_HOME: home };
  delete env.NODE_TEST_CONTEXT;
  return spawnSync(process.execPath, [CHILD, at], { env, encoding: "utf8", timeout: 60000 });
};
// what is on the disk, byte for byte: a whole household, before the change or after it
const whole = (file) => {
  const text = fs.readFileSync(file, "utf8");
  const d = JSON.parse(text);
  assert.equal(d.profiles.length, PEOPLE);
  const where = Object.keys(d.state).filter((id) => d.state[id].progress["film-39-7"]);
  assert.equal(where.length, 1, `the row is with one person, not ${where.length}`);
  assert.equal(where[0], d.state.p0.ratings.star ? "p0" : "p39", "all of the change, or none of it");
  return { d, text, fresh: !!d.state.p0.ratings.star };
};

const OLD = false, NEW = true;
for (const [at, held] of [
  ["sliced", OLD], ["half the file", OLD], ["before the rename", OLD], ["during the rename", null], ["after the rename", NEW], ["the last-good copy, between its two renames", NEW],
  ["shutdown: half the file", OLD], ["shutdown: before the rename", OLD], ["shutdown: after the rename", NEW], ["shutdown: done", NEW],
]) {
  test(`killed, ${at}: a whole household, and the next start goes on from it`, { timeout: 120000 }, () => {
    const home = folder(at.replace(/\W+/g, "-"));
    const file = path.join(home, "data", "profiles.json");
    for (let i = 0; i < (held === null ? 4 : 1); i++) {
      if (i) fs.writeFileSync(file, JSON.stringify(crowd()));
      const r = run(home, at);
      assert.doesNotMatch(r.stdout, /NOT KILLED/, r.stderr);
      if (at !== "shutdown: done") assert.ok(r.signal === "SIGKILL" || r.status !== 0, `it was killed: ${r.status} ${r.signal} ${r.stderr}`);
      const { fresh } = whole(file);
      if (held !== null) assert.equal(fresh, held);
      for (const n of [1, 2]) if (fs.existsSync(`${file}.good${n}`)) whole(`${file}.good${n}`);
      const next = run(home, "read");
      const got = JSON.parse(next.stdout.trim().split(/\r?\n/).pop());
      assert.deepEqual(got, { people: PEOPLE, rows: PEOPLE * ROWS + 1, where: [fresh ? "p0" : "p39"], film: 102, starred: fresh ? ["star"] : [], recoveries: 0 }, next.stderr);
      const after = whole(file);
      assert.equal(after.d.state.p2.ratings.after, 5, "and it saves again");
    }
  });
}

// ---- two servers started at once on one folder (a start by hand beside the service, two keepers)

const ADMIN = `test-${crypto.randomBytes(9).toString("hex")}`;
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });
const call = (port, method, url, body) => new Promise((ok) => {
  const data = body ? JSON.stringify(body) : null;
  const req = http.request({ host: "127.0.0.1", port, path: url, method, agent: false, timeout: 20000, headers: { "X-Admin-Password": ADMIN, ...(data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {}) } }, (res) => {
    let buf = "";
    res.on("data", (d) => { buf += d; });
    res.on("end", () => { let json = null; try { json = JSON.parse(buf); } catch {} ok({ status: res.statusCode, body: json }); });
  });
  req.on("timeout", () => req.destroy());
  req.on("error", () => ok({ status: 0, body: null }));
  req.end(data || undefined);
});
const kill = (child) => new Promise((ok) => {
  if (child.exitCode !== null || child.signalCode) return ok();
  child.once("exit", ok);
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }
});

test("two servers started at once on one folder: one stays, the household is whole, and what is pressed is kept, also through a kill", { timeout: 180000 }, async () => {
  const home = folder("two-at-once");
  const file = path.join(home, "data", "profiles.json");
  const port = await freePort();
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port, adminPassword: ADMIN, libraries: { movies: [], shows: [] }, authMode: "open", aria2Port: await freePort(), scanIntervalMinutes: 1440, onlineMetadata: false, prewarmStreams: false, autoOcrSubtitles: false, notifications: {} }));
  // (its command line does not name the real server's file: see scripts/ui-test-server.js)
  fs.writeFileSync(path.join(home, "entry.js"), `require(${JSON.stringify(path.join(__dirname, "..", "server.js"))});`);
  const env = { ...process.env, AURORA_HOME: home, AURORA_UI_PARENT_PID: String(process.pid), AURORA_MEASURE: "0", GIT_DIR: path.join(home, "no-git") };
  for (const k of ["NODE_TEST_CONTEXT", "NODE_OPTIONS", "INVOCATION_ID"]) delete env[k];
  const all = [];
  const start = () => {
    const child = spawn(process.execPath, ["-r", path.join(__dirname, "ui", "support", "server-preload.js"), "entry.js"], { cwd: home, env, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    child.said = "";
    for (const s of [child.stdout, child.stderr]) s.on("data", (d) => { child.said += d; });
    all.push(child);
    return child;
  };
  const up = () => until(async () => (await call(port, "GET", "/api/ping")).status === 200, "the server answers", 90000);
  const list = async () => (await call(port, "GET", "/api/admin/people")).body.people;
  const onDisk = () => JSON.parse(fs.readFileSync(file, "utf8"));
  try {
    const both = [start(), start()];
    await up();
    await until(() => both.some((c) => c.exitCode !== null), "the second one gives up", 90000);
    const [lost, stays] = both[0].exitCode !== null ? both : [both[1], both[0]];
    assert.equal(lost.exitCode, 1, lost.said);
    assert.match(lost.said, /failed to listen/);
    assert.equal(stays.exitCode, null, stays.said);
    assert.equal(JSON.parse(fs.readFileSync(path.join(home, "data", ".aurora-owner.json"), "utf8")).pid, stays.pid);
    assert.equal((await list()).length, PEOPLE);
    assert.equal((await call(port, "POST", "/api/profiles/p0/rating", { itemId: "star", stars: 5 })).status, 200);
    await until(() => onDisk().state.p0.ratings.star === 5, "the star is on the disk", 20000);
    // a third beside it that never gets the port; then the server is killed with a star on its way
    const third = start();
    await until(() => third.exitCode !== null, "the third gives up", 90000);
    assert.equal((await call(port, "POST", "/api/profiles/p1/rating", { itemId: "star", stars: 4 })).status, 200);
    await kill(stays);
    assert.equal(onDisk().profiles.length, PEOPLE);
    assert.equal(onDisk().state.p0.ratings.star, 5, "nobody wrote an older household over it");
    start();
    await up();
    assert.equal((await list()).length, PEOPLE);
    assert.equal(fs.existsSync(path.join(home, "data", "store-recovery.json")), false, "nothing had to be recovered");
  } finally {
    for (const c of all) await kill(c);
  }
});

test("what an older build reads: the same file, JSON.stringify's bytes, and the journal's base is the md5 of it", () => {
  const home = folder("older-build");
  run(home, "after the rename"); // (killed: the journal still stands on the file before)
  run(home, "read"); // (merged, written whole)
  const text = fs.readFileSync(path.join(home, "data", "profiles.json"));
  assert.equal(text.toString(), JSON.stringify(JSON.parse(text)), "as every version wrote it");
  const journal = JSON.parse(fs.readFileSync(path.join(home, "data", "watch-journal.json"), "utf8"));
  assert.equal(journal.v, 1);
  assert.equal(journal.base, md5(text));
});
