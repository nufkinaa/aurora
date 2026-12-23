// Rules that decide where a downloaded file lands, whether a request needs
// approval, and how the engine's status is read. These are the bits that broke
// in real use, so they are pinned here rather than re-tested by hand.
//
//   node --test test/
const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const os = require("os");
const path = require("path");

const downloads = require("../src/media/downloads");
const aria2 = require("../src/media/aria2");
const { safeName, folderKey, chooseFolder } = downloads._internals;
const { isMetadataPlaceholder } = aria2._internals;

// ---------- folder naming ----------

test("safeName strips characters Windows refuses", () => {
  assert.equal(safeName('Deadpool & Wolverine: "Legacy"'), "Deadpool & Wolverine Legacy");
  assert.equal(safeName("Trailing dots..."), "Trailing dots");
  assert.equal(safeName("  spaced   out  "), "spaced out");
  assert.equal(safeName("...And Justice for All"), "And Justice for All", "no hidden folder");
  assert.equal(safeName(""), "Untitled");
  assert.equal(safeName(null), "Untitled");
  assert.ok(!/[<>:"/\\|?*]/.test(safeName('a<b>c:d"e/f\\g|h?i*j')));
});

test("folderKey treats '<Title>' and '<Title> (Year)' as the same show", () => {
  assert.equal(folderKey("How I Met Your Mother"), folderKey("How I Met Your Mother (2005)"));
  assert.equal(folderKey("Avatar The Last Airbender"), folderKey("Avatar The Last Airbender (2024)"));
  // Only a trailing 4-digit year in brackets is ignored, not any bracket.
  assert.notEqual(folderKey("Alien"), folderKey("Alien (Director's Cut)"));
  assert.notEqual(folderKey("Avatar"), folderKey("Avatar The Last Airbender"));
});

test("chooseFolder joins a library folder that omits the year", () => {
  const existing = ["How I Met Your Mother", "Gate", "Ted"];
  assert.equal(
    chooseFolder(existing, "How I Met Your Mother", 2005),
    "How I Met Your Mother",
    "a hand-made folder without the year must be reused, not duplicated"
  );
});

test("chooseFolder joins a library folder that has the year", () => {
  const existing = ["How I Met Your Mother (2005)"];
  assert.equal(chooseFolder(existing, "How I Met Your Mother", 2005), "How I Met Your Mother (2005)");
});

test("chooseFolder names a brand new folder with the year", () => {
  assert.equal(chooseFolder(["Gate"], "Severance", 2022), "Severance (2022)");
  assert.equal(chooseFolder([], "Severance", null), "Severance");
});

test("chooseFolder does not confuse different shows that share a prefix", () => {
  const existing = ["Avatar (2009)"];
  assert.equal(
    chooseFolder(existing, "Avatar The Last Airbender", 2024),
    "Avatar The Last Airbender (2024)"
  );
});

test("chooseFolder keeps two titles of one name apart by their years; a year either way is the same title", () => {
  assert.equal(chooseFolder(["Dune (2021)"], "Dune", 1984), "Dune (1984)");
  assert.equal(chooseFolder(["Avatar The Last Airbender (2005)"], "Avatar The Last Airbender", 2024), "Avatar The Last Airbender (2024)");
  assert.equal(chooseFolder(["Dune (2021)"], "Dune", 2020), "Dune (2021)");
  assert.equal(chooseFolder(["Dune (2021)"], "Dune", null), "Dune (2021)", "nothing to go by: the folder there is");
  assert.equal(chooseFolder(["Dune", "Dune (1984)"], "Dune", 1984), "Dune (1984)", "the one that says so first");
});

test("destinationFor builds the season layout the scanner expects", () => {
  const config = require("../src/config");
  const root = (config.LIBRARIES.shows || [])[0];
  if (!root) return; // no shows library configured on this machine
  const { destinationFor } = downloads._internals;
  const dest = destinationFor({
    type: "show", title: "Some Show", year: 2019, season: 2, episode: 7,
  });
  assert.equal(path.basename(dest.dir), "Season 02", "season folder is zero-padded");
  assert.equal(dest.base, "Some Show S02E07", "episode file is SxxEyy");
  assert.ok(dest.dir.startsWith(root), "lands inside the configured library root");
});

test("destinationFor puts a movie in its own folder", () => {
  const config = require("../src/config");
  if (!(config.LIBRARIES.movies || [])[0]) return;
  const { destinationFor } = downloads._internals;
  const dest = destinationFor({ type: "movie", title: "Arrival", year: 2016 });
  assert.equal(path.basename(dest.dir), dest.base, "movie file is named after its folder");
});

// ---------- the disk gate ----------

test("diskGate lets a download start when the drive has room", () => {
  const { diskGate } = downloads._internals;
  const gate = diskGate("movie", 1e9); // 1 GB against a mostly-empty library drive
  assert.equal(typeof gate.ok, "boolean");
  if (!gate.ok) assert.ok(gate.reason, "a refusal always explains itself");
});

test("diskGate refuses a download that would not fit", () => {
  const { diskGate } = downloads._internals;
  const gate = diskGate("movie", 500e12); // 500 TB
  assert.equal(gate.ok, false);
  assert.match(gate.reason, /Low disk space|Couldn't read free space/);
});

// ---------- aria2 status reading ----------

test("isMetadataPlaceholder spots the magnet's stand-in download", () => {
  assert.equal(
    isMetadataPlaceholder([{ path: "C:\\tmp\\aurora-downloads\\abc\\[METADATA]abc123" }]),
    true,
    "mistaking this for the real download parks every job at 0%"
  );
  assert.equal(
    isMetadataPlaceholder([{ path: "C:\\tmp\\x\\Show S01E01.mkv" }]),
    false
  );
  assert.equal(
    isMetadataPlaceholder([{ path: "a.mkv" }, { path: "b.mkv" }]),
    false,
    "a real torrent with several files is never the placeholder"
  );
  assert.equal(isMetadataPlaceholder([]), false);
});

test("fileProgress reports one file's share of a multi-file torrent", () => {
  const status = {
    files: [
      { index: 1, path: "readme.txt", length: 100, completed: 100, selected: false },
      { index: 2, path: "S06E02.mkv", length: 1000, completed: 250, selected: true },
      { index: 3, path: "S06E03.mkv", length: 2000, completed: 0, selected: true },
    ],
  };
  assert.equal(aria2.fileProgress(status, 2).fraction, 0.25);
  assert.equal(aria2.fileProgress(status, 3).fraction, 0);
  assert.equal(aria2.fileProgress(status, 99), null, "an unknown index is null, not a crash");
  assert.equal(aria2.fileProgress({ files: [{ index: 1, length: 0, completed: 0 }] }, 1), null,
    "a zero-length file can't be a percentage");
});

test("fileProgress never exceeds 1 even if aria2 over-reports", () => {
  const status = { files: [{ index: 1, path: "x.mkv", length: 100, completed: 140, selected: true }] };
  assert.equal(aria2.fileProgress(status, 1).fraction, 1);
});

// ---------- the public job shape the UI depends on ----------

test("publicJob exposes what the pages and admin read, and hides the rest", () => {
  const job = downloads.publicJob({
    id: "abc123", infoHash: "f".repeat(40), fileIdx: 3, imdbId: "tt0460649",
    title: "A Show", label: "A Show · S6 E2", type: "show", season: 6, episode: 2,
    quality: "1080p", sizeBytes: 166e6, poster: "http://x/p.jpg", provider: null,
    status: "downloading", phase: "copying", copyProgress: 0.5,
    progress: 1, downloadSpeed: 2e6, peers: 9, error: null, at: "now",
    // things that must NOT leak to every browser on the LAN:
    magnet: "magnet:?xt=urn:btih:secret", announce: ["http://tracker"], profile: "Admin",
    destPath: "D:\\Media\\Shows\\A Show\\Season 06\\A Show S06E02.mkv",
  });
  for (const k of ["id", "status", "phase", "progress", "copyProgress", "peers", "imdbId"]) {
    assert.ok(k in job, `the UI needs ${k}`);
  }
  assert.equal(job.magnet, undefined, "magnet stays server-side");
  assert.equal(job.announce, undefined, "tracker list stays server-side");
  assert.equal(job.destPath, undefined, "local paths stay server-side");
  assert.equal(job.profile, undefined, "who asked stays server-side");
  // the requester is NAMED (elia 2026-10-11): the stored name, the name behind
  // a stored id, or the oldest jobs' stored name itself — never an id
  assert.equal(job.by, "Admin");
  assert.equal(downloads.publicJob({ id: "x", profile: "0123456789ab", profileName: "Dor" }).by, "Dor");
  assert.equal(downloads.publicJob({ id: "x", profile: "0123456789ab" }).by, null, "an id nobody has any more is not shown");
  assert.equal(downloads.publicJob({ id: "x" }).by, null);
});

test("a download is told under the name its person has now, and under the old one when they are gone", () => {
  const people = require("../src/profiles").list();
  const jobs = downloads._internals.store.data;
  const job = { id: "aabbccddeeff", status: "done", profile: "0123456789ab", profileName: "Guest 2" };
  people.push({ id: "0123456789ab", name: "Dor" });
  jobs.push(job);
  const making = () => require("../src/media/untouched")._internals.use({}).jobs().at(-1).by; // (Make room's "brought by")
  try {
    assert.equal(downloads.publicJob(job).by, "Dor");
    assert.equal(making(), "Dor");
    people.pop();
    assert.equal(downloads.publicJob(job).by, "Guest 2");
    assert.equal(making(), "Guest 2");
  } finally {
    jobs.pop();
  }
});

test("publicJob says which automatic kind queued a download, and who else asked for it (admin's who-and-when, 2026-11-08)", () => {
  const pj = (j) => downloads.publicJob({ id: "x", at: "2026-11-06T19:14:00.000Z", ...j });
  // a person's own request: not automatic
  assert.equal(pj({ profile: "0123456789ab", profileName: "Niso" }).autoFor, null);
  // smart downloads ("next"; the oldest smart jobs carry no kind and are these), a followed show,
  // and any other automatic one plainly ("auto": no My List tag is sent any more)
  assert.equal(pj({ smart: true, auto: "next", profileName: "Niso" }).autoFor, "next");
  assert.equal(pj({ smart: true, profileName: "Niso" }).autoFor, "next");
  assert.equal(pj({ smart: true, auto: "new", profileName: "Niso" }).autoFor, "new");
  assert.equal(pj({ smart: true, auto: "mylist" }).autoFor, "auto");
  assert.equal(pj({ smart: true, auto: "mylist" }).auto, undefined, "the stored kind stays server-side");
  // …and `by` is the person it was for
  assert.equal(pj({ smart: true, auto: "next", profileName: "Niso" }).by, "Niso");
  // the others who joined it: by name, never an id nobody has any more, never the requester twice
  assert.deepEqual(pj({ profileName: "Niso", also: ["Dor", "0123456789ab", "Niso", "Dor"] }).alsoBy, ["Dor"]);
  assert.deepEqual(pj({ profileName: "Niso" }).alsoBy, []);
  // an old record with nobody recorded: nothing made up
  const old = pj({});
  assert.equal(old.by, null);
  assert.deepEqual(old.alsoBy, []);
  assert.equal(old.autoFor, null);
  assert.equal(pj({ at: undefined }).at, undefined, "no time is invented either");
});

test("publicJobFor says 'mine' to the requester (by id, or by name for older jobs) and nothing about who asked", () => {
  const job = { id: "j1", status: "done", profile: "p-elia", at: "now" };
  assert.equal(downloads.publicJobFor(job, { id: "p-elia", name: "Elia" }).mine, true);
  assert.equal(downloads.publicJobFor(job, { id: "p-other", name: "Other" }).mine, false);
  assert.equal(downloads.publicJobFor({ ...job, profile: "Elia" }, { id: "p-elia", name: "Elia" }).mine, true);
  assert.equal(downloads.publicJobFor(job, { id: null, name: null }).mine, false);
  assert.equal(downloads.publicJobFor(job, { id: "p-other" }).profile, undefined);
});

// ---------- staging ----------

test("aria2 stages each torrent in its own directory, away from streaming", () => {
  const dir = aria2.stagingDir("a".repeat(40));
  assert.ok(dir.includes("aurora-downloads"), "own root, not WebTorrent's default store");
  assert.ok(dir.endsWith("a".repeat(40)), "one directory per torrent, so purging is an rm of it");
  assert.notEqual(path.dirname(dir), path.join(os.tmpdir(), "webtorrent"));
});

test("the engine reports whether it can run at all", () => {
  assert.equal(typeof aria2.available(), "boolean");
});

// ---------- gone files fall off the list ----------

test("a download whose title is in another library folder now is still that download", () => {
  const config = require("../src/config");
  const { store } = downloads._internals;
  const [before, realSave, libraries] = [store.data.slice(), store.save, config.LIBRARIES];
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "aurora-dl-moved-"));
  const [one, two] = ["Films", "More films"].map((n) => path.join(tmp, n));
  const at = (root, name) => path.join(root, `${name} (2020)`, `${name}.mkv`);
  for (const name of ["Moved by hand", "On the new letter"]) {
    fs.mkdirSync(path.dirname(at(two, name)), { recursive: true });
    fs.writeFileSync(at(two, name), "x");
  }
  fs.mkdirSync(one);
  store.save = () => {};
  config.LIBRARIES = { ...libraries, movies: [one, two], shows: [] };
  store.data = [
    { id: "by-hand", status: "done", destPath: at(one, "Moved by hand") },
    { id: "letter", status: "done", destPath: at(path.join(tmp, "Old letter", "Films"), "On the new letter") },
    { id: "deleted", status: "done", destPath: at(one, "Deleted") },
  ];
  try {
    downloads.pruneGone();
    assert.deepEqual(store.data.map((j) => [j.id, j.destPath]), [["by-hand", at(two, "Moved by hand")], ["letter", at(two, "On the new letter")]]);
    // (a folder whose drive is away is not looked in: a look at a share that hangs holds the server for ever)
    const libroots = require("../src/lib/libroots");
    const [under, exists, asked] = [libroots.under, fs.existsSync, []];
    libroots.under = (p) => p.startsWith(two);
    fs.existsSync = (p) => { asked.push(p); return exists(p); };
    try {
      store.data = [{ id: "deleted", status: "done", destPath: at(one, "Deleted") }];
      downloads.pruneGone();
    } finally { Object.assign(libroots, { under }); fs.existsSync = exists; }
    assert.deepEqual(asked.filter((p) => p.startsWith(two)), []);
  } finally {
    store.data = before;
    store.save = realSave;
    config.LIBRARIES = libraries;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("pruneGone drops finished jobs whose file the admin deleted", () => {
  const store = downloads._internals.store;
  const before = store.data.slice();
  // pruneGone() calls store.save(), whose debounced write would land AFTER
  // the finally below — writing this process's stale snapshot of the LIVE
  // data/downloads.json back to disk and clobbering whatever a running
  // server wrote in the meantime (download progress, new jobs). No saves.
  const realSave = store.save;
  store.save = () => {};
  const tmp = path.join(os.tmpdir(), `aurora-dl-${Date.now()}.mkv`);
  fs.writeFileSync(tmp, "x");
  store.data = [
    { id: "keep", status: "done", destPath: tmp },
    { id: "gone", status: "done", destPath: path.join(os.tmpdir(), "aurora-never-existed.mkv") },
    { id: "moving", status: "downloading", destPath: null },
  ];
  try {
    downloads.pruneGone();
    assert.deepEqual(store.data.map((j) => j.id), ["keep", "moving"]);
  } finally {
    store.data = before;
    store.save = realSave;
    fs.unlinkSync(tmp);
  }
});

test("an episode with a Hebrew name goes into its own show's folder, not into another Hebrew one", () => {
  const existing = ["פאודה (2015)", "אבא 2"];
  assert.equal(chooseFolder(existing, "שטיסל", 2013), "שטיסל (2013)");
  assert.equal(chooseFolder(existing, "אמא 2", null), "אמא 2");
  assert.equal(chooseFolder(existing, "פאודה", null), "פאודה (2015)");
});
