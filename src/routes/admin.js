// Admin API - restricted to localhost.
const fs = require("fs");
const path = require("path");
const os = require("os");
const express = require("express");
const { awake, NOT_ANSWERING } = require("../lib/awake");
const config = require("../config");
const scanner = require("../media/scanner");
const realtime = require("../realtime");
const telemetry = require("../telemetry");
const torrent = require("../media/torrent");
const profiles = require("../profiles");
const logbuffer = require("../lib/logbuffer");
const disk = require("../lib/disk");
const libfiles = require("../lib/libfiles");
const { slowly } = require("../lib/slices");

const router = express.Router();

router.use("/api/admin", realtime.adminOnly);

// (config.ocrAvailable starts python and waits for it when nobody has looked yet)
const toolsKnown = (req, res, next) => config.lookForPython().then(() => next(), next);

router.get("/api/admin/overview", toolsKnown, (req, res) => {
  const { movies, shows } = scanner.index;
  const episodeCount = shows.reduce((n, s) => n + s.episodeCount, 0);
  // watching = the player is open AND playing; paused players are counted apart
  let watchingNow = 0;
  let pausedNow = 0;
  for (const c of realtime.clients.values()) {
    const p = realtime.presenceOf(c);
    if (p === "watching") watchingNow++;
    else if (p === "paused") pausedNow++;
  }
  const today = telemetry.analytics(1);
  res.json({
    startedAt: realtime.stats.startedAt,
    totalConnections: realtime.stats.totalConnections,
    peakConcurrent: realtime.stats.peakConcurrent,
    currentClients: realtime.clients.size,
    watchingNow,
    pausedNow,
    today: {
      watchSec: today.totals.watchSec,
      plays: today.totals.plays,
      uniqueViewers: today.totals.uniqueViewers,
    },
    movieCount: movies.length,
    showCount: shows.length,
    episodeCount,
    scannedAt: scanner.index.scannedAt,
    enriched: scanner.index.enriched,
    tools: {
      ffmpeg: config.ffmpegAvailable,
      ocr: config.ocrAvailable,
    },
  });
});

// The server's own console output (lib/logbuffer.js) with the real level on each
// line. `sinceId`: only what is new, for the live tail.
router.get("/api/admin/logs", (req, res) => {
  const { level, q, tag, sinceId, limit } = req.query;
  res.json({
    entries: logbuffer.read({
      level: typeof level === "string" ? level : "all",
      q: typeof q === "string" ? q : "",
      tag: typeof tag === "string" ? tag.toLowerCase().slice(0, 20) : "all",
      sinceId: parseInt(sinceId, 10) || 0,
      // clamp to the buffer's own capacity (1500) — the download button asks
      // for everything, and a lower clamp silently dropped the oldest third
      limit: Math.min(1500, Math.max(1, parseInt(limit, 10) || 400)),
    }),
    counts: logbuffer.counts(),
    tags: logbuffer.tags(),
    stats: logbuffer.stats(),
  });
});

// ---------- disk space & library management ----------

// ---------- storage drives (lib/drives, docs/storage-drives.md) ----------
// Every drive the server can see: its numbers, what Aurora keeps there, its
// speed score, and whether new downloads go there. ?fresh=1 asks every drive
// again first (each network drive in a child process with a deadline).
router.get("/api/admin/drives", async (req, res) => {
  const drives = require("../lib/drives");
  try {
    const list = await drives.list({ fresh: req.query.fresh === "1" });
    let moves = null;
    try { moves = drives.moverView(); } catch {}
    res.json({ drives: list, reservePct: require("../lib/drives/rules").RESERVE_PCT, reserveMaxBytes: require("../lib/drives/rules").RESERVE_MAX, keepFast: moves ? moves.keepFast : true, moves });
  } catch (err) {
    res.status(500).json({ error: `Could not list the drives: ${(err && err.message) || err}` });
  }
});
const driveId = (req) => (req.body && typeof req.body.id === "string" && req.body.id.length <= 1024 ? req.body.id : null);
// "Use this drive too": checks Aurora can write there, makes <drive>/Aurora/
// Movies and Shows, adds them to config.json's libraries, rescans.
router.post("/api/admin/drives/use", async (req, res) => {
  const id = driveId(req);
  if (!id) return res.status(400).json({ error: "Which drive?" });
  try {
    const r = await require("../lib/drives").use(id);
    if (r.error) return res.status(409).json(r);
    res.json(r);
  } catch (err) {
    res.status(500).json({ error: `Could not set the drive up: ${(err && err.message) || err}` });
  }
});
// { id, on }: on false = "Stop using for new downloads" (nothing on it moves)
router.post("/api/admin/drives/new-downloads", (req, res) => {
  const id = driveId(req);
  if (!id || typeof req.body.on !== "boolean") return res.status(400).json({ error: "Which drive, and on or off?" });
  const r = require("../lib/drives").setNewDownloads(id, req.body.on);
  res.status(r.error ? 409 : 200).json(r);
});
// "Test again": the speed check (runs when nobody is watching)
router.post("/api/admin/drives/test", (req, res) => {
  const id = driveId(req);
  if (!id) return res.status(400).json({ error: "Which drive?" });
  const r = require("../lib/drives").testAgain(id);
  res.status(r.error ? 409 : 200).json(r);
});
// "Tune this network drive" (lib/drives/tune.js): what would change, or the
// one-time setup commands when the root helper isn't installed
router.post("/api/admin/drives/tune/preview", async (req, res) => {
  const id = driveId(req);
  if (!id) return res.status(400).json({ error: "Which drive?" });
  try {
    const r = await require("../lib/drives/tune").preview(id);
    res.status(r.error ? 409 : 200).json(r);
  } catch (err) {
    res.status(500).json({ error: `Could not ask about the drive: ${(err && err.message) || err}` });
  }
});
// …and the run (in the background: the card follows /api/admin/drives)
const tuneRun = (action) => async (req, res) => {
  const id = driveId(req);
  if (!id) return res.status(400).json({ error: "Which drive?" });
  try {
    const r = await require("../lib/drives/tune").start(id, action);
    res.status(r.error ? 409 : 200).json(r);
  } catch (err) {
    res.status(500).json({ error: `Could not start: ${(err && err.message) || err}` });
  }
};
router.post("/api/admin/drives/tune", tuneRun("apply"));
// "Put it back": the line as it was before the helper's first change
router.post("/api/admin/drives/tune/revert", tuneRun("revert"));

// "Keep the fast drive for new and 4K titles" { on } (lib/drives/mover.js)
router.post("/api/admin/drives/keep-fast", (req, res) => {
  if (typeof (req.body && req.body.on) !== "boolean") return res.status(400).json({ error: "On or off?" });
  res.json(require("../lib/drives").setKeepFast(req.body.on));
});
// "Stop using this drive" { id, how: "remove" | "move" | "force" | "cancel" }
router.post("/api/admin/drives/stop-using", async (req, res) => {
  const id = driveId(req);
  const how = req.body && req.body.how;
  if (!id || !["remove", "move", "force", "cancel"].includes(how)) return res.status(400).json({ error: "Which drive, and how?" });
  try {
    const r = await require("../lib/drives").stopUsing(id, how);
    res.status(r.error ? 409 : 200).json(r);
  } catch (err) {
    res.status(500).json({ error: `Could not stop using the drive: ${(err && err.message) || err}` });
  }
});

// Of a drive that is away every file is "not there": its titles, which stay listed, were
// "deleted" and came back with it (or, on a share that hangs, the server hung with it).
const onAwayDrive = (ids) => ids.map((id) => scanner.resolve(id)).some((f) => f && require("../lib/libroots").under(f.path));
const AWAY = "The drive this is on isn't answering right now — try again when it is back.";
const filesOf = (id) => {
  const show = scanner.index.shows.find((s) => s.id === id);
  return show ? show.seasons.flatMap((s) => s.episodes.map((e) => e.id)) : [id];
};
router.delete("/api/admin/library/:type/:id", (req, res, next) => {
  if (!onAwayDrive(filesOf(req.params.id))) return next();
  res.status(503).json({ error: AWAY, code: "away" });
});

// (strictly INSIDE one of the roots, never a root itself: the only folders
// this API may delete)
const { insideARoot } = libfiles;
// The library looks at what was just deleted. (It is gone, whatever comes of the look.)
const lookAgain = async (paths) => {
  await scanner.scanOf(paths).catch((e) => console.warn(`[scan] after a delete: ${(e && e.message) || e}`));
  realtime.libraryUpdated();
};

