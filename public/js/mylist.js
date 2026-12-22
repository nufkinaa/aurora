// What is on this person's list, known here so a button is right the moment it
// is drawn, and one way to put something on it or take it off.
import { api } from "./api.js";
import { state } from "./state.js";
import { toast, listFailedLine } from "./ui.js";

let who = null; // the profile the set below was read for
let have = new Set();
const keysOf = (item) => [item.imdbId, item.source === "stream" ? null : item.id].filter(Boolean).map(String);
const isEpisode = (item) => !!item.showId && item.type !== "show";

export const canList = (item) => !!state.profile && !!item && !isEpisode(item) && !String(item.id || "").startsWith("torrent|") && keysOf(item).length > 0;

export const loadMyList = async () => {
  if (!state.profile) return have;
  const pid = state.profile.id;
  const { items } = await api.watchlist(pid);
  who = pid;
  have = new Set(items.flatMap(keysOf));
  return have;
};
export const inMyList = (item) => !!state.profile && who === state.profile.id && keysOf(item).some((k) => have.has(k));

const refOf = (item) => item.source === "stream"
  ? { imdbId: item.imdbId, type: item.type === "show" ? "show" : "movie", title: item.title, poster: item.cover || item.poster || null, year: item.year || null, genres: item.genres || [], rating: item.rating || null }
  : item.id;

// Said once, with the way back in it. -> true when it is done.
export const setInMyList = async (item, on, { quiet = false } = {}) => {
  if (!canList(item)) return false;
  const mark = (yes) => {
    for (const k of keysOf(item)) if (yes) have.add(k); else have.delete(k);
    dispatchEvent(new CustomEvent("aurora-mylist", { detail: { item, on: yes } }));
  };
  mark(on);
  try {
    await api.toggleWatchlist(state.profile.id, refOf(item), on);
    if (!quiet) toast(on ? "On My List" : "Off My List", null, on ? null : { label: "Undo", onClick: () => setInMyList(item, true, { quiet: true }) });
    return true;
  } catch {
    mark(!on);
    toast(listFailedLine(on));
    return false;
  }
};
