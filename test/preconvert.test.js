// Play-ready copies: made only where they will be used, never by default.
const test = require("node:test");
const assert = require("node:assert");
const { _internals: p } = require("../src/media/preconvert");

const base = { enabled: true, ffmpeg: true, video: { codec: "hevc", bitDepth: 10 }, liveEncodes: 3, folderBytes: 1e9, capBytes: 8e9 };

test("made when the file needs it AND this household's devices have needed live encodes", () => {
  assert.equal(p.decide(base).make, true);
});

test("plain 8-bit H.264 never gets a copy; 10-bit H.264 can", () => {
  assert.equal(p.decide({ ...base, video: { codec: "h264", bitDepth: 8 } }).make, false);
  assert.equal(p.decide({ ...base, video: { codec: "h264" } }).make, false);
  assert.equal(p.decide({ ...base, video: { codec: "h264", bitDepth: 10 } }).make, true);
});

test("no evidence of live encodes here → nothing is made, whatever the codec", () => {
  assert.equal(p.decide({ ...base, liveEncodes: 0 }).make, false);
});

test("a nearly full copies folder, no ffmpeg, or the switch off: nothing is made", () => {
  assert.equal(p.decide({ ...base, folderBytes: 7e9 }).make, false);
  assert.equal(p.decide({ ...base, ffmpeg: false }).make, false);
  assert.equal(p.decide({ ...base, enabled: false }).make, false);
});

test("a file that hasn't been probed yet is asked about again, not skipped", () => {
  const d = p.decide({ ...base, video: null });
  assert.equal(d.make, false);
  assert.equal(d.retry, true);
});

test("in the first days of a month, the last month's live encodes still count (the numbers start again with every month)", async (t) => {
  const fs = require("fs");
  const path = require("path");
  const usage = require("../src/lib/usage");
  const S = (name) => require(`../src/media/${name}`);
  const DAY = 24 * 3600 * 1000;
  const first = new Date("2026-12-02T18:00:00Z").getTime();
  const play = (t0, kind, p2) => `${JSON.stringify({ profile: "p", sid: "s", device: "tv", app: "tv", events: [{ n: "play", t: t0, p: { ms: 4000, path: p2, kind } }] })}\n`;
  const file = path.join(usage.DIR, "events-2026-11.jsonl");
  fs.mkdirSync(usage.DIR, { recursive: true });
  t.after(() => fs.rmSync(file, { force: true }));
  t.mock.timers.enable({ apis: ["Date"], now: first });
  Object.defineProperty(require("../src/config"), "ffmpegAvailable", { value: true });
  t.mock.method(S("scanner"), "resolve", () => ({ kind: "video", path: "film.mkv" }));
  t.mock.method(S("metadata"), "getCached", () => ({ video: { codec: "hevc", bitDepth: 10 } }));
  const made = [];
  t.mock.method(S("offline"), "prepare", (id) => { made.push(id); return { state: "queued" }; });
  const landed = async (id) => { await require("../src/media/preconvert").consider(id); };

  await landed("no-file");
  fs.writeFileSync(file, play(first - 31 * DAY - 1, "library", "h264") + play(first - DAY, "torrent", "h264") + play(first - DAY, "library", "copy"));
  await landed("nobody needed one");
  assert.deepEqual(made, []);
  fs.appendFileSync(file, play(first - 3 * DAY, "library", "h264-720"));
  await landed("needed three days ago");
  assert.deepEqual(made, ["needed three days ago"]);
});
