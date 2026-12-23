// How far back a film goes when the server is killed hard (a crash, the power): the real
// server, people playing through the real route (a report every 5 s, as the website and the
// apps send them), the process killed at a moment that has nothing to do with the reports, and
// started again. The owner's rule: about 5 seconds.
const { describe, test, after } = require("node:test");
const until = require("./support/until");
const assert = require("node:assert");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const REPORT_MS = 5000; // public/js/player/place.js, tv-native/src/playback/parts/report.ts
const MOST_S = REPORT_MS / 1000 + 1.5 + 1; // (1.5: the journal with many people watching; 1: whole seconds are kept)
const SLOW_S = 1.5; // a busy machine
const FILM_S = 7200;

const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-place-"));
const running = new Set();
const kill = (child) => new Promise((ok) => {
  running.delete(child);
  if (child.exitCode !== null || child.signalCode) return ok();
  child.once("exit", ok);
  if (process.platform === "win32") spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true });
  else { try { process.kill(-child.pid, "SIGKILL"); } catch { child.kill("SIGKILL"); } }
});
after(async () => {
  for (const c of [...running]) await kill(c);
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});
const freePort = () => new Promise((ok) => { const s = net.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => ok(port)); }); });

const household = async (name) => {
  const home = path.join(root, name);
  fs.mkdirSync(path.join(home, "data", "cache"), { recursive: true });
  const people = ["ann", "bob", "eve"];
  fs.writeFileSync(path.join(home, "data", "profiles.json"), JSON.stringify({
    profiles: people.map((id) => ({ id, name: id })), pending: [], access: {},
    state: Object.fromEntries(people.map((id) => [id, { progress: { seen: { position: 50, duration: 7200, finished: false, updatedAt: 1000 } }, titles: {}, streamItems: {} }])),
  }));
  const port = await freePort();
  const password = `test-${crypto.randomBytes(9).toString("hex")}`;
  fs.writeFileSync(path.join(home, "config.json"), JSON.stringify({ port, adminPassword: password, libraries: { movies: [], shows: [] }, authMode: "open", aria2Port: await freePort(), scanIntervalMinutes: 1440, onlineMetadata: false, prewarmStreams: false, autoOcrSubtitles: false, notifications: {} }));
  // (its command line does not name the real server's file: see scripts/ui-test-server.js)
  fs.writeFileSync(path.join(home, "entry.js"), `require(${JSON.stringify(path.join(__dirname, "..", "server.js"))});`);
  const env = { ...process.env, AURORA_HOME: home, AURORA_UI_PARENT_PID: String(process.pid), AURORA_MEASURE: "0", GIT_DIR: path.join(home, "no-git") };
  for (const k of ["NODE_TEST_CONTEXT", "NODE_OPTIONS", "INVOCATION_ID"]) delete env[k];
  const ask = (method, url, body) => new Promise((ok) => {
    const data = body ? JSON.stringify(body) : null;
    const req = http.request({ host: "127.0.0.1", port, path: url, method, agent: false, timeout: 20000, headers: data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {} }, (res) => {
      let buf = "";
      res.on("data", (d) => { buf += d; });
      res.on("end", () => { let json = null; try { json = JSON.parse(buf); } catch {} ok({ status: res.statusCode, body: json }); });
    });
    req.on("timeout", () => req.destroy());
    req.on("error", () => ok({ status: 0, body: null }));
    req.end(data || undefined);
  });
  let child = null;
  return {
    data: (f) => path.join(home, "data", f),
    start: async () => {
      child = spawn(process.execPath, ["-r", path.join(__dirname, "ui", "support", "server-preload.js"), "entry.js"], { cwd: home, env, windowsHide: true, detached: process.platform !== "win32", stdio: "ignore" });
      running.add(child);
      await until(async () => (await ask("GET", "/api/ping")).status === 200, `the server of ${name} answers`, 90000);
    },
    kill: () => kill(child),
    report: async (who, position, film = "film") => assert.equal((await ask("POST", `/api/profiles/${who}/progress`, { itemId: film, position, duration: FILM_S })).status, 200),
    place: async (who, film = "film") => (await ask("GET", `/api/profiles/${who}/state`)).body.progress[film],
  };
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Somebody watching from now on. at(): where the picture is; stop(): no more reports.
const watch = (srv, who) => {
  const t0 = Date.now();
  const at = () => 100 + (Date.now() - t0) / 1000;
  const reports = [srv.report(who, at())];
  const timer = setInterval(() => reports.push(srv.report(who, at())), REPORT_MS);
  return { at, stop: () => { clearInterval(timer); return Promise.all(reports); } };
};

describe("killed hard", { concurrency: true }, () => {
for (const n of [1, 2, 3]) {
  test(`two people play, the server is killed at any moment (${n}): each goes on about 5 seconds back at most`, { timeout: 200000 }, async () => {
    const srv = await household(`any-${n}`);
    await srv.start();
    const ann = watch(srv, "ann");
    await sleep(Math.random() * REPORT_MS);
    const bob = watch(srv, "bob");
    await sleep(13000 + Math.random() * 6000);
    await Promise.all([ann.stop(), bob.stop()]);
    const were = { ann: ann.at(), bob: bob.at() };
    await srv.kill();
    await srv.start();
    for (const [who, was] of Object.entries(were)) {
      const back = was - (await srv.place(who)).position;
      assert.ok(back >= 0 && back <= MOST_S + SLOW_S, `${who}'s film goes ${back.toFixed(1)} s back`);
      assert.equal((await srv.place(who, "seen")).position, 50, "and the rest of the history is there");
    }
  });
}

test("paused, stopped, seen to the end: kept to the second; and a journal cut off in the middle costs the evening at most, not the household", { timeout: 200000 }, async () => {
  const srv = await household("ends");
  await srv.start();
  // (a paused or stopped player's last word is its last report: nothing follows it)
  await srv.report("ann", 1000);
  await srv.report("bob", 6700);
  await srv.report("eve", 300);
  await srv.report("ann", 1005.9);
  await srv.report("bob", 7190);
  await srv.report("eve", 4000);
  await sleep(1500 + SLOW_S * 1000);
  await srv.kill();
  await srv.start();
  assert.equal((await srv.place("ann")).position, 1005);
  assert.deepEqual([(await srv.place("bob")).position, (await srv.place("bob")).finished], [7190, true]);
  assert.equal((await srv.place("eve")).position, 4000, "after a jump, too");
  await srv.report("ann", 1010);
  await srv.kill();

  const file = srv.data("watch-journal.json");
  const text = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, text.slice(0, text.length >> 1));
  await srv.start();
  for (const who of ["ann", "bob", "eve"]) assert.equal((await srv.place(who, "seen")).position, 50);
  await srv.report("ann", 1015);
  await sleep(1500 + SLOW_S * 1000);
  await srv.kill();
  await srv.start();
  assert.equal((await srv.place("ann")).position, 1015, "and the next report is kept as ever");
});
});
