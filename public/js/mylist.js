// What is on this person's list, known here so a button is right the moment it
// is drawn, and one way to put something on it or take it off.
import { api, forgetWarm } from "./api.js";
import { state } from "./state.js";
import { toast, listFailedLine } from "./ui.js";
import { onMessage } from "./ws.js";

let who = null; // the profile the set below was read for
let have = new Map(); // key -> the title
let readAt = 0;
let writing = 0;
let presses = 0; // (moves with every change made here)
const keysOf = (item) => [item.imdbId, item.source === "stream" ? null : item.id].filter(Boolean).map(String);
const isEpisode = (item) => !!item.showId && item.type !== "show";

export const canList = (item) => !!state.profile && !!item && !isEpisode(item) && !String(item.id || "").startsWith("torrent|") && keysOf(item).length > 0;

export const loadMyList = async () => {
  if (!state.profile) return have;
  const pid = state.profile.id;
  const from = presses;
  const { items } = await api.watchlist(pid);
  if (from !== presses) return loadMyList(); // (that answer is of before the press)
  who = pid;
  have = new Map(items.flatMap((item) => keysOf(item).map((k) => [k, item])));
  readAt = Date.now();
  return have;
};
export const inMyList = (item) => !!state.profile && who === state.profile.id && keysOf(item).some((k) => have.has(k));

const refOf = (item) => item.source === "stream"
  ? { imdbId: item.imdbId, type: item.type === "show" ? "show" : "movie", title: item.title, poster: item.cover || item.poster || null, year: item.year || null, genres: item.genres || [], rating: item.rating || null }
  : item.id;

const tell = (item, on) => dispatchEvent(new CustomEvent("aurora-mylist", { detail: { item, on } }));

// Changed meanwhile in another tab or on another device: seen when that says so, or when you
// come back to this one.
const changedElsewhere = async (since) => {
  if (document.hidden || writing || !state.profile || who !== state.profile.id || Date.now() - readAt < since) return;
  const was = have;
  forgetWarm(`/api/profiles/${who}/watchlist`);
  try { await loadMyList(); } catch { return; }
  if (writing) return;
  const isIn = (map, item) => keysOf(item).some((k) => map.has(k));
  for (const item of new Set(was.values())) if (!isIn(have, item)) tell(item, false);
  for (const item of [...new Set(have.values())].reverse()) if (!isIn(was, item)) tell(item, true);
};
document.addEventListener("visibilitychange", () => changedElsewhere(15000));
onMessage("home_moved", () => changedElsewhere(0));

// Said once, with the way back in it. -> true when it is done.
export const setInMyList = async (item, on, { quiet = false } = {}) => {
  if (!canList(item)) return false;
  const mark = (yes) => {
    presses++;
    for (const k of keysOf(item)) if (yes) have.set(k, item); else have.delete(k);
    tell(item, yes);
  };
  if (who !== state.profile.id) { who = state.profile.id; have = new Map(); } // (pressed before the list has come)
  mark(on);
  writing++;
  try {
    await api.toggleWatchlist(state.profile.id, refOf(item), on);
    if (!quiet) toast(`${item.showTitle || item.title || "It"} is ${on ? "on" : "off"} My List`, null, on ? null : { label: "Undo", onClick: () => setInMyList(item, true, { quiet: true }) });
    return true;
  } catch {
    mark(!on);
    toast(listFailedLine(on));
    return false;
  } finally {
    writing--;
  }
};
