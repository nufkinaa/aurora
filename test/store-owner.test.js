// While the server runs, nothing else may write its data folder (incident
// 2026-10-18: a test run inside the live folder wrote test profiles over the
// household's profiles.json through the exit flush).
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const jsonstore = require("../src/lib/jsonstore");

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "aurora-owner-"));

test("a store in a folder owned by another live process writes nothing, flush included", async () => {
  const dir = tmp();
  // a stand-in "server": a live child process whose pid owns the folder
  const holder = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"], { stdio: "ignore" });
  try {
    fs.writeFileSync(path.join(dir, jsonstore.OWNER_FILE), JSON.stringify({ pid: holder.pid, at: new Date().toISOString() }));
    const file = path.join(dir, "thing.json");
    fs.writeFileSync(file, JSON.stringify({ who: "household" }));
    const s = new jsonstore.JsonStore(file, { who: "default" });
    assert.equal(s.data.who, "household", "reading is fine");
    s.data = { who: "test fixture" };
    s.save();
    s.flush();
    await s.idle();
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).who, "household", "the owner's file is untouched");
  } finally {
    holder.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("with no live owner (a dead pid), writes go ahead as before", async () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, jsonstore.OWNER_FILE), JSON.stringify({ pid: 999999, at: "x" }));
    const file = path.join(dir, "thing.json");
    const s = new jsonstore.JsonStore(file, { n: 0 });
    s.data.n = 5;
    s.flush();
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).n, 5);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("loading profiles.js arms no write", () => {
  const r = spawnSync(process.execPath, ["-e", `
    const p = require(${JSON.stringify(path.join(ROOT, "src", "profiles.js"))});
    const st = p._internals.store;
    process.stdout.write(JSON.stringify({ timer: !!st.saveTimer, dirty: !!st.dirty }));
  `], { encoding: "utf8", timeout: 60000, env: { ...process.env, AURORA_DATA_DIR: tmp() } });
  const out = JSON.parse((r.stdout || "").trim().split("\n").pop());
  assert.equal(out.timer, false, "no save armed at load");
  assert.equal(out.dirty, false);
});

// ---- a claim left behind (a power cut; Windows shut down), its number another program's now

const saves = (dir) => {
  const file = path.join(dir, "thing.json");
  const s = new jsonstore.JsonStore(file, { n: 0 });
  s.data.n = 5;
  s.flush();
  jsonstore._internals.instances.delete(s);
  return fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).n === 5;
};

test("a folder that cannot be claimed at the start (a full disk) is claimed as soon as it can be", async () => {
  const dir = tmp();
  const usual = fs.writeFileSync, said = [], warn = console.error, log = console.log;
  let full = true;
  fs.writeFileSync = (f, ...rest) => {
    if (full && String(f).endsWith(jsonstore.OWNER_FILE)) throw Object.assign(new Error("ENOSPC: no space left on device, write"), { code: "ENOSPC" });
    return usual(f, ...rest);
  };
  console.error = (...a) => said.push(a.join(" "));
  console.log = (...a) => said.push(a.join(" "));
  const file = path.join(dir, jsonstore.OWNER_FILE);
  try {
    jsonstore.claimWhenPossible(dir, 20);
    await new Promise((r) => setTimeout(r, 150));
    assert.equal(fs.existsSync(file), false);
    assert.equal(said.length, 1, "said once, not at every try");
    full = false;
    for (let i = 0; i < 100 && !fs.existsSync(file); i++) await new Promise((r) => setTimeout(r, 20));
    assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).pid, process.pid);
    const { mtimeMs } = fs.statSync(file);
    await new Promise((r) => setTimeout(r, 100));
    assert.equal(fs.statSync(file).mtimeMs, mtimeMs, "and then left alone");
  } finally {
    fs.writeFileSync = usual; console.error = warn; console.log = log;
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a claim from before the machine was started again holds nobody up, though its number is alive", () => {
  const dir = tmp();
  try {
    fs.writeFileSync(path.join(dir, jsonstore.OWNER_FILE), JSON.stringify({ pid: process.ppid, at: new Date().toISOString(), up: os.uptime() + 3600 }));
    assert.ok(saves(dir), "the household's changes are written");
    assert.ok(jsonstore.claimOwnership(dir), "and the folder is the new server's");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a claim whose number is another program's now holds nobody up", async () => {
  const dir = tmp();
  const win = process.platform === "win32";
  const other = win ? spawn("ping", ["-n", "60", "127.0.0.1"], { stdio: "ignore", windowsHide: true }) : spawn("sleep", ["60"], { stdio: "ignore" });
  try {
    await new Promise((r) => other.once("spawn", r));
    fs.writeFileSync(path.join(dir, jsonstore.OWNER_FILE), JSON.stringify({ pid: other.pid, at: new Date().toISOString(), up: 1, exe: "node.exe", ...(win ? {} : { born: "another-boot/1" }) }));
    assert.ok(saves(dir));
  } finally {
    other.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a server that runs is known by its claim: another process writes nothing", async () => {
  const dir = tmp();
  const server = spawn(process.execPath, ["-e", `
    require(${JSON.stringify(path.join(ROOT, "src", "lib", "jsonstore.js"))}).claimOwnership(${JSON.stringify(dir)});
    console.log("claimed"); setTimeout(() => {}, 60000);
  `], { stdio: ["ignore", "pipe", "ignore"], windowsHide: true });
  try {
    await new Promise((r) => server.stdout.on("data", (b) => { if (/claimed/.test(b)) r(); }));
    assert.equal(saves(dir), false);
    assert.throws(() => jsonstore.claimOwnership(dir), /another Aurora/);
    // …and one that starts beside it does not lie in wait for the folder: a server that is only being
    // restarted gets it back
    const warn = console.error;
    console.error = () => {};
    try { jsonstore.claimWhenPossible(dir, 20); } finally { console.error = warn; }
    server.kill();
    await new Promise((r) => server.once("exit", r));
    await new Promise((r) => setTimeout(r, 2300)); // (who owns a folder is remembered for two seconds)
    // (stopped with a signal the server takes its claim along; Windows ends it without a word, and it stays)
    let claim = null;
    try { claim = JSON.parse(fs.readFileSync(path.join(dir, jsonstore.OWNER_FILE), "utf8")); } catch (e) { assert.equal(e.code, "ENOENT"); }
    assert.notEqual(claim && claim.pid, process.pid);
  } finally {
    server.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
