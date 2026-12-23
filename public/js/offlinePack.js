// "Fill up for a trip": say how long, and this device gets what you are watching and what is on
// your list, as much of it as there is time and room for.
//   suggestions()    what this person would most likely want with them, in order: the film they
//                    stopped in, the next episodes of the shows they are in the middle of (one
//                    of each first, then the seconds), My List, then films new on the server.
//                    Only what the server holds, and nothing that is here or on its way.
//   plan(rows, min, room)  as many of them, from the top, as fill that much time and fit
//   openTrip()       the sheet: three lengths, one press
//
// The library list carries no episodes (the server sends a show's tree only with the show
// itself), so a show the person is in the middle of is asked for by id, and only here.
import { el, fmtBytes, openDialog } from "./ui.js";
import { api } from "./api.js";
import { state, loadLibrary, progressFor } from "./state.js";
import * as offline from "./offline.js";
import { whenIndexed, copyHere } from "./offlineUi.js";
import { bytesAt, usualTakes } from "./offlineChoose.js";
import { saveSeveral, sayBatch } from "./offlineButtons.js";
import { land } from "./land.js";

const FILM_SECS = 110 * 60; // a film / an episode whose length nobody told us
const EP_SECS = 45 * 60;
const STARTED = 10; // seconds in: the same line Home's "Continue Watching" draws
const SHOWS = 6; // shows asked for at most, per look
const unfinished = (id) => { const p = progressFor(id); return !(p && p.finished); };
const taken = (id) => !!(copyHere(id) || offline.jobFor(id));

// one row: what to save, what to call it, why it is offered, what it costs
const filmRow = (m, why) => {
  const p = progressFor(m.id);
  const secs = m.duration || FILM_SECS;
  const at = p && !p.finished && p.position > STARTED ? p.position : 0;
  return { id: m.id, item: m, name: m.title, sub: "", why, cover: m.cover || null, secs: Math.max(60, secs - at), full: secs };
};
const epRow = (show, s, e, why) => {
  const season = e.season ?? s.number;
  const p = progressFor(e.id);
  const secs = e.duration || EP_SECS;
  const at = p && !p.finished && p.position > STARTED ? p.position : 0;
  const cover = e.cover || show.cover || null;
  return {
    id: e.id,
    item: { ...e, showTitle: show.title, showId: show.id, season, episode: e.episode, title: e.title || show.title, cover },
    name: show.title, sub: `S${season} E${e.episode}`, why, cover, secs: Math.max(60, secs - at), full: secs,
  };
};
// a show's episodes still to watch, from where the person is
const aheadOf = (show) => {
  const flat = [];
  for (const s of show.seasons || []) for (const e of s.episodes || []) if (e && e.id) flat.push({ s, e });
  flat.sort((a, b) => (a.e.season ?? a.s.number) - (b.e.season ?? b.s.number) || a.e.episode - b.e.episode);
  // the episode touched last: carry on from it (itself when it is not finished)
  let last = -1, lastAt = 0;
  flat.forEach(({ e }, i) => { const p = progressFor(e.id); if (p && (p.updatedAt || 1) >= lastAt) { lastAt = p.updatedAt || 1; last = i; } });
  const from = last < 0 ? 0 : last;
  const ahead = flat.slice(from).filter(({ e }) => unfinished(e.id));
  return { rows: ahead.length ? ahead : flat.filter(({ e }) => unfinished(e.id)), at: lastAt };
};

// -> [{ id, item, name, sub, why, cover, secs (left to watch), full (its length) }]
//   perShow  how many episodes of one show at most
export const suggestions = async ({ perShow = 3, limit = 40 } = {}) => {
  if (!offline.available() || !state.profile || state.noServer || navigator.onLine === false) return [];
  let lib = null;
  try { lib = await loadLibrary(); } catch { return []; }
  if (!lib) return [];
  await whenIndexed();
  const movies = lib.movies || [];
  const shows = lib.shows || [];
  const filmById = new Map(movies.map((m) => [m.id, m]));
  const showById = new Map(shows.map((x) => [x.id, x]));
  const out = [];
  const seen = new Set();
  const push = (row) => { if (!row || seen.has(row.id) || taken(row.id)) return false; seen.add(row.id); out.push(row); return true; };
  // a show with its episodes (asked once per look)
  const trees = new Map();
  const treeOf = (id) => {
    if (!trees.has(id)) trees.set(id, api.item(id).then((t) => (t && t.seasons ? t : null)).catch(() => null));
    return trees.get(id);
  };

  // 1. what they are in the middle of — newest first, one of each, then round again
  const lanes = [];
  const recent = Object.entries(state.progress || {})
    .filter(([id, p]) => p && /^[0-9a-f]{6,}$/i.test(id)) // (the server's own titles: not a stream's history, not a file from this device)
    .sort((a, b) => (b[1].updatedAt || 0) - (a[1].updatedAt || 0))
    .slice(0, 24);
  const mineShows = new Map(); // showId -> when it was last touched
  const asked = [];
  for (const [id, p] of recent) {
    const film = filmById.get(id);
    if (film) {
      if (!p.finished && p.position > STARTED) lanes.push({ at: p.updatedAt || 0, rows: [filmRow(film, "Carry on")] });
      continue;
    }
    if (showById.has(id) || asked.length >= 12) continue;
    // an episode, most likely: which show is it of?
    asked.push(api.item(id).then((it) => {
      if (it && it.showId && showById.has(it.showId) && !mineShows.has(it.showId)) mineShows.set(it.showId, p.updatedAt || 0);
    }).catch(() => {}));
  }
  await Promise.all(asked);
  const going = [...mineShows].sort((a, b) => b[1] - a[1]).slice(0, SHOWS);
  const grown = await Promise.all(going.map(([id]) => treeOf(id)));
  going.forEach(([, at], i) => {
    const show = grown[i];
    if (!show) return;
    const { rows } = aheadOf(show);
    if (rows.length) lanes.push({ at, rows: rows.slice(0, perShow + 4).map(({ s, e }, k) => epRow(show, s, e, k === 0 ? "Next up" : "After that")) });
  });
  lanes.sort((a, b) => b.at - a.at);
  const taking = lanes.map(() => 0); // how many of each lane are in (ones already here don't count)
  for (let round = 0; round < perShow + 4; round++) {
    for (const [k, lane] of lanes.entries()) {
      if (taking[k] >= perShow) continue;
      if (push(lane.rows[round])) taking[k]++;
    }
  }

  // 2. My List — what the server holds of it
  let list = [];
  try { list = ((await api.watchlist(state.profile.id)) || {}).items || []; } catch {}
  const byImdb = new Map();
  for (const m of movies) if (m.imdbId) byImdb.set(m.imdbId, m);
  for (const x of shows) if (x.imdbId) byImdb.set(x.imdbId, x);
  let listShows = 0;
  for (const w of list) {
    if (out.length >= limit) break;
    const t = (w.id && (filmById.get(w.id) || showById.get(w.id))) || (w.imdbId && byImdb.get(w.imdbId));
    if (!t) continue;
    if (t.type === "show") {
      if (trees.has(t.id) || listShows >= SHOWS) continue; // (in the middle of it: offered above)
      listShows++;
      const show = await treeOf(t.id);
      if (!show) continue;
      let n = 0;
      for (const { s, e } of aheadOf(show).rows) { if (n >= Math.min(2, perShow)) break; if (push(epRow(show, s, e, "My List"))) n++; }
    } else if (unfinished(t.id)) push(filmRow(t, "My List"));
  }

  // 3. films that are new on the server and not started: what fills the rest
  const fresh = movies
    .filter((m) => !progressFor(m.id))
    .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0))
    .slice(0, 6);
  for (const m of fresh) {
    if (out.length >= limit) break;
    push(filmRow(m, "New on Aurora"));
  }
  return out.slice(0, limit);
};

