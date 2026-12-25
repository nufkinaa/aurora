// One title, from whichever side it was opened: what is here, what the
// catalogue knows, and how far this person is. No drawing in this file.
//
//   openTitle({ source, type, id }) -> t, or { gone: "why" }
//   t = { lib, meta, imdbId, isShow, canGet, title, year, story, score, genres,
//         length, seasons: [{ number, episodes: [ep] }], late }
//   ep = { season, episode, title, overview, released, thumbnail, files, local }
//        files: every copy of it that is here; local: the one Play uses
//   t.late: the catalogue's half, still on its way (fill(t, meta) takes it in)
//   t.device: opened from Downloads: Play means the copy on this device
//   t.away: no server: the page as it was kept with the copies here (offlinePage.js), and only
//           they are `local`; "gone": the server is there and has it no more. t.cast: who is in it
import { api, fromDevice } from "../api.js";
import { fmtDuration, resolveAirStates, artUrl } from "../ui.js";
import { copyHere, leaving, whenIndexed } from "../offlineUi.js";
import { state, isChild, loadLibrary, progressFor, episodeProgressFor, titleProgressFor, pageProgress, serverFacts, ratingFor } from "../state.js";

const plain = (s) => (s || "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");
const metaType = (isShow) => (isShow ? "show" : "movie");

// The title's own copy here: by its IMDb id, else by its name (a folder may
// carry more words than the title does).
const findHere = (meta, imdbId) => {
  const pool = state.library ? (meta.type === "show" ? state.library.shows : state.library.movies) || [] : [];
  const byId = imdbId && pool.find((i) => i.imdbId === imdbId);
  if (byId) return byId.id;
  const want = plain(meta.title);
  if (!want) return null;
  const other = (i) => !!(imdbId && i.imdbId && i.imdbId !== imdbId); // (known to be another of the same name: "The Office")
  const same = pool.find((i) => !other(i) && plain(i.title) === want && !(meta.year && i.year && Math.abs(i.year - meta.year) > 1 && meta.type !== "show"));
  if (same) return same.id;
  const near = pool.find((i) => {
    const have = plain(i.title);
    if (other(i) || (meta.year && i.year && Math.abs(i.year - meta.year) > 1)) return false;
    return Math.min(have.length, want.length) >= 4 && (have.startsWith(want) || want.startsWith(have));
  });
  return near ? near.id : null;
};

const seconds = (runtime) => {
  const s = String(runtime || "");
  const h = /(\d+)\s*h/i.exec(s);
  const m = /(\d+)\s*m/i.exec(s);
  return h || m ? ((h ? +h[1] : 0) * 60 + (m ? +m[1] : 0)) * 60 : (parseInt(s, 10) || 0) * 60;
};

// The episodes there are, each with the copies of it that are here. More than
// one copy of an episode: the one this person chose, else the first (the best).
const named = (s) => (s && !/^(TB[AD]|TBC|episode \d+)$/i.test(s.trim()) ? s : null);
const mergeSeasons = (lib, meta, chosen) => {
  const out = new Map();
  const at = (season, episode) => {
    if (!out.has(season)) out.set(season, new Map());
    const eps = out.get(season);
    if (!eps.has(episode)) eps.set(episode, { season, episode, title: null, overview: null, released: null, thumbnail: null, files: [], local: null });
    return eps.get(episode);
  };
  for (const s of (meta && meta.seasons) || []) {
    for (const e of s.episodes || []) Object.assign(at(+s.number, +e.episode), { title: named(e.title), overview: e.overview || null, released: e.released || null, thumbnail: e.thumbnail || null });
  }
  for (const s of (lib && lib.seasons) || []) {
    for (const e of s.episodes || []) {
      const ep = at(+s.number, +e.episode);
      ep.files.push(e);
      ep.title = ep.title || named(e.title);
    }
  }
  const mine = new Set(chosen || []);
  return [...out].filter(([n]) => Number.isFinite(n)).sort((a, b) => (a[0] || 1e9) - (b[0] || 1e9)).map(([number, eps]) => ({
    number,
    episodes: [...eps.values()].sort((a, b) => a.episode - b.episode).map((ep) => ({ ...ep, local: ep.files.find((f) => mine.has(f.id)) || ep.files[0] || null })),
  }));
};

export const airedOf = (season) => {
  const states = resolveAirStates(season.episodes);
  return season.episodes.filter((_, i) => states[i] === "aired");
};

// Is this very file on this device (and staying)?
export const isCopy = (id) => !leaving(id) && !!copyHere(id);
// (more than one file of an episode: the one that is on this device)
const copiesIn = (lib) => [...((lib && lib.seasons) || []).flatMap((s) => s.episodes || []).map((e) => e.id).filter(isCopy), ...((lib && lib.chosenVersions) || [])];

