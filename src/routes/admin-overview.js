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
const { slowly } = require("../lib/slices");

const router = express.Router();

// admin.js guards /api/admin too; this router does not lean on mount order.
router.use("/api/admin", realtime.adminOnly);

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
  jobs: require("../media/downloads").list().filter((j) => UNDERWAY.has(j.status)),
})));
// The live part alone, for the screen that shows who is watching.
router.get("/api/admin/activity", answer(() => require("../lib/activity").gather()));

// ---------- the library, one line per title ----------
// Everybody's rows. A title is watched as a title, whichever of its files was played and
// whatever that file was called then: profiles.js keeps a row per title, and a file's own row
// counts where nobody knows the title's IMDb id (a film's newest, when it has several files).
// `at`: under what a file's title is found; `filesOf`: a film with its other versions.
const everybody = () => {
  const keys = require("../media/identity").ensureStamped();
  const versions = new Map();
  const film = new Map(); // another version of it -> the film
  for (const m of scanner.index.movies) {
    if (!m.copies) continue;
    versions.set(m.id, [m.id, ...m.copies]);
    for (const c of m.copies) film.set(c, m.id);
  }
  const at = (id) => keys.get(id) || film.get(id) || id;
  const filesOf = (id) => versions.get(id) || [id];
  const newer = (a, b) => (!a || (b && (b.updatedAt || 0) > (a.updatedAt || 0)) ? b : a);
  const people = profiles.list().map((p) => {
    profiles.getTitleRow(p.id, ""); // (files every row under its title first)
    const { titles, progress } = profiles.stateOf(p.id);
    return {
      p,
      row: (k) => titles[k] || (versions.has(k) ? versions.get(k).map((f) => progress[f]).reduce(newer) : progress[k]),
      // (a stream's key is no library id)
      all: () => [...Object.keys(titles), ...new Set(Object.keys(progress).filter((id) => id.length < 40 && !keys.has(id)).map(at))],
    };
  });
  return { people, at, filesOf };
};
// "Is it safe to delete?", by library id: how many finished it, how many are
// part-way through it, when it was last finished, whether it is playing now.
// (`ids`: only these are asked about, not everything everybody ever watched)
const marksOf = (ids = null) => {
  const { people, at, filesOf } = everybody();
  const asked = ids && new Set([...ids].map(at));
  const all = new Map();
  for (const { row, all: every } of people) {
    for (const k of asked || every()) {
      const x = row(k);
      if (!x) continue;
      let m = all.get(k);
      if (!m) all.set(k, m = { watched: 0, midway: 0, lastWatched: 0 });
      if (x.finished) { m.watched++; if (x.updatedAt > m.lastWatched) m.lastWatched = x.updatedAt; }
      else if (x.position > 60) m.midway++;
    }
  }
  return (id) => {
    const m = all.get(at(id));
    return { watched: m ? m.watched : 0, midway: m ? m.midway : 0, lastWatched: m ? m.lastWatched : 0, playing: filesOf(id).some((f) => inuse.streamingNow(f)) };
  };
};
const sizeOf = (list) => list.reduce((n, x) => n + (x.sizeBytes || 0), 0);
const most = (list, k) => list.reduce((n, e) => Math.max(n, e[k] || 0), 0);
const episodesOf = (s) => s.seasons.flatMap((x) => x.episodes);
// Missing parts of its file, in words (media/filecheck.js), or null: of a film with several files
// the one that has them; of a show how many episodes.
const brokenIn = (id) => require("../media/filecheck").whereIn(id);
const brokenOf = (ids) => ids.map(brokenIn).find(Boolean) || null;
const brokenEpisodes = (eps) => {
  const bad = eps.filter((e) => brokenIn(e.id));
  return bad.length ? `${bad.length === 1 ? `S${bad[0].season} E${bad[0].episode} has` : `${bad.length} episodes have`} broken parts.` : null;
};
const pinsNow = () => require("../media/untouched")._internals.data().pins || {};
const filmLine = (m, marks, pins) => ({
  id: m.id, kind: "movie", title: m.title, year: m.year || null, cover: m.cover || null, sizeBytes: m.sizeBytes || 0, addedAt: m.addedAt || 0,
  ...marks(m.id), keep: !!pins[m.id], broken: brokenOf([m.id, ...(m.copies || [])]),
});
const showLine = (s, marks, pins) => {
  const eps = episodesOf(s);
  const seen = eps.map((e) => marks(e.id));
  return {
    id: s.id, kind: "show", title: s.title, year: null, cover: s.cover || null, sizeBytes: sizeOf(eps),
    addedAt: Math.max(s.addedAt || 0, most(eps, "addedAt")), episodes: eps.length, seasons: s.seasons.length,
    watched: most(seen, "watched"), midway: most(seen, "midway"), lastWatched: most(seen, "lastWatched"),
    playing: seen.some((e) => e.playing), keep: !!pins[s.id], broken: brokenEpisodes(eps),
  };
};
// (what is 0, false or not known goes unsaid: thousands of lines over a far line)
const short = (t) => { for (const k of Object.keys(t)) if (!t[k]) delete t[k]; return t; };
const light = () => {
  const [marks, pins] = [marksOf(), pinsNow()];
  return [...scanner.index.movies.map((m) => filmLine(m, marks, pins)), ...scanner.index.shows.map((s) => showLine(s, marks, pins))].map(short);
};
// `first`: only that many of the newest, for a page that opens before the whole list has come.
const newest = (many) => {
  const { movies, shows } = scanner.index;
  const all = [...movies.map((m) => [m.addedAt || 0, m, filmLine]), ...shows.map((s) => [Math.max(s.addedAt || 0, most(episodesOf(s), "addedAt")), s, showLine])]
    .sort((a, b) => b[0] - a[0]).slice(0, many);
  const [marks, pins] = [marksOf(all.flatMap(([, x, line]) => (line === filmLine ? [x.id] : episodesOf(x).map((e) => e.id)))), pinsNow()];
  return all.map(([, x, line]) => short(line(x, marks, pins)));
};
router.get("/api/admin/titles", answer((req) => {
  const first = Math.min(200, Number(req.query.first) || 0);
  const count = scanner.index.movies.length + scanner.index.shows.length;
  return first && first < count ? { titles: newest(first), count } : { titles: light(), count };
}));

