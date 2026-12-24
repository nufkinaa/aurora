// What is out there: the catalogue Browse shows, a title's full details, and the
// shelves on its page ("More like this", its series, its director).
const express = require("express");
const discover = require("../media/discover");
const imdb = require("../media/imdb");
const artahead = require("../media/artahead");
const { scored } = require("../media/scores");

const router = express.Router();

router.get("/api/discover", async (req, res) => {
  try {
    res.json(await discover.trending());
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

router.get("/api/discover/search", async (req, res) => {
  const q = String(req.query.q || "").trim();
  if (!q) return res.json({ movies: [], shows: [] });
  try {
    res.json(await discover.search(q, { waiting: true }));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// What Browse runs on: one page of one category, optionally narrowed to a genre.
// Paged here, not filtered in the browser, or a niche genre is left with three
// results. `page` is 0-based; `hasMore` says whether asking again is worth it.
router.get("/api/catalog", async (req, res) => {
  try {
    const out = await discover.catalog({
      waiting: true,
      type: req.query.type === "show" || req.query.type === "series" ? "show" : "movie",
      category: String(req.query.category || "trending"),
      genre: req.query.genre ? String(req.query.genre) : null,
      page: Math.max(0, Math.min(40, parseInt(req.query.page, 10) || 0)),
    });
    res.json(out);
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// The genres the catalog can actually serve, so the UI never offers one that
// comes back empty.
router.get("/api/catalog/genres", async (req, res) => {
  try {
    res.json({ genres: await discover.genres(req.query.type === "show" ? "show" : "movie", { waiting: true }) });
  } catch {
    res.json({ genres: [] });
  }
});

// Resolve a LIBRARY title to its IMDb id, so the one detail page can show both the
// local copy and the stream sources (keyed by IMDb id). The resolving and its
// on-disk cache live in media/imdb.js.
router.get("/api/imdb-for", async (req, res) => {
  const title = String(req.query.title || "").trim();
  if (!title) return res.status(400).json({ error: "title is required" });
  const imdbId = await imdb.resolve(
    title,
    req.query.type === "show" ? "show" : "movie",
    parseInt(req.query.year, 10) || null
  );
  res.json({ imdbId });
});

// Full metadata (backdrop, cast, episodes) for the Discover detail page.
// `?ahead=1`: a page that only looks ahead, nobody waits: what is on file, or null
// (an unknown title is not asked for outside; an old answer is renewed behind it, as ever).
router.get("/api/discover/meta/:type/:id", async (req, res) => {
  const { type, id } = req.params;
  try {
    if (req.query.ahead) return res.json(scored(discover.metaCached(type, id)));
    artahead.title(type, id, req);
    const meta = await discover.meta(type, id, { waiting: true });
    if (meta.seasons) setImmediate(() => { // (once the words are on their way)
      const s = require("../lib/authz").sessionFor(req);
      artahead.episodes(meta, req, (season, episode) => !!s && !!require("../profiles").getTitleRow(s.profile.id, `${id}:${season}:${episode}`));
    });
    res.json(scored(meta));
  } catch (err) {
    res.status(502).json({ error: err.message });
  }
});

// "More like this" for the detail page. Decoration on a page that must render
// regardless: failures answer an empty row, never a 5xx.
//
// `?profile=<id>` (optional): the row is re-ordered for that person; what they have
// already watched is left out, the rest lean towards their taste (media/recs
// personaliseSimilar). Honoured under the same rules as /api/home; anything else
// gets the plain row. Shape: { items, source }.
router.get("/api/discover/similar/:type/:id", async (req, res) => {
  try {
    const type =
      req.params.type === "series" || req.params.type === "show"
        ? "series"
        : "movie";
    const id = String(req.params.id || "");
    if (!/^tt\d{4,12}$/.test(id)) return res.json({ items: [] });
    const similar = require("../media/similar");
    const row = await similar.similar(type, id, parseInt(req.query.tmdbId, 10) || null);
    const profileId = personalFor(req);
    // (more are known than fit on the row: a child's is cut after what is not for a child is out)
    const items = (row.items || []).filter(req.kidsAllows || Boolean);
    let out = { items: items.slice(0, similar.SHOW_MAX), personalised: false };
    if (profileId) {
      try { out = require("../media/recs").personaliseSimilar(items, profileId, { limit: similar.SHOW_MAX }); } catch {}
    }
    res.json({ items: out.items.map(scored), source: row.source, ...(out.personalised ? { personalised: true } : {}) });
  } catch {
    res.json({ items: [] });
  }
});

// Whose taste may shape this answer? The profile the request names, when it would
// also be allowed that profile's home screen: the session owns it (or sign-in is not
// enforced), it is not locked, and a password-protected one has its unlock token.
// Otherwise nobody's.
const personalFor = (req) => {
  const id = typeof req.query.profile === "string" ? req.query.profile : "";
  if (!id || !/^[\w-]{1,40}$/.test(id)) return null;
  try {
    const profiles = require("../profiles");
    const authz = require("../lib/authz");
    if (!profiles.exists(id) || profiles.isLocked(id) || !authz.profileAllowed(req, id)) return null;
    const s = authz.sessionFor(req);
    const owns = !!s && s.profile.id === id;
    if (!owns && profiles.isProtected(id) && !profiles.tokenValid(id, req.get("X-Profile-Token"))) return null;
    return id;
  } catch {
    return null;
  }
};

// The franchise a film belongs to, and its director's other films — two
// more shelves on the detail page. Decoration: failures answer empty.
router.get("/api/discover/collection/:type/:id", async (req, res) => {
  try {
    const type = req.params.type === "series" || req.params.type === "show" ? "series" : "movie";
    const id = String(req.params.id || "");
    if (!/^tt\d{4,12}$/.test(id)) return res.json({ collection: null, director: null, creator: null, network: null });
    const similar = require("../media/similar");
    const shelves = await similar.collection(type, id, parseInt(req.query.tmdbId, 10) || null);
    res.json(Object.fromEntries(Object.entries(shelves).map(([name, shelf]) => [name, shelf && { ...shelf, items: shelf.items.map(scored) }])));
  } catch {
    res.json({ collection: null, director: null, creator: null, network: null });
  }
});

module.exports = router;
