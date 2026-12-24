// A subtitle that takes minutes to make is made for the file it was read from. When that film
// is deleted or replaced meanwhile ("Get another version", the tidy-up), the finished subtitle
// must not be laid beside the new copy: it bears its name, and is timed for the old one.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { EventEmitter } = require("events");
const H = require("./support/home")({ autoOcrSubtitles: true, openrouterApiKey: "sk-test-not-a-key" });

// the reader of picture subtitles, as a stand-in: it writes its .srt when the test says so
let reader = null;
let noMemory = false; // (what Node does with ENOMEM on Linux and "UNKNOWN" on Windows: it throws)
require("child_process").spawn = (_, args) => {
  if (noMemory) throw Object.assign(new Error("spawn ENOMEM"), { code: "ENOMEM" });
  reader = Object.assign(new EventEmitter(), { stdout: new EventEmitter(), stderr: new EventEmitter(), kill() {}, pid: 0 });
  reader.finish = () => {
    fs.writeFileSync(args[1].replace(/\.mkv$/, ".srt"), "1\n00:00:01,000 --> 00:00:02,000\nold film\n");
    reader.emit("exit", 0);
    reader.emit("close", 0);
  };
  return reader;
};
Object.defineProperty(H.config, "ocrAvailable", { value: true });
const ocr = H.S("media/ocr");
const subai = H.S("media/subai");
const scanner = H.S("media/scanner");
const soon = () => new Promise((r) => setTimeout(r, 30));
// (the film's disk is looked at off this thread first: on a busy machine that takes what it takes)
const until = async (yes) => { for (let i = 0; i < 300 && !yes(); i++) await soon(); };
const mk = (name) => {
  const dir = path.join(H.movies, name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.mkv`), Buffer.alloc(40000, 1));
  return path.join(dir, `${name}.mkv`);
};
// the same name, another file (media/replace.js land)
const replaced = (film) => { fs.rmSync(film); fs.writeFileSync(film, Buffer.alloc(50000, 2)); fs.utimesSync(film, 1e9, 1e9); };

const ocrOf = async (film, meanwhile) => {
  const said = [];
  const on = (j) => said.push(j.status);
  ocr.events.on("job", on);
  reader = null;
  ocr.enqueue(film, path.basename(film));
  await until(() => reader);
  await meanwhile();
  reader.finish();
  await soon();
  ocr.events.off("job", on);
  return said;
};

test("picture subtitles read from a film that was replaced meanwhile are thrown away; the new film is read for itself", async () => {
  const film = mk("Disc (2001)");
  assert.deepEqual(await ocrOf(film, () => replaced(film)), ["started", "failed"]);
  assert.deepEqual(fs.readdirSync(path.dirname(film)), ["Disc (2001).mkv"]);
  assert.deepEqual(await ocrOf(film, () => {}), ["started", "done"]);
  assert.ok(fs.existsSync(film.replace(/mkv$/, "srt")));
});

test("…and from an episode that was deleted meanwhile: nothing is left in the season's folder", async () => {
  const film = mk("Gone (2002)");
  await ocrOf(film, () => fs.rmSync(film));
  assert.deepEqual(fs.readdirSync(path.dirname(film)), []);
});

test("a reader that cannot be started (no memory left): the next film is read, and the other background work goes on", async () => {
  const cpuwork = H.S("media/cpuwork");
  const [a, b] = [mk("No Memory (2003)"), mk("Next (2004)")];
  noMemory = true;
  const over = new Promise((r) => ocr.events.once("job", function next(j) { j.status === "failed" ? r() : ocr.events.once("job", next); }));
  ocr.enqueue(a, "No Memory");
  await over;
  noMemory = false;
  assert.deepEqual(cpuwork.background.list().filter((j) => j.kind === "ocr"), [], "its place in the work budget is free again");
  assert.deepEqual(await ocrOf(b, () => {}), ["started", "done"]);
  assert.ok(fs.existsSync(b.replace(/mkv$/, "srt")));
});

let answer; // the model waits for this
before(() => {
  const D = subai._internals.deps;
  D.wait = async () => {};
  D.providerFetch = async () => ({ tracks: [] });
  D.model = async (messages) => {
    const last = messages[messages.length - 1].content;
    const { lines } = JSON.parse(Array.isArray(last) ? last[last.length - 1].text : last);
    await answer;
    return { text: JSON.stringify(Object.fromEntries(Object.keys(lines).map((id) => [id, "שורה בעברית"]))), usage: { in: 1, out: 1, usd: 0 } };
  };
});
const translate = async (film, meanwhile) => {
  const cues = Array.from({ length: 20 }, (_, i) => ({ start: i * 4, end: i * 4 + 2, text: `This is line number ${i} here.` }));
  fs.writeFileSync(film.replace(/mkv$/, "English.srt"), H.S("media/subsync").toSrt(cues));
  scanner.scan();
  let go;
  answer = new Promise((r) => { go = r; });
  assert.ok(subai.ensure(scanner.idForPath(film), { why: "opened" }));
  await soon();
  meanwhile();
  go();
  for (let i = 0; i < 200 && !subai.idle(); i++) await soon();
  return fs.existsSync(film.replace(/mkv$/, "Hebrew (AI).srt"));
};

test("a Hebrew translation of a film that was replaced meanwhile is not laid beside the new one", async () => {
  const film = mk("Another version (2003)");
  assert.equal(await translate(film, () => replaced(film)), false);
  assert.equal(await translate(film, () => {}), true, "the new one gets its own");
});
