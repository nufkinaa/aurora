// What the admin's screens open with:
//   GET /api/admin/home        the whole first screen in one answer (it is also
//                              what the sign-in form checks the password with)
//   GET /api/admin/titles      one short line per film and show
//   GET /api/admin/titles/:id  one title: its files, and who watched it
const path = require("path");
const express = require("express");
const realtime = require("../realtime");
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

router.get("/api/admin/home", answer(async () => {
  const activity = require("../lib/activity").gather();
  const { now, counts, today, at } = activity;
  return {
    summary: await require("../lib/adminsummary").gather(),
    now, counts, at,
    today: { watchSec: today.watchSec, plays: today.plays, people: today.people.length },
    reports: openReports(),
    requests: require("./requests").pending(),
  };
}));

// ---------- the library, one line per title ----------
const light = () => {
  const { movies, shows } = require("../media/freeup").tree();
  const pins = require("../media/untouched")._internals.data().pins || {};
  const films = movies.map((m) => ({
    id: m.id, kind: "movie", title: m.title, year: m.year || null, sizeBytes: m.sizeBytes, addedAt: m.addedAt,
    watched: m.watched, midway: m.midway, lastWatched: m.lastWatched, playing: m.streaming, keep: !!pins[m.id],
  }));
  const series = shows.map((s) => {
    const eps = s.seasons.flatMap((x) => x.episodes);
    const most = (k) => eps.reduce((n, e) => Math.max(n, e[k] || 0), 0);
    return {
      id: s.id, kind: "show", title: s.title, year: null, sizeBytes: s.sizeBytes,
      addedAt: Math.max(s.addedAt || 0, most("addedAt")), episodes: eps.length, seasons: s.seasons.length,
      watched: most("watched"), midway: most("midway"), lastWatched: most("lastWatched"),
      playing: eps.some((e) => e.streaming), keep: !!pins[s.id],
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
    if (last) rows.push({ id: p.id, name: p.name, finished: done, last });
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
  const tree = require("../media/freeup").tree().shows.find((x) => x.id === id);
  const byId = new Map(tree.seasons.flatMap((s) => s.episodes).map((e) => [e.id, e]));
  return {
    ...line, year: show.year || null,
    list: show.seasons.map((s) => ({
      season: s.number,
      sizeBytes: s.episodes.reduce((n, e) => n + (e.sizeBytes || 0), 0),
      episodes: s.episodes.map((e) => {
        const t = byId.get(e.id) || {};
        return { id: e.id, season: e.season, episode: e.episode, title: e.title, quality: qualityOf(e), sizeBytes: e.sizeBytes || 0, watched: t.watched || 0, midway: t.midway || 0, playing: !!t.streaming };
      }),
    })),
    watchers: watchersOf(eps.map((e) => [e.id, `S${e.season} E${e.episode}`])),
    copies: copiesOf((x) => ids.has(x)),
  };
}));

module.exports = router;
