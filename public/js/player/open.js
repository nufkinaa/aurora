// What is to be played: a title of the library, a copy on this device, a file of this device,
// or a stream just chosen. Answers with the item, or with nothing when it has already gone
// somewhere else (and said why).
import { toast } from "../ui.js";
import { api } from "../api.js";
import { state, refreshProgress, progressAge, readyDownloads, viewer } from "../state.js";
import * as offline from "../offline.js";
import { localItem, localPosition } from "../localplay.js";
import { prestart, nearLink } from "./start.js";

// A progress read this recent (the title page's, mostly) counts as this start's.
const FRESH_MS = 30 * 1000;

// Its place in the history is taken over: Back never comes to a player that could not open.
const goInstead = (hash) => { location.replace(hash); return null; };

const fromDevice = async (id) => {
  let saved = await offline.getSaved(id).catch(() => null);
  const who = viewer();
  // a child plays only what fits; one still landing is not there yet
  if (saved && (saved.pending || !offline.maySee(saved, who))) saved = null;
  return saved && {
    ...saved,
    videoUrl: `/offline/media/${saved.id}`,
    downloadUrl: null, transcodeBase: null, video: null, audio: null,
    subtitles: (saved.subtitles || []).map((t) => ({ ...t })),
    _offline: true,
  };
};

export const openTitle = async (player, id) => {
  const { entryHash, restart, startSteps, gone } = player;
  const local = entryHash.includes("local=1"); // a file of this device: nothing of it is sent anywhere
  const saved = entryHash.includes("offline=1"); // the copy on this device: no server involved
  let item;
  // No connection: the copy on this device plays in its place, or one calm line says there is none.
  if (!local && !saved && (navigator.onLine === false || document.documentElement.classList.contains("net-off"))) {
    const rest = await import("../offlineRest.js").catch(() => null);
    if (rest && (await rest.away())) {
      if (!gone()) rest.restPlay(id);
      return null;
    }
  }
  if (local) {
    item = await localItem(id);
    if (gone()) return null;
    if (!item) { toast("That file is no longer open here. Pick it again"); return goInstead("#/saved"); }
  } else if (saved) {
    item = await fromDevice(id);
    if (gone()) return null;
    if (!item) { toast("That one isn't on this device any more"); return goInstead("#/saved"); }
  } else if (state.pendingItems[id]) {
    item = state.pendingItems[id]; // handed over by the page before this one
    delete state.pendingItems[id];
  } else {
    try {
      item = await api.item(id);
    } catch (e) {
      if (gone()) return null;
      if (e && (e.kids || /kids profile|Children mode/i.test(e.message || ""))) toast(e.message);
      else {
        const rest = await import("../offlineRest.js").catch(() => null);
        if (rest && rest.unreachable(e)) { rest.restPlay(id); return null; }
        if (e && e.status === 404) return goInstead((await import("../gone.js")).playInstead(e));
      }
      return goInstead("#/");
    }
  }
  // Its drive is not answering: said at once, and back. Never a wait for a drive that is off.
  if (item && item.unavailable && item.unavailable.message) {
    toast(item.unavailable.message);
    player.exit();
    return null;
  }
  startSteps.item = performance.now();
  const isTorrent = !!(item._isTorrent || item.magnet || (item.id && item.id.startsWith("torrent|")));

  // A stream of something that is on the server by now plays the file instead, however it got
  // here. Not one picked by hand.
  const ownedP = isTorrent && !item._chosen && (item.imdbId || item.title)
    ? api.libraryFor({
      imdbId: item.imdbId, type: item.season != null && item.episode != null ? "series" : item.type,
      title: item.title, year: item.year, season: item.season, episode: item.episode,
    }).catch(() => null)
    : null;
  // The film's first asks go out now, beside the progress read.
  if (!isTorrent && !saved && !local) {
    prestart(item, { restart });
    nearLink(item);
  }
  const [owned, read] = await Promise.all([ownedP, local || progressAge() < FRESH_MS ? true : refreshProgress()]);
  startSteps.history = performance.now();
  if (gone()) return null;
  if (local) {
    const p = localPosition(item.localKey);
    if (p) state.progress[item.id] = { position: p.position, duration: p.duration, finished: !!p.finished, updatedAt: p.at };
    else delete state.progress[item.id];
  }
  // The save loop writes over the place that was kept, so that place must have been read: a
  // failed read would start at 0:00 and then lose it. Once more after a second; if it still
  // cannot be read, nothing is saved in this playback and that is said.
  const known = () => !!state.profile && state.historyOf === state.profile.id;
  player.progressReadFailed = false;
  if (state.profile && !item._offline && !read && !known()) {
    await new Promise((r) => setTimeout(r, 1000));
    if (gone()) return null;
    await refreshProgress();
    if (gone()) return null;
    player.progressReadFailed = !known();
    if (player.progressReadFailed) toast("Aurora couldn't read where you were, so this time your place isn't kept");
  }
  if (owned && owned.id) return goInstead(`#/play/${owned.id}${restart ? "?restart=1" : ""}`);
  if (isTorrent && state.torrents === false) {
    toast("This one isn't on the server any more");
    player.exit();
    return null;
  }

  // What the file's first bytes say about it (streamprobe.js); a name is only a guess. Not
  // there in a moment: corrected later (rescue.js).
  player.probeP = null;
  player.probeResult = null;
  if (item.infoHash) {
    const n = parseInt(String(item.id || "").split("|")[2], 10) || 0;
    player.probeP = item._probePromise || fetch(`/api/torrents/probe/${item.infoHash}/${n}`).then((r) => (r.ok ? r.json() : null)).catch(() => null);
    const first = await Promise.race([player.probeP, new Promise((r) => setTimeout(() => r("later"), 1500))]);
    if (first && first !== "later") {
      player.probeResult = first;
      player.probeP = null;
    }
    startSteps.probe = performance.now();
    if (gone()) return null;
  }
  // Opening what you asked to be fetched: its "ready" sign goes, on every device of yours.
  if (state.profile && !isTorrent) {
    for (const job of readyDownloads()) if (job.libraryId === item.id) api.downloadSeen(job.id, state.profile.id).catch(() => {});
  }
  player.item = item;
  player.isTorrent = isTorrent;
  player.isEpisode = !!item.showId;
  player.localEpisode = !!item._localEpisode; // an episode among this device's files: a show, but none of the server's
  return item;
};
