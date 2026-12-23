// GET /api/next-episode: which episode comes after the one that is playing. One rule
// for every client (media/nextep.js).
//   ?id=<library episode id>
//   ?imdbId=tt…&season=2&episode=4[&title=…&year=…]   (a streamed episode)
// → { next: null
//          | { kind: "library", id, showId, season, episode, title }
//          | { kind: "stream", imdbId, season, episode, title, released },
//     why }
// `library`: on disk, so it plays at once and may start by itself. `stream`: not on
// disk, so offer it, never start it by itself. Never an error status for "nothing
// next": a player asks this in passing.
const express = require("express");
const nextep = require("../media/nextep");

const router = express.Router();

router.get("/api/next-episode", async (req, res) => {
  const q = req.query || {};
  try {
    const r = await nextep.nextFor({
      id: q.id ? String(q.id).slice(0, 300) : null,
      imdbId: q.imdbId,
      season: q.season,
      episode: q.episode,
      title: q.title,
      year: q.year,
    });
    // ("Episode 5" is only what the file is called: the real name, when it is known)
    res.json(r && r.next && r.next.kind === "library" ? { ...r, next: require("../profiles").realEpisodeName(r.next) } : r);
    // on disk: what its start waits for first (its cut and one probe) is known before Next is pressed
    if (r && r.next && r.next.kind === "library") require("../lib/playprep").warm(r.next.id);
    // The player asks this while an episode plays: a next episode that is not on disk
    // yet but IS in the download queue goes first now (media/dlprio.js).
    if (r && r.next && r.next.kind === "stream" && r.next.imdbId) {
      try {
        require("../media/downloads").markUrgent(
          { imdbId: r.next.imdbId, season: r.next.season, episode: r.next.episode },
          Date.now() + 45 * 60 * 1000, "the player's Up next is waiting for it");
      } catch {}
    }
  } catch {
    res.json({ next: null, why: "error" });
  }
});

module.exports = router;