// The file and its subtitles, off the disk: { result }, or the { status, body } of a refusal.
// Windows: a file another process has open can't be unlinked. Usually it is the
// server's own background readers (intros, credits, subtitle timing), which let go
// within seconds.
const removeVideo = async (abs) => {
  const roots = [...config.LIBRARIES.movies, ...config.LIBRARIES.shows];
  for (let tries = 0; ; tries++) {
    try {
      return { result: libfiles.deleteVideoFile(abs, roots, config.SUBTITLE_EXTENSIONS) };
    } catch (err) {
      const busy = err && /^(EBUSY|EPERM|EACCES)$/.test(err.code || "") && fs.existsSync(abs);
      if (busy && tries < 40) { await new Promise((r) => setTimeout(r, 250)); continue; }
      // (503, not 409: the page reads every 409 as "someone is playing it")
      if (busy) return { status: 503, body: { error: "The server is still reading this file — try again in a minute.", code: "busy" } };
      const refusal = /outside the library/.test(err.message);
      return { status: refusal ? 400 : 500, body: { error: refusal ? err.message : `Delete failed: ${err.message}` } };
    }
  }
};

// Delete ONE video file: { status, body }, the answer the route sends (shared with
// "Free up space" below). A HARD delete, no trash; watch-state is KEPT, it links
// again if the file comes back. Paths resolve through scanner ids only. Sidecar
// subtitles (same basename) go too, and directories left empty (never a library
// root). `rescan: false` leaves the rescan to the caller (one after a batch, not one
// per file).
// The route is registered BEFORE the generic /:type/:id delete, so "file" can't parse as a type.
const deleteLibraryFile = async (id, { rescan = true } = {}) => {
  const entry = scanner.resolve(id);
  // (its disk may sleep, or its drive hang: only who asked waits)
  if (entry && !(await awake(entry.path, { waitMs: 30 * 1000 }))) return { status: 503, body: { error: NOT_ANSWERING, code: "away" } };
  if (!entry || entry.kind !== "video" || !fs.existsSync(entry.path)) {
    return { status: 404, body: { error: "File not found" } };
  }
  // Never from under a viewer (lib/fileinuse.js): refused, the page says why.
  const inUse = require("../lib/fileinuse");
  if (inUse.fileInUse(entry.path)) {
    console.warn(`[admin] file delete refused (someone is playing it): ${entry.path}`);
    return { status: 409, body: { error: inUse.MESSAGE, code: "streaming" } };
  }
  // ...nor from under the drive mover or anything else working on it (lib/busyfiles.js)
  const busyWhy = require("../lib/busyfiles").busyWhy(entry.path);
  if (busyWhy) {
    console.warn(`[admin] file delete refused (${busyWhy}): ${entry.path}`);
    return { status: 503, body: { error: `This file is ${busyWhy} — try again when that is done.`, code: "busy" } };
  }
  const { result, ...no } = await removeVideo(entry.path);
  if (!result) return no;
  if (rescan) {
    await lookAgain(entry.path);
  }
  console.log(`[admin] deleted file ${id} → ${result.deleted.join(", ")} (${result.freedBytes} bytes)`);
  try { require("../lib/drives").recountSoon(entry.path); } catch {} // Aurora's share of that drive, counted again shortly
  return { status: 200, body: { ok: true, ...result } };
};
router.delete("/api/admin/library/file/:id", async (req, res) => {
  const r = await deleteLibraryFile(req.params.id);
  res.status(r.status).json(r.body);
});

// Delete a movie's folder or all of a show's folders (one per disk it lives on, or one
// with and one without the year) from disk, then rescan.
const deleteLibraryTitle = async (type, id, { rescan = true } = {}) => {
  const R = (status, body) => ({ status, body });
  let folders = [];

  if (type === "movie") {
    const movie = scanner.index.movies.find((m) => m.id === id);
    const entry = movie && scanner.resolve(id);
    if (!entry || entry.kind !== "video") return R(404, { error: "Movie not found" });
    folders = [path.dirname(entry.path)]; // one folder per movie, under the root
    if (!insideARoot(folders[0], config.LIBRARIES.movies)) {
      return R(400, { error: "Refusing to delete outside the movies library" });
    }
  } else if (type === "show") {
    const show = scanner.index.shows.find((s) => s.id === id);
    const files = show ? show.seasons.flatMap((s) => s.episodes).map((e) => scanner.resolve(e.id)).filter(Boolean) : [];
    if (!files.length) return R(404, { error: "Show not found" });
    // A show folder is the first path segment under whichever root holds it.
    folders = [...new Set(files.map((f) => {
      // (the innermost: of a library folder inside another one only the show goes)
      const root = config.LIBRARIES.shows.filter((r) => insideARoot(f.path, [r])).sort((a, b) => path.resolve(b).length - path.resolve(a).length)[0];
      return root ? path.join(root, path.relative(root, f.path).split(path.sep)[0]) : null;
    }))];
    if (!folders.every((f) => f && insideARoot(f, config.LIBRARIES.shows))) {
      return R(400, { error: "Refusing to delete outside the shows library" });
    }
  } else {
    return R(400, { error: "type must be movie or show" });
  }
  // Not while anybody is playing a file in it (lib/fileinuse.js).
  const inUse = require("../lib/fileinuse");
  const played = folders.find((f) => inUse.folderInUse(f));
  if (played) {
    console.warn(`[admin] ${type} delete refused (someone is playing a file in it): ${played}`);
    return R(409, { error: inUse.FOLDER_MESSAGE, code: "streaming" });
  }
  const busyWhy = folders.map((f) => require("../lib/busyfiles").busyWhy(f)).find(Boolean);
  if (busyWhy) {
    console.warn(`[admin] ${type} delete refused (${busyWhy}): ${folders.join(", ")}`);
    return R(503, { error: `This title is ${busyWhy} — try again when that is done.`, code: "busy" });
  }

  let failed = null;
  for (const folder of folders) {
    // (Windows: a file the server's own background readers have open is free within seconds)
    try { await fs.promises.rm(folder, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 }); } catch (err) { failed = failed || err; }
    try { require("../lib/drives").recountSoon(folder); } catch {} // Aurora's share of that drive, counted again shortly
  }
  // (also after a failure: some of its files may be gone)
  if (rescan || failed) {
    await lookAgain(folders);
  }
  if (failed) return R(500, { error: `Delete failed: ${failed.message}` });
  console.log(`[admin] deleted ${type} "${id}" → ${folders.join(", ")}`);
  return R(200, { ok: true });
};
router.delete("/api/admin/library/:type/:id", (req, res, next) => {
  deleteLibraryTitle(req.params.type, req.params.id).then((r) => res.status(r.status).json(r.body)).catch(next);
});

// "Removed recently": what the admin removed through "Free up space", and why.
const noteRemoved = (rows) => { if (rows.length) require("../media/untouched").noteRemoved(rows); };

// ---------- more than one copy of a title (media/copies.js) ----------

