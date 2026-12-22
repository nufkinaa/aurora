// An iPhone re-reads the playlist of a film that is being converted, and gives
// the stream up for dead when that list stops growing. The encoder is paused
// far ahead of its reader, so the list an Apple player is shown must go on
// growing while it sleeps (media/remux.js, EDGE_HOLD).
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const remux = require("../src/media/remux");
const pp = require("../src/lib/procpause");

const listOf = (n, dur) => "#EXTM3U\n#EXT-X-PLAYLIST-TYPE:EVENT\n" + Array.from({ length: n }, (_, i) => `#EXTINF:${dur.toFixed(6)},\nseg${String(i).padStart(5, "0")}.ts\n`).join("");
const count = (text) => (text.match(/#EXTINF/g) || []).length;

// A film being converted, a phone watching it: seconds of clock, one at a time.
// `phone(t, shown)` → the newest piece it has asked for by then.
const play = async ({ dur, speed, seconds, phone, segs = 2000 }) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-steady-"));
  const jobs = remux._internals.jobs;
  const real = { s: pp.suspend, r: pp.resume, now: Date.now };
  let clock = 1.8e12;
  Date.now = () => clock;
  pp.suspend = async () => true;
  pp.resume = async () => true;
  const job = { proc: { pid: 4242 }, done: false, dir, readSeg: -1, paused: false, leadLow: true, lastAccess: Infinity };
  jobs.set(dir, job);
  let made = 1;
  let shown = 0;
  let grewAt = clock;
  let whole = "";
  let written = 0;
  const out = { stillFor: 0, pauses: 0, maxAhead: 0, sizes: [] };
  try {
    for (let t = 0; t < seconds; t++) {
      clock += 1000;
      if (!job.paused) made = Math.min(segs, made + speed / dur);
      if (Math.floor(made) !== written) {
        written = Math.floor(made);
        whole = listOf(written, dur);
        fs.writeFileSync(path.join(dir, "index.m3u8"), whole);
      }
      const n = count(remux.steadyPlaylist(dir, whole, clock));
      assert.ok(n >= shown, "a list never loses a piece");
      if (n > shown) { shown = n; grewAt = clock; }
      out.stillFor = Math.max(out.stillFor, (clock - grewAt) / 1000);
      const r = phone(t, shown);
      if (r > job.readSeg) job.readSeg = r;
      const was = job.paused;
      while (job.pacing) await new Promise((r) => setImmediate(r)); // (the list's own look at the pace)
      await remux.pace(job);
      if (job.paused && !was) out.pauses++;
      out.maxAhead = Math.max(out.maxAhead, Math.floor(made) - 1 - job.readSeg);
      out.sizes.push(n);
    }
    return out;
  } finally {
    Date.now = real.now; pp.suspend = real.s; pp.resume = real.r;
    jobs.delete(dir);
    fs.rmSync(dir, { recursive: true, force: true });
  }
};

for (const dur of [2, 3.84, 6, 10]) {
  test(`pieces of ${dur} s: the list keeps growing through every pause of the encoder`, async () => {
    // a phone that holds a minute of film and asks for the next piece as it plays
    const r = await play({ dur, speed: 4, seconds: 200 + 45 * dur, phone: (t, shown) => Math.min(shown - 1, Math.floor((t + 60) / dur)) });
    assert.ok(r.pauses >= 1, "the encoder was paused in this run (or it proves nothing)");
    assert.ok(r.stillFor <= dur + 1, `the list stood still for ${r.stillFor} s`);
  });
}

test("a phone that fetches in bursts, half a minute apart, still sees a growing list", async () => {
  const dur = 2;
  const r = await play({ dur, speed: 4, seconds: 400, phone: (t, shown) => Math.min(shown - 1, Math.floor((Math.floor(t / 30) * 30 + 60) / dur)) });
  assert.ok(r.pauses >= 2);
  assert.ok(r.stillFor <= dur + 1, `the list stood still for ${r.stillFor} s`);
});

test("a film left on pause is not converted to its end", async () => {
  const dur = 2;
  const r = await play({ dur, speed: 8, seconds: 1000, phone: (t, shown) => Math.min(shown - 1, 30) });
  assert.ok(r.maxAhead * dur <= 600 + 60 * dur, `${r.maxAhead * dur} s made ahead of a paused viewer`);
});

test("a finished conversion, and a list that is not ours, are given whole", () => {
  const dir = path.join(os.tmpdir(), "aurora-steady-none");
  const text = listOf(80, 2);
  assert.equal(remux.steadyPlaylist(dir, text), text);
  remux._internals.jobs.set(dir, { proc: null, done: true, dir, readSeg: 0 });
  try { assert.equal(remux.steadyPlaylist(dir, `${text}#EXT-X-ENDLIST\n`), `${text}#EXT-X-ENDLIST\n`); } finally { remux._internals.jobs.delete(dir); }
});

test("who gets the steady list: Apple's own players, nobody else", () => {
  const yes = [
    "AppleCoreMedia/1.0.0.22C152 (iPhone; U; CPU OS 18_2 like Mac OS X; en_us)",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Mobile/15E148 Safari/604.1",
    "Mozilla/5.0 (iPhone; CPU iPhone OS 18_2 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0 Mobile/15E148 Safari/604.1",
    "AppleCoreMedia/1.0.0.21L227 (Apple TV; U; CPU OS 17_2 like Mac OS X; en_us)",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.2 Safari/605.1.15",
  ];
  const no = [
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36",
    "AuroraTV/5.9.17 (Linux;Android 14) AndroidXMedia3/1.8.0",
    "", undefined,
  ];
  for (const ua of yes) assert.equal(remux.isApplePlayer(ua), true, ua);
  for (const ua of no) assert.equal(remux.isApplePlayer(ua), false, String(ua));
});

test("a job made a second time says so: its stamp changes, and a finished one has none", () => {
  const dir = path.join(os.tmpdir(), "aurora-stamp-none");
  const jobs = remux._internals.jobs;
  assert.equal(remux.jobStamp(dir), null);
  try {
    jobs.set(dir, { proc: {}, done: false, dir, startedAt: 1000 });
    assert.equal(remux.jobStamp(dir), 1000);
    jobs.set(dir, { proc: {}, done: false, dir, startedAt: 2000 });
    assert.equal(remux.jobStamp(dir), 2000);
    jobs.set(dir, { proc: null, done: true, dir, startedAt: 2000 });
    assert.equal(remux.jobStamp(dir), null);
  } finally { jobs.delete(dir); }
});
