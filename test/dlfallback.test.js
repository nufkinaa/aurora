// The next copy, the right file, a fake, an engine error
// (media/dlfallback.js). Pure.
const { test } = require("node:test");
const assert = require("node:assert/strict");
const F = require("../src/media/dlfallback");

const H = (c) => String(c).repeat(40).slice(0, 40);
const src = (c, over = {}) => ({ infoHash: H(c), fileIdx: 0, quality: "1080p", sizeBytes: 1.2e9, seeders: 50, release: `Rel.${c}`, ...over });
const job = (over = {}) => ({ infoHash: H("a"), quality: "1080p", sizeBytes: 1.2e9, type: "movie", ...over });

test("the next copy: same resolution first, best seeded by order of magnitude, then the list's ranking", () => {
  const streams = [src("a"), src("b", { seeders: 9 }), src("c", { seeders: 90 }), src("d", { quality: "720p", seeders: 900 }), src("e", { seeders: 70 })];
  const p = F.chooseFallback({ job: job(), streams });
  assert.equal(p.source.infoHash, H("c"), "90 seeders beats 9; 90 and 70 tie and the list's order decides");
  assert.equal(p.step, "1080p");
});

test("the next copy: one step down when nothing at the same resolution is alive; up only when not much bigger", () => {
  const streams = [src("a"), src("b", { seeders: 0 }), src("c", { quality: "720p", seeders: 5, sizeBytes: 0.8e9 }), src("d", { quality: "2160p", sizeBytes: 9e9, seeders: 400 })];
  assert.equal(F.chooseFallback({ job: job(), streams }).source.infoHash, H("c"));
  const up = [src("a"), src("d", { quality: "2160p", sizeBytes: 1.6e9, seeders: 40 }), src("e", { quality: "2160p", sizeBytes: 9e9, seeders: 400 })];
  assert.equal(F.chooseFallback({ job: job(), streams: up }).source.infoHash, H("d"), "a 4K copy only when it is not much bigger than what was asked");
});

test("the next copy: never tried, reported, a cinema copy, a dub, burned-in, the replaced copy, the wrong size or busy", () => {
  const streams = [
    src("a"),
    src("b"),                                    // tried
    src("c", { badHere: { reason: "dead" } }),   // filed here
    src("d", { cam: true }),
    src("e", { dubbed: true }),
    src("f", { sizeBytes: 0.1e9 }),              // far too small for this title
    src("g"),                                    // the copy being replaced
    src("h"),                                    // another download is on it
    src("i", { hardsub: true }),
  ];
  const p = F.chooseFallback({
    job: job(), streams, tried: new Set([H("b")]), exclude: new Set([H("g")]),
    live: [{ infoHash: H("h"), fileIdx: 0 }],
  });
  assert.equal(p.source.infoHash, H("i"), "burned-in subtitles only when nothing clean is left");
  const none = F.chooseFallback({ job: job(), streams: streams.filter((s) => s.infoHash !== H("i")), tried: new Set([H("b")]), exclude: new Set([H("g")]), live: [{ infoHash: H("h"), fileIdx: 0 }] });
  assert.equal(none.source, null);
  assert.match(none.reason, /already tried/);
  assert.match(none.reason, /found bad here/);
});

test("the next copy: after a 60 GB remux an ordinary copy of the film is one, when nothing nearer in size is left", () => {
  const remux = job({ quality: "2160p", sizeBytes: 60e9 });
  const dead = src("a", { quality: "2160p", sizeBytes: 60e9 });
  const hd = [src("b", { sizeBytes: 12e9, seeders: 300 }), src("c", { sizeBytes: 6e9, seeders: 900 })];
  assert.equal(F.chooseFallback({ job: remux, streams: [dead, ...hd] }).source.infoHash, H("c"), "one step down, and hundreds share it");
  const uhd = src("d", { quality: "2160p", sizeBytes: 14e9, seeders: 40 });
  assert.equal(F.chooseFallback({ job: remux, streams: [dead, ...hd, uhd] }).source.infoHash, H("d"), "the same resolution first");
  const near = src("e", { quality: "2160p", sizeBytes: 22e9, seeders: 5 });
  assert.equal(F.chooseFallback({ job: remux, streams: [dead, ...hd, uhd, near] }).source.infoHash, H("e"), "one of about the size asked for before all of them");
  // what is no film at any size still is none
  assert.match(F.chooseFallback({ job: remux, streams: [dead, src("f", { sizeBytes: 0.3e9 })] }).reason, /1 the wrong size/);
  assert.match(F.chooseFallback({ job: job(), streams: [src("a"), src("f", { sizeBytes: 9e9 })] }).reason, /1 the wrong size/);
});