// Delete ONE copy: { status, body } (shared with "Free up space" below; `rescan` as
// above). The ref is what the title's list of copies gave; it is turned back into a
// path only if that is a video strictly inside a library folder (links followed) and
// still one of a title's copies right now. A copy someone is playing is refused; the
// last copy on disk needs confirmLast. The download jobs that wrote it go with it;
// watch history stays (it is per title).
const deleteCopy = async (ref, confirmLast, { rescan = true } = {}) => {
  const copies = require("../media/copies");
  const R = (status, body) => ({ status, body });
  const { abs } = copies.resolveRef(ref, config.LIBRARIES, config.VIDEO_EXTENSIONS, { look: false });
  if (abs && !(await awake(abs, { waitMs: 30 * 1000 }))) return R(503, { error: NOT_ANSWERING, code: "away" });
  const where = copies.resolveRef(ref, config.LIBRARIES, config.VIDEO_EXTENSIONS);
  if (where.error) {
    console.warn(`[admin] copy delete refused (${where.error}): ${String(ref || "").slice(0, 200)}`);
    return R(where.notFound ? 404 : 400, { error: where.error });
  }
  const hit = copies.findCopy(where.abs);
  if (!hit) {
    console.warn(`[admin] copy delete refused (not a copy of a title with more than one): ${where.abs}`);
    return R(409, { error: "This file is not one of several copies of a title any more — reload the list.", code: "not-a-copy" });
  }
  const may = copies.deletable(hit.grp, hit.copy, { confirmLast: confirmLast === true });
  if (!may.ok) {
    console.warn(`[admin] copy delete refused (${may.code}): ${where.abs}`);
    return R(409, { error: may.error, code: may.code });
  }
  // (the drive mover may be at it, as with a whole file)
  const busyWhy = require("../lib/busyfiles").busyWhy(where.abs);
  if (busyWhy) {
    console.warn(`[admin] copy delete refused (${busyWhy}): ${where.abs}`);
    return R(503, { error: `This file is ${busyWhy} — try again when that is done.`, code: "busy" });
  }
  const { result, ...no } = await removeVideo(where.abs);
  if (!result) {
    console.warn(`[admin] copy delete failed: ${where.abs}: ${no.body.error}`);
    return no;
  }
  // The jobs that wrote this file are history about a file that is gone.
  const downloads = require("../media/downloads");
  const jobsRemoved = [];
  for (const j of hit.copy.jobs) {
    if (!downloads.remove(j.id).error) jobsRemoved.push(j.id);
  }
  if (rescan) {
    await lookAgain(where.abs);
  }
  console.log(`[admin] deleted copy of "${hit.grp.title}"${hit.grp.kind === "episode" ? ` S${hit.grp.season}E${hit.grp.episode}` : ""} → ${result.deleted.join(", ")} (${result.freedBytes} bytes)${hit.grp.files <= 1 ? " — it was the last copy" : ""}${jobsRemoved.length ? `; removed download ${jobsRemoved.join(", ")}` : ""}`);
  return R(200, { ok: true, ...result, jobsRemoved, wasLast: hit.grp.files <= 1 });
};
router.post("/api/admin/library/copies/delete", (req, res, next) => {
  const { ref, confirmLast } = req.body || {};
  deleteCopy(ref, confirmLast).then((r) => res.status(r.status).json(r.body)).catch(next);
});

// ---------- Overnight (media/overnight.js) ----------
// What is prepared and why, tonight's plan, the downloads ahead and the last runs;
// the switch, the hours and the disk budget; Run now.
router.get("/api/admin/overnight", (req, res) => {
  try { res.json(require("../media/overnight").status()); } catch (err) {
    console.warn("[admin] overnight status failed:", err && err.message ? err.message : err);
    res.status(500).json({ error: "Could not read the overnight preparation." });
  }
});
router.post("/api/admin/overnight/settings", (req, res) => {
  const r = require("../media/overnight").setSettings(req.body || {});
  if (r.error) return res.status(400).json(r);
  res.json(r);
});
router.post("/api/admin/overnight/run", (req, res) => {
  const r = require("../media/overnight").runNow();
  if (r.error) return res.status(409).json(r);
  res.json(r);
});

// ---------- "Free up space" (media/freespace.js + media/diskforecast.js) ----------
// What is SAFE to remove: titles everyone who started has finished, on nobody's My
// List, at least `days` days in the library, and the extra copies of a title held
// twice. With the disk forecast. Nothing is deleted here.
router.get("/api/admin/library/freeup", async (req, res) => {
  const freespace = require("../media/freespace");
  let out;
  // (Express 4 does not catch a throw in an async route: answer it here)
  try { out = await slowly(freespace.gathering({ days: req.query.days }), { ms: 20 }); } catch (err) {
    console.warn("[admin] free up space list failed:", err && err.message ? err.message : err);
    return res.status(500).json({ error: "Could not read what is safe to remove." });
  }
  // (the same room as Home says: several drives in use count together)
  const all = [];
  for (const root of new Set([...config.LIBRARIES.movies, ...config.LIBRARIES.shows])) all.push(await disk.space(root));
  let drives = [];
  try { drives = require("../lib/drives").summaryFacts(); } catch {}
  const { free = null, total = null } = require("../lib/adminsummary").roomOf(drives, all) || {};
  let forecast = null;
  try { forecast = require("../media/diskforecast").measure(free); } catch {}
  res.json({ ...out, disk: { free, total }, forecast });
});

// Remove what the admin confirmed: { keys: [...], days }. Each key only if it is
// STILL on the safe list for the same days (somebody may have started the film
// since), and only through the deletes above. One rescan at the end.
router.post("/api/admin/library/freeup/delete", async (req, res) => {
  const raw = req.body && req.body.keys;
  if (!Array.isArray(raw)) return res.status(400).json({ error: "keys must be a list" });
  const keys = [...new Set(raw.filter((x) => typeof x === "string" && x && x.length <= 600))];
  if (!keys.length) return res.status(400).json({ error: "Nothing was chosen." });
  if (keys.length > 2000) return res.status(400).json({ error: "Too many at once" });
  const freespace = require("../media/freespace");
  let fresh;
  try { fresh = await slowly(freespace.gathering({ days: req.body.days }), { ms: 20 }); } catch (err) {
    console.warn("[admin] free up space check failed:", err && err.message ? err.message : err);
    return res.status(500).json({ error: "Could not check what is safe to remove — nothing was removed." });
  }
  // `a:` keys are titles kept for someone who is away: removed only when the
  // admin answered the stronger question for them (confirmAway).
  const confirmAway = req.body.confirmAway === true;
  const byKey = new Map([...fresh.safe, ...fresh.duplicates, ...(fresh.idle || []), ...(fresh.never || []), ...(confirmAway ? fresh.away || [] : [])].map((r) => [r.key, r]));
  const deleted = [];
  const skipped = [];
  const removed = [];
  let freedBytes = 0;
  for (const key of keys) {
    const row = byKey.get(key);
    if (!row) {
      skipped.push(key.startsWith("a:") && !confirmAway
        ? { key, name: null, reason: "away", why: "Kept for someone who is away — remove it on its own, from its row." }
        : onAwayDrive(filesOf(key.slice(2))) ? { key, name: null, reason: "failed", why: AWAY }
        : { key, name: null, reason: "not-safe", why: "Not suggested any more — somebody watched it, asked for it, pinned it to keep, or it is gone. Reload the list." });
      continue;
    }
    if (row.inUse) {
      skipped.push({ key, name: row.name, reason: "in-use", why: "Being watched right now — kept" });
      continue;
    }
    if (onAwayDrive(row.ids || [row.id])) {
      skipped.push({ key, name: row.name, reason: "failed", why: AWAY });
      continue;
    }
    let bytes = 0;
    let fail = null;
    if (row.group === "idle" || row.group === "never" || row.group === "away") {
      const r = row.kind === "movie" ? await deleteLibraryTitle("movie", row.id, { rescan: false }) : await deleteLibraryFile(row.id, { rescan: false });
      if (r.status === 200) bytes = typeof r.body.freedBytes === "number" ? r.body.freedBytes : row.fileBytes;
      else fail = r;
    } else if (row.kind === "movie") {
      const r = await deleteLibraryTitle("movie", row.ids[0], { rescan: false });
      if (r.status === 200) bytes = row.sizeBytes;
      else fail = r;
    } else if (row.kind === "show") {
      let any = false;
      for (const ep of row.episodes) {
        if (ep.inUse) continue;
        const r = await deleteLibraryFile(ep.id, { rescan: false });
        if (r.status === 200) { any = true; bytes += typeof r.body.freedBytes === "number" ? r.body.freedBytes : ep.sizeBytes; }
        else fail = fail || r;
      }
      if (any) fail = null;
    } else if (row.kind === "copy") {
      const r = await deleteCopy(row.ref, false, { rescan: false });
      if (r.status === 200) bytes = typeof r.body.freedBytes === "number" ? r.body.freedBytes : row.sizeBytes;
      else fail = r;
    }
    if (fail) {
      skipped.push({ key, name: row.name, reason: fail.status === 409 ? "in-use" : "failed", why: (fail.body && fail.body.error) || "Delete failed" });
    } else {
      freedBytes += bytes;
      deleted.push({ key, name: row.name, sizeBytes: bytes });
      removed.push({
        name: row.kind === "copy" && row.quality ? `${row.name} · ${row.quality} copy` : row.name, kind: row.kind, sizeBytes: bytes,
        why: row.group === "away" ? `${row.why} — removed anyway` : row.why, group: row.group || (row.kind === "copy" ? "copy" : "finished"), drive: row.drive || null,
      });
    }
  }
  if (deleted.length) {
    await scanner.scanAsync({ force: true });
    realtime.libraryUpdated();
  }
  noteRemoved(removed);
  console.log(`[admin] free up space: removed ${deleted.length} of ${keys.length} (${freedBytes} bytes)${skipped.length ? `; kept ${skipped.map((x) => `${x.key} (${x.reason})`).join(", ")}` : ""}`);
  res.json({ ok: true, deleted, skipped, freedBytes });
});