// As many, from the top, as fill `minutes` (the last one may run a little over) and fit in
// `room` bytes at `quality`. -> { rows, bytes }
export const plan = (rows, minutes, { room = Infinity, quality = "720" } = {}) => {
  const out = [];
  const takes = usualTakes(quality);
  let left = minutes * 60;
  let bytes = 0;
  for (const r of rows) {
    if (left <= 0) break;
    const b = bytesAt({ sizeBytes: r.item.sizeBytes || 0, duration: r.full }, takes);
    if (bytes + b > room) continue; // (a smaller one further down may still fit)
    out.push(r);
    bytes += b;
    left -= r.secs;
  }
  return { rows: out, bytes };
};

const LENGTHS = [{ label: "2 hours", minutes: 120 }, { label: "5 hours", minutes: 300 }, { label: "A week", minutes: 14 * 60 }];
const SPARE = 1e9; // left free on the device
// "Silo, Arrival and 3 more"
const names = (rows) => {
  const all = [...new Set(rows.map((r) => r.name))];
  return all.length > 3 ? `${all.slice(0, 2).join(", ")} and ${all.length - 2} more` : all.length > 1 ? `${all.slice(0, -1).join(", ")} and ${all[all.length - 1]}` : all[0] || "";
};

export const openTrip = () => {
  const quality = offline.preferredQuality() === "ask" ? "720" : offline.preferredQuality();
  const lines = LENGTHS.map((l) => {
    const sub = el("small", { dir: "auto" }, "\u00a0");
    const val = el("span", { class: "val" });
    const node = el("button", { type: "button", class: "line focusable", "data-ui": "downloads.trip.go", disabled: true }, el("span", { class: "line-words" }, el("b", {}, l.label), sub), val);
    return { ...l, node, sub, val };
  });
  const note = el("p", { class: "pick-note", role: "status" }, "Looking at what you're watching");
  const dlg = openDialog({ title: "Fill up for a trip", sub: "What you're watching and what's on your list, onto this device.", size: "s", cls: "pick-one", body: [...lines.map((l) => l.node), note], focus: () => null });
  const go = (rows) => {
    dlg.close("ok");
    saveSeveral(rows.map((r) => r.item)).then((k) => sayBatch(k, null, { noun: "title" }), (e) => sayBatch((e && e.done) || 0, e, { noun: "title" }));
  };
  Promise.all([suggestions({ perShow: 12, limit: 40 }).catch(() => []), offline.storageSummary().catch(() => null)]).then(([rows, sum]) => {
    const room = sum && sum.quota ? Math.max(0, sum.free - SPARE) : Infinity;
    let some = false;
    let last = 0;
    for (const l of lines) {
      const p = plan(rows, l.minutes, { room, quality });
      // (a longer trip that would bring nothing more than the shorter one is not offered)
      l.node.hidden = !p.rows.length || p.rows.length === last;
      last = p.rows.length;
      if (l.node.hidden) continue;
      some = true;
      l.sub.textContent = names(p.rows);
      l.val.textContent = p.bytes ? fmtBytes(p.bytes) : "";
      l.node.disabled = false;
      l.node.onclick = () => go(p.rows);
    }
    note.hidden = some;
    if (!some) note.textContent = rows.length ? `There is room for ${fmtBytes(sum.free)} on this device. That is too little for a trip.` : "Everything you're watching is already here. Add movies and shows to My List, and they come along.";
    const first = lines.find((l) => !l.node.hidden);
    if (first && dlg.card.contains(document.activeElement)) land(first.node);
  });
};