test("the next copy: a season pack already downloading for a sibling goes first", () => {
  const streams = [src("a"), src("b", { seeders: 500 }), src("p", { seeders: 20, fileIdx: 3 })];
  const p = F.chooseFallback({ job: job({ type: "show" }), streams, live: [{ infoHash: H("p"), fileIdx: 1, running: true }] });
  assert.equal(p.source.infoHash, H("p"));
  assert.equal(p.warm, true);
});

test("the next copy: the language rule of a 'Wrong language' replacement is applied", () => {
  const streams = [src("a"), src("b", { release: "Film.HINDI.1080p" }), src("c", { seeders: 3 })];
  const p = F.chooseFallback({ job: job(), streams, accept: (s) => !/HINDI/.test(s.release) });
  assert.equal(p.source.infoHash, H("c"));
});

// ---------- the right file ----------
const files = (...list) => list.map(([p, length], i) => ({ index: i + 1, path: `/s/${p}`, length }));

test("files: the listed one is right → ok", () => {
  const v = F.checkFiles(files(["Film.2020.1080p.mkv", 2e9], ["Film.nfo", 1000]), { type: "movie", fileIndex: 1, sizeBytes: 2e9 });
  assert.equal(v.verdict, "ok");
});

test("files: the listed file is a sample → the feature instead", () => {
  const f = files(["Sample/film-sample.mkv", 40e6], ["Film.2020.1080p.mkv", 2e9]);
  const v = F.checkFiles(f, { type: "movie", fileIndex: 1, sizeBytes: 2e9 });
  assert.equal(v.verdict, "switch");
  assert.equal(v.fileIndex, 2);
  assert.match(v.why, /sample/);
});

test("files: a season pack — the episode by its SxxEyy, never the extras; double episodes count", () => {
  const f = files(["Show.S01E01.mkv", 1e9], ["Show.S01E02.mkv", 1e9], ["Show.S01E03-E04.mkv", 2e9], ["Extras/Featurette.mkv", 3e8]);
  assert.equal(F.checkFiles(f, { type: "show", season: 1, episode: 2, fileIndex: 2, sizeBytes: 4.3e9 }).verdict, "ok");
  const wrong = F.checkFiles(f, { type: "show", season: 1, episode: 2, fileIndex: 1, sizeBytes: 1e9 });
  assert.equal(wrong.verdict, "switch");
  assert.equal(wrong.fileIndex, 2);
  assert.equal(F.checkFiles(f, { type: "show", season: 1, episode: 4, fileIndex: 3, sizeBytes: 2e9 }).verdict, "ok", "E03-E04 holds episode 4");
  assert.equal(F.checkFiles(f, { type: "show", season: 1, episode: 9, fileIndex: 1, sizeBytes: 1e9 }).verdict, "fake", "the episode is not in it at all");
});

test("files: episode numbers are read exactly — the 1080 of '1080p' is not an episode range (found on the rig)", () => {
  const f = files(["Rig.Pack.S01E01.1080p.WEB.mkv", 50e6], ["Rig.Pack.S01E02.1080p.WEB.mkv", 50e6], ["Sample/rig.pack.s01e02.sample.mkv", 3e6]);
  const v = F.checkFiles(f, { type: "show", season: 1, episode: 2, fileIndex: 3, sizeBytes: 50e6 });
  assert.equal(v.verdict, "switch");
  assert.equal(v.fileIndex, 2, "episode 2, not episode 1");
  const E = F._internals.episodeMatch;
  assert.equal(E({ path: "Show.S01E02.1080p.mkv" }, 1, 5), false);
  assert.equal(E({ path: "Show.S01E03-04.720p.mkv" }, 1, 4), true);
  assert.equal(E({ path: "Show.S01E03E04.mkv" }, 1, 4), true);
  assert.equal(E({ path: "Show.1x05.HDTV.mkv" }, 1, 5), true);
});