// The admin's Keep pin on a title: { id, on } — a film's or a show's library
// id (an episode's too). A pinned title is never suggested (media/untouched.js).
router.post("/api/admin/library/keep", (req, res) => {
  const b = req.body || {};
  const id = typeof b.id === "string" ? b.id : "";
  if (!id || typeof b.on !== "boolean") return res.status(400).json({ error: "Which title, and keep or not?" });
  let about = null;
  const m = scanner.index.movies.find((x) => x.id === id);
  if (m) about = { name: m.title + (m.year ? ` (${m.year})` : ""), kind: "movie" };
  const sh = !about && scanner.index.shows.find((x) => x.id === id);
  if (sh) about = { name: sh.title, kind: "show" };
  if (!about) {
    for (const s2 of scanner.index.shows) for (const se of s2.seasons || []) for (const e of se.episodes || []) {
      if (e.id === id) about = { name: `${s2.title} S${String(e.season).padStart(2, "0")}E${String(e.episode).padStart(2, "0")}`, kind: "episode" };
    }
  }
  const r = require("../media/untouched").pin(id, b.on, about || {});
  if (r.error) return res.status(b.on ? 404 : 409).json(r);
  res.json(r);
});
// The 45-day rule's settings: { untouchedDays, untouchedUploads, untouchedKeepMyList } — only the keys sent.
router.post("/api/admin/library/freeup/settings", (req, res) => {
  const r = require("../media/untouched").setSettings(req.body || {});
  if (r.error) return res.status(400).json({ error: r.error });
  res.json(r);
});


// ---------- metrics (lib/metrics.js) ----------
// Why is it slow: requests per route group with time-to-first-byte histograms,
// event-loop delay, memory, work in flight, the outside providers' breakers,
// rate-limit and WebSocket counters, boot checks. JSON; ?fmt=prom for Prometheus
// text.
router.get("/api/admin/metrics", (req, res) => {
  const metrics = require("../lib/metrics");
  res.setHeader("Cache-Control", "no-store");
  if (req.query.fmt === "prom") return res.type("text/plain; version=0.0.4").send(metrics.prom());
  res.json(metrics.snapshot());
});

// ---------- health (watchdog) ----------
// The values the server chose from what it detected, each with its reason.
const tuning = () => {
  const out = [];
  const add = (name, value, why) => out.push({ name, value, why });
  try { const d = require("../lib/cpucount").detail(); add("CPUs this server may use", d.count, d.why); } catch {}
  try { const p = require("../lib/power").status(); add("power profile", p.profile, p.why); } catch {}
  try { const c = require("../media/cpuwork"); add("background decodes at once", c.budget(), c.budgetWhy()); add("background threads", c.background.threads(), "half the CPU threads"); } catch {}
  try { add("library rescan", `every ${Math.round(config.SCAN_INTERVAL_MS / 60000)} min`, config.SCAN_INTERVAL_WHY || ""); } catch {}
  try { add("library walk", "in a worker thread", "unchanged folders keep their files' dates; every file re-dated each 6th walk"); } catch {}
  try { const h = require("../lib/power").pick(60, 180); add("healer round", `every ${h} s`, require("../lib/power").low() ? "the low-power profile" : "the default"); } catch {}
  return out;
};
// Sizes of what is kept in memory: every bounded cache (lib/caches.js), a few stores
// bounded elsewhere, and profile states whose id is no profile (0 unless one appears
// while the server runs: at load they are moved to
// data/profile-states-orphaned.json).
const memorySizes = () => {
  const caches = require("../lib/caches");
  const out = caches.report();
  const add = (name, entries, max = null) => { if (entries != null) out.push({ name, entries, max, bytes: null, full: max != null && entries >= max }); };
  try { add("library registry (files)", scanner._internals.registrySize()); } catch {}
  try { add("library ids remembered", scanner._internals.idMemoSize(), 200000); } catch {}
  try { add("probe cache (files)", Object.keys(require("../media/metadata")._store.data).length); } catch {}
  try { const kept = require("../lib/answermemo"); add("kept answers", kept._internals.entries.size, kept.MAX_ENTRIES); } catch {}
  try { for (const p of require("../lib/answermemo").pools) if (p.name !== "home and library") add(`kept answers (${p.name})`, p._internals.entries.size, p.MAX_ENTRIES); } catch {}
  try { add("picture checks", require("../lib/imgcheck")._internals.known.size, 12000); } catch {}
  try { add("picture variants (fast path)", require("../lib/imgvariant")._internals.fast.size, 8000); } catch {}
  try {
    const st = profiles._internals.store.data;
    const ids = new Set((st.profiles || []).map((p) => p.id));
    add("profile states without a profile", Object.keys(st.state || {}).filter((k) => !ids.has(k)).length);
  } catch {}
  return out.sort((a, b) => b.entries - a.entries);
};
router.get("/api/admin/health", (req, res) => {
  // …plus the counters of what keeps a rush from becoming a freeze: answers served
  // from memory (lib/answermemo.js), heavy requests taking turns (lib/admission.js),
  // "library changed" messages collected into one (realtime.js).
  const load = {};
  try { load.kept = { ...require("../lib/answermemo").stats }; } catch {}
  try { load.heavy = require("../lib/admission").heavy.status(); } catch {}
  try { load.broadcasts = { ...realtime._internals.coalesced }; } catch {}
  // who the CPU is working for: viewer encodes, and the background work
  // standing behind them (media/cpuwork.js)
  try { load.cpu = require("../media/cpuwork").status(); } catch {}
  // encoders held still while somebody waits for a first segment (lib/startfirst.js)
  try { load.startFirst = require("../lib/startfirst").status(); } catch {}
  // what the server keeps in memory, and how big each is (lib/caches.js);
  // the library scans (media/scanner.js); the machine's power profile
  try { load.caches = memorySizes(); } catch {}
  try { load.scan = scanner.scanStats(); } catch {}
  try { load.power = require("../lib/power").status(); } catch {}
  // what was chosen from this machine, and why
  try { load.tuning = tuning(); } catch {}
  // direct play: each library disk, what kind the OS says it is and how it is read
  // (lib/disktype.js, lib/diskread.js); streams let go for not reading; job folders
  // being removed in the background
  try {
    const dr = require("../lib/diskread");
    load.streams = { disks: require("../lib/disktype").status().map((d) => ({ ...d, readsAtOnce: dr.limitFor(d.kind) || "free", readBytes: (dr.policyFor(d.kind) || { read: 65536 }).read, ...(dr.stats()[d.dev] || {}) })), direct: require("../lib/rangeserve").counters(), removals: require("../lib/rmqueue").stats(), pauses: require("../lib/procpause").status() };
  } catch {}
  res.json({ ...require("../lib/watchdog").status(), load });
});

// ---------- the healer (lib/healer.js) ----------
router.get("/api/admin/healer", (req, res) => {
  res.json(require("../lib/healer").status());
});
router.post("/api/admin/healer/run", async (req, res) => {
  try {
    const healer = require("../lib/healer");
    healer.forget();
    await healer.run();
    res.json({ ok: true, ...healer.status() });
  } catch (e) {
    res.status(500).json({ error: (e && e.message) || "the round failed" });
  }
});

// ---------- analytics & telemetry ----------

// Full analytics rollup computed from watch sessions. ?days=7|14|30|90
router.get("/api/admin/analytics", (req, res) => {
  const days = Math.min(365, Math.max(1, parseInt(req.query.days, 10) || 14));
  const out = telemetry.analytics(days);
  // Skip-intro coverage rides along: detected, hand-marked, and what the
  // household has ignored isn't known server-side (that's per device).
  try {
    const intros = require("../lib/introstore");
    out.intros = { ...require("../media/introdetect").coverage(), manual: Object.keys(intros.data).length };
  } catch {
    out.intros = null;
  }
  // When each daily refresh last ran and what it changed.
  try { out.daily = require("../lib/daily").status(); } catch { out.daily = null; }
  res.json(out);
});

