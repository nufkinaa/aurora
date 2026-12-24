// The update checker's git plumbing. The network half is deliberately not
// tested (offline = silent), but the ancestor logic is what keeps elia's
// local-until-approved commits from reading as "update available" — pin it.
const test = require("node:test");
const assert = require("node:assert");

const { _internals } = require("../src/lib/updatecheck");
const { git, isAncestor } = _internals;

test("git plumbing resolves HEAD", async () => {
  const head = await git(["rev-parse", "HEAD"]);
  assert.match(head, /^[0-9a-f]{40}$/);
});

test("a parent commit IS an ancestor (up to date / ahead → no update)", async (t) => {
  const parent = await git(["rev-parse", "HEAD~1"]);
  if (!parent) {
    // GitHub Actions checks out a SHALLOW clone (depth 1) — HEAD has no
    // parent there. The ancestor semantics are still pinned by the
    // HEAD-of-itself and unknown-sha tests below.
    t.skip("shallow clone: HEAD~1 does not exist");
    return;
  }
  assert.match(parent, /^[0-9a-f]{40}$/);
  assert.equal(await isAncestor(parent), true);
});

test("HEAD is an ancestor of itself (identical → no update)", async () => {
  const head = await git(["rev-parse", "HEAD"]);
  assert.equal(await isAncestor(head), true);
});

test("an unknown sha is NOT an ancestor (a commit we lack → update)", async () => {
  assert.equal(await isAncestor("0123456789abcdef0123456789abcdef01234567"), false);
});

