// More than one copy of the same title, for the admin to see and delete: as FILES
// (two sizes of one film in its folder, of which the scanner indexes only the first;
// two folders of one film; two files of one episode) or as DOWNLOAD JOBS (a second
// download of something on disk).
// "The same title" is watch history's identity (identity.titleKeyFor), else the
// normalized name + year, or the library show + season + episode.
// group() is pure; collect() reads the live library, queue, progress and
// lib/inuse.js. Which copy may go: deletable().
const crypto = require("crypto");
const fs = require("fs");
const libroots = require("../lib/libroots");
const { NOT_ANSWERING } = require("../lib/awake");
const path = require("path");
const { nameKey, pathKey } = require("../lib/util"); // (pathKey: paths compare the way the file system does)
const { finish } = require("../lib/slices");
const norm = (title) => nameKey(String(title || "").replace(/['’]/g, ""), " ");

const LIVE = ["pending", "approved", "downloading", "done"];

// "1080p" from what the file really is (its probed size: a film in wide format is
// 1920x800), else from its name, else from what the download said it was.
const qualityOf = (height, name, fallback, width = 0) => {
  const h = Number(height) || 0;
  const w = Number(width) || 0;
  if (h >= 1600 || w >= 3200) return "2160p";
  if (h >= 900 || w >= 1700) return "1080p";
  if (h >= 650 || w >= 1100) return "720p";
  if (h >= 520) return "576p";
  if (h > 0) return "480p";
  const m = /(2160|1440|1080|720|576|480)p/i.exec(String(name || ""));
  if (m) return `${m[1]}p`;
  if (/\b4k\b|uhd/i.test(String(name || ""))) return "2160p";
  return fallback || null;
};

// ---------- the pure part ----------

// files: [{ key, kind: "movie"|"episode", title, year, showTitle, season,
//           episode, cover, abs, ref, display, fileName, sizeBytes, addedAt,
//           libraryId, indexed, quality, streaming, midway, watched, chosen }]
// jobs:  [{ key, id, status, destPath, by, quality, release, provider,
//           sizeBytes, at, doneAt, label, title, type, season, episode, poster }]
// → the groups with more than one copy or more than one download, biggest
//   wasted space first. A job that wrote a file still on disk rides on that
//   file's row (`jobs`); one that has not (yet) is listed on its own.
const group = (files, jobs) => {
  const byKey = new Map();
  const g = (key, seed) => {
    let x = byKey.get(key);
    if (!x) {
      x = {
        key,
        kind: seed.kind,
        title: seed.kind === "episode" ? seed.showTitle || seed.title : seed.title,
        year: seed.year || null,
        season: seed.kind === "episode" ? seed.season : null,
        episode: seed.kind === "episode" ? seed.episode : null,
        episodeTitle: seed.kind === "episode" ? seed.title || null : null,
        cover: seed.cover || null,
        copies: [],
        downloads: [],
      };
      byKey.set(key, x);
    }
    return x;
  };
  const byPath = new Map(); // (every finished job asks for its file, among thousands)
  for (const f of files) {
    const copy = { ...f, jobs: [] };
    g(f.key, f).copies.push(copy);
    if (f.abs) byPath.set(pathKey(f.abs), copy);
  }
  for (const j of jobs) {
    if (!LIVE.includes(j.status)) continue;
    // A finished job belongs to the file it wrote.
    if (j.status === "done" && j.destPath) {
      // (a finished job whose file is gone is history the queue prunes itself)
      const home = byPath.get(pathKey(j.destPath));
      if (home) home.jobs.push(j);
      continue;
    }
    if (!j.key) continue;
    const x = byKey.get(j.key) || g(j.key, {
      kind: j.type === "show" ? "episode" : "movie",
      title: j.type === "show" ? null : j.title,
      showTitle: j.title, year: j.year, season: j.season, episode: j.episode, cover: j.poster,
    });
    x.downloads.push(j);
  }
  const out = [];
  for (const x of byKey.values()) {
    const nJobs = x.copies.reduce((n, c) => n + c.jobs.length, 0) + x.downloads.length;
    // More than one copy: files plus downloads that have not written one
    // (yet) — or one file that two finished downloads wrote over each other.
    if (x.copies.length + x.downloads.length < 2 && !x.copies.some((c) => c.jobs.length > 1)) continue;
    // Two files of one episode can carry two different names ("Pilot" and
    // "Show 1080p WEB", from the file names): only a name they agree on is shown.
    if (x.kind === "episode" && new Set(x.copies.map((c) => c.title)).size > 1) x.episodeTitle = null;
    x.files = x.copies.length;
    x.jobs = nJobs;
    x.sizeBytes = x.copies.reduce((n, c) => n + (c.sizeBytes || 0), 0);
    // The space a tidy-up could give back: everything but the biggest copy.
    x.spareBytes = x.copies.length > 1 ? x.sizeBytes - Math.max(...x.copies.map((c) => c.sizeBytes || 0)) : 0;
    x.copies.sort((a, b) => (b.indexed ? 1 : 0) - (a.indexed ? 1 : 0) || (b.sizeBytes || 0) - (a.sizeBytes || 0));
    out.push(x);
  }
  out.sort((a, b) => b.spareBytes - a.spareBytes || b.files - a.files || String(a.title).localeCompare(String(b.title)));
  return out;
};

// May this copy go? { ok } or { ok: false, code, error }:
//   • someone is playing it right now: never (409 "streaming");
//   • it is the LAST copy on disk of its title: only with confirmLast (409
//     "last-copy" without it; the page then asks the stronger question).
const deletable = (grp, copy, { confirmLast = false } = {}) => {
  if (copy.streaming) {
    return { ok: false, code: "streaming", error: "Someone is playing this copy right now — try again when they have stopped." };
  }
  if (grp.files <= 1 && !confirmLast) {
    return { ok: false, code: "last-copy", error: "This is the only copy of this title on disk. Deleting it removes the title from the library." };
  }
  return { ok: true };
};

// ---------- refs: how the page names a file ----------
// "<movies|shows>:<root index>~<mark of that root>:<path inside that root>". The mark
// says which folder it is: its place in the list is another one when a drive before it is
// let go of while the page is open. Only turned back into a path by resolveRef, which
// refuses anything that is not a video file strictly inside that library root, after
// following links.
const marks = new Map();
const markOf = (root) => {
  if (!marks.has(root)) marks.set(root, crypto.createHash("md5").update(root).digest("hex").slice(0, 8));
  return marks.get(root);
};
const refOf = (kind, rootIndex, root, abs) => `${kind}:${rootIndex}~${markOf(root)}:${path.relative(root, abs).split(path.sep).join("/")}`;

const inside = (root, abs) => {
  const rel = path.relative(path.resolve(root), path.resolve(abs));
  return !!rel && !rel.startsWith("..") && !path.isAbsolute(rel);
};

// → { abs, root, kind } or { error }. `libraries` is config.LIBRARIES.
// look: false asks only where a ref points, with no look at the disk.
const resolveRef = (ref, libraries, videoExts, { look = true } = {}) => {
  const m = /^(movies|shows):(\d{1,3})(?:~([0-9a-f]{8}))?:(.+)$/s.exec(String(ref || ""));
  if (!m) return { error: "bad ref" };
  const [, kind, idx, mark, relRaw] = m;
  const roots = (libraries && libraries[kind]) || [];
  const root = mark ? roots.find((r) => markOf(r) === mark) : roots[Number(idx)]; // (no mark: a page from before it)
  if (!root) return { error: "no such library folder" };
  if (relRaw.includes("\0") || path.isAbsolute(relRaw) || /^[a-z]:/i.test(relRaw)) return { error: "Refusing a path outside the library" };
  const parts = relRaw.split(/[\\/]/);
  if (parts.some((p) => p === ".." || p === "." || p === "")) return { error: "Refusing a path outside the library" };
  const abs = path.resolve(root, ...parts);
  if (!inside(root, abs)) return { error: "Refusing a path outside the library" };
  if (!(videoExts || []).includes(path.extname(abs).toLowerCase())) return { error: "Not a video file" };
  if (!look) return { abs, root, kind };
  // (its file is not gone, and a look at a share that hangs never comes back)
  if (libroots.under(abs)) return { error: NOT_ANSWERING };
  let real;
  try { real = fs.realpathSync(abs); } catch { return { error: "File not found", notFound: true }; }
  let realRoot;
  try { realRoot = fs.realpathSync(root); } catch { return { error: "The library folder cannot be read" }; }
  if (!inside(realRoot, real)) return { error: "Refusing a path outside the library" };
  return { abs, root, kind };
};

// ---------- the live part ----------
// Every file of the library, a few at a time (lib/slices.js): a library is thousands of
// them. `only`: a Set of library ids; then just the titles those are, and their other copies.
const collecting = function* (only = null) {
  const config = require("../config");
  const scanner = require("./scanner");
  const identity = require("./identity");
  const metadata = require("./metadata");
  const profiles = require("../profiles");
  const inuse = require("../lib/inuse");
  const downloads = require("./downloads");

  const keys = identity.ensureStamped();
  const movieKey = (m) => keys.get(m.id) || `m:${norm(m.title)}:${m.year || ""}`;
  const epKey = (show, ep) => keys.get(ep.id) || (show.imdbId ? `${show.imdbId}:${Number(ep.season)}:${Number(ep.episode)}` : `e:${show.id}:${Number(ep.season)}:${Number(ep.episode)}`);

  const movies = [];
  const episodes = [];
  for (const m of scanner.index.movies) movies.push([movieKey(m), m]);
  for (const s of scanner.index.shows) for (const se of s.seasons || []) for (const ep of se.episodes || []) episodes.push([epKey(s, ep), ep, s]);
  const asked = only && new Set([...movies, ...episodes].filter(([, x]) => only.has(x.id)).map(([key]) => key));
  const wanted = (list) => (asked ? list.filter(([key]) => asked.has(key)) : list);
  yield;

  // per library id: profiles part-way / finished
  const midway = new Map();
  const watched = new Map();
  for (const p of profiles.list()) {
    yield;
    const prog = profiles.getProgress(p.id) || {};
    for (const [id, pr] of Object.entries(prog)) {
      if (!pr) continue;
      if (pr.finished) watched.set(id, (watched.get(id) || 0) + 1);
      else if ((pr.position || 0) > 60) midway.set(id, (midway.get(id) || 0) + 1);
    }
  }
  const chosen = profiles.chosenVersions();
  const roots = ["movies", "shows"].flatMap((kind) => (config.LIBRARIES[kind] || []).map((root, i) => ({ kind, i, root, lead: path.resolve(root).replace(/[\\/]+$/, "") + path.sep })));
  // (by its first letters: a path worked out anew for each of thousands of files took a third of the time)
  const rootOf = (abs) => roots.find((r) => abs.startsWith(r.lead)) || roots.find((r) => inside(r.root, abs)) || null;
  // Sizes and dates come from the scan for indexed files (a library is thousands of
  // them); only the unindexed extra videos of a movie folder are stat'ed.
  const fileRow = (abs, base, known) => {
    const r = rootOf(abs);
    if (!r) return null;
    const display = (abs.startsWith(r.lead) ? abs.slice(r.lead.length) : path.relative(r.root, abs)).split(path.sep).join("/");
    let size = known ? known.sizeBytes : 0;
    let addedAt = known ? known.addedAt : 0;
    if (!known) {
      // (as the last walk saw it: its disk may sleep, and a look at a share that hangs never comes back)
      try { const st = scanner.walkedStat(abs) || fs.statSync(abs); size = st.size; addedAt = st.mtimeMs; } catch { return null; }
    }
    // (a second file of a film has an id too: it can be chosen and played)
    const libraryId = known ? known.id : scanner.idForPath(abs);
    const probed = known || metadata.getCached(abs) || {};
    return {
      ...base,
      abs,
      ref: `${r.kind}:${r.i}~${markOf(r.root)}:${display}`,
      display,
      fileName: path.basename(abs),
      sizeBytes: size || 0,
      addedAt: addedAt || 0,
      libraryId,
      indexed: !!known, // the one Aurora plays unless somebody chose another
      quality: qualityOf(probed.height, path.basename(abs), null, probed.width),
      streaming: libraryId ? inuse.streamingNow(libraryId) : false,
      lastPlayedAt: libraryId ? inuse.lastAt(libraryId) || null : null,
      midway: libraryId ? midway.get(libraryId) || 0 : 0,
      watched: libraryId ? watched.get(libraryId) || 0 : 0,
      chosen: !!libraryId && chosen.has(libraryId), // the version somebody picked to play
    };
  };

  const files = [];
  for (const [key, m] of wanted(movies)) {
    yield;
    const entry = scanner.resolve(m.id);
    if (!entry) continue;
    const base = { key, kind: "movie", title: m.title, year: m.year || null, cover: m.cover || null };
    const row = fileRow(entry.path, base, m);
    if (row) files.push(row);
    for (const other of scanner.otherVideosOf(m.id)) {
      const extra = fileRow(other, base, null);
      if (extra) files.push(extra);
    }
  }
  for (const [key, ep, s] of wanted(episodes)) {
    yield;
    const entry = scanner.resolve(ep.id);
    if (!entry) continue;
    const row = fileRow(entry.path, {
      key, kind: "episode", title: ep.title, showTitle: s.title, year: s.year || null,
      season: ep.season, episode: ep.episode, cover: s.cover || null,
    }, ep);
    if (row) files.push(row);
  }

  const jobs = [];
  for (const j of downloads.rawJobs()) {
    if (!LIVE.includes(j.status)) continue;
    let key = null;
    if (!(j.status === "done" && j.destPath)) {
      const lib = identity.findLibraryFor({ imdbId: j.imdbId, type: j.type, title: j.title, year: j.year });
      if (j.type === "show") {
        const s = Number(j.season) || 1;
        const e = Number(j.episode) || 1;
        key = lib && lib.type === "show"
          ? (lib.imdbId ? `${lib.imdbId}:${s}:${e}` : `e:${lib.id}:${s}:${e}`)
          : j.imdbId ? `${j.imdbId}:${s}:${e}` : `e:n:${norm(j.title)}:${s}:${e}`;
      } else {
        key = lib && lib.type === "movie" ? movieKey(lib) : j.imdbId || `m:${norm(j.title)}:${j.year || ""}`;
      }
    }
    const pj = downloads.publicJob(j);
    jobs.push({
      key, id: j.id, status: j.status, destPath: j.destPath || null, type: j.type,
      title: j.title, label: j.label || null, year: j.year || null, season: j.season || null, episode: j.episode || null,
      poster: j.poster || null, by: pj.by || null, quality: j.quality || null, release: j.release || null,
      provider: j.provider || null, sizeBytes: j.sizeBytes || 0, progress: j.progress || 0,
      at: j.at || null, doneAt: j.doneAt || null, smart: !!j.smart, auto: j.auto || null,
    });
  }
  return { files, jobs };
};

// The groups for the admin page: paths stay server-side (each copy carries
// its `ref` and a display path relative to its library folder instead).
const viewing = function* (only) {
  const { files, jobs } = yield* collecting(only);
  yield;
  return group(files, jobs).map((x) => ({
    ...x,
    copies: x.copies.map(({ abs, key, ...c }) => ({ ...c, jobs: c.jobs.map(({ destPath, key: _k, ...j }) => j) })),
    downloads: x.downloads.map(({ destPath, key: _k, ...j }) => j),
  }));
};

const collect = () => finish(collecting());
const view = () => finish(viewing());

// The live group + copy a ref names, or null when that file is not one of a title's copies.
const findCopy = (abs) => {
  const { files, jobs } = collect();
  const want = pathKey(abs);
  for (const grp of group(files, jobs)) {
    const copy = grp.copies.find((c) => pathKey(c.abs) === want);
    if (copy) return { grp, copy };
  }
  return null;
};

module.exports = { view, viewing, collect, group, deletable, resolveRef, findCopy, refOf, qualityOf, _internals: { norm, inside } };