// Session log: who watched what, when, for how long, how far they got.
// ?limit=200&profile=alex&q=silo
router.get("/api/admin/sessions", (req, res) => {
  const limit = Math.min(1000, Math.max(1, parseInt(req.query.limit, 10) || 200));
  const profile = (req.query.profile || "").toLowerCase();
  const q = (req.query.q || "").toLowerCase();
  let out = telemetry.sessions.data;
  if (profile) out = out.filter((s) => (s.profile || "").toLowerCase() === profile);
  if (q) out = out.filter((s) => (s.content || "").toLowerCase().includes(q));
  // (an old viewing knows only the name: say whose it is, so the page can lead there)
  const ids = new Map(profiles.list().map((p) => [p.name, p.id]));
  res.json(out.slice(0, limit).map((s) => (s.profileId || !ids.has(s.profile) ? s : { ...s, profileId: ids.get(s.profile) })));
});

// Server + torrent health for the Server tab.
router.get("/api/admin/server", toolsKnown, (req, res) => {
  const mem = process.memoryUsage();
  const cl = torrent.clientIfLoaded();
  const torrents = (cl ? cl.torrents : []).map((t) => ({
    infoHash: t.infoHash,
    name: t.name || t.infoHash,
    peers: t.numPeers || 0,
    progress: t.progress || 0,
    downloadSpeed: t.downloadSpeed || 0,
    uploadSpeed: t.uploadSpeed || 0,
    downloaded: t.downloaded || 0,
    uploaded: t.uploaded || 0,
    length: t.length || 0,
    ready: !!t.ready,
    done: !!t.done,
    // Complete: peer discovery stopped, served straight off disk.
    quiesced: !!t._auroraQuiesced,
    // Progress of the file being streamed (see servedFileProgress) — the honest
    // number for a torrent scoped to one file. null before a file is picked.
    fileName: (t._auroraFile && t._auroraFile.name) || null,
    fileProgress: torrent.servedFileProgress(t),
  }));
  res.json({
    node: process.version,
    platform: `${os.type()} ${os.release()}`,
    hostname: os.hostname(),
    cpus: os.cpus().length,
    loadavg: os.loadavg(),
    uptimeSec: Math.floor(process.uptime()),
    startedAt: realtime.stats.startedAt,
    memory: {
      rss: mem.rss,
      heapUsed: mem.heapUsed,
      heapTotal: mem.heapTotal,
      external: mem.external,
      systemFree: os.freemem(),
      systemTotal: os.totalmem(),
    },
    torrents,
    tools: {
      ffmpeg: config.ffmpegAvailable,
      ocr: config.ocrAvailable,
      torrentsEnabled: config.TORRENTS,
      onlineMetadata: config.ONLINE_METADATA,
      // Downloads run on aria2; without it the queue can't start anything, so
      // it belongs next to ffmpeg rather than buried in a log line.
      aria2: config.aria2Available,
      aria2Path: config.ARIA2 || null,
    },
  });
});

// ---------- new-profile approval ----------
// Nobody gets a profile without passing through here (see routes/profiles.js).

router.post("/api/admin/profile-requests/:id/approve", (req, res) => {
  const p = profiles.approveRequest(req.params.id);
  // Already approved (or rejected) — a second click, not an error worth a 500.
  if (!p) return res.status(404).json({ error: "No such pending request" });
  // The username/email got claimed while the request waited — surfaced, not minted.
  if (p.error) return res.status(409).json(p);
  res.json(p);
});

router.post("/api/admin/profile-requests/:id/reject", (req, res) => {
  if (!profiles.rejectRequest(req.params.id)) {
    return res.status(404).json({ error: "No such pending request" });
  }
  res.json({ ok: true });
});

// Lock or unlock a profile. Locked profiles can't be entered or unlocked (even
// with the right password), and their open screens are told to go: a film that is
// playing asks nothing that would refuse it. Unlocked, their sign-ins count again.
router.post("/api/admin/profiles/:id/lock", (req, res) => {
  const locked = !!(req.body || {}).locked;
  const p = profiles.setLocked(req.params.id, locked);
  if (!p) return res.status(404).json({ error: "Not found" });
  // (somebody else may sit at a browser that keeps this one signed in)
  if (locked) putOut(realtime.clientsOfProfile(p).filter((c) => !c.profileId || c.profileId === p.id), "Signed out by the admin");
  res.json(p);
});

// Tell these screens "kicked" and close them. -> how many were told
const putOut = (clients, reason, extra = {}) => {
  let told = 0;
  for (const c of clients) {
    try {
      c.ws.send(JSON.stringify({ type: "kicked", reason: reason || "", ...extra }));
      c.ws.close(1000, "Kicked");
      told++;
    } catch {}
  }
  return told;
};

// ---------- the People tab, in one payload ----------
// Sign a profile out EVERYWHERE, now: every sign-in session and unlock token is
// ended (in every sign-in mode), and each of its open sockets is told "kicked" and
// closed. The ended credentials are remembered: a device with no socket, or one that
// does not know "kicked", is told to sign in again on its next request instead of
// carrying on as a visitor (lib/resetgate.js). `extra` rides the message (`reset:
// true` tells a tab why). -> { kicked: sockets told, sessions: sign-ins ended }
const kickProfile = (p, reason, extra = {}) => {
  const kicked = putOut(realtime.clientsOfProfile(p), reason, extra);
  const sessions = require("../lib/sessions").revokeAllFor(p.id, { remember: true });
  profiles.revokeTokensFor(p.id, { remember: true });
  return { kicked, sessions };
};

const openScreens = () => [...realtime.clients.values()].map(realtime.publicClient);
// (by who they are; a screen that only knows a name goes by that)
const screensOf = (p, clients) => clients.filter((c) => (c.profileId ? c.profileId === p.id : !!c.profile && (c.profile === p.name || c.profile === p.id)));
// One person as a line of a list: who, how they sign in, what they do now.
const personLine = (p, clients) => ({
  id: p.id,
  name: p.name,
  realName: p.realName || null,
  avatar: p.avatar,
  avatarImage: p.avatarImage || null,
  color: p.color,
  username: p.username || null,
  email: p.email || null,
  hasGoogle: !!p.googleSub,
  claimed: profiles.isClaimed(p),
  hasPassword: !!p.passwordHash,
  locked: !!p.locked,
  mustReset: profiles.resetDue(p.id), // a new password is due: nothing else works for them until it is saved
  kids: profiles.kidsOf(p.id), // { maxAge } while children mode is on, else null (older admin pages)
  // children mode: on/off, the age, since when, and whether the account has its
  // passcode (never the passcode itself)
  childMode: { ...(profiles.childModeOf(p.id) || { maxAge: null, since: null }), on: !!profiles.childModeOf(p.id), passcodeSet: profiles.childPassSet(p.id), passcodeFromPin: !!(p.childPass && p.childPass.from === "household-pin") },
  lastSeen: profiles.lastSeenBefore(p.id) || null,
  live: screensOf(p, clients).map((c) => ({ id: c.id, activity: c.activity, details: c.details })),
});
// …and with everything their own page says.
const personWhole = (p, clients) => {
  const downloads = require("../media/downloads");
  const bans = realtime.bans.data || {};
  const rows = profiles.accessFor(p.id);
  const mine = ((downloads.rawJobs ? downloads.rawJobs() : []) || [])
    .filter((j) => j.profile && (j.profile === p.id || j.profile === p.name))
    .sort((a, b) => (b.at || 0) - (a.at || 0));
  return {
    ...personLine(p, clients),
    claimedAt: p.claimedAt || null,
    passwordSetup: profiles.setupDue(p.id), // (a FIRST password is due: signs in with Google only)
    authLog: require("../lib/authlog").forProfile(p.id, 8), // resets, password changes (no secrets)
    fails: rows.reduce((n, r) => n + (r.fails || 0), 0),
    access: rows.slice(0, 8).map((r) => ({
      ip: r.ip, device: r.device, first: r.first, last: r.last,
      count: r.count, fails: r.fails || 0, banned: !!bans[r.ip],
    })),
    sessions: require("../lib/sessions").listFor(p.id).length,
    live: screensOf(p, clients).map((c) => ({
      id: c.id, ip: c.ip, device: c.device, activity: c.activity, details: c.details, connectedAt: c.connectedAt,
    })),
    downloads: mine.slice(0, 5).map((j) => downloads.publicJob(j)),
    downloadsTotal: mine.length,
    // the copies this person replaced ("Get another version", media/replace.js): what, why, how it ended
    replaced: (() => { try { return require("../media/replace").forProfile(p.id).slice(0, 5); } catch { return []; } })(),
  };
};

