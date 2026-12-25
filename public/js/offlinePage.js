// The page of a title that is on this device: the film's or the show's own, with its picture, its
// story, its episodes and who is in it, when no server can be reached (or it has the title no more).
//
//   followCopies()    keeps the page of every copy that has none (also of one that is still coming in),
//                     and lets go those of copies that went
//   pageHere(id)      -> { lib, meta, imdbId, cast }, made of what is here; null: nothing of it is
//
// Kept beside the copies in the browser's cache "aurora-media": /offline/page/<id> is the words, and
// every picture stands under the address the page asks for (the worker answers from there: sw.js).
import { artUrl } from "./ui.js";
import { api } from "./api.js";
import { viewer, takeQueued } from "./state.js";
import { heroArt } from "./hero.js";
import { fill, peopleOf, stillOf } from "./title/data.js";
import { leaving } from "./offlineUi.js";
import * as offline from "./offline.js";

const CACHE = "aurora-media";
const OLD_MS = 14 * 86400e3; // asked for again after this (a season goes on)
const STILLS = 60; // pictures of episodes, of the seasons that have a copy here
const keyOf = (id) => `/offline/page/${encodeURIComponent(id)}`;
const titleOf = (copy) => copy.showId || copy.id;
const seasonOf = (copy) => copy.season ?? null;
const isEpisode = (copy) => copy.season != null && !!copy.showTitle;
const read = async (id) => { try { return await (await (await caches.open(CACHE)).match(keyOf(id))).json(); } catch { return null; } };
const write = async (id, page) => (await caches.open(CACHE)).put(keyOf(id), new Response(JSON.stringify(page), { headers: { "Content-Type": "application/json" } }));

const stillsFor = (t, copies) => {
  const here = (ep) => ep.files.some((f) => copies.some((c) => c.id === f.id));
  return t.seasons.filter((s) => copies.some((c) => c.season === s.number)).flatMap((s) => s.episodes).sort((a, b) => here(b) - here(a)).slice(0, STILLS).map(stillOf);
};
const keepPage = async (id, copies) => {
  const lib = await api.item(id);
  const isShow = lib.type === "show";
  const imdbId = lib.imdbId || ((await api.imdbFor(lib.type, lib.title, lib.year).catch(() => null)) || {}).imdbId || null;
  let unsaid = false; // the catalogue gave no answer: asked again the next time, with what is known until then
  const [now, x] = imdbId ? await Promise.all([
    api.discoverMeta(isShow ? "show" : "movie", imdbId).catch((err) => { unsaid = !err || err.status !== 404; return null; }),
    api.xray({ type: isShow ? "series" : "movie", imdbId, keys: [id] }).catch(() => null),
  ]) : [];
  const meta = now || ((await read(id)) || {}).meta || null;
  const t = fill({ lib, imdbId, isShow }, meta);
  const cast = peopleOf(x || {});
  const { large, logo } = heroArt({ imdbId, id, backdrop: t.backdrop, cover: t.poster });
  const { title, year, synopsis, rating, genres, backdrop, cover, duration } = lib;
  const ours = (u) => typeof u === "string" && u.startsWith("/");
  const small = [logo, ...[t.poster, ...copies.map((c) => c.cover)].map((u) => artUrl(u, 200)), ...stillsFor(t, copies), ...cast.map((p) => artUrl(p.photo, 104))];
  const page = {
    lib: { title, year, synopsis, rating, genres, backdrop, cover, duration }, imdbId, cast,
    meta: meta && { ...meta, trailers: null, cast: null }, // (a trailer comes from YouTube)
    seasons: copies.map(seasonOf), pictures: [...new Set([...large, ...small])].filter(ours),
  };
  await write(id, page); // (its words first: tidy() leaves the pictures they name)
  const c = await caches.open(CACHE);
  const keep = async (url) => {
    if (await c.match(url)) return true;
    const res = await fetch(url, { priority: "low" });
    if (res.ok) await c.put(url, res);
    return res.ok;
  };
  let art = false; // (the large one: the first of them that there is)
  for (const url of large.filter(ours)) if ((art = await keep(url))) break;
  const rest = page.pictures.filter((u) => !large.includes(u));
  await Promise.all([0, 1, 2].map(async () => { while (rest.length) await keep(rest.shift()); }));
  if (art && !unsaid) await write(id, { ...page, whole: Date.now() });
};

// What was kept for a title goes with its last copy.
const tidy = async (titles) => {
  const c = await caches.open(CACHE);
  const here = new Set([...titles.keys()].map(keyOf));
  const kept = (await c.keys()).map((k) => k.url.slice(location.origin.length)).filter((u) => /^\/(offline\/page|img)\//.test(u));
  const wanted = new Set();
  for (const u of kept.filter((k) => here.has(k))) for (const p of (await (await c.match(u)).json()).pictures) wanted.add(p);
  await Promise.all(kept.filter((u) => !here.has(u) && !wanted.has(u)).map((u) => c.delete(u)));
};

const tried = new Set(); // (once a visit: what the server cannot tell is not asked for again and again)
const follow = async () => {
  const titles = new Map();
  for (const copy of await offline.listAll()) titles.set(titleOf(copy), [...(titles.get(titleOf(copy)) || []), copy]);
  await tidy(titles);
  for (const [id, copies] of titles) {
    const page = await read(id);
    const once = `${id} ${[...new Set(copies.map(seasonOf))].sort()} ${copies.some((c) => c.pending)}`;
    if (tried.has(once) || (page && Date.now() - page.whole < OLD_MS && copies.every((c) => page.seasons.includes(seasonOf(c))))) continue;
    try { await keepPage(id, copies); } catch (err) { if (!err || !err.status || err.status >= 500) break; } // (nobody there: the next time)
    tried.add(once);
  }
};
let busy = null, more = false;
export const followCopies = () => {
  more = true; // (one that starts or lands while the others are looked after has its turn)
  return (busy = busy || (async () => {
    try { while (more) { more = false; await follow(); } } catch {}
    busy = null;
  })());
};

// `id`: the film's, the show's, or (from a catalogue's page) its IMDb id
export const pageHere = async (id) => {
  if (!offline.available()) return null;
  const all = (await offline.listSavedFor(viewer())).filter((c) => !leaving(c.id));
  const imdbOf = (c) => c.imdbId || (c.xray && c.xray.imdbId) || null;
  const one = all.find((c) => titleOf(c) === id || c.id === id || imdbOf(c) === id);
  if (!one) return null;
  const copies = all.filter((c) => titleOf(c) === titleOf(one));
  const [kept] = await Promise.all([read(titleOf(one)), takeQueued()]);
  const show = isEpisode(one);
  const lib = {
    title: show ? one.showTitle : one.title, year: one.year, cover: one.cover, duration: one.duration,
    ...(kept ? kept.lib : {}), id: titleOf(one), type: show ? "show" : "movie",
  };
  if (show) {
    lib.seasons = [...new Set(copies.map((c) => c.season))].map((number) => ({
      number, episodes: copies.filter((c) => c.season === number).map((c) => ({ id: c.id, episode: c.episode, title: c.title === c.showTitle ? null : c.title, duration: c.duration, cover: c.cover })),
    }));
  }
  return { lib, meta: kept ? kept.meta : null, imdbId: kept ? kept.imdbId : imdbOf(one), cast: kept ? kept.cast : peopleOf((one.xray && one.xray.data) || {}) };
};