// Everyone who finished it or is part-way: the newest first, one row a person.
const watchersOf = (ids) => {
  const { people, at } = everybody();
  const asked = new Map(ids.map(([id, about]) => [at(id), about]));
  const rows = [];
  for (const { p, row } of people) {
    let done = 0;
    let last = null;
    for (const [k, about] of asked) {
      const x = row(k);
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

const copiesOf = async (ids) => {
  const out = [];
  for (const g of await slowly(require("../media/copies").viewing(ids), { ms: 20 })) {
    if (!g.copies.some((c) => ids.has(c.libraryId))) continue;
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
const qualityOf = (x) => (x.height ? require("../media/copies").qualityOf(x.height, "", null, x.width) : null);

router.get("/api/admin/titles/:id", answer(async (req) => {
  const id = String(req.params.id);
  const m = scanner.index.movies.find((x) => x.id === id);
  if (m) return { ...filmLine(m, marksOf([id]), pinsNow()), fileName: fileOf(id), quality: qualityOf(m), watchers: watchersOf([[id, null]]), copies: await copiesOf(new Set([id])) };
  const show = scanner.index.shows.find((x) => x.id === id);
  if (!show) return null;
  const eps = episodesOf(show);
  const ids = new Set(eps.map((e) => e.id));
  const marks = marksOf(ids);
  return {
    ...showLine(show, marks, pinsNow()), year: show.year || null,
    list: show.seasons.map((s) => ({
      season: s.number,
      sizeBytes: sizeOf(s.episodes),
      episodes: s.episodes.map((e) => {
        const { watched, midway, playing } = marks(e.id);
        return { id: e.id, season: e.season, episode: e.episode, title: e.title, quality: qualityOf(e), sizeBytes: e.sizeBytes || 0, watched, midway, playing, broken: brokenIn(e.id) };
      }),
    })),
    watchers: watchersOf(eps.map((e) => [e.id, `S${e.season} E${e.episode}`])),
    copies: await copiesOf(ids),
  };
}));

module.exports = router;
