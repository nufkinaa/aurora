// The film's drive drops out while a producer (media/jit.js) reads: ffmpeg ends as if the film
// ended there, twice at the same place (what was read before comes out of the system's memory).
// The film was then declined for good, as one whose index lies. Real ffmpeg on the first half
// of a film; the words it adds for a drive are put in here.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const media = require("./support/media");
const config = require("../src/config");

let out = false; // the drive is out
const spawn = cp.spawn; // (before jit.js takes its own reference)
cp.spawn = (cmd, args, o) => {
  const child = spawn(cmd, args, o);
  if (out && cmd === config.FFMPEG) setImmediate(() => child.stderr.emit("data", Buffer.from("Error demuxing input file 0: Input/output error\n")));
  return child;
};
const jit = require("../src/media/jit");

test("a drive that drops out does not make the film one that cannot be cut", { skip: media.skip, timeout: 60000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-jitout-"));
  jit._internals.setDeclinedFile(path.join(dir, "declined.json"));
  const film = fs.readFileSync(media.steady());
  const file = path.join(dir, "film.mkv");
  const d = path.join(dir, "job");
  const key = `out-${process.pid}`;
  try {
    const table = await jit.tableFor(key, media.rangeOf(film), film.length);
    const entry = { key, table: table.table, durationSec: table.durationSec };
    const input = { url: file, extra: [], fmt: null };
    fs.writeFileSync(file, film.subarray(0, film.length >> 1));
    out = true;
    const last = table.table.length - 1;
    assert.ok(await jit.ensureSegment(d, jit.jobFor(d, entry), input, 0), "what was read before it is there");
    for (let k = 1, got = true; got && k <= last; k++) got = await jit.ensureSegment(d, jit.jobFor(d, entry), input, k);
    assert.equal(jit.declinedReason(key), null);
    // the drive is back
    out = false;
    fs.writeFileSync(file, film);
    assert.ok(await jit.ensureSegment(d, jit.jobFor(d, entry), input, last));
  } finally {
    jit._internals.dropJob(d);
    await media.remove(dir);
    jit._internals.setDeclinedFile(path.join(os.tmpdir(), "aurora-jit-declined-test.json"));
  }
});
