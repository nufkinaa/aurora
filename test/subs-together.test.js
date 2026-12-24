// A film's own subtitles are read out of the whole film: by the player that asked for one
// (media/subtitles.js extractEmbedded), and in the background, for the language of an unnamed
// track or a sidecar's timing (extractAll). A film that has just landed gets both at once.
// ffmpeg is a stand-in here that writes the first half of each file when it starts and the
// rest when the test says so.
const { test, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");
const cp = require("child_process");

const config = require("../src/config");
const was = { cache: config.CACHE_DIR, ffmpeg: config.ffmpegAvailable, spawn: cp.spawn };
const HEAD = "WEBVTT\n\n00:01.000 --> 00:02.000\nfirst line\n\n";
const TAIL = "00:03.000 --> 00:04.000\nlast line\n\n";
const runs = [];
const fakeSpawn = (_cmd, args) => {
  const p = new EventEmitter();
  Object.assign(p, { stdout: new PassThrough(), stderr: new PassThrough(), files: args.filter((_, i) => args[i - 1] === "-y"), pid: 0 });
  const fds = p.files.map((f) => fs.openSync(f, "w"));
  const say = (text) => { for (const fd of fds) fs.writeSync(fd, text); if (args.at(-1) === "-" || args.includes("-")) p.stdout.write(text); };
  const end = (code) => { if (p.over) return; p.over = true; for (const fd of fds) fs.closeSync(fd); p.stdout.end(); p.stderr.end(); setImmediate(() => p.emit("close", code)); };
  p.kill = () => { end(null); return true; };
  p.finish = () => { say(TAIL); end(0); };
  say(HEAD);
  runs.push(p);
  return p;
};

let tmp, subtitles;
const film = (name) => { const f = path.join(tmp, name); fs.writeFileSync(f, name); return f; };
const soon = () => new Promise((r) => setTimeout(r, 30));
before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-subs2-"));
  config.CACHE_DIR = path.join(tmp, "cache");
  config.ffmpegAvailable = true;
  cp.spawn = fakeSpawn;
  delete require.cache[require.resolve("../src/media/subtitles")];
  subtitles = require("../src/media/subtitles");
  Object.assign(subtitles._deps, { textTracks: () => [0, 1], lower: () => {} });
});
after(() => {
  cp.spawn = was.spawn;
  config.CACHE_DIR = was.cache;
  config.ffmpegAvailable = was.ffmpeg;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

test("a player's read is under way: the background takes its tracks from it and does not read the film again", async () => {
  runs.length = 0;
  const f = film("one.mp4");
  const seen = subtitles.vttText({ videoPath: f, trackIndex: 0, original: true });
  await soon();
  const known = subtitles.extractAll(f, [0, 1]);
  await soon();
  assert.equal(runs.length, 1, "one read of the film");
  runs[0].finish();
  assert.equal(await seen, HEAD + TAIL);
  assert.deepEqual(await known, { 0: HEAD + TAIL, 1: HEAD + TAIL });
});

test("the background is reading: a player's subtitle does not wait for it, and neither writes into the other's files", async () => {
  runs.length = 0;
  const f = film("two.mp4");
  let given = 0;
  const known = subtitles.extractAll(f, [0, 1], { spawned: () => given++ });
  await soon();
  assert.equal(runs.length, 1);
  const seen = subtitles.vttText({ videoPath: f, trackIndex: 1, original: true });
  await soon();
  assert.equal(runs.length, 2, "a read of its own, at once");
  assert.ok(runs[0].over, "the background's has stopped");
  assert.deepEqual(runs[1].files.filter((x) => runs[0].files.includes(x)), []);
  runs[1].finish();
  assert.equal(await seen, HEAD + TAIL);
  assert.deepEqual(await known, { 0: HEAD + TAIL, 1: HEAD + TAIL });
  assert.equal(runs.length, 2, "and the background needed no second one");
  assert.equal(given, 1);
});