// `?list=1`: a line for each person (the admin's lists); without it everything about
// everybody. One person's own page asks for that person.
router.get("/api/admin/people", (req, res) => {
  const bans = realtime.bans.data || {};
  const clients = openScreens();
  const people = profiles.list().map((p) => (req.query.list ? personLine : personWhole)(p, clients));
  res.json({
    authMode: require("../lib/authmode").get(),
    // kids profiles: is the household PIN set, and the limits on offer
    kidsPinSet: profiles.kidsPinSet(),
    // (children mode: the household PIN is only still needed while a migrated
    // account's passcode is its copy — or a kids profile is not migrated yet)
    kidsPinNeeded: profiles.householdPinNeeded(),
    kidsAges: require("../lib/kids").AGES,
    // what the PIN does and doesn't promise in this sign-in mode, in a sentence
    kidsScope: require("../lib/kids").scopeNote(require("../lib/authmode").get() === "closed"),
    requests: profiles.pendingList(),
    // password resets people asked for (lib/pwreset.js): only real profiles
    resetRequests: require("../lib/pwreset").pendingForAdmin().map((r) => {
      const p = profiles.list().find((x) => x.id === r.profileId);
      return { id: r.id, profileId: r.profileId, name: p ? p.name : "?", note: r.note, requestedAt: r.requestedAt, ip: r.ip, device: r.device, ...require("../lib/pwreset").askedFrom(r) };
    }),
    bans: Object.entries(bans).map(([ip, b]) => ({ ip, reason: (b && b.reason) || "", at: b && b.at })),
    ...(req.query.list ? {} : { clients }), // every open screen, whole
    people,
  });
});
// One person: everything about them, what they watched lately, and what they watch this second.
router.get("/api/admin/people/:id", (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "That person is not here any more." });
  const live = require("../lib/activity").gather();
  res.json({
    ...personWhole(p, openScreens()),
    recent: telemetry.sessions.data.filter((s) => (s.profileId ? s.profileId === p.id : s.profile === p.name) && (s.live || s.watchedSec >= 5)).slice(0, 60),
    at: live.at,
    now: live.now.filter((r) => r.person && r.person.id === p.id),
    screens: live.screens.filter((g) => g.person && g.person.id === p.id),
  });
});

// Children mode, the admin's side (docs/children-mode.md). No passcode asked: this
// router is admin-only.
//   { on: false }            turn it off (the passcode stays on the account)
//   { maxAge }               turn it on / change the age (needs the account's passcode
//                            set, or nobody could leave it)
//   { clearPasscode: true }  the passcode gone, and children mode off with it
router.post("/api/admin/profiles/:id/child-mode", (req, res) => {
  const id = req.params.id;
  const b = req.body || {};
  if (!profiles.exists(id)) return res.status(404).json({ error: "Not found" });
  let r;
  if (b.clearPasscode === true) r = profiles.clearChildPass(id);
  else if (b.on === false) r = profiles.setChildMode(id, null);
  else if (typeof b.maxAge === "number") {
    if (!profiles.childPassSet(id)) return res.status(400).json({ error: "This account has no passcode yet — Children mode is turned on from the account itself, where the passcode is chosen." });
    r = profiles.setChildMode(id, b.maxAge);
    if (!r.error) { try { require("../media/discover").refreshCertificates(); } catch {} }
  } else return res.status(400).json({ error: "Say on: false, maxAge, or clearPasscode: true." });
  if (r.error) return res.status(400).json(r);
  require("../lib/childmode").tell(id);
  try { require("../lib/authlog").add(b.clearPasscode ? "child-passcode-reset" : b.on === false ? "child-mode-off" : "child-mode-age", { profileId: id, via: "admin", by: "admin" }); } catch {}
  res.json({ ok: true, profile: r.profile, childMode: { ...(profiles.childModeOf(id) || {}), on: !!profiles.childModeOf(id), passcodeSet: profiles.childPassSet(id) } });
});

// Set or change the household PIN (4–6 digits; stored hashed, never logged). An
// empty pin removes it, refused while a kids profile exists: without a PIN nothing
// stops a child from leaving theirs.
router.post("/api/admin/kids-pin", async (req, res) => {
  const pin = (req.body || {}).pin;
  if (pin === null || pin === "") {
    // never by itself: the admin removes it, once nothing leans on it
    if (profiles.householdPinNeeded()) {
      return res.status(400).json({ error: "An account's Children mode passcode is still the household PIN — change the PIN instead, or wait until that account has its own passcode." });
    }
    return res.json({ ...profiles.clearKidsPin(), pinSet: false });
  }
  const r = await profiles.setKidsPin(typeof pin === "string" ? pin : "");
  if (r.error) return res.status(400).json(r);
  res.json({ ok: true, pinSet: true });
});

// Sign a person out everywhere: live sockets closed, sign-in sessions and
// unlock tokens revoked. They can come straight back with their password.
router.post("/api/admin/profiles/:id/kick", (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "Not found" });
  const r = kickProfile(p, "Signed out by the admin");
  res.json({ ok: true, kicked: r.kicked, sessions: r.sessions });
});

// ---------- password resets people asked for (lib/pwreset.js) ----------
// Why this person gets no code just now, or null: the sign-in page would not take it
// (resetTarget in routes/auth.js).
const noCodeFor = (p) => (profiles.kidsOf(p.id) ? { error: "A kids profile: use Set password instead.", kidsProfile: true }
  : p.locked ? { error: "The profile is locked. Unlock it first." } : null);
// Approve: the device that asked continues by itself (its ticket turns into a reset
// token), and the admin gets a one-time code to read out, for when that screen was
// closed. Decline: the waiting screen says so.
router.post("/api/admin/reset-requests/:id/approve", (req, res) => {
  const pwreset = require("../lib/pwreset");
  const asked = pwreset.pendingForAdmin().find((x) => x.id === req.params.id);
  const p = asked && profiles.list().find((x) => x.id === asked.profileId);
  if (p && noCodeFor(p)) return res.status(400).json(noCodeFor(p)); // (the request stays, for when it can be)
  const r = p && pwreset.decide(asked.id, true);
  if (!r) return res.status(404).json({ error: "That request is gone (answered, expired or asked again)." });
  const c = pwreset.issueCode(r.profileId);
  require("../lib/authlog").add("reset-approved", { profileId: r.profileId, by: "admin" });
  res.json({ ok: true, code: c.code, expiresAt: c.expiresAt });
});
router.post("/api/admin/reset-requests/:id/decline", (req, res) => {
  const r = require("../lib/pwreset").decide(req.params.id, false);
  if (!r) return res.status(404).json({ error: "That request is gone (answered, expired or asked again)." });
  require("../lib/authlog").add("reset-declined", { profileId: r.profileId, by: "admin" });
  res.json({ ok: true });
});
// A reset code without being asked (someone phoned the admin): 8 characters,
// 30 minutes, single use; the person types it under "I have a reset code".
router.post("/api/admin/profiles/:id/reset-code", (req, res) => {
  const p = profiles.list().find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "Not found" });
  if (noCodeFor(p)) return res.status(400).json(noCodeFor(p));
  const c = require("../lib/pwreset").issueCode(p.id);
  require("../lib/authlog").add("reset-code-given", { profileId: p.id, by: "admin" });
  res.json({ ok: true, code: c.code, expiresAt: c.expiresAt });
});

// Force a new password. The profile is signed out everywhere at once (kickProfile),
// and from here on its credentials open nothing but the route that saves a new
// password (lib/resetgate.js). The person signs in with the CURRENT password and is
// asked for a new one. Someone who has forgotten the current one cannot finish that:
// "Set password" (POST /api/admin/signin/:id/password) is the way, and it ends this
// requirement; "Reset password" after it makes what the admin chose a temporary
// password.
//
// A profile with NO password (`noPassword`) or a KIDS profile (`kidsProfile`) is
// only signed out: no flag is set (profiles.setMustReset has the why). `on: false`
// withdraws the requirement; credentials minted meanwhile become ordinary ones.
router.post("/api/admin/profiles/:id/force-reset", (req, res) => {
  const on = (req.body || {}).on !== false;
  const p = profiles.setMustReset(req.params.id, on);
  if (!p) return res.status(404).json({ error: "Not found" });
  if (!on) return res.json({ ok: true, mustReset: false });
  const raw = profiles.list().find((x) => x.id === req.params.id);
  const asked = !p.noPassword && !p.kidsProfile;
  const r = kickProfile(raw, asked ? "Please sign in again and pick a new password" : "Signed out by the admin", asked ? { reset: true } : {});
  res.json({
    ok: true,
    mustReset: asked,
    ...(p.noPassword ? { noPassword: true, hasGoogle: !!raw.googleSub } : {}),
    ...(p.kidsProfile ? { kidsProfile: true } : {}),
    kicked: r.kicked,
    sessions: r.sessions,
  });
});

