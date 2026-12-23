// What the background does once per film and remembers (media/subaudio.js: a subtitle lined up
// with the film's sound; media/ocr.js: a disc's picture subtitles read into text). A try that
// failed for a reason that passes (the drive sent nothing for a while, the memory was full)
// was remembered like an answer: that film's subtitle stayed out of time, or missing, for good.
"use strict";
const { test, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const H = require("./support/home")({ autoOcrSubtitles: true });

const DAY = 24 * 3600 * 1000;
const realNow = Date.now;
let ahead = 0;
Date.now = () => realNow() + ahead;
after(() => { Date.now = realNow; });
const file = (name, text = "x") => { const f = path.join(H.movies, name); fs.writeFileSync(f, text); return f; };
const until = async (what) => { while (!what()) await new Promise((r) => setTimeout(r, 5)); };

test("a subtitle whose film could not be listened to: again a day later, three times in all", async () => {
  const subaudio = H.S("media/subaudio");
  const { deps } = subaudio._internals;
  let listened = 0;
  let broken = true;
  deps.speech = () => ({
    timeline: async () => { listened++; if (broken) throw new Error("ffmpeg sent nothing for 180 s and was stopped"); return { speech: new Uint8Array(1) }; },
    alignInWorker: async () => ({ verdict: "moved", apply: true, scale: 1, plan: { scale: 1, parts: [{ offset: 2 }] }, r: 1, z: 30 }),
  });
  const srt = Array.from({ length: 30 }, (_, i) => `${i + 1}\n00:00:${i + 10},000 --> 00:00:${i + 10},900\nline ${i}\n`).join("\n");
  const look = async (name) => { subaudio.enqueue({ video: file(name), subs: [{ kind: "file", path: file(`${name}.Hebrew.srt`, srt) }] }); await until(subaudio.idle); };
  const film = path.join(H.movies, "film.mkv");
  const sub = { kind: "file", path: `${film}.Hebrew.srt` };
  const again = async () => { subaudio.enqueue({ video: film, subs: [sub] }); await until(subaudio.idle); };

  await look("film.mkv");
  assert.equal(listened, 1);
  await again();
  assert.equal(listened, 1, "not with every rescan");
  ahead += DAY + 1000;
  broken = false;
  await again();
  assert.equal(listened, 2);
  assert.ok(subaudio.planFor(sub), "the subtitle is in time");

  // a film that never can be read is left alone in the end
  broken = true;
  listened = 0;
  await look("broken.mkv");
  for (let i = 0; i < 6; i++) { ahead += DAY + 1000; subaudio.enqueue({ video: path.join(H.movies, "broken.mkv"), subs: [{ kind: "file", path: path.join(H.movies, "broken.mkv.Hebrew.srt") }] }); await until(subaudio.idle); }
  assert.equal(listened, 3);
});

test("picture subtitles that could not be read: again a day later, three times in all", async () => {
  ahead = 0; // (ocr.js writes the hour with new Date(), which this file does not move)
  const runs = [];
  require("child_process").spawn = (_, args) => {
    runs.push(path.basename(args[1]));
    const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {}, pid: 0 });
    setTimeout(() => { p.emit("exit", 1); p.emit("close", 1); }, 5);
    return p;
  };
  Object.defineProperty(H.config, "ocrAvailable", { value: true });
  delete require.cache[require.resolve("../src/media/ocr")];
  const ocr = require("../src/media/ocr");
  let over = 0;
  ocr.events.on("job", (j) => { if (j.status !== "started") over++; });
  const film = file("disc.mkv");
  const rescan = async () => { const n = over; ocr.enqueue(film, "disc.mkv"); await Promise.race([until(() => over > n), new Promise((r) => setTimeout(r, 300))]); };
  await rescan();
  await rescan();
  assert.equal(runs.length, 1, "not with every rescan");
  for (let i = 0; i < 6; i++) { ahead += DAY + 1000; await rescan(); }
  assert.equal(runs.length, 3);
});
