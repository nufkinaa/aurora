// Root helper scripts the server runs through sudo (scripts/nufurora/*-helper):
// asking one, reading its answer, and the commands that install it once.
"use strict";
const fs = require("fs");
const os = require("os");
const { execFile } = require("child_process");

const serverUser = () => { try { return os.userInfo().username; } catch { return process.env.USER || ""; } };

// sudo -n never asks for a password: without the sudoers line it fails at once.
// execFile, never a shell. A timeout sends SIGTERM (sudo passes it on; the
// helper puts back what it was half-way through).
const run = (helper, args, timeoutMs) => new Promise((resolve) => {
  execFile("sudo", ["-n", helper, ...args], { timeout: timeoutMs, killSignal: "SIGTERM", windowsHide: true, maxBuffer: 1 << 20 }, (err, stdout, stderr) => {
    resolve({
      code: err ? (typeof err.code === "number" ? err.code : 1) : 0,
      spawnError: err && typeof err.code === "string" ? err.code : null,
      killed: !!(err && err.killed),
      stdout: String(stdout || ""),
      stderr: String(stderr || ""),
    });
  });
});

// The helper answers with one JSON line: { ok, … }.
const parse = (stdout) => {
  const lines = String(stdout || "").trim().split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    try { const o = JSON.parse(lines[i]); if (o && typeof o === "object" && "ok" in o) return o; } catch {}
  }
  return null;
};

// run()'s result as an answer:
// { ok: true, json } | { ok: false, json?, code?, error } | { missing: "sudo", error }
const answerOf = (r, ms) => {
  const j = parse(r.stdout);
  if (j) return j.ok ? { ok: true, json: j } : { ok: false, json: j, code: j.code || null, error: j.error || "the helper refused" };
  if (r.spawnError === "ENOENT") return { missing: "sudo", error: "sudo is not on this server." };
  if (/password is required|not allowed to|may not run|a terminal is required|not in the sudoers/i.test(r.stderr)) return { missing: "sudo", error: "The sudo rule for the helper is not installed." };
  if (r.killed) return { ok: false, error: `the helper did not finish in ${Math.round(ms / 1000)} s` };
  return { ok: false, error: (r.stderr.trim().split(/\r?\n/).pop() || `the helper gave no answer (exit ${r.code})`).slice(0, 300) };
};

const shq = (p) => (/^[A-Za-z0-9._/-]+$/.test(p) ? p : `'${String(p).replace(/'/g, "'\\''")}'`);
// The two commands that install a helper: the script itself, then its sudo rule.
const setup = ({ user, from, helper, sudoers }) => {
  const u = /^[a-z_][a-z0-9_.-]{0,31}$/i.test(user) ? user : "elia";
  return {
    user: u,
    commands: [
      `sudo install -o root -g root -m 0755 ${shq(from)} ${helper}`,
      `t=$(mktemp) && echo '${u} ALL=(root) NOPASSWD: ${helper}' > "$t" && sudo visudo -cf "$t" && sudo install -o root -g root -m 0440 "$t" ${sudoers}; rm -f "$t"`,
    ],
  };
};
// The VERSION=n line of a helper script's text, or null.
const versionOf = (text) => { const m = /^VERSION=(\d+)/m.exec(String(text || "")); return m ? Number(m[1]) : null; };
const textOf = (file) => { try { return fs.readFileSync(file, "utf8"); } catch { return null; } };

module.exports = { serverUser, run, parse, answerOf, setup, versionOf, textOf };