// An episode's picture: the catalogue's, else a moment of its file.
export const stillOf = (ep) => (ep.thumbnail ? artUrl(ep.thumbnail, 208) : ep.local ? `/img/frame/${encodeURIComponent(ep.local.id)}?t=${Math.max(30, Math.floor((ep.local.duration || 600) * 0.12))}` : null);
// Who is in it, from X-Ray's answer. Whoever made it comes first: a film's director, a show's maker.
export const peopleOf = (x) => {
  const seen = new Set();
  const makers = (x.crew || []).filter((c) => /^(director|creator)$/i.test(c.job || "")).map((c) => ({ ...c, role: c.job }));
  return [...makers, ...(x.cast || [])].filter((c) => c.name && !seen.has(c.name) && seen.add(c.name)).slice(0, 24)
    .map(({ id, name, role, photo }) => ({ id: id || null, name, role: role || null, photo: photo || null }));
};

// The two halves put together. Called again when either of them changes.
export const fill = (t, meta = t.meta) => {
  // (opened from Downloads: the file that is on this device, whichever of a film's was chosen)
  const own = t.device && !t.isShow && t.lib && [t.lib, ...(t.lib.versions || [])].find((v) => isCopy(v.id));
  if (own && own.id !== t.lib.id) t.lib = { ...t.lib, id: own.id };
  const { lib } = t;
  t.meta = meta || null;
  const m = meta || {};
  const l = lib || {};
  t.title = l.title || m.title || "";
  t.story = m.synopsis || l.synopsis || null;
  t.score = l.rating || m.rating || null;
  t.genres = (m.genres && m.genres.length ? m.genres : l.genres) || [];
  t.poster = m.poster || l.cover || null;
  t.backdrop = m.backdrop || l.backdrop || null;
  t.seasons = t.isShow ? mergeSeasons(lib, meta, t.device ? copiesIn(lib) : l.chosenVersions) : [];
  // A show's year is the year it began, whatever the files' folder says.
  const first = t.isShow && t.seasons.flatMap((s) => (s.number ? s.episodes : [])).find((e) => Number.isFinite(Date.parse(e.released)));
  t.year = (first && new Date(first.released).getUTCFullYear()) || (t.isShow ? m.year || l.year : l.year || m.year) || null;
  t.runtime = seconds(m.runtime);
  t.length = t.isShow ? 0 : l.duration || t.runtime;
  return t;
};

const within = (p, ms) => Promise.race([p, new Promise((r) => setTimeout(r, ms, undefined))]);

// The page as it was kept with the copies here: with no server, or when the server has it no more.
const kept = async (id, away = true) => {
  await whenIndexed();
  const page = await import("../offlinePage.js").then((m) => m.pageHere(id)).catch(() => null);
  return page && fill({ lib: page.lib, imdbId: page.imdbId, cast: page.cast, late: null, isShow: page.lib.type === "show", canGet: false, device: true, away }, page.meta);
};
// `imdbId`: when it is known before the page's first answer, what hangs on it is asked for with the
// rest, not after it.
export const openTitle = async ({ source, type, id, device = false, imdbId: early = source === "library" ? null : id }) => {
  if (device) await whenIndexed();
  if (document.documentElement.classList.contains("net-off")) {
    const page = await kept(id);
    if (page) return page;
  }
  // (nobody answered; or it was taken off the server, and lives on here)
  const instead = async (err) => ((!err.status || err.net || err.status >= 500 || (device && err.status === 404)) && (await kept(id, err.status === 404 ? "gone" : true))) || { gone: err };
  const history = pageProgress().catch(() => {});
  if (early) {
    const pid = state.profile ? state.profile.id : null;
    for (const p of [
      api.discoverMeta(metaType(type !== "movie"), early),
      type !== "movie" && api.franchiseFor(early, { type: "series", profileId: pid }),
      pid && api.householdFor(pid, early),
    ]) if (p) p.catch(() => {});
  }
  let lib = null;
  let meta = null;
  let late = null;
  let imdbId = null;
  if (source === "library") {
    try { lib = await api.item(id); } catch (err) { return instead(err); }
    // (an answer of another day, as nobody is there)
    const page = fromDevice() && (await kept(id));
    if (page) return page;
    imdbId = lib.imdbId || (await api.imdbFor(lib.type, lib.title, lib.year).catch(() => null))?.imdbId || null;
    if (imdbId) {
      // What is here never waits for the catalogue: it comes in when it comes.
      const asked = api.discoverMeta(metaType(lib.type === "show"), imdbId).catch(() => null);
      meta = await within(asked, 700);
      if (meta === undefined) { late = asked; meta = null; }
    }
  } else {
    imdbId = id;
    const library = loadLibrary().catch(() => {});
    try { meta = await api.discoverMeta(metaType(type !== "movie"), id); } catch (err) { return instead(err); }
    await library;
    const here = meta && findHere(meta, imdbId);
    if (here) lib = await api.item(here).catch(() => null);
    if (!lib && !(meta && meta.title)) return { gone: null };
  }
  await Promise.all([history, serverFacts()]);
  return fill({ lib, imdbId, late, device, isShow: (lib || meta).type === "show", canGet: state.torrents !== false && !!imdbId && !isChild() }, meta);
};

// Asks again for the copy that is here (something landed, was chosen, or went).
export const readLib = async (t, id = t.lib && t.lib.id) => {
  await loadLibrary(true).catch(() => {});
  const here = id || findHere({ type: metaType(t.isShow), title: t.title, year: t.year }, t.imdbId);
  if (here) t.lib = (await api.item(here).catch(() => null)) || t.lib;
  return fill(t);
};