// Delete a profile and all its state (progress, watchlist, ratings). No profile
// token needed, unlike the user-facing delete. Its devices are signed out at once
// (kickProfile), or a TV signed in to it would carry on on Home.
router.delete("/api/admin/profiles/:id", (req, res) => {
  if (profiles.list().length <= 1) {
    return res.status(400).json({ error: "Can't delete the last profile" });
  }
  const p = profiles.list().find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: "Not found" });
  // (before the profile goes: its sockets are found by what they said hello as)
  const r = kickProfile(p, "This profile was deleted");
  if (!profiles.remove(req.params.id)) {
    return res.status(404).json({ error: "Not found" });
  }
  res.json({ ok: true, kicked: r.kicked, sessions: r.sessions });
});

// An IPv6 address as a connection is known by: a router's page writes it in capitals or
// with all its zeros, a web server's log puts "::ffff:" before an IPv4 one, and a block on
// that spelling blocked nobody.
const known = (said) => {
  const ip = String(said || "").replace(/^::ffff:(?=\d+\.)/i, "");
  try { return require("net").isIPv6(ip) ? new URL(`http://[${ip}]`).hostname.slice(1, -1) : ip; } catch { return ip; }
};
router.post("/api/admin/ban", (req, res) => {
  const { reason } = req.body || {};
  const ip = known((req.body || {}).ip);
  if (!ip) return res.status(400).json({ error: "ip required" });
  // Bans apply to HTTP as well as websockets (server.js), so banning the address you
  // are administering FROM would lock you out of this API, with no way back but
  // hand-editing bans.json.
  if (ip === realtime.clientIp(req) || realtime.isLocal(ip)) {
    return res.status(400).json({
      error: "That's this machine — banning it would lock you out of the admin panel",
    });
  }
  realtime.bans.data[ip] = { reason: reason || "", at: new Date().toISOString() };
  realtime.bans.save();
  // Kick any connected clients from that IP
  for (const c of realtime.clients.values()) {
    if (c.ip === ip) {
      try {
        c.ws.send(JSON.stringify({ type: "banned", reason: reason || "" }));
        c.ws.close(1008, "Banned");
      } catch {}
    }
  }
  res.json({ ok: true });
});

router.post("/api/admin/unban", (req, res) => {
  const { ip } = req.body || {};
  delete realtime.bans.data[ip];
  realtime.bans.save();
  res.json({ ok: true });
});

router.post("/api/admin/broadcast", (req, res) => {
  const { message } = req.body || {};
  if (!message) return res.status(400).json({ error: "message required" });
  realtime.broadcastAll({ type: "admin_message", message: String(message).slice(0, 500) });
  res.json({ ok: true });
});

router.post("/api/admin/rescan", async (req, res) => {
  await scanner.scanAsync({ force: true, full: true });
  scanner.enrich();
  realtime.libraryUpdated();
  res.json({ ok: true, scannedAt: scanner.index.scannedAt });
});

// ---------- updates, restart, speed caps ----------

// Update checker: read-only, cached an hour, silent when offline. ?force=1
// refreshes the cache (the button in the Server tab).
router.get("/api/admin/update-check", async (req, res) => {
  const result = await require("../lib/updatecheck").check(req.query.force === "1");
  res.json(result);
});

// The published Android TV build: what the APK really is, what is announced,
// what the source says, and where they disagree (lib/tvapp.js).
router.get("/api/admin/tv-app", (req, res) => {
  res.json(require("../lib/tvapp").status());
});
// The same for the Android phone build (public/aurora-phone.apk).
router.get("/api/admin/phone-app", (req, res) => {
  res.json(require("../lib/tvapp").phone.status());
});

// The Restart button. The reply goes out first, then the server shuts down cleanly
// (lib/shutdown.js) and exits with the code its supervisor reads as "start me again
// now" (lib/supervisor.js). When nothing supervises the server it is NOT stopped:
// 409 with the sentence to show. So too in the middle of an update.
router.post("/api/admin/update/restart", (req, res) => {
  const supervisor = require("../lib/supervisor");
  if (!supervisor.detect()) return res.status(409).json({ ok: false, supervised: false, error: supervisor.NOT_SUPERVISED });
  const updating = require("../lib/adminactions").updating();
  if (updating) return res.status(409).json({ ok: false, error: updating });
  res.json({ ok: true, by: supervisor.detect() });
  setTimeout(() => { supervisor.requestRestart("restart from the admin page"); }, 400);
});

// aria2 global speed caps. GET reports the EFFECTIVE daemon values when it runs
// (plus what is kept); POST validates, keeps them (every daemon spawn applies them),
// and applies them live when the daemon is up.
const ARIA2_LIMIT = /^\d{1,9}[KM]?$/i; // aria2 format: 0=unlimited, 500K, 5M, bytes
router.get("/api/admin/aria2-limits", async (req, res) => {
  const aria2 = require("../media/aria2");
  const settings = require("../lib/settings");
  const out = {
    available: aria2.available(),
    running: aria2.running(),
    saved: {
      download: String(settings.data.aria2MaxDownload || "0"),
      upload: String(settings.data.aria2MaxUpload || "0"),
    },
    effective: null,
    // "Downloads at once": the setting, its bounds, and whether viewing is
    // holding new starts at 2 right now (media/dlslots.js).
    slots: null,
  };
  try { out.slots = require("../media/downloads").slots(); } catch {}
  if (out.running) {
    try {
      const opts = await aria2.getGlobalOptions();
      out.effective = {
        download: opts["max-overall-download-limit"],
        upload: opts["max-overall-upload-limit"],
        downloadSpeed: null,
      };
    } catch {}
  }
  res.json(out);
});

router.post("/api/admin/aria2-limits", async (req, res) => {
  const aria2 = require("../media/aria2");
  const settings = require("../lib/settings");
  // (what is not sent stays as it is: another open page may have changed it)
  const limitOf = (sent, saved) => String(sent ?? saved ?? "0").trim().toUpperCase();
  const download = limitOf(req.body && req.body.download, settings.data.aria2MaxDownload);
  const upload = limitOf(req.body && req.body.upload, settings.data.aria2MaxUpload);
  if (!ARIA2_LIMIT.test(download) || !ARIA2_LIMIT.test(upload)) {
    return res.status(400).json({ error: "limits look like 0 (unlimited), 500K or 5M" });
  }
  // "Downloads at once" rides on the same save. Checked BEFORE anything is stored, so
  // a refused number leaves the speed caps as they were too. A page that does not send
  // it changes only the caps.
  const dlslots = require("../media/dlslots");
  const wantsSlots = req.body && req.body.maxActive !== undefined && req.body.maxActive !== null && req.body.maxActive !== "";
  if (wantsSlots && dlslots.parseMaxActive(req.body.maxActive) == null) {
    return res.status(400).json({ error: `Downloads at once must be a whole number from ${dlslots.MIN_ACTIVE} to ${dlslots.MAX_ACTIVE}.` });
  }
  settings.data.aria2MaxDownload = download;
  settings.data.aria2MaxUpload = upload;
  settings.save();
  let applied = false;
  if (aria2.running()) {
    try {
      await aria2.setGlobalLimits({ download, upload });
      applied = true;
    } catch {}
  }
  // Takes effect at once: a raise pumps the queue, a lower number stops
  // nothing (running downloads finish; new ones wait).
  let maxActive = null;
  if (wantsSlots) {
    const r = await require("../media/downloads").setMaxActive(req.body.maxActive);
    if (r.error) return res.status(400).json({ error: r.error });
    maxActive = r.maxActive;
  }
  // Not running = nothing to throttle right now; ensure() re-applies the
  // persisted values on the next spawn, so "saved" is the honest answer.
  res.json({ ok: true, saved: { download, upload }, applied, maxActive });
});

