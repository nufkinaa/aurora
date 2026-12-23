// The life of a converted stream's folder (src/media/remux.js): who may still be reading it when
// its ffmpeg dies, is killed, is told to stop, or was finished before the server started again;
// and films without sound. Real ffmpeg.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const http = require("http");

const remux = require("../src/media/remux");
const disk = require("../src/lib/disk");
const media = require("./support/media");
const { jobs, failed } = remux._internals;

const O = { skip: media.skip, timeout: 60000 };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (fn, what) => {
  for (let i = 0; i < 600; i++) { if (fn()) return; await wait(50); }
  assert.fail(`never: ${what}`);
};
let n = 0;
const newId = () => `life${process.pid.toString(36)}${n++}`;
const listOf = (dir) => fs.readFileSync(path.join(dir, "index.m3u8"), "utf8");
const pieces = (dir) => listOf(dir).match(/seg\d+\.ts/g) || [];
const mtime = (film) => fs.statSync(film).mtimeMs;
// (an encode left running takes the next test's place)
test.afterEach(async () => {
  for (const j of [...jobs.values()]) if (j.proc) { const p = j.proc; require("../src/lib/children").killNow(p); await new Promise((r) => (p.exitCode != null ? r() : p.once("close", r))); }
  failed.clear();
});

const long = (name, ...sound) => media.film(name, [...media.picture(120, "640x360", "24", "testsrc2"), ...media.tone(120), ...media.x264(48, 2), ...media.AC3]);

test("a film with no sound at all is copied and converted like any other", O, async () => {
  const mute = media.film("mute.mkv", [...media.picture(20), ...media.x264(48)]);
  for (const vcodec of ["copy", "h264"]) {
    const dir = await remux.ensure(mute, newId(), { vcodec, ss: 4, seek: true });
    await until(() => /ENDLIST/.test(listOf(dir)), "made to its end");
    assert.ok(pieces(dir).length > 1);
  }
});

test("left and opened again at once at the same second: a stream of its own, not the one being cleared away", O, async () => {
  const film = long("long.mkv");
  const id = newId();
  const o = { vcodec: "h264", ss: 10, seek: true, viewer: "s:a" };
  const dir = await remux.ensure(film, id, o);
  const first = jobs.get(dir);
  assert.ok(first.proc, "still being made");
  assert.equal(remux.release(id, mtime(film), "s:a"), 1);
  assert.equal(await remux.ensure(film, id, o), dir);
  assert.equal(await remux.ensure(film, id, { ...o, seek: false }), dir, "and their player gets the list of it, now, not in 5 s");
  await wait(600);
  const now = jobs.get(dir);
  assert.ok(now && now !== first, "a job of its own");
  assert.ok(pieces(dir).every((f) => remux.filePath(path.basename(dir), f)), "and all its pieces are there");
});

test("the same, while a piece of the old one is still being read (Windows gives no folder away then)", O, async () => {
  const film = long("long.mkv");
  const id = newId();
  const o = { vcodec: "h264", ss: 10, seek: true, viewer: "s:a" };
  const dir = await remux.ensure(film, id, o);
  const { renameSync } = fs;
  let held = 2;
  fs.renameSync = (from, to) => {
    if (from === dir && held-- > 0) throw Object.assign(new Error("EPERM: operation not permitted, rename"), { code: "EPERM" });
    return renameSync(from, to);
  };
  try {
    remux.release(id, mtime(film), "s:a");
    assert.equal(await remux.ensure(film, id, o), dir);
    await wait(1500);
    assert.ok(jobs.get(dir)?.proc || /ENDLIST/.test(listOf(dir)), "it goes on being made");
    assert.ok(pieces(dir).every((f) => remux.filePath(path.basename(dir), f)));
  } finally { fs.renameSync = renameSync; }
});

test("jumped on before the first picture was there: whoever asked for the place before is told so, not left waiting for 20 s", O, async () => {
  const film = long("long.mkv");
  const id = newId();
  const asked = Date.now();
  const before = assert.rejects(remux.ensure(film, id, { vcodec: "h264", ss: 20, seek: true, viewer: "s:a" }), /superseded/);
  await remux.ensure(film, id, { vcodec: "h264", ss: 40, seek: true, viewer: "s:a" });
  await before;
  assert.ok(Date.now() - asked < 10000);
});

test("ffmpeg killed from outside (the system out of memory) or crashed: what is left is no whole film", O, async () => {
  const film = long("long.mkv");
  const id = newId();
  const dir = await remux.ensure(film, id, { vcodec: "h264", ss: 0, seek: true });
  const { proc } = jobs.get(dir);
  process.kill(proc.pid, "SIGKILL");
  await until(() => proc.exitCode != null || proc.signalCode != null, "it ends");
  await wait(300);
  if (fs.existsSync(dir)) assert.doesNotMatch(listOf(dir), /ENDLIST/);
  remux.touch(id, mtime(film), "h264", 0, null, 0, "s:a", "seg99999.ts"); // (its reader is through)
  await assert.rejects(remux.ensure(film, id, { vcodec: "h264", ss: 0 }), { status: 404 }, "a player that waits at its end is told");
  assert.equal(await remux.ensure(film, id, { vcodec: "h264", ss: 0, seek: true }), dir);
  assert.ok(jobs.get(dir)?.proc && jobs.get(dir).proc !== proc, "asked for by a person, it is made again");
});

