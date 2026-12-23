// Subtitles that are pictures (a disc's) are read into text by a reader that knows English. It has
// to be given the film's English track: French or Hebrew letters read as English ones are noise,
// and that noise was then the film's subtitle.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const H = require("./support/home")({ autoOcrSubtitles: true });

const spawned = [];
require("child_process").spawn = (_, args) => {
  spawned.push(args);
  const p = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {}, pid: 0 });
  setTimeout(() => { p.emit("exit", 1); p.emit("close", 1); }, 5);
  return p;
};
Object.defineProperty(H.config, "ocrAvailable", { value: true });
const metadata = H.S("media/metadata");
const ocr = H.S("media/ocr");

const readTrack = async (name, subtitleStreams) => {
  const film = path.join(H.movies, name);
  fs.writeFileSync(film, "film");
  metadata.getCached = () => ({ subtitleStreams: subtitleStreams.map((s, index) => ({ index, text: false, ...s })) });
  const over = new Promise((r) => ocr.events.on("job", (j) => { if (j.name === name && j.status !== "started") r(); }));
  spawned.length = 0;
  ocr.enqueue(film, name);
  await over;
  assert.equal(spawned[0][1], film);
  return spawned[0][2] || "0"; // (what the reader takes when not told)
};

test("the English track is read, wherever it stands, and the whole one before the forced lines", async () => {
  assert.equal(await readTrack("Disc.mkv", [{ language: "fre" }, { language: "heb" }, { language: "eng" }]), "2");
  assert.equal(await readTrack("Forced first.mkv", [{ language: "eng", forced: true }, { language: "eng" }]), "1");
});

test("no English track, or none named: the first, as before", async () => {
  assert.equal(await readTrack("Unnamed.mkv", [{ language: null }, { language: null }]), "0");
  assert.equal(await readTrack("Danish.mkv", [{ language: "dan" }, { language: "swe" }]), "0");
});