// ---------- backups (lib/backup.js) and health alerts (lib/health.js) ----------
// The snapshots of the household's state: where they go, the last run, and each one
// with its size, date and whether it passes its check right now.
router.get("/api/admin/backups", async (req, res) => {
  try {
    res.json(await require("../lib/backup").status());
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
});
// Make one now (and apply retention, as the nightly run does).
router.post("/api/admin/backups", async (req, res) => {
  const backup = require("../lib/backup");
  try {
    const made = await backup.createNow({ prune: true });
    res.json({ ok: true, made, ...(await backup.status()) });
  } catch (e) {
    res.status(500).json({ error: String((e && e.message) || e) });
  }
});
// Download one. The name must be in the folder's own listing
// (backup.pathForDownload), never joined to a path on trust. The archive holds
// config.json and .env: it is as secret as they are.
router.get("/api/admin/backups/:name/download", async (req, res) => {
  const abs = await require("../lib/backup").pathForDownload(req.params.name).catch(() => null);
  if (!abs) return res.status(404).json({ error: "no such backup" });
  res.setHeader("Cache-Control", "no-store");
  res.download(abs, path.basename(abs), (err) => {
    if (err && !res.headersSent) res.status(500).json({ error: "could not read the backup" });
  });
});

// ---------- a copy of the household's data on every drive (lib/drivecopies.js) ----------
// The switch (off until the admin allows it) and the time; each drive's last copy;
// "Make a copy now"; one copy's contents; and the restore (typed RESTORE, then a
// restart: the copy goes in place before anything is read).
const driveCopiesReply = (res, r) => (r && r.error ? res.status(r.status || 400).json({ error: r.error }) : res.json(r));
router.get("/api/admin/backups/drives", async (req, res) => {
  try { res.json(await require("../lib/drivecopies").status()); } catch (e) { res.status(500).json({ error: String((e && e.message) || e) }); }
});
router.post("/api/admin/backups/drives/settings", async (req, res) => {
  const dc = require("../lib/drivecopies");
  const b = req.body || {};
  const r = dc.setSettings({ enabled: b.enabled, time: b.time });
  if (r.error) return res.status(400).json(r);
  res.json(await dc.status());
});
router.post("/api/admin/backups/drives/run", async (req, res) => {
  const dc = require("../lib/drivecopies");
  const r = await dc.runNow();
  if (r.error) return res.status(r.status || 500).json({ error: r.error });
  res.json({ ok: true, run: r.run, ...(await dc.status()) });
});
router.post("/api/admin/backups/drives/summary", async (req, res) => {
  const b = req.body || {};
  driveCopiesReply(res, await require("../lib/drivecopies").inspect({ location: String(b.location || ""), name: String(b.name || "") }));
});
router.post("/api/admin/backups/drives/restore", async (req, res) => {
  const b = req.body || {};
  driveCopiesReply(res, await require("../lib/drivecopies").restore({ location: String(b.location || ""), name: String(b.name || ""), confirm: String(b.confirm || "") }));
});

// ---------- the encoder limit (media/encbudget.js) ----------
// How many viewers may be encoded for at once, with the numbers it was worked out
// from, what is being encoded for whom, and what waits in the background.
const encodingView = () => {
  const budget = require("../media/encbudget");
  let load = null;
  try { load = require("../media/remux").encodeLoad(); } catch {}
  let cpu = null;
  try { cpu = require("../media/cpuwork").status(); } catch {}
  let hardware = null;
  try { hardware = require("../media/hwenc").status(); } catch {}
  const ex = budget.explain();
  // (cpuModel: explain()'s `cpu` is the processor's name, and `cpu` below is what is running)
  return { ...ex, cpuModel: ex.cpu, running: load, cpu, maxFixed: budget.MAX_FIXED, hardware };
};
router.get("/api/admin/encoding", (req, res) => res.json(encodingView()));
// { maxEncodes: "auto" | 1…16 } — anything else is refused.
router.post("/api/admin/encoding", (req, res) => {
  const budget = require("../media/encbudget");
  const settings = require("../lib/settings");
  // { hwEncode: "auto" | "on" | "off" } — the graphics card for the ladder's
  // encodes (media/hwenc.js); may come alone or with maxEncodes
  const hwv = (req.body || {}).hwEncode;
  if (hwv !== undefined) {
    if (!["auto", "on", "off"].includes(hwv)) return res.status(400).json({ error: 'Choose "auto", "on" or "off" for the graphics card.' });
    settings.data.hwEncode = hwv;
    if ((req.body || {}).maxEncodes === undefined) {
      settings.save();
      console.log(`[encode] graphics card set from the admin page: ${require("../media/hwenc").sentence()}`);
      return res.json({ ok: true, ...encodingView() });
    }
  }
  const v = (req.body || {}).maxEncodes;
  const n = Number(v);
  if (v === "auto") delete settings.data.maxEncodes;
  else if (Number.isInteger(n) && n >= 1 && n <= budget.MAX_FIXED) settings.data.maxEncodes = n;
  else return res.status(400).json({ error: `Choose "auto" or a whole number from 1 to ${budget.MAX_FIXED}.` });
  settings.save();
  console.log(`[encode] limit set from the admin page: ${budget.explain().sentence}`);
  res.json({ ok: true, ...encodingView() });
});
// ---------- "Your TVs" (lib/devices.js) ----------
// household: may a grown-up's phone also control the TVs signed in to the
// household's OTHER profiles? Off by default. A kids profile only ever controls its
// own.
router.get("/api/admin/remote", (req, res) => {
  const settings = require("../lib/settings");
  res.json({ household: settings.data.remoteHousehold === true, ...require("../lib/devices").status() });
});
router.post("/api/admin/remote", (req, res) => {
  const settings = require("../lib/settings");
  const v = (req.body || {}).household;
  if (typeof v !== "boolean") return res.status(400).json({ error: "household must be true or false" });
  settings.data.remoteHousehold = v;
  settings.save();
  require("../lib/devices").recheck();
  console.log(`[remote] household control ${v ? "on" : "off"} (admin page)`);
  res.json({ ok: true, household: v, ...require("../lib/devices").status() });
});

// ---------- data safety (lib/jsonstore.js) ----------
// Every store: saved or not, in safe mode or not; and what was recovered at
// boot, from what, and what was lost.
router.get("/api/admin/stores", (req, res) => {
  const js = require("../lib/jsonstore");
  const st = js.status();
  res.json({ ...st, recoveries: st.recoveries.slice(0, 20).map((r) => ({ ...r, sentence: js.recoverySentence(r) })) });
});
// "I have read these": the recoveries stop being findings. Nothing is deleted.
router.post("/api/admin/stores/ack", (req, res) => {
  const js = require("../lib/jsonstore");
  const n = js.acknowledgeRecoveries();
  try {
    const health = require("../lib/health");
    for (const c of health.status().checks) if (c.id.startsWith("store:") && !js.inSafeMode(c.id.slice(6))) health.clear(c.id, "Acknowledged on the admin page.");
  } catch {}
  res.json({ ok: true, acknowledged: n });
});
// The decision for a store in SAFE MODE: start it fresh. The name must be one of the
// stores that ARE in safe mode. The damaged file stays where it was set aside;
// writing resumes from what is in memory.
router.post("/api/admin/stores/:name/accept", (req, res) => {
  const js = require("../lib/jsonstore");
  const name = String(req.params.name || "");
  if (!js.status().safeMode.includes(name)) return res.status(404).json({ error: "That store is not in safe mode." });
  js.leaveSafeMode(name);
  try { require("../lib/health").clear(`store:${name}`, `${name} was started fresh on the admin's decision.`); } catch {}
  res.json({ ok: true, name });
});

router.get("/api/admin/alerts", (req, res) => {
  res.json(require("../lib/health").status());
});

// ---------- the Actions tab (lib/adminactions.js) ----------
// A FIXED list of named actions. A request names an action id; nothing it sends
// becomes a command or an argument.
router.get("/api/admin/actions", (req, res) => {
  res.json(require("../lib/adminactions").list());
});
router.post("/api/admin/actions/:id/run", (req, res) => {
  const r = require("../lib/adminactions").start(req.params.id);
  if (r.error) return res.status(r.status || 400).json(r);
  res.json(r);
});
router.get("/api/admin/actions/runs/:runId", (req, res) => {
  const run = require("../lib/adminactions").getRun(req.params.runId);
  if (!run) return res.status(404).json({ error: "No such run (the server may have restarted)." });
  res.json(run);
});

module.exports = router;
