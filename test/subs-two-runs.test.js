// The background reads a new film's subtitles (their language, their timing) while somebody
// starts the film and turns one on: two runs of ffmpeg over the same track, side by side. ffmpeg is
// played here, so that each does its part at a set moment.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const { PassThrough } = require("stream");

const runs = [];
require("child_process").spawn = (_, args) => {
  const p = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough(), kill() {}, pid: 0 });
  const file = args.at(-1) === "-" ? null : fs.openSync(args.at(-1), "w");
  runs.push({
    write: (text) => (file == null ? p.stdout.write(text) : fs.writeSync(file, text)),
    end: () => { if (file == null) p.stdout.end(); else fs.closeSync(file); setImmediate(() => p.emit("close", 0)); },
  });
  return p;
};
const H = require("./support/home")();
Object.defineProperty(H.config, "ffmpegAvailable", { value: true });
const subtitles = H.S("media/subtitles");
subtitles._deps.lower = () => {};

const cue = (n) => `00:0${n}.000 --> 00:0${n}.900\nline ${n}\n\n`;
const TEXT = ["WEBVTT\n\n" + cue(1), cue(2), cue(3), cue(4)];
const a_moment = () => new Promise((r) => setTimeout(r, 60));
const ask = (film) => new Promise((done) => {
  const res = Object.assign(new PassThrough(), { setHeader() {}, headersSent: true, sendFile: (f) => done(fs.readFileSync(f, "utf8")) });
  let all = "";
  res.on("data", (d) => { all += d; }).on("end", () => done(all));
  subtitles.serveEmbedded(film, 0, res);
});

test("both have the whole track, whoever is ready first, and so has the next one who asks", async () => {
  const film = path.join(H.movies, "New.mkv");
  fs.writeFileSync(film, "film");
  const background = subtitles.extractAll(film, [0]);
  await a_moment();
  runs[0].write(TEXT[0] + TEXT[1]);
  const viewer = ask(film);
  await a_moment();
  runs[1].write(TEXT[0]);
  await a_moment();
  runs[0].write(TEXT[2] + TEXT[3]);
  runs[0].end();
  assert.deepEqual(await background, { 0: TEXT.join("") });
  assert.equal(await ask(film), TEXT.join(""), "the next one, while the first still reads");
  runs[1].write(TEXT.slice(1).join(""));
  runs[1].end();
  assert.equal(await viewer, TEXT.join(""));
  assert.equal(await ask(film), TEXT.join(""));
  assert.equal(runs.length, 2);
  assert.deepEqual(fs.readdirSync(path.join(H.config.CACHE_DIR, "vtt")).filter((f) => !f.endsWith(".vtt")), []);
});
