// GET /api/library?slim=1 (src/routes/api.js): what a television holds of a library of ten thousand
// titles. Only what a wall of posters needs, and a size that fits a box with 2 GB.
const test = require("node:test");
const assert = require("node:assert/strict");
const { slimEntry } = require("../src/routes/api")._internals;

const HEX = "0123456789ab";
const film = (n) => ({
  id: `${HEX}${n}`.slice(-12), type: "movie", title: `A film with a name ${n}`, year: 1980 + (n % 46), cover: `/img/${HEX}/poster`, backdrop: `/img/${HEX}/backdrop`,
  genres: ["Drama", "Crime", "Thriller"], rating: 7.4, certificate: "R", imdbId: `tt${1000000 + n}`, addedAt: 1.7e12 + n, duration: 7200,
  path: `D:/Movies/A film with a name ${n} (2001)/A.film.with.a.name.${n}.2001.1080p.BluRay.x264-GROUP.mkv`, sizeBytes: 9e9,
  synopsis: "What happens in it, told in two or three sentences as the catalogue tells it. ".repeat(4), cast: Array.from({ length: 12 }, (_, i) => `Actor Number ${i}`), director: "Somebody",
  video: { codec: "hevc", width: 1920, height: 1080, hdr: null }, audio: [{ lang: "en", codec: "eac3", channels: 6 }], subtitles: ["en", "he", "fr"].map((lang) => ({ lang, file: `x.${lang}.srt` })),
});

test("ten thousand titles: under 4 MB, a third of the whole, and never where a file lies", () => {
  const all = Array.from({ length: 10000 }, (_, n) => film(n));
  const slim = JSON.stringify(all.map(slimEntry));
  assert.ok(slim.length < 4e6, `${(slim.length / 1e6).toFixed(1)} MB`);
  assert.ok(slim.length * 3 < JSON.stringify(all).length);
  assert.deepEqual(Object.keys(slimEntry(all[0])), ["id", "type", "title", "year", "cover", "backdrop", "genres", "rating", "certificate", "imdbId", "addedAt", "duration"]);
});
