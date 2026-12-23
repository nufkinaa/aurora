// The background reading of subtitle tracks nothing names (media/sublang.js): what is kept of
// it when the reading fails, and when the file changes while it is being read. The extraction
// (ffmpeg) is a stand-in, the queue, the store and the files are real.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const sublang = H.S("media/sublang");
const subtitles = H.S("media/subtitles");
const { store } = sublang._internals;
const dir = path.join(process.env.AURORA_HOME, "media", "movies");
const file = (name, text = "film") => { const p = path.join(dir, name); fs.writeFileSync(p, text); return p; };
const settle = async () => { for (let i = 0; i < 400 && !sublang.idle(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(sublang.idle()); };
const vtt = (line) => "WEBVTT\n\n" + Array.from({ length: 60 }, (_, i) => `00:${String(i).padStart(2, "0")}:01.000 --> 00:${String(i).padStart(2, "0")}:03.000\n${line}\n`).join("\n");
const ENG = vtt("I don't know what you want from me, but we have to go now.");
const yesterday = (key) => { store.data[key].at = new Date(Date.now() - 25 * 3600 * 1000).toISOString(); };

test("a film whose reading was cut short (the server stopped) is read again the next day, three times in all", async () => {
  const film = file("Cut.mkv");
  let asked = 0;
  subtitles.extractAll = async () => { asked++; return {}; }; // (a killed ffmpeg)
  const job = () => ({ kind: "video", path: film, indices: [0] });
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 1);
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 1, "not again at once: every pass over the library asks");
  yesterday(film);
  subtitles.extractAll = async () => { asked++; return { 0: ENG }; };
  sublang.enqueue(job());
  await settle();
  assert.equal(asked, 2);
  assert.equal(sublang.forVideo(film)[0].lang, "eng");
  assert.ok(sublang.known(film));

  // …and one that never works is left alone
  const broken = file("Broken.mkv");
  asked = 0;
  subtitles.extractAll = async () => { asked++; return {}; };
  for (let day = 0; day < 6; day++) {
    sublang.enqueue({ kind: "video", path: broken, indices: [0] });
    await settle();
    yesterday(broken);
  }
  assert.equal(asked, 3);
});

test("a sidecar is lined up the next day when the video's own track could not be read", async () => {
  const film = file("Line.mkv");
  const sub = file("Line.srt", ENG.replace("WEBVTT\n\n", ""));
  subtitles.extractAll = async () => ({});
  sublang.enqueue({ kind: "sync", path: film, ref: 0, subs: [sub] });
  await settle();
  assert.ok(sublang.syncKnown(sub, film));
  yesterday(`sync:${sub}`);
  assert.ok(!sublang.syncKnown(sub, film));
});

test("another copy that takes the film's place during the reading is read itself", async () => {
  const film = file("Swap.mkv");
  subtitles.extractAll = async () => {
    fs.writeFileSync(film, "another copy");
    fs.utimesSync(film, new Date(), new Date(Date.now() + 60 * 1000));
    return { 0: ENG };
  };
  sublang.enqueue({ kind: "video", path: film, indices: [0] });
  await settle();
  assert.equal(sublang.forVideo(film), null, "the old copy's language is not the new one's");
  assert.ok(!sublang.known(film));
});