// package-lock.json changed by `npm install` on a server blocked every pull
// (elia, 2026-11-20, nufurora). resetLock puts back ONLY that file.
test("resetLock puts back a package-lock.json changed on the server, and nothing else", async () => {
  const fs = require("node:fs");
  const os = require("node:os");
  const path = require("node:path");
  const { execFileSync } = require("node:child_process");
  const { resetLock } = require("../src/lib/updatecheck");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-lock-"));
  const g = (...a) => execFileSync("git", a, { cwd: dir, stdio: "pipe" });
  try {
    g("init", "-q");
    g("config", "user.email", "t@example.invalid");
    g("config", "user.name", "t");
    g("config", "core.autocrlf", "false");
    fs.writeFileSync(path.join(dir, "package-lock.json"), '{"v":1}\n');
    fs.writeFileSync(path.join(dir, "other.js"), "a\n");
    g("add", ".");
    g("commit", "-q", "-m", "c");
    assert.equal(await resetLock(dir), "", "clean: nothing to say");
    fs.writeFileSync(path.join(dir, "package-lock.json"), '{"v":2}\n');
    fs.writeFileSync(path.join(dir, "other.js"), "changed by hand\n");
    const note = await resetLock(dir);
    assert.match(note, /package-lock\.json .*put back/);
    assert.equal(fs.readFileSync(path.join(dir, "package-lock.json"), "utf8"), '{"v":1}\n');
    assert.equal(fs.readFileSync(path.join(dir, "other.js"), "utf8"), "changed by hand\n", "any other file is left alone");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the Pull and Install actions put package-lock.json back, and only it", () => {
  const { ACTIONS } = require("../src/lib/adminactions")._internals;
  const pull = ACTIONS.find((a) => a.id === "git-pull");
  const install = ACTIONS.find((a) => a.id === "npm-install");
  assert.deepEqual(pull.steps[0].args, ["checkout", "--", "package-lock.json"]);
  assert.deepEqual(pull.steps[1].args, ["pull", "--ff-only", "origin", "master"]);
  assert.deepEqual(install.steps[install.steps.length - 1].args, ["checkout", "--", "package-lock.json"]);
});

// The hour the answer is kept for. A git that is made up: what is on the disk, what GitHub has.
const withGit = (t) => {
  const cp = require("node:child_process");
  const file = require.resolve("../src/lib/updatecheck");
  const real = cp.execFile;
  const fs = require("node:fs"), stat = fs.statSync;
  const now = { disk: "a".repeat(40), github: "a".repeat(40), asked: 0 };
  fs.statSync = (p, ...a) => (/[\\/]\.git[\\/]logs[\\/]HEAD$/.test(String(p)) ? { mtimeMs: 1, size: parseInt(now.disk[0], 16) } : stat(p, ...a));
  cp.execFile = (cmd, args, opts, done) => {
    if (args[0] === "rev-parse") return setImmediate(done, null, `${now.disk}\n`);
    if (args[0] === "ls-remote") { now.asked++; return setImmediate(done, now.github ? null : new Error("no line"), now.github ? `${now.github}\trefs/heads/master\n` : ""); }
    if (args[0] === "merge-base") return setImmediate(done, now.slow ? Object.assign(new Error("Command failed"), { killed: true, signal: "SIGTERM", code: null }) : args[2] === now.disk || args[2] === now.had ? null : new Error("1"));
    throw new Error(args.join(" "));
  };
  delete require.cache[file];
  const lib = require(file);
  t.after(() => { cp.execFile = real; fs.statSync = stat; delete require.cache[file]; });
  return { now, lib };
};

test("pulled by hand and not restarted: said at the next look, not an hour later", async (t) => {
  const { now, lib } = withGit(t);
  await lib.captureBoot();
  now.github = "b".repeat(40);
  let r = await lib.check();
  assert.deepEqual([r.available, r.restartNeeded], [true, false]);
  await lib.check();
  assert.equal(now.asked, 1, "GitHub is asked once an hour");
  now.disk = now.github;
  lib.known(); // (the admin's Home does not wait for it: asked behind this look, there at the next)
  r = await lib.check();
  assert.deepEqual([r.available, r.restartNeeded, r.local], [false, true, now.disk]);
  assert.equal(lib.known(), r);
  assert.equal(now.asked, 2);
});

test("a pull moves the mark the hour hangs on", (t) => {
  const { execFileSync } = require("node:child_process");
  const os = require("node:os"), fs = require("node:fs"), path = require("node:path");
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-pull-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const git = (cwd, ...a) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", ...a], { cwd, stdio: "pipe" });
  const [from, here] = ["from", "here"].map((d) => path.join(dir, d));
  fs.mkdirSync(from);
  git(from, "init", "-q", "-b", "master");
  git(from, "commit", "-q", "--allow-empty", "-m", "one");
  git(dir, "clone", "-q", from, here);
  const mark = () => { const st = fs.statSync(path.join(here, ".git", "logs", "HEAD")); return `${st.mtimeMs}:${st.size}`; };
  const one = mark();
  git(from, "commit", "-q", "--allow-empty", "-m", "two");
  git(here, "pull", "-q", "--ff-only", "origin", "master");
  assert.notEqual(mark(), one);
});

test("GitHub out of reach once: asked again in minutes, not in an hour", async (t) => {
  const { now, lib } = withGit(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  now.github = null;
  assert.equal((await lib.check()).error, "offline");
  await lib.check();
  assert.equal(now.asked, 1, "not at every look");
  now.github = "b".repeat(40);
  t.mock.timers.tick(6 * 60 * 1000);
  const r = await lib.check();
  assert.deepEqual([r.error, r.available], [null, true]);
});

test("commits of its own, and git too slow to say so on a busy machine: no new version is announced", async (t) => {
  const { now, lib } = withGit(t);
  t.mock.timers.enable({ apis: ["Date"], now: 1e12 });
  now.github = now.had = "b".repeat(40); // (in this server's history already)
  now.slow = true;
  assert.equal((await lib.check()).available, false);
  now.slow = false;
  t.mock.timers.tick(6 * 60 * 1000);
  const r = await lib.check();
  assert.deepEqual([r.available, r.error], [false, null]);
});
