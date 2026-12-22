// What the admin's screens open with:
//   GET /api/admin/home        the whole first screen in one answer (the sign-in form
//                              also checks the password with it)
//   GET /api/admin/activity    who is watching and every open screen, this second
//   GET /api/admin/titles      one short line per film and show
//   GET /api/admin/titles/:id  one title: its files, and who watched it
const path = require("path");
const express = require("express");
const realtime = require("../realtime");
const inuse = require("../lib/inuse");
const scanner = require("../media/scanner");
const profiles = require("../profiles");

const router = express.Router();

// admin.js guards /api/admin too; this router does not lean on mount order.
router.use("/api/admin", (req, res, next) => {
  if (!realtime.isAdmin(req)) return res.status(403).json({ error: "Admin access required" });
  next();
});

const answer = (build) => async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  try {
    const out = await build(req);
    if (!out) return res.status(404).json({ error: "That title is not in the library any more." });
    res.json(out);
  } catch (e) {
    console.error("[admin]", req.path, e);
    res.status(500).json({ error: "Aurora could not work that out just now." });
  }
};

const openReports = () => require("./reports").open().map((r) => ({
  id: r.id, at: r.at, text: r.text, profile: r.profile || null, title: (r.context && r.context.title) || null,
}));

const UNDERWAY = new Set(["approved", "downloading"]);
router.get("/api/admin/home", answer(async () => ({
  summary: await require("../lib/adminsummary").gather(),
  ...require("../lib/activity").gather(),
  reports: openReports(),
  requests: require("./requests").pending(),
  jobs: require("../media/downloads").list().filter((j) => UNDERWAY.has(j.status)),
})));
// The live part alone, for the screen that shows who is watching.
router.get("/api/admin/activity", answer(() => require("../lib/activity").gather()));

// ---------- the library, one line per title ----------
// "Is it safe to delete?", by library id: how many finished it, how many are
// part-way through it, when it was last finished, whether it is playing now.
const marksOf = () => {
  const all = new Map();
  for (const p of profiles.list()) {
    for (const [id, x] of Object.entries(profiles.getProgress(p.id) || {})) {
      if (!x) continue;
      const m = all.get(id) || { watched: 0, midway: 0, lastWatched: 0 };
      if (x.finished) { m.watched++; m.lastWatched = Math.max(m.lastWatched, x.updatedAt || 0); }
      else if (x.position > 60) m.midway++;
      all.set(id, m);
    }
  }
  return (id) => ({ watched: 0, midway: 0, lastWatched: 0, ...all.get(id), playing: inuse.streamingNow(id) });
};
const sizeOf = (list) => list.reduce((n, x) => n + (x.sizeBytes || 0), 0);
const light = () => {
  const marks = marksOf();
  const pins = require("../media/untouched")._internals.data().pins || {};
  const films = scanner.index.movies.map((m) => ({
    id: m.id, kind: "movie", title: m.title, year: m.year || null, cover: m.cover || null, sizeBytes: m.sizeBytes || 0, addedAt: m.addedAt || 0,
    ...marks(m.id), keep: !!pins[m.id],
  }));
  const series = scanner.index.shows.map((s) => {
    const eps = s.seasons.flatMap((x) => x.episodes);
    const seen = eps.map((e) => marks(e.id));
    const most = (list, k) => list.reduce((n, e) => Math.max(n, e[k] || 0), 0);
    return {
      id: s.id, kind: "show", title: s.title, year: null, cover: s.cover || null, sizeBytes: sizeOf(eps),
      addedAt: Math.max(s.addedAt || 0, most(eps, "addedAt")), episodes: eps.length, seasons: s.seasons.length,
      watched: most(seen, "watched"), midway: most(seen, "midway"), lastWatched: most(seen, "lastWatched"),
      playing: seen.some((e) => e.playing), keep: !!pins[s.id],
    };
  });
  return films.concat(series);
};
router.get("/api/admin/titles", answer(() => ({ titles: light() })));

// Everyone who finished it or is part-way: the newest first, one row a person.
const watchersOf = (ids) => {
  const rows = [];
  for (const p of profiles.list()) {
    const prog = profiles.getProgress(p.id) || {};
    let done = 0;
    let last = null;
    for (const [id, about] of ids) {
      const x = prog[id];
      if (!x) continue;
      if (x.finished) done++;
      else if (!((x.position || 0) > 60)) continue;
      if (!last || (x.updatedAt || 0) > last.at) {
        last = { at: x.updatedAt || 0, episode: about, finished: !!x.finished, position: x.position || 0, duration: x.duration || 0 };
      }
    }
    if (last) rows.push({ id: p.id, name: p.name, avatar: p.avatar || null, avatarImage: p.avatarImage || null, color: p.color || null, finished: done, last });
  }
  return rows.sort((a, b) => b.last.at - a.last.at);
};

const copiesOf = (test) => {
  const out = [];
  for (const g of require("../media/copies").view()) {
    if (!g.copies.some((c) => c.libraryId && test(c.libraryId))) continue;
    out.push({
      season: g.season || null, episode: g.episode || null, spareBytes: g.spareBytes,
      copies: g.copies.map((c) => ({ ref: c.ref, quality: c.quality, sizeBytes: c.sizeBytes, fileName: c.fileName, plays: c.indexed, playing: c.streaming })),
    });
  }
  return out;
};

const fileOf = (id) => {
  const e = scanner.resolve(id);
  return e && e.path ? path.basename(e.path) : null;
};
const qualityOf = (x) => (x.height ? require("../media/copies").qualityOf(x.height, "", null) : null);

router.get("/api/admin/titles/:id", answer((req) => {
  const id = String(req.params.id);
  const line = light().find((t) => t.id === id);
  if (!line) return null;
  if (line.kind === "movie") {
    const m = scanner.index.movies.find((x) => x.id === id);
    return { ...line, fileName: fileOf(id), quality: qualityOf(m), watchers: watchersOf([[id, null]]), copies: copiesOf((x) => x === id) };
  }
  const show = scanner.index.shows.find((x) => x.id === id);
  const eps = show.seasons.flatMap((s) => s.episodes);
  const ids = new Set(eps.map((e) => e.id));
  const marks = marksOf();
  return {
    ...line, year: show.year || null,
    list: show.seasons.map((s) => ({
      season: s.number,
      sizeBytes: sizeOf(s.episodes),
      episodes: s.episodes.map((e) => {
        const { watched, midway, playing } = marks(e.id);
        return { id: e.id, season: e.season, episode: e.episode, title: e.title, quality: qualityOf(e), sizeBytes: e.sizeBytes || 0, watched, midway, playing };
      }),
    })),
    watchers: watchersOf(eps.map((e) => [e.id, `S${e.season} E${e.episode}`])),
    copies: copiesOf((x) => ids.has(x)),
  };
}));

module.exports = router;
