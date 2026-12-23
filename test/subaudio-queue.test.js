// Subtitles are lined up with what is said in the film, one film after another in the background
// (media/subaudio.js). A subtitle somebody has just fetched for the film they are watching goes
// first, also when that film was waiting in the long line already; and a result belongs to the
// files it was made from.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")({});
const subaudio = H.S("media/subaudio");
const { deps } = subaudio._internals;

const PLAN = { verdict: "moved", apply: true, scale: 1, plan: { scale: 1, parts: [{ offset: 2 }] }, r: 1, z: 30 };
let listened, during;
const file = (name, text = "x") => { const f = path.join(H.movies, name); fs.writeFileSync(f, text); return f; };
const srt = Array.from({ length: 30 }, (_, i) => `${i + 1}\n00:00:${String(i + 10)},000 --> 00:00:${String(i + 10)},900\nline ${i}\n`).join("\n");
const idle = async () => { while (!subaudio.idle()) await new Promise((r) => setTimeout(r, 5)); };

before(() => {
  deps.speech = () => ({
    timeline: async (video) => { listened.push(path.basename(video)); await during(video); return { speech: new Uint8Array(1) }; },
    alignInWorker: async () => ({ ...PLAN }),
  });
});

test("a subtitle fetched for a film that waits in the backlog: that film is next, with the new file", async () => {
  listened = [];
  let go;
  const first = new Promise((r) => { go = r; });
  during = () => first;
  const films = ["a.mkv", "b.mkv", "c.mkv", "d.mkv"].map((n) => file(n));
  const old = films.map((f) => ({ kind: "file", path: file(`${path.basename(f)}.English.srt`, srt) }));
  films.forEach((video, i) => subaudio.enqueue({ video, subs: [old[i]] }));
  const fresh = [3, 0].map((i) => ({ i, sub: { kind: "file", path: file(`${path.basename(films[i])}.Hebrew.srt`, srt) } }));
  // (the last in line, and the one being listened to)
  for (const { i, sub } of fresh) subaudio.enqueue({ video: films[i], subs: [old[i], sub], front: true });
  go();
  await idle();
  assert.deepEqual(listened, ["a.mkv", "a.mkv", "d.mkv", "b.mkv", "c.mkv"]);
  for (const { sub } of fresh) assert.ok(subaudio.planFor(sub), sub.path);
});

test("a film replaced while it was listened to: the old film's timing is not put on the new one", async () => {
  listened = [];
  const film = file("replaced.mkv");
  const sub = { kind: "file", path: file("replaced.Hebrew.srt", srt) };
  const later = (f) => fs.utimesSync(f, new Date(), new Date(Date.now() + 60000));
  during = async (video) => { if (listened.length === 1) later(video); };
  subaudio.enqueue({ video: film, subs: [sub] });
  await idle();
  assert.equal(subaudio.planFor(sub), null);
  subaudio.enqueue({ video: film, subs: [sub] });
  await idle();
  assert.equal(listened.length, 2, "listened to again");
  assert.ok(subaudio.planFor(sub));

  // the same with the button
  listened = [];
  await subaudio.resync({ videoPath: film, sub }).promise;
  assert.equal(subaudio.planFor(sub), null);
});
