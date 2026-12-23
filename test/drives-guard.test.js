// Before a file on a network drive is served (src/lib/drives guard): many people at once, and
// a drive that hung before and is back.
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-drives-guard-"));
process.env.AURORA_DRIVES_EXTRA = JSON.stringify([{ path: dir, network: true }]);
const drives = require("../src/lib/drives");
const { _internals: I } = drives;
Object.assign(drives.deps, { windowsDisks: async () => "[]", readMountinfo: () => "", announce: () => {}, titlesUnder: () => 0, watchingNow: () => 1 });
Object.assign(drives.limits, { guardTimeoutMs: 60, checkTimeoutMs: 20000 });
after(() => { drives.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
const files = Array.from({ length: 30 }, (_, i) => path.join(dir, `film ${i}.mkv`));
const free = async () => { for (let i = 0; i < 400 && drives.isDown(files[0]); i++) await new Promise((r) => setTimeout(r, 25)); };
const keep = setInterval(() => {}, 50); // (the guard's own timer does not hold a process open)
after(() => clearInterval(keep));

test("thirty people at once on a drive that answers: nobody is refused", async () => {
  await I.refreshMounts();
  let out = 0;
  let most = 0;
  drives.deps.stat = async () => { most = Math.max(most, ++out); await new Promise((r) => setTimeout(r, 5)); out--; return {}; };
  const answers = await Promise.all(files.map((f, i) => drives.guard(f, `person ${i}`)));
  assert.deepEqual(answers.filter((a) => !a.ok), []);
  assert.ok(most <= 4, `${most} looks at the drive at once`);
});

test("four looks that hung, then came back: the drive's films play again", { timeout: 60000 }, async () => {
  for (let i = 0; i < 4; i++) {
    let wake;
    drives.deps.stat = () => new Promise((r) => { wake = r; });
    assert.equal((await drives.guard(files[i], "a")).code, "drive-down");
    await free(); // (the check asks the drive again, and it answers)
    assert.equal(drives.isDown(files[0]), false);
    wake({});
  }
  drives.deps.stat = async () => ({});
  assert.deepEqual(await drives.guard(files[9], "b"), { ok: true });
});

test("everybody who waits on a look that hangs gets the answer at the same moment", { timeout: 60000 }, async () => {
  drives.deps.stat = () => new Promise(() => {});
  const t0 = Date.now();
  const answers = await Promise.all(files.slice(0, 12).map((f) => drives.guard(f, "a")));
  assert.ok(answers.every((a) => a.code === "drive-down"));
  assert.ok(Date.now() - t0 < 3000);
  await free();
});
