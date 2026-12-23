// The keeper for real: scripts/keeper.js started as a process, keeping a tiny
// stand-in server (not Aurora) alive in a temp folder on a free port. The
// stand-in is crashed, hung (its event loop blocked for good), asked to
// restart, and finally stopped — and each time the keeper must do the right
// thing and write it down. No ffmpeg, nothing platform-specific: this runs on
// Windows and on Linux CI alike. The waits are long on purpose (a loaded
// machine); a healthy run takes a few seconds.
const { test, describe } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");
const { spawn, spawnSync } = require("child_process");

const KEEPER = path.join(__dirname, "..", "scripts", "keeper.js");

const FAKE_SERVER = `
const http = require("http");
const fs = require("fs");
const path = require("path");
const dir = __dirname;
fs.appendFileSync(path.join(dir, "starts.log"), process.pid + " " + (process.env.AURORA_SUPERVISOR || "-") + "\\n");
const server = http.createServer((req, res) => {
  if (req.url === "/healthz") { res.setHeader("Content-Type", "application/json"); return res.end(JSON.stringify({ ok: true, pid: process.pid, loop: { maxMs: 1 } })); }
  if (req.url === "/crash") { res.end("bye"); return setTimeout(() => process.exit(1), 20); }
  if (req.url === "/restart") { res.end("bye"); return setTimeout(() => process.exit(75), 20); }
  if (req.url === "/hang") { res.end("stuck"); return setTimeout(() => { for (;;) {} }, 20); }
  res.statusCode = 404; res.end();
});
const stop = (why) => { try { fs.appendFileSync(path.join(dir, "stops.log"), process.pid + " " + why + "\\n"); } catch {} process.exit(0); };
process.on("message", (m) => { if (m && m.type === "shutdown") stop("asked"); });
process.on("disconnect", () => stop("keeper-gone"));
process.on("SIGTERM", () => stop("asked"));
server.listen(0, "127.0.0.1", () => process.send({ type: "listening", port: server.address().port, pid: process.pid }));
`;

const get = (port, url, timeoutMs = 1500) =>
  new Promise((resolve) => {
    const req = http.get({ host: "127.0.0.1", port, path: url, timeout: timeoutMs, agent: false }, (res) => {
      let buf = "";
      res.on("data", (d) => (buf += d));
      res.on("end", () => { try { resolve(JSON.parse(buf)); } catch { resolve(buf); } });
      res.on("error", () => resolve(null));
    });
    req.on("timeout", () => { req.destroy(); resolve(null); });
    req.on("error", () => resolve(null));
  });

const until = async (what, fn, ms = 45000) => {
  const t0 = Date.now();
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() - t0 > ms) assert.fail(`timed out waiting for: ${what}`);
    await new Promise((r) => setTimeout(r, 100));
  }
};

const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === "EPERM"; } };
const killTree = (pid) => {
  if (!pid) return;
  if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true });
  else { try { process.kill(-pid, "SIGKILL"); } catch {} try { process.kill(pid, "SIGKILL"); } catch {} }
};

