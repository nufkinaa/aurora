// Ticking a film, an episode, a season or "everything up to here" as watched,
// in one go and with the way back: Undo puts every place back where it was.
import { api } from "../api.js";
import { state, refreshProgress } from "../state.js";
import { toast } from "../ui.js";
import { progressOf, watchId, isWatched } from "./data.js";

const entryOf = (t, ep, more) => {
  const here = ep ? ep.local : t.lib;
  return {
    itemId: watchId(t, ep), duration: (here && here.duration) || 1, ...more,
    item: here ? undefined : ep ? { imdbId: t.imdbId, season: ep.season, episode: ep.episode, title: t.title } : { imdbId: t.imdbId, title: t.title, type: "movie" },
  };
};
const MOST = 250; // (one request takes at most this many)
const send = async (entries) => {
  for (let i = 0; i < entries.length; i += MOST) await api.markWatched(state.profile.id, { items: entries.slice(i, i + MOST) });
  await refreshProgress();
};

// eps: [null] for a film. words: what the line says when it is done.
export const markWatched = async (t, eps, watched, onChange, words = watched ? "Marked as watched" : "Marked as not watched") => {
  const list = eps.filter((ep) => isWatched(t, ep) !== watched);
  if (!list.length || !state.profile) return;
  const before = list.map((ep) => {
    const p = progressOf(t, ep);
    if (!p || p.finished) return entryOf(t, ep, { watched: !!(p && p.finished) });
    return entryOf(t, ep, { watched: false, restore: { position: p.position, duration: p.duration, finished: false, updatedAt: p.updatedAt || 0 } });
  });
  const run = async (entries) => {
    try { await send(entries); onChange(); return true; } catch { toast("That didn't work. Try again."); return false; }
  };
  if (await run(list.map((ep) => entryOf(t, ep, { watched })))) toast(words, null, { label: "Undo", onClick: () => run(before) });
};