test("a film with a damaged spot: whoever watches minutes before it sees them, and is told at the spot", O, async () => {
  const file = path.join(os.tmpdir(), `aurora-spot-${process.pid}.mp4`);
  const bytes = Buffer.from(fs.readFileSync(media.film("whole.mp4", [...media.picture(120, "640x360", "24", "testsrc2"), ...media.tone(120), ...media.x264(48, 2), ...media.AC3])));
  bytes.fill(0, bytes.length >> 1, (bytes.length >> 1) + 300000);
  fs.writeFileSync(file, bytes);
  try {
    const id = newId();
    const ask = (seek) => remux.ensure(file, id, { vcodec: "copy", ss: 4, seek });
    const dir = await ask(true);
    const read = (f) => { remux.touch(id, mtime(file), "copy", 4, null, 0, "s:a", f); return remux.filePath(path.basename(dir), f); };
    assert.ok(read("seg00000.ts"));
    await until(() => jobs.get(dir)?.proc == null, "ffmpeg gives up at the spot");
    await wait(400);
    const all = pieces(dir);
    assert.ok(all.length > 5);
    for (const f of all) {
      assert.equal(await ask(false), dir, `the list, before ${f}`);
      assert.ok(read(f), f);
    }
    await assert.rejects(ask(false), { status: 404 });
    await assert.rejects(ask(true).then(async (d) => { await until(() => jobs.get(d)?.proc == null, "again"); return ask(true); }), { status: 404 }, "a person's jump tries once more, and no more");
  } finally { fs.rmSync(file, { force: true, maxRetries: 5, retryDelay: 200 }); }
});

test("made before the server started again: still somebody's film", O, async () => {
  const film = media.minute();
  const id = newId();
  const dir = await remux.ensure(film, id, { vcodec: "copy", ss: 20, seek: true });
  await until(() => jobs.get(dir)?.proc == null, "made");
  for (const again of [() => remux.ensure(film, id, { vcodec: "copy", ss: 20 }), async () => remux.touch(id, mtime(film), "copy", 20, null, 0, "s:a", "seg00001.ts")]) {
    jobs.delete(dir); // (the new process knows of none)
    await again();
    await remux.sweepIdle();
    assert.ok(remux.filePath(path.basename(dir), "seg00001.ts"), "nobody clears it away under its reader");
  }
  jobs.delete(dir);
  await remux.sweepIdle();
  assert.equal(remux.filePath(path.basename(dir), "seg00001.ts"), null, "read by nobody: cleared as always");
});

test("the disk runs full while somebody watches: theirs goes on, only a new one is refused", O, async () => {
  const film = long("long.mkv");
  const id = newId();
  const dir = await remux.ensure(film, id, { vcodec: "h264", ss: 30, seek: true });
  const { free } = disk._internals;
  const was = free.get(remux.HLS_ROOT);
  free.set(remux.HLS_ROOT, { bytes: 1.5e9, at: Date.now() + 60000, refreshing: false });
  try {
    assert.equal(await remux.ensure(film, id, { vcodec: "h264", ss: 30 }), dir);
    await assert.rejects(remux.ensure(film, id, { vcodec: "h264", ss: 60, seek: true }), /disk is nearly full/);
    assert.ok(jobs.get(dir)?.proc || /ENDLIST/.test(listOf(dir)), "and the refusal ended nothing");
    // …until there is hardly room to save anything in: then one ends, for the room its folder takes
    const other = path.join(remux.HLS_ROOT, `${newId()}-1`);
    jobs.set(other, { proc: { once() {}, kill() {} }, dir: other });
    const running = () => [...jobs.values()].filter((j) => j.proc).length;
    const all = running();
    remux._internals.keepRoom();
    assert.equal(running(), all);
    free.set(remux.HLS_ROOT, { bytes: 0.5e9, at: Date.now() + 60000, refreshing: false });
    remux._internals.keepRoom();
    remux._internals.keepRoom();
    assert.equal(running(), all - 1, "one, and then it is waited for");
    jobs.delete(other);
  } finally { was ? free.set(remux.HLS_ROOT, was) : free.delete(remux.HLS_ROOT); }
});

test("a film nobody has looked at yet, or a better one put in its place: its own channels from the first list on, and on its own clock", O, async () => {
  const better = media.film("new.ts", [...media.picture(30), ...media.tone(30), ...media.x264(48), "-c:a", "ac3", "-ac", "6", "-output_ts_offset", "100", "-f", "mpegts"]);
  const film = path.join(os.tmpdir(), `aurora-new-${process.pid}.ts`);
  const id = newId();
  const app = require("express")();
  require("../src/media/scanner").resolve = (i) => (i === id ? { kind: "video", path: film } : null);
  app.use(require("../src/routes/stream"));
  const server = http.createServer(app);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    for (const before of [null, media.film("old.ts", [...media.picture(30), ...media.tone(30), ...media.x264(48), "-c:a", "ac3", "-ac", "2", "-f", "mpegts"])]) {
      if (before) {
        fs.copyFileSync(before, film);
        await require("../src/media/metadata").probeAsync(film);
      }
      fs.copyFileSync(better, film);
      fs.utimesSync(film, 1.7e9, 1.7e9 + (before ? 60 : 0));
      const r = await fetch(`http://127.0.0.1:${server.address().port}/stream/transcode/${id}/8/index.m3u8?v=copy&snd=mc&seek=1`);
      assert.match(await r.text(), /seg00000\.ts\?v=copy&snd=mc/);
      const at = Number(r.headers.get("x-aurora-base"));
      assert.ok(at > 4 && at < 9, `it begins at ${at} s of the film`);
    }
  } finally {
    await new Promise((r) => { server.closeAllConnections(); server.close(r); });
    fs.rmSync(film, { force: true, maxRetries: 5, retryDelay: 200 });
  }
});
