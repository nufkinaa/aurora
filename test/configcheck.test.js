// lib/configcheck.js and lib/resources.js — config.json checked at boot, and
// what the machine gives the server (the checks on the Health card).
const test = require("node:test");
const assert = require("node:assert/strict");

const configcheck = require("../src/lib/configcheck");
const resources = require("../src/lib/resources");

// ---------- config.json at boot ----------
test("config: unknown keys are warned (with a guess), bad values refused with the default named", () => {
  const cfg = {
    port: 4000, scanIntervalMinutes: "10", torrents: "false", prewarmStream: false,
    rateLimits: "sometimes", libraries: { movies: ["D:/M"], shows: "D:/S" }, _comment: "x",
    tmdbApiKey: 12345, http: { headersTimeoutSec: 5 },
  };
  const r = configcheck.check(cfg, { apply: true, log: false });
  const by = Object.fromEntries(r.problems.map((p) => [p.key, p]));
  assert.equal(by.prewarmStream.level, "warn");
  assert.match(by.prewarmStream.message, /did you mean "prewarmStreams"/);
  assert.equal(by.scanIntervalMinutes.level, "warn", "a number in quotes still works: a warning");
  assert.equal(by.torrents.level, "refused", '"false" in quotes would have meant ON');
  assert.match(by.torrents.message, /default: true/);
  assert.equal(by.rateLimits.level, "refused");
  assert.equal(by.libraries.level, "refused");
  assert.equal(by.tmdbApiKey.level, "refused");
  assert.ok(!by.tmdbApiKey.message.includes("12345"), "a secret's value is never repeated");
  assert.ok(!("_comment" in by) && !("http" in by) && !("port" in by));
  // refused keys are gone: their defaults apply
  assert.ok(!("torrents" in cfg) && !("rateLimits" in cfg) && !("libraries" in cfg));
  assert.equal(cfg.port, 4000);
});

test("config: the shapes this repo documents pass (config.example.json)", () => {
  const ex = JSON.parse(require("fs").readFileSync(require("path").join(__dirname, "..", "config.example.json"), "utf8"));
  assert.deepEqual(configcheck.check(ex, { log: false }).problems, []);
});

// ---------- the machine ----------

test("config: the settings of the server round's other lanes are checked too", () => {
  const ok = configcheck.check({ powerProfile: "low", hwEncode: "auto", hwEncodeSessions: 2, torrentUploadKBps: -1, jitCacheGB: 5, diskTypes: { "E:/": "hdd" } });
  assert.deepEqual(ok.problems, []);
  const bad = configcheck.check({ powerProfile: "turbo", hwEncode: 3 });
  assert.deepEqual(bad.refused.sort(), ["hwEncode", "powerProfile"]);
});

test("resources: the open-file limit is read from /proc/self/limits and sets maxConnections", () => {
  const limits = "Limit                     Soft Limit           Hard Limit           Units\nMax open files            1024                 524288               files\n";
  const realPlatform = process.platform;
  Object.defineProperty(process, "platform", { value: "linux" });
  try {
    assert.deepEqual(resources.fdLimit(() => limits), { soft: 1024, hard: 524288 });
  } finally {
    Object.defineProperty(process, "platform", { value: realPlatform });
  }
  assert.equal(resources.maxConnectionsFor({ soft: 1024 }), 768);
  assert.equal(resources.maxConnectionsFor({ soft: Infinity }), null);
  assert.equal(resources.maxConnectionsFor(null), null);
});

test("resources: memory available is MemAvailable on Linux (not the cache-blind freemem)", () => {
  const realPlatform = process.platform;
  Object.defineProperty(process, "platform", { value: "linux" });
  try {
    assert.equal(resources.memAvailable(() => "MemTotal:       16000000 kB\nMemFree:          200000 kB\nMemAvailable:    9000000 kB\n"), 9000000 * 1024);
  } finally {
    Object.defineProperty(process, "platform", { value: realPlatform });
  }
  assert.ok(resources.memAvailable() > 0, "this machine's own reading");
});

test("resources: the checks list Node, disk and config", () => {
  resources._internals.reset();
  const s = resources.status();
  const ids = s.checks.map((c) => c.id);
  assert.ok(ids.includes("node") && ids.includes("config") && ids.includes("memory"));
  if (process.platform === "linux") assert.ok(ids.includes("files"), "the open-file limit is read on Linux");
  assert.ok(["ok", "warn", "critical"].includes(s.worst));
});

test("config: a mail password written into config.json is refused, and not repeated in the log", () => {
  const r = configcheck.check({ passwordReset: { email: { smtp: { pass: "made-up-secret", host: "h", user: "u" } } } }, { apply: false });
  assert.match(JSON.stringify(r), /AURORA_SMTP_PASSWORD/);
  assert.doesNotMatch(JSON.stringify(r), /made-up-secret/);
});

// config.js as a server's start reads it: a home of its own, a process of its own
const readBack = (text, names, env = "") => {
  const fs = require("fs"), os = require("os"), path = require("path");
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-config-"));
  try {
    fs.writeFileSync(path.join(home, "config.json"), text);
    fs.writeFileSync(path.join(home, ".env"), env);
    const src = `const c = require(${JSON.stringify(path.join(__dirname, "..", "src", "config"))}); process.stdout.write("\\n@" + JSON.stringify(${JSON.stringify(names)}.map((n) => c[n])));`;
    const out = require("child_process").execFileSync(process.execPath, ["-e", src], { env: { ...process.env, AURORA_HOME: home }, stdio: ["ignore", "pipe", "ignore"], windowsHide: true }).toString();
    return JSON.parse(out.slice(out.lastIndexOf("\n@") + 2));
  } finally { fs.rmSync(home, { recursive: true, force: true }); }
};

test("config: \"hwEncode\": false switches the graphics card off", () => {
  assert.deepEqual(readBack('{"hwEncode": false}', ["HW_ENCODE"]), [false]);
  assert.deepEqual(readBack("{}", ["HW_ENCODE"]), ["auto"]);
});

test("config: a file saved by Notepad or PowerShell with a byte order mark is read, not thrown away", () => {
  assert.deepEqual(readBack('\uFEFF{"adminPassword": "made-up", "port": 4123}', ["ADMIN_PASSWORD", "PORT"]), ["made-up", 4123]);
});

test("config: files written with PowerShell's \">\" (two bytes a letter) are read", () => {
  const wide = (s) => Buffer.from("\uFEFF" + s, "utf16le");
  assert.deepEqual(readBack(wide('{"port": 4123, "adminName": "אליה"}'), ["PORT", "ADMIN_NAME", "ADMIN_PASSWORD"], wide("AURORA_ADMIN_PASSWORD=made-up\r\n")), [4123, "אליה", "made-up"]);
});

test("config: a number in quotes is used, as the log says", () => {
  assert.deepEqual(readBack('{"downloadMinFreePercent": "20", "port": "4123"}', ["DOWNLOAD_MIN_FREE_PERCENT", "PORT"]), [20, 4123]);
});

test("config: every setting docs/configuration.md lists is known (\"sqlite\": false was called one that does nothing)", () => {
  const doc = require("fs").readFileSync(require("path").join(__dirname, "..", "docs", "configuration.md"), "utf8").split("## `.env`")[0];
  const listed = [...doc.matchAll(/^\| `([A-Za-z0-9]+)/gm)].map((m) => m[1]);
  assert.ok(listed.includes("sqlite") && listed.length > 20);
  assert.deepEqual(listed.filter((k) => !configcheck.SCHEMA[k]), []);
});
