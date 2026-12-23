// A film has no subtitles in the viewer's language: the player asks the server for them the moment
// it starts (POST /api/subtitles/fetch). The providers' files are tried best first; one that is
// broken, or in another language than it says, must not be the end of it while others are left.
"use strict";
const { test, before } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const home = require("./support/home");

let base, scanner, films;
const srt = (line) => Array.from({ length: 40 }, (_, i) => `${i + 1}\n00:0${Math.floor(i / 10)}:${String((i % 10) * 6).padStart(2, "0")},000 --> 00:0${Math.floor(i / 10)}:${String((i % 10) * 6 + 2).padStart(2, "0")},000\n${line} ${i}\n`).join("\n");
const FILES = {
  "https://x/turkish": "Bu bir Türkçe altyazı satırıdır",
  "https://x/one": "שורה ראשונה בעברית",
  "https://x/two": "שורה אחרת בעברית",
};
const asked = [];

before(async () => {
  const H = home({});
  films = {};
  for (const name of ["Two Bad Ones (2031)", "All Good (2032)"]) {
    const dir = path.join(H.movies, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync((films[name] = path.join(dir, `${name}.mkv`)), Buffer.alloc(40000, 1));
  }
  scanner = H.S("media/scanner");
  scanner.scan();
  H.S("media/imdb").resolve = async () => "tt0000001";
  H.S("lib/upstream").fetch = async (url) => {
    asked.push(url);
    return FILES[url] ? { ok: true, arrayBuffer: async () => new TextEncoder().encode(srt(FILES[url])).buffer } : { ok: false, status: 404 };
  };
  const track = (ref) => ({ provider: "os", ref, lang: "heb", langName: "Hebrew" });
  H.S("media/websubs").list = async () => list.map((x) => track(`https://x/${x}`));
  base = await H.listen("routes/subtitles");
});
let list = [];
const get = async (film) => {
  asked.length = 0;
  const r = await fetch(`${base}/api/subtitles/fetch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: scanner.idForPath(films[film]), lang: "he" }) });
  return { status: r.status, tracks: ((await r.json()).tracks || []).map((t) => t.label) };
};

test("the two best files are a dead link and a Turkish one named Hebrew: the next ones are taken", async () => {
  list = ["gone", "turkish", "one", "two"];
  const r = await get("Two Bad Ones (2031)");
  assert.equal(r.status, 200);
  assert.equal(r.tracks.length, 2, JSON.stringify(r));
  assert.match(fs.readFileSync(films["Two Bad Ones (2031)"].replace(/mkv$/, "Hebrew.srt"), "utf8"), /שורה ראשונה/);
});

test("the best ones are good: no other is downloaded", async () => {
  list = ["one", "two", "gone", "turkish"];
  const r = await get("All Good (2032)");
  assert.equal(r.tracks.length, 2);
  assert.deepEqual(asked, ["https://x/one", "https://x/two"]);
});
