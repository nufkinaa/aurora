// The menu of a title: hold a card, right-click it, or press its three dots.
// What fits the row it is in comes first.
import { icons, toast } from "./ui.js";
import { state, isChild, progressFor, refreshProgress } from "./state.js";
import { api } from "./api.js";
import { navigate } from "./router.js";
import { openMenu } from "./menu.js";
import { attachHold } from "./hold.js";
import { canList, inMyList, loadMyList, setInMyList } from "./mylist.js";
import { canRecommend, openRecommend, dismissRec, muteFrom, fromLine } from "./recommend.js";
import { track } from "./usage.js";

const isEpisode = (item) => !!item.showId && item.type !== "show";
const isStream = (item) => String(item.id || "").startsWith("torrent|");
// what the player can take by its id: an episode or a film that is here, or a
// stream already chosen once
export const canPlay = (item) => !!item.id && (isEpisode(item) || isStream(item) || (item.type === "movie" && item.source !== "stream"));

export const playItem = (item) => {
  if (isStream(item)) state.pendingItems[item.id] = item;
  navigate(`#/play/${encodeURIComponent(item.id)}`);
};
export const pageOf = (item) => {
  if (isEpisode(item)) return `#/show/${item.showId}`;
  if (item.imdbId && (item.source === "stream" || isStream(item))) return `#/discover/${item.type === "show" || item.season != null ? "series" : "movie"}/${item.imdbId}`;
  return item.id && !isStream(item) ? `#/${item.type === "show" ? "show" : "movie"}/${item.id}` : null;
};

// (Undo is the same in the other direction: the server puts back the place a mark covered)
const setWatched = async (item, watched, undone = false) => {
  const p = progressFor(item.id);
  try {
    await api.markWatched(state.profile.id, { itemId: item.id, watched, duration: item.duration || (p && p.duration) || 1 });
    await refreshProgress();
    if (!undone) toast(watched ? "Marked as watched" : "Marked as not watched", null, { label: "Undo", onClick: () => setWatched(item, !watched, true) });
    dispatchEvent(new CustomEvent("aurora-watched", { detail: { item, watched } }));
  } catch {
    toast("That didn't work. Try again.");
  }
};

export const OFF_LIST = "Remove from My List"; // (in My List itself that is the row, so it comes first)
// onRemove(item): takes it off the row it is in. open: what a press on the card does. paged: its page has a button beside the menu;
// listed: My List has one too. first: lines of its own.
const linesFor = (item, { onRemove = null, removeLabel = "Remove from this row", open = null, card = false, paged = false, listed: hasList = false, first = [] } = {}) => {
  const p = progressFor(item.id) || item.progress || null;
  const watched = !!(p && p.finished);
  const page = pageOf(item);
  const tvs = state.tvs ? state.tvs() : [];
  // (an episode's line is about its show: that is what a list holds)
  const whole = isEpisode(item) ? { id: item.showId, imdbId: item.imdbId || null, type: "show", title: item.showTitle, cover: item.cover } : item;
  const listed = inMyList(whole);
  return [
    ...first,
    onRemove && { icon: icons.close, label: removeLabel, do: () => onRemove(item), ui: "menu.remove" },
    item.hh && { icon: icons.thumbDown, label: "Not for me", sub: fromLine((item.hh.from || []).map((f) => f.name)), do: () => dismissRec(item, { onDone: item._onDismissed || null, onUndo: item._onUndismissed || null }), ui: "menu.dismiss" },
    card && canPlay(item) && { icon: icons.play, label: p && !watched && p.position > 10 ? "Resume" : "Play", do: () => playItem(item), ui: "menu.play" },
    paged ? null : page ? { icon: isEpisode(item) ? icons.episodes : icons.info, label: isEpisode(item) ? "Episodes" : "Details", to: page, ui: "menu.details" }
      : open && { icon: icons.info, label: "Open", do: () => open(item), ui: "menu.details" },
    !hasList && canList(whole) && !(onRemove && listed && removeLabel === OFF_LIST) && { icon: listed ? icons.minus : icons.plus, label: listed ? OFF_LIST : "Add to My List", do: () => setInMyList(whole, !listed), ui: "menu.mylist" },
    canPlay(item) && !isStream(item) && state.profile && { icon: icons.eye, label: watched ? "Mark as not watched" : "Mark as watched", do: () => setWatched(item, !watched), ui: "menu.watched" },
    canPlay(item) && !isStream(item) && tvs.length > 0 && {
      icon: icons.tv, label: tvs.length === 1 ? `Play on ${tvs[0].name}` : "Play on a TV", ui: "menu.playontv",
      do: async () => {
        const m = await import("./remote.js");
        const d = await m.chooseDevice(undefined, { confirm: true, what: item.showTitle || item.title });
        if (d) m.playOn(d, item, { position: p && !watched && p.position > 10 ? Math.max(0, p.position - 4) : null });
      },
    },
    canRecommend(item) && { icon: icons.recommend, label: "Share", do: () => openRecommend(item), ui: "menu.recommend" },
    ...(item.hh && !isChild() ? item.hh.from || [] : []).filter((f) => f.id).slice(0, 3).map((f) => ({ icon: icons.volumeOff, label: `No more from ${f.name}`, sub: "They aren't told", do: () => muteFrom(item, f), ui: "menu.mute" })),
  ];
};

export const openCardMenu = (anchor, item, opts = {}, { at = null, keys = false } = {}) => {
  track("feat", { f: "cardmenu" });
  const show = () => openMenu(anchor, linesFor(item, opts), { label: item.title, title: isEpisode(item) ? item.showTitle : item.title, at, keys });
  show();
};

export const attachMenu = (node, item, opts = {}) =>
  attachHold(node, (at) => openCardMenu(node, item, { ...opts, card: true }, { at, keys: !at }));

// (known before the first menu opens, so "On My List" is right at once)
export const warmMyList = () => loadMyList().catch(() => {});