// ----- where this person is -----
export const watchId = (t, ep = null) => (ep ? (ep.local ? ep.local.id : `stream|${t.imdbId}|${ep.season}|${ep.episode}`) : t.lib ? t.lib.id : `stream|${t.imdbId}`);
export const progressOf = (t, ep = null) => {
  const own = progressFor(watchId(t, ep));
  const other = ep ? episodeProgressFor(t.imdbId, ep.season, ep.episode) : titleProgressFor({ imdbId: t.imdbId });
  if (!own || !other) return own || other || null;
  return (other.updatedAt || 0) > (own.updatedAt || 0) ? other : own;
};
export const isWatched = (t, ep = null) => !!progressOf(t, ep)?.finished;
const underWay = (p) => !!p && !p.finished && p.position > 10 && p.duration > 0;

const AGAIN_MS = 14 * 86400e3; // seen this long before the one just finished: a second round
// Opened for a moment is not watching it (src/media/continuerow.js has the same two rules)
const peeked = (p) => !p.finished && p.position < Math.min(120, p.duration > 0 ? p.duration / 4 : 120);
// What Play means here: this film, or the episode this person is at (`want`:
// the one the address named). -> { ep, p: 0..1, resume, again, done, minutes }
// Opened from Downloads: among the episodes on this device, while one of them is left.
export const placeIn = (t, want = null) => {
  const here = t.device && t.isShow ? placeAmong(t, want, (e) => !!e.local && isCopy(e.local.id)) : null;
  return here && here.ep && (t.away || !here.done) ? here : placeAmong(t, want);
};
const placeAmong = (t, want, only = () => true) => {
  let ep = null;
  let done = false;
  if (t.isShow) {
    const all = t.seasons.filter((s) => s.number > 0).flatMap(airedOf).filter(only);
    ep = want && t.seasons.flatMap((s) => s.episodes).find((e) => e.season === want.season && e.episode === want.episode);
    if (!ep) {
      // The one touched last; of those ticked in one go, the furthest. When it is
      // finished: the next one not seen, as Home has it (src/media/continuerow.js).
      const when = (p) => (p && p.updatedAt) || 0;
      const seen = all.map((e) => ({ e, p: progressOf(t, e) })).filter(({ p }) => p && (p.finished || p.position > 10));
      const watched = seen.filter(({ p }) => !peeked(p));
      let last = null;
      for (const x of watched.length ? watched : seen) if (when(x.p) >= (last ? when(last.p) - 2000 : 0)) last = x;
      const again = (p) => !p.marked && when(p) > 0 && when(last.p) - when(p) > AGAIN_MS;
      ep = !last ? all[0] : !last.p.finished ? last.e : all.slice(all.indexOf(last.e) + 1).find((e) => { const p = progressOf(t, e); return !p || !p.finished || again(p); });
      if (!ep && all.length) { ep = all.find((e) => !isWatched(t, e)) || null; done = !ep; ep = ep || all[0]; }
      if (!ep) ep = t.seasons.flatMap((s) => s.episodes).filter(only)[0] || null;
    }
  } else done = isWatched(t);
  const at = done ? null : progressOf(t, ep);
  const resume = underWay(at);
  return {
    ep, done, resume,
    p: done ? 1 : resume ? Math.min(1, at.position / at.duration) : 0,
    minutes: resume ? Math.max(1, Math.round((at.duration - at.position) / 60)) : 0,
    begun: resume || done || (t.isShow && t.seasons.some((s) => s.episodes.some((e) => progressOf(t, e)))),
  };
};

// The one button's words, wherever the title stands: "Resume S3 E4"
export const playWord = (now, want = null) => {
  if (now.done) return "Watch again";
  const which = now.ep && (now.begun || want) ? ` S${now.ep.season} E${now.ep.episode}` : "";
  return `${now.resume ? "Resume" : "Play"}${which}`;
};

export const starsOf = (t) => ratingFor(t.imdbId) || ratingFor(t.lib && t.lib.id) || 0;

// ----- the same title, as the rest of the site knows it -----
export const nameOf = (t, ep = null) => (ep ? `${t.title} S${ep.season} E${ep.episode}` : t.title);
export const asItem = (t) => (t.lib
  ? { ...t.lib, imdbId: t.imdbId, cover: t.lib.cover || t.poster, backdrop: t.backdrop }
  : { source: "stream", imdbId: t.imdbId, type: metaType(t.isShow), title: t.title, year: t.year, cover: t.poster, poster: t.poster, backdrop: t.backdrop, genres: t.genres, rating: t.score });
export const asEpisode = (t, ep) => ({ ...ep.local, showId: t.lib && t.lib.id, showTitle: t.title, imdbId: t.imdbId, season: ep.season, episode: ep.episode, title: ep.title || ep.local.title, cover: ep.local.cover || t.poster });
export const lengthOf = (ep) => (ep.local && ep.local.duration ? fmtDuration(ep.local.duration) : "");
