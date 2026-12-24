// The TV build: the server announces what the APK really is, and says so
// when the APK, the notes file and the source disagree.
const test = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { _internals: t } = require("../src/lib/tvapp");
const apkinfo = require("../src/lib/apkinfo");

const apk = { versionName: "5.0.1", versionCode: 56 };
const src = (o = {}) => ({ versionName: "5.0.1", versionCode: 56, appVersion: "5.0.1", ...o });

test("everything in step: nothing to say", () => {
  assert.deepEqual(t.problemsOf(apk, { versionName: "5.0.1", notes: "x" }, src()), []);
});

test("a notes file ahead of the APK is the update-loop case, and is called out", () => {
  const p = t.problemsOf(apk, { versionName: "5.0.2" }, src());
  assert.equal(p.length, 1);
  assert.equal(p[0].level, "warn");
  assert.match(p[0].text, /says 5\.0\.2 but the APK on the server is 5\.0\.1/);
  assert.match(p[0].text, /never copied/);
});

test("source bumped but not rebuilt; version constant forgotten; build number not raised", () => {
  assert.match(t.problemsOf(apk, { versionName: "5.0.1" }, src({ versionName: "5.0.2", appVersion: "5.0.2", versionCode: 57 }))[0].text, /not rebuilt/);
  assert.match(t.problemsOf(apk, { versionName: "5.0.1" }, src({ appVersion: "5.0.0" }))[0].text, /APP_VERSION/);
  assert.match(t.problemsOf(apk, { versionName: "5.0.1" }, src({ versionCode: 57 }))[0].text, /build number/);
});

test("no APK is information, an unreadable one is a failure", () => {
  assert.equal(t.problemsOf({ error: "no APK has been published" }, null, src())[0].level, "info");
  assert.equal(t.problemsOf({ error: "the APK could not be read: bad" }, null, src())[0].level, "fail");
});

test("the published APK is readable and names its own version", { skip: !fs.existsSync(path.join(__dirname, "..", "public", "aurora-tv.apk")) }, () => {
  const info = apkinfo.read(path.join(__dirname, "..", "public", "aurora-tv.apk"));
  assert.equal(info.error, undefined);
  assert.match(info.versionName, /^\d+\.\d+/);
  assert.ok(info.versionCode > 0);
  assert.equal(info.package, "com.auroratv");
});

test("a file that is not an APK is an error, never a crash", () => {
  assert.match(apkinfo.read(__filename).error, /could not be read/);
});

test("an APK held for a moment (a virus scanner, too many open files) is asked again, not called broken until the next restart", async (ctx) => {
  const os = require("os");
  const releases = require("../src/lib/releases");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-held-"));
  ctx.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "public"));
  const apkPath = path.join(root, "public", "aurora-tv.apk");
  fs.writeFileSync(apkPath, require("./support/apk").apk({ versionName: "6.1.0", versionCode: 250, packageName: "com.auroratv" }));
  const app = t.appFor({ ...t.TV, apkPath, jsonPath: path.join(root, "none.json") });
  const entry = releases.RELEASES.find((e) => e.id === "tv");
  const open = fs.openSync;
  fs.openSync = (file, ...a) => { if (file === apkPath) throw Object.assign(new Error("EMFILE: too many open files, open"), { code: "EMFILE", syscall: "open" }); return open(file, ...a); };
  try {
    assert.equal(app.announcement(), null);
    assert.equal(releases.resolve(entry, { root }).state, "soon");
    assert.match(require("../src/lib/apksign").read(apkPath).error, /EMFILE/);
  } finally { fs.openSync = open; }
  assert.deepEqual(app.announcement(), { versionName: "6.1.0", versionCode: 250, sizeBytes: fs.statSync(apkPath).size });
  assert.equal(releases.resolve(entry, { root }).state, "available");
  assert.match(require("../src/lib/apksign").read(apkPath).error, /no APK Signing Block/, "read, and says what it is");
  while (!releases.checksumOf(apkPath)) await new Promise((r) => setTimeout(r, 5)); // (let go of the file)
});

test("what the admin and the healer ask about an app reads a little of the file, never the whole 50 MB on the event loop", (ctx) => {
  const os = require("os");
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-status-"));
  ctx.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const apkPath = path.join(root, "aurora-tv.apk");
  fs.writeFileSync(apkPath, require("./support/apk").apk({ versionName: "6.1.0", versionCode: 250, packageName: "com.auroratv" }));
  const real = fs.readFileSync;
  let whole = 0;
  fs.readFileSync = function (file, ...a) { if (file === apkPath) whole++; return real.call(this, file, ...a); };
  let s;
  try { s = t.appFor({ ...t.TV, apkPath, jsonPath: path.join(root, "none.json") }).status(); } finally { fs.readFileSync = real; }
  assert.equal(s.apk.versionName, "6.1.0");
  assert.equal(whole, 0);
});
