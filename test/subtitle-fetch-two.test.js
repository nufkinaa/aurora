// Two people start a film without subtitles at the same moment, one in Hebrew and one in English:
// both players ask for theirs (POST /api/subtitles/fetch) and the files land together.
"use strict";
const { test } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const H = require("./support/home")();

const LINE = { heb: "שורה בעברית", eng: "A line in English and the next" };
const srt = (line) => Array.from({ length: 40 }, (_, i) => `${i + 1}\n00:${String(i).padStart(2, "0")}:01,000 --> 00:${String(i).padStart(2, "0")}:03,000\n${line} ${i}\n`).join("\n");

test("each is given the files of the own language", async () => {
  const film = path.join(H.movies, "Party (2031)", "Party (2031).mkv");
  fs.mkdirSync(path.dirname(film), { recursive: true });
  fs.writeFileSync(film, Buffer.alloc(40000, 1));
  const scanner = H.S("media/scanner");
  scanner.scan();
  H.S("media/imdb").resolve = async () => "tt0000001";
  H.S("lib/upstream").fetch = async (url) => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(srt(LINE[url.slice(-3)])).buffer });
  H.S("media/websubs").list = async (kind, imdbId, season, episode, { lang: only } = {}) =>
    [["heb", "Hebrew"], ["eng", "English"]].filter(([lang]) => !only || lang === only).map(([lang, langName]) => ({ provider: "os", ref: `https://x/${lang}`, lang, langName }));
  const base = await H.listen("routes/subtitles");
  const get = async (lang) => {
    const r = await fetch(`${base}/api/subtitles/fetch`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id: scanner.idForPath(film), lang }) });
    return (await r.json()).tracks.map((t) => [t.lang, t.label]);
  };
  assert.deepEqual(await Promise.all([get("he"), get("en")]), [[["he", "Hebrew"]], [["en", "English"]]]);
});