test("files: three or four episodes in one file (cartoons): each of them is in it", () => {
  const E = F._internals.episodeMatch;
  for (const name of ["Pups.S01E01E02E03.720p.mkv", "Pups.S01E01-E02-E03.mkv", "Pups S01E01-02-03.mkv", "Pups.S01E01E02E03E04.1080p.mkv"]) {
    for (const e of [1, 2, 3]) assert.equal(E({ path: name }, 1, e), true, `${name} episode ${e}`);
    assert.equal(E({ path: name }, 1, 5), false, name);
  }
  assert.equal(E({ path: "Pups.S01E01E02.1080p.mkv" }, 1, 3), false);
  const f = files(["Pups.S01E01E02E03.mkv", 3e8], ["Pups.S01E04E05E06.mkv", 3e8]);
  const v = F.checkFiles(f, { type: "show", title: "Pups", season: 1, episode: 6, fileIndex: 2, sizeBytes: 3e8 });
  assert.equal(v.verdict, "ok", "it was called a fake: this episode is not in it");
});

test("files: a pack listed with the WHOLE pack's size is not called too small", () => {
  const f = files(["Show.S02E01.mkv", 1e9], ["Show.S02E02.mkv", 1e9], ["Show.S02E03.mkv", 1e9]);
  assert.equal(F.checkFiles(f, { type: "show", season: 2, episode: 2, fileIndex: 2, sizeBytes: 3e9 }).verdict, "ok");
});

test("files: fakes — a program, an archive, no video, a lone sample", () => {
  assert.equal(F.checkFiles(files(["Film.2020.1080p.exe", 1.5e9], ["readme.txt", 100]), { type: "movie", fileIndex: 1, sizeBytes: 1.5e9 }).verdict, "fake");
  assert.match(F.checkFiles(files(["Film.2020.rar", 1.5e9]), { type: "movie", fileIndex: 1, sizeBytes: 1.5e9 }).why, /archive/);
  assert.equal(F.checkFiles(files(["Film.txt", 1000]), { type: "movie", fileIndex: 1 }).verdict, "fake");
  assert.equal(F.checkFiles(files(["Film-sample.mkv", 30e6]), { type: "movie", fileIndex: 1, sizeBytes: 1.4e9 }).verdict, "fake");
  assert.equal(F.checkFiles(files(["Film.mkv", 20e6]), { type: "movie", fileIndex: 1, sizeBytes: 1.4e9 }).verdict, "fake", "listed at 1.4 GB, the file is 20 MB");
  assert.equal(F.checkFiles(files(["Film.mkv", 20e6]), { type: "movie", fileIndex: 1, sizeBytes: 0 }).verdict, "ok", "no listed size: a lone video is given the benefit of the doubt");
});

test("files: a kind of video the library does not list is not taken: it would land and never be seen", () => {
  for (const ext of ["m2ts", "ts", "wmv", "mpg"]) {
    const v = F.checkFiles(files([`Film.2020.1080p.${ext}`, 1.4e9]), { type: "movie", title: "Film", fileIndex: 1, sizeBytes: 1.4e9 });
    assert.equal(v.verdict, "fake", ext);
    assert.match(v.why, /the library can show/);
  }
  const both = F.checkFiles(files(["Film/STREAM/00001.m2ts", 9e9], ["Film/Film.mkv", 4e9]), { type: "movie", title: "Film", fileIndex: 1, sizeBytes: 9e9 });
  assert.deepEqual([both.verdict, both.fileIndex], ["switch", 2]);
  for (const ext of require("../src/config").VIDEO_EXTENSIONS) assert.equal(F.checkFiles(files([`Film${ext.toUpperCase()}`, 1.4e9]), { type: "movie", title: "Film", fileIndex: 1, sizeBytes: 1.4e9 }).verdict, "ok");
});