describe("the keeper", { concurrency: true }, () => {
test("the keeper brings a server back after a crash, a hang and a restart request, and stops it cleanly", { timeout: 240000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-keeper-it-"));
  const script = path.join(dir, "fake-server.js");
  const data = path.join(dir, "data");
  fs.writeFileSync(script, FAKE_SERVER);
  const stateFile = path.join(data, "keeper-state.json");
  const state = () => { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return null; } };
  const args = [KEEPER, "--script", script, "--data", data, "--no-alert", "--quiet",
    "--set", "probeEveryMs=250", "--set", "probeTimeoutMs=1000", "--set", "probeFailures=2",
    "--set", "baseDelayMs=100", "--set", "stopTimeoutMs=5000", "--set", "stableMs=600000"];
  const env = { ...process.env };
  delete env.AURORA_SUPERVISOR; delete env.AURORA_KEEPER_STATE;
  const keeper = spawn(process.execPath, args, { cwd: dir, env, stdio: "ignore", windowsHide: true });
  let keeperExit = null;
  keeper.on("exit", (code) => { keeperExit = code; });
  const pids = new Set();
  try {
    // a server that answers, started through the keeper
    const up = async (notPid) => {
      const s = await until("a listening server", () => { const x = state(); return x && x.port && x.childPid && x.childPid !== notPid ? x : null; });
      await until("an answer on /healthz", async () => { const r = await get(s.port, "/healthz"); return r && r.pid === s.childPid; });
      pids.add(s.childPid);
      return s;
    };
    let s = await up(null);
    assert.equal(s.state, "ok");
    assert.match(fs.readFileSync(path.join(dir, "starts.log"), "utf8"), /keeper/, "the server is told it is supervised");
    assert.ok(fs.existsSync(path.join(data, "server-stdout.log")), "the log file is where it has always been");

    // (each step looks at the exits recorded since it began: on a loaded
    // machine an extra restart in between must not fail the test)
    let seen = s.exits.length;
    const fresh = (x) => { const out = x.exits.slice(seen); seen = x.exits.length; return out; };

    // 1. it crashes
    const first = s.childPid;
    await get(s.port, "/crash");
    s = await up(first);
    const crash = fresh(s).find((x) => x.reason === "crash");
    assert.ok(crash, "recorded as a crash");
    assert.equal(crash.code, 1);

    // 2. it hangs: the loop is blocked for good, /healthz goes silent, the keeper kills it
    const second = s.childPid;
    await get(s.port, "/hang");
    s = await up(second);
    assert.ok(fresh(s).some((x) => x.reason === "hang"), "recorded as a hang");
    await until("the hung process to be gone", () => !pidAlive(second));

    // 3. it asks to be restarted (exit code 75): back at once, not a crash
    const third = s.childPid;
    await get(s.port, "/restart");
    s = await up(third);
    const asked = fresh(s).find((x) => x.reason === "restart");
    assert.ok(asked, "recorded as a wanted restart");
    assert.equal(asked.code, 75);

    const st0 = spawnSync(process.execPath, [KEEPER, "--data", data, "--status"], { cwd: dir, env, encoding: "utf8", timeout: 60000, windowsHide: true });
    assert.match(st0.stdout, new RegExp(`keeper pid ${keeper.pid} \\(\\w+\\), state: `));

    // 4. `keeper.js --restart`: a clean stop and a new start
    const fourth = s.childPid;
    const r = spawnSync(process.execPath, [KEEPER, "--script", script, "--data", data, "--restart"], { cwd: dir, env, encoding: "utf8", timeout: 60000, windowsHide: true });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    s = await up(fourth);
    assert.ok(fresh(s).some((x) => x.reason === "restart"));
    assert.match(fs.readFileSync(path.join(dir, "stops.log"), "utf8"), new RegExp(`${fourth} asked`), "it was asked, not killed");

    // 5. `keeper.js --stop`: the server is asked to stop, the keeper leaves, nothing is left
    const fifth = s.childPid;
    const st = spawnSync(process.execPath, [KEEPER, "--script", script, "--data", data, "--stop"], { cwd: dir, env, encoding: "utf8", timeout: 60000, windowsHide: true });
    assert.equal(st.status, 0, st.stdout + st.stderr);
    await until("the keeper to exit", () => keeperExit !== null);
    assert.equal(keeperExit, 0);
    await until("the server to be gone", () => !pidAlive(fifth));
    assert.match(fs.readFileSync(path.join(dir, "stops.log"), "utf8"), new RegExp(`${fifth} asked`));
    await until("the keeper's last word", () => { const x = state(); return x && x.state === "stopped"; });
    assert.equal((await get(s.port, "/healthz", 500)), null, "nothing answers on the port any more");
  } finally {
    if (keeperExit === null) killTree(keeper.pid);
    for (const p of pids) if (pidAlive(p)) killTree(p);
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});

test("whoever read the keeper's output is gone: the keeper goes on, says nothing of it, and still hears --stop", { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-keeper-it-"));
  const script = path.join(dir, "fake-server.js");
  const data = path.join(dir, "data");
  fs.writeFileSync(script, FAKE_SERVER.replace("server.listen(", 'setInterval(() => console.log("tick"), 50);\nserver.listen('));
  const state = () => { try { return JSON.parse(fs.readFileSync(path.join(data, "keeper-state.json"), "utf8")); } catch { return null; } };
  const log = () => { try { return fs.readFileSync(path.join(data, "server-stdout.log"), "utf8"); } catch { return ""; } };
  const env = { ...process.env };
  delete env.AURORA_SUPERVISOR; delete env.AURORA_KEEPER_STATE;
  const keeper = spawn(process.execPath, [KEEPER, "--script", script, "--data", data, "--no-alert"], { cwd: dir, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
  let keeperExit = null;
  keeper.on("exit", (code) => { keeperExit = code; });
  let child = null;
  try {
    child = (await until("a listening server", () => { const x = state(); return x && x.port && x.childPid ? x : null; })).childPid;
    keeper.stdout.destroy();
    keeper.stderr.destroy();
    await new Promise((r) => setTimeout(r, 1000));
    const ticks = () => (log().match(/^tick/gm) || []).length;
    const before = ticks();
    await until("the server's lines, still written to the log", () => ticks() > before + 5);
    assert.ok(!log().includes("keeper error"), "not a word about it");
    const st = spawnSync(process.execPath, [KEEPER, "--script", script, "--data", data, "--stop"], { cwd: dir, env, encoding: "utf8", timeout: 60000, windowsHide: true });
    assert.equal(st.status, 0, st.stdout + st.stderr);
    await until("the keeper to exit", () => keeperExit !== null);
    assert.equal(keeperExit, 0);
  } finally {
    if (keeperExit === null) killTree(keeper.pid);
    if (child && pidAlive(child)) killTree(child);
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});

test("after a power cut --status and --restart do not take another program with the old keeper's number for it", { timeout: 90000 }, async () => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-kp-"));
  const ask = (what) => spawnSync(process.execPath, [KEEPER, "--data", data, what], { encoding: "utf8", timeout: 40000, windowsHide: true });
  const state = (keeperPid) => fs.writeFileSync(path.join(data, "keeper-state.json"), JSON.stringify({ keeperPid, host: "task", state: "ok", childPid: 999999, port: 4000, starts: 3, exits: [{ at: 1e12, reason: "crash", code: 1, uptimeSec: 5 }] }));
  const other = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], { stdio: "ignore", windowsHide: true });
  try {
    state(other.pid);
    const s = ask("--status");
    assert.match(s.stdout, /no keeper is running here/);
    assert.doesNotMatch(s.stdout, /state: ok/);
    assert.match(s.stdout, /crash \(code 1\)/, "what the last one saw is still told");
    const r = ask("--restart");
    assert.equal(r.status, 1);
    assert.match(r.stdout, /no keeper is running here/);
    assert.equal(fs.existsSync(path.join(data, "keeper-control.json")), false);
  } finally {
    other.kill("SIGKILL");
    try { fs.rmSync(data, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});

test("a keeper that is killed takes its server with it (the channel closes), so the port is free for the next one", { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-keeper-it-"));
  const script = path.join(dir, "fake-server.js");
  const data = path.join(dir, "data");
  fs.writeFileSync(script, FAKE_SERVER);
  const stateFile = path.join(data, "keeper-state.json");
  const state = () => { try { return JSON.parse(fs.readFileSync(stateFile, "utf8")); } catch { return null; } };
  const env = { ...process.env };
  delete env.AURORA_SUPERVISOR; delete env.AURORA_KEEPER_STATE;
  const keeper = spawn(process.execPath, [KEEPER, "--script", script, "--data", data, "--no-alert", "--quiet"], { cwd: dir, env, stdio: "ignore", windowsHide: true });
  let child = null;
  try {
    const s = await until("a listening server", () => { const x = state(); return x && x.port && x.childPid ? x : null; });
    child = s.childPid;
    await until("an answer", async () => { const r = await get(s.port, "/healthz"); return r && r.pid === child; });
    // the keeper dies without a word (End Task, kill -9)
    if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(keeper.pid), "/F"], { windowsHide: true });
    else process.kill(keeper.pid, "SIGKILL");
    await until("the server to notice and stop", () => !pidAlive(child));
    // On Linux the server sees its channel close and stops itself cleanly. On
    // Windows it never gets the chance: libuv keeps a child in a job object
    // that dies with its parent — abrupt, but equally nothing is left behind.
    if (process.platform !== "win32") assert.match(fs.readFileSync(path.join(dir, "stops.log"), "utf8"), new RegExp(`${child} keeper-gone`));
    assert.equal(await get(s.port, "/healthz", 500), null, "the port is free");
  } finally {
    killTree(keeper.pid);
    if (child && pidAlive(child)) killTree(child);
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});

// A server that listens the way Aurora does (lib/supervisor.js listen), and takes a while to start. (Its port in quotes, as a config.json may have it.)
const KEPT_SERVER = `
const http = require("http");
const server = http.createServer((req, res) => {
  if (req.url === "/crash") { res.end("bye"); return setTimeout(() => process.exit(1), 20); }
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify({ ok: true, pid: process.pid, loop: { maxMs: 1 } }));
});
const stop = () => { server.close(() => process.exit(0)); server.closeIdleConnections(); setTimeout(() => process.exit(0), 500).unref(); };
process.on("message", (m) => { if (m && m.type === "shutdown") stop(); });
process.on("disconnect", () => process.exit(0));
server.on("error", () => process.exit(1));
Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 700);
require(${JSON.stringify(path.join(__dirname, "..", "src", "lib", "supervisor"))}).listen(server, { port: process.env.TEST_PORT, backlog: 100 }, () => {});
`;
const freePort = () => new Promise((resolve) => { const s = http.createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address(); s.close(() => resolve(port)); }); });

test("who asks while the server restarts waits for the new one and is not turned away; a version that opens the port itself still comes up", { timeout: 120000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-keeper-it-"));
  const script = path.join(dir, "fake-server.js");
  const data = path.join(dir, "data");
  fs.writeFileSync(script, KEPT_SERVER);
  const port = await freePort();
  const state = () => { try { return JSON.parse(fs.readFileSync(path.join(data, "keeper-state.json"), "utf8")); } catch { return null; } };
  const env = { ...process.env, TEST_PORT: String(port) };
  delete env.AURORA_SUPERVISOR; delete env.AURORA_KEEPER_STATE; delete env.AURORA_KEEPS_PORT;
  const keeper = spawn(process.execPath, [KEEPER, "--script", script, "--data", data, "--no-alert", "--quiet", "--set", "baseDelayMs=100"], { cwd: dir, env, stdio: "ignore", windowsHide: true });
  let keeperExit = null;
  keeper.on("exit", (code) => { keeperExit = code; });
  const newer = (pid) => until("the next server to listen", () => { const x = state(); return x && x.port && x.childPid && x.childPid !== pid ? x : null; });
  const tell = (cmd) => fs.writeFileSync(path.join(data, "keeper-control.json"), JSON.stringify({ cmd, at: Date.now() }));
  try {
    let s = await newer(null);
    assert.equal(s.port, port);
    // three restarts (the third hold on the socket is as good as the first), and a crash
    for (const how of ["restart", "restart", "restart", "crash"]) {
      const was = s.childPid;
      const answers = [];
      const asking = setInterval(() => answers.push(get(port, "/healthz", 20000)), 40);
      try {
        if (how === "crash") await get(port, "/crash"); else tell(how);
        s = await newer(was);
        await new Promise((r) => setTimeout(r, 200));
      } finally { clearInterval(asking); }
      const got = await Promise.all(answers);
      // (one that was on its way to the old server as it left is cut off, as ever)
      assert.ok(got.filter((a) => a === null).length <= 2, `${how}: ${got.filter((a) => a === null).length} of ${got.length} turned away`);
      assert.equal(got[got.length - 1].pid, s.childPid);
    }
    // an older version, which knows nothing of the kept port
    fs.writeFileSync(script, FAKE_SERVER.replace("server.listen(0,", `server.listen(${port},`));
    const last = s.childPid;
    tell("restart");
    await until("the older version to answer", async () => { const r = await get(port, "/healthz"); return r && r.pid !== last; });
    tell("stop");
    await until("the keeper to exit", () => keeperExit !== null);
    assert.equal(await get(port, "/healthz", 500), null, "nothing holds the port any more");
  } finally {
    if (keeperExit === null) killTree(keeper.pid);
    const x = state();
    if (x && x.childPid && pidAlive(x.childPid)) killTree(x.childPid);
    await new Promise((r) => setTimeout(r, 200));
    try { fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {}
  }
});
});
