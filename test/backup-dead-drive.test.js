// A backup location on a drive that has stopped answering (a NAS that is switched off,
// mounted "hard": a file call there never returns). The backup beside the data is made all
// the same, the admin hears about the second one, and the daily round goes on.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const nas = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-backup-nas-"));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: nas, network: true }]);
const config = require("../src/config");
const backup = require("../src/lib/backup");
const drives = require("../src/lib/drives");
const health = require("../src/lib/health");

Object.assign(backup._internals.live.patience, { times: 3, gapMs: 20 });
let off = false;
let slow = 0; // so many times more it says nothing, and is there
Object.assign(drives.deps, {
  windowsDisks: async () => "[]",
  readMountinfo: () => "",
  announce: () => {},
  ask: async () => (off || slow-- > 0 ? { ok: false, timeout: true } : { ok: true, result: { total: 1e12, free: 5e11, used: 5e11, roots: {} } }),
});
// what a hard mount does with a call while the other side is off
for (const name of ["mkdir", "copyFile", "readdir", "readFile", "stat", "open"]) {
  const real = fs.promises[name];
  fs.promises[name] = (...a) => (off && a.slice(0, 2).some((p) => typeof p === "string" && p.startsWith(nas)) ? new Promise(() => {}) : real(...a));
}
const told = [];
health.raise = (id, level, message) => told.push({ id, level, message });
health.clear = () => {};
after(() => { drives.stop(); fs.rmSync(nas, { recursive: true, force: true }); });

const answered = (p) => {
  let t;
  return Promise.race([p.then((v) => v, (e) => ({ threw: e.message })), new Promise((r) => { t = setTimeout(() => r("no answer"), 40000); })]).finally(() => clearTimeout(t));
};

test("the second location's drive is off: the backup is made, said, and tomorrow's is made too", async () => {
  fs.mkdirSync(config.DATA_DIR, { recursive: true });
  fs.writeFileSync(path.join(config.DATA_DIR, "profiles.json"), JSON.stringify({ profiles: [{ id: "p1", name: "Noa" }], state: {} }));
  config.BACKUP_DIR = path.join(config.DATA_DIR, "backups");
  config.BACKUP_MIRROR_DIR = path.join(nas, "aurora");

  const first = await answered(backup.createNow());
  assert.equal(first.mirror && first.mirror.ok, true, JSON.stringify(first));

  await new Promise((r) => setTimeout(r, 1100)); // (a snapshot is named by its second)
  off = true;
  const r = await answered(backup.runDaily());
  assert.match(String(r), /^aurora-backup-/, "the daily backup came to an end");
  assert.equal(backup._internals.live.last.mirror.ok, false);
  assert.deepEqual(told.map((x) => [x.id, x.level]), [["backup-mirror", "warn"]]);
  assert.match(told[0].message, /its drive does not answer/);
  assert.equal(backup._internals.live.running, null, "the next one can start");

  assert.match(String(await answered(backup.drillIfDue())), /restores: 1 profile/, "a restore is tried from the backups beside the data");
  off = false;
});

test("a drive that was slow to answer once is written to all the same", async () => {
  await new Promise((r) => setTimeout(r, 1100));
  told.length = 0;
  slow = 2;
  const r = await answered(backup.createNow());
  assert.equal(r.mirror && r.mirror.ok, true, JSON.stringify(r));
  assert.deepEqual(told, []);
});

test("the backup folder itself is on a drive that is off: said, not waited for", async () => {
  config.BACKUP_DIR = path.join(nas, "main");
  config.BACKUP_MIRROR_DIR = null;
  off = true;
  told.length = 0;
  const r = await answered(backup.createNow());
  assert.match(String(r.threw), /does not answer/);
  assert.deepEqual(told.map((x) => [x.id, x.level]), [["backup-failed", "critical"]]);
  assert.match(String((await answered(backup.drillNow())).threw), /does not answer/);
  off = false;
  assert.equal((await answered(backup.createNow())).ok, true, "back again");
});