test("files: a word like 'extras' or 'trailer' in the release's name or the title's own makes no extra of it", () => {
  const M = (title, ...list) => F.checkFiles(files(...list), { type: "movie", title, fileIndex: 1, sizeBytes: 1.4e9 });
  assert.equal(M("Film", ["C:/tmp/abc/Film (2010) + Extras (1080p)/Film (2010).mkv", 1.4e9], ["C:/tmp/abc/Film (2010) + Extras (1080p)/Extras/Making of.mkv", 3e8]).verdict, "ok");
  assert.equal(M("The Bonus", ["The.Bonus.2020.1080p.mkv", 1.4e9]).verdict, "ok");
  const swap = M("Film", ["Film + Extras/Featurettes/Making of.mkv", 1.4e9], ["Film + Extras/Film.mkv", 2e9]);
  assert.deepEqual([swap.verdict, swap.fileIndex], ["switch", 2], "the featurette itself still is one");
  const S = (title, season, episode, ...list) => F.checkFiles(files(...list), { type: "show", title, season, episode, fileIndex: 1 });
  assert.equal(S("Trailer Park Boys", 1, 2, ["Trailer.Park.Boys.S01E02.mkv", 3e8]).verdict, "ok");
  assert.equal(S("Extras", 1, 2, ["Extras.S01E02.mkv", 3e8], ["Extras.S01E02.sample.mkv", 2e7]).verdict, "ok");
  assert.equal(S("Show", 2, 7, ["Show.S02E07.The.Trailer.mkv", 3e8]).verdict, "ok", "the episode's own title");
  assert.equal(S("Show", 2, 7, ["Show.S02E07.sample.mkv", 2e7]).verdict, "fake");
});

test("probe: a film the catalogue says is short may be short", () => {
  const seven = { video: true, duration: 7 * 60 };
  assert.equal(F.checkProbe(seven, { type: "movie", minutes: 7 }, 90e6), null);
  assert.match(F.checkProbe(seven, { type: "movie", minutes: 0 }, 90e6), /sample/, "not known: as before");
  assert.match(F.checkProbe(seven, { type: "movie", minutes: 110 }, 90e6), /sample/);
  assert.match(F.checkProbe({ video: true, duration: 60 }, { type: "movie", minutes: 7 }, 9e6), /sample/, "a sample of the short film");
});

test("probe: no picture, damaged, or a short small sample is not the film; a timeout is not held against it", () => {
  assert.equal(F.checkProbe(null, { type: "movie" }), null);
  assert.match(F.checkProbe({ invalid: true }, { type: "movie" }), /damaged/);
  assert.match(F.checkProbe({ video: false, duration: 5000 }, { type: "movie" }), /no picture/);
  assert.match(F.checkProbe({ video: true, duration: 120 }, { type: "movie" }, 50e6), /sample/);
  assert.equal(F.checkProbe({ video: true, duration: 120 }, { type: "movie" }, 2e9), null, "short but big: let it be");
  assert.equal(F.checkProbe({ video: true, duration: 7 * 60 }, { type: "show" }, 80e6), null, "a 7-minute cartoon episode is real");
  assert.equal(F.checkProbe({ video: true, duration: 6000 }, { type: "movie" }, 2e9), null);
});

test("engine errors: disk waits, a duplicate joins, bad data is broken, the rest is the source's fault", () => {
  assert.equal(F.classifyError(9, "not enough disk space"), "disk");
  assert.equal(F.classifyError(null, "No space left on device"), "disk");
  const long = "Failed to open the file C:/a/very/long/path.mkv, cause: The system cannot find the path specified.";
  assert.equal(F.classifyError(16, long, true), "source", "there is room: the name was too long for Windows");
  assert.equal(F.classifyError(16, long, false), "disk");
  assert.equal(F.classifyError(16, long), "disk", "unknown: it waits rather than fails");
  assert.equal(F.classifyError(12, "InfoHash already registered"), "dup");
  assert.equal(F.classifyError(26, "torrent is corrupted"), "broken");
  assert.equal(F.classifyError(32, "checksum validation failed"), "broken");
  assert.equal(F.classifyError(1, "unknown"), "source");
  assert.equal(F.classifyError(null, "no peers"), "source");
});
