// Update check: is there something newer on GitHub, and does this process run what
// is on disk? Read-only, silent when offline. (Updating is an action:
// lib/adminactions.js.)
//
// "Different sha" is NOT enough: a server may run commits that are not pushed yet.
// The remote sha counts as an update only when it is NOT an ancestor of local HEAD.
const { execFile } = require("child_process");
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..", "..");
const CACHE_MS = 60 * 60 * 1000;
const RETRY_MS = 5 * 60 * 1000; // GitHub could not be asked: tried again sooner

let cache = { at: 0, head: "", result: null };

// The sha this PROCESS was started from, captured once at boot (server.js calls
// captureBoot() from its listen callback). After a pull, HEAD on disk moves but this
// does not: that difference is the admin's "restart to apply".
let runningSha = null;
const captureBoot = () =>
  git(["rev-parse", "HEAD"]).then((sha) => {
    if (sha) runningSha = sha;
  });

// Never let git open a credential prompt: with nothing cached, ls-remote would pop a
// dialog on the server's desktop and hang the request until somebody dismisses it
// (the timeout kills git.exe, but the prompt's stdio keeps the callback waiting).
const GIT_ENV = { ...process.env, GIT_TERMINAL_PROMPT: "0", GCM_INTERACTIVE: "never" };

const git = (args, timeout = 5000) =>
  new Promise((resolve) => {
    execFile("git", args, { cwd: ROOT, timeout, env: GIT_ENV, windowsHide: true }, (err, out) =>
      resolve(err ? null : String(out).trim()),
    );
  });

// exit 0 → ancestor (we already have it); anything else → we don't. One that was
// stopped for taking too long has said neither: that is an error, asked again soon.
const isAncestor = (sha) =>
  new Promise((resolve, reject) => {
    execFile(
      "git",
      ["merge-base", "--is-ancestor", sha, "HEAD"],
      { cwd: ROOT, timeout: 5000, env: GIT_ENV, windowsHide: true },
      (err) => (err && err.killed ? reject(err) : resolve(!err)),
    );
  });

// Moves with every pull and commit (git's own list of where HEAD has been): looked at without starting git.
const headMark = () => {
  try { const st = fs.statSync(path.join(ROOT, ".git", "logs", "HEAD")); return `${st.mtimeMs}:${st.size}`; } catch { return ""; }
};
// (a pull since then changes the whole answer: nothing newer any more, and a restart to do)
const fresh = () => !!cache.result && Date.now() - cache.at < (cache.result.error ? RETRY_MS : CACHE_MS) && headMark() === cache.head;
let asking = null; // one question to GitHub at a time, shared by whoever asks
const check = async (force = false) => {
  if (!force && fresh()) return cache.result;
  asking = asking || ask().finally(() => { asking = null; });
  return asking;
};
// What is known this moment, for a page that must not wait for GitHub (null: nothing
// yet). An answer older than an hour is asked for again behind it.
const known = () => {
  if (!fresh()) check().catch(() => {});
  return cache.result;
};
const ask = async () => {
  const head = headMark();
  const result = {
    checkedAt: Date.now(),
    available: false,
    local: null,
    remote: null,
    running: null,
    restartNeeded: false,
    error: null,
  };
  try {
    result.local = await git(["rev-parse", "HEAD"]);
    // ls-remote lists the remote's refs without fetching an object. It uses the
    // machine's own git credentials, so it works on a private repo too, and it has no
    // API rate limit.
    const out = await git(["ls-remote", "origin", "refs/heads/master"], 10000);
    const m = out && out.match(/^([0-9a-f]{40})/);
    if (!m) throw new Error("no remote ref");
    result.remote = m[1];
    if (result.local && result.remote && result.local !== result.remote) {
      result.available = !(await isAncestor(result.remote));
    }
  } catch {
    result.error = "offline"; // silent per spec — the UI shows nothing scary
  }
  // Running-vs-disk is a local fact: it must survive the offline path above, or "you
  // pulled but the old code is still serving" would vanish when GitHub is unreachable.
  result.running = runningSha;
  if (!result.local) result.local = await git(["rev-parse", "HEAD"]);
  result.restartNeeded = !!(runningSha && result.local && runningSha !== result.local);
  cache = { at: Date.now(), head, result };
  return result;
};

// package-lock.json is the one file a server changes by itself: `npm install`
// rewrites it (another npm version, --omit=dev), and then every pull stops with
// "your local changes would be overwritten". So before a pull, and after an install,
// it is put back to the committed version. ONLY this file, a constant path: any
// other changed file still stops the pull, as it should. Resolves a sentence, or ""
// when the file was clean.
const LOCK = "package-lock.json";
const resetLock = (root = ROOT) =>
  new Promise((resolve) => {
    execFile("git", ["status", "--porcelain", "--", LOCK], { cwd: root, timeout: 15000, env: GIT_ENV, windowsHide: true }, (err, out) => {
      if (err || !/^.M/m.test(String(out || ""))) return resolve("");
      execFile("git", ["checkout", "--", LOCK], { cwd: root, timeout: 15000, env: GIT_ENV, windowsHide: true }, (err2) =>
        resolve(err2
          ? `Could not put ${LOCK} back: ${err2.message}`
          : `${LOCK} had changes from npm install on this server; put back to the committed version.`),
      );
    });
  });

module.exports = { check, known, resetLock, captureBoot, _internals: { git, isAncestor } };
