// The idle reaper (media/jit.js): a film nobody has asked anything of for two and a half minutes is
// forgotten, and what lies in its folder stays, also when nobody came for it this time.
//   node -r ./test/support/setup.js --test test/jit-idle.test.js
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");

// (its timer, to be rung here)
const timers = [];
const real = global.setInterval;
global.setInterval = (fn, ms, ...a) => { timers.push({ fn, ms }); return real(fn, ms, ...a); };
const jit = require("../src/media/jit");
global.setInterval = real;
const { sigOf, MADE, jobs } = jit._internals;
const reap = () => timers.filter((t) => t.ms === 30000).forEach((t) => t.fn());
const settle = () => new Promise((r) => setTimeout(r, 150));

const table = { key: "idle-1", table: [{ start: 0, dur: 6 }, { start: 6, dur: 6 }], durationSec: 12 };
const input = { url: "film.mkv", extra: [], fmt: null, audio: 0 };

test("a film's kept pieces outlive a hint nobody followed, as they do a viewer who left", async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitidle-"));
  try {
    const kept = (name) => {
      const dir = path.join(tmp, name);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(jit.segPath(dir, 0, null), "piece");
      fs.writeFileSync(path.join(dir, MADE), JSON.stringify({ algo: 2, sig: sigOf(input) }));
      return dir;
    };
    const [asked, hinted, broken] = ["asked", "hinted", "broken"].map(kept);
    assert.ok(await jit.ensureSegment(asked, jit.jobFor(asked, table), input, 0));
    jit.jobFor(hinted, table); // (looked at, and nothing asked of it)
    jit.jobFor(broken, table).broken = "the index lied";
    reap();
    assert.equal([asked, hinted, broken].every((d) => jobs.has(d)), true, "not idle yet");
    for (const d of [asked, hinted, broken]) jobs.get(d).lastAccess = Date.now() - 151000;
    reap();
    await settle();
    assert.equal([asked, hinted, broken].some((d) => jobs.has(d)), false);
    assert.ok(fs.existsSync(jit.segPath(asked, 0, null)));
    assert.ok(fs.existsSync(jit.segPath(hinted, 0, null)));
    assert.equal(fs.existsSync(jit.segPath(broken, 0, null)), false, "a film that broke keeps nothing");
  } finally {
    for (const d of [...jobs.keys()]) if (d.startsWith(tmp)) jit._internals.dropJob(d);
    await settle();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
