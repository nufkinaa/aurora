// What a title's More holds: what is done once in a while. Lines that do not
// apply are not there; the order never changes.
import { api } from "../api.js";
import { state } from "../state.js";
import { el, icons, toast, openDialog, fmtBytes } from "../ui.js";
import { openMenu } from "../menu.js";
import { navigate } from "../router.js";
import { canOfferReplace, openReplaceSheet, COPY_PROBLEM } from "../replaceCopy.js";
import { showDownloadPicker } from "../downloadPicker.js";
import * as surprise from "../surprise.js";
import { askTogether } from "../recommend.js";
import { track } from "../usage.js";
import { asItem, asEpisode, isWatched, nameOf, progressOf } from "./data.js";
import { look } from "./get.js";
import { markWatched } from "./watched.js";
import { openVersions, copiesOf } from "./versions.js";
import { playFile } from "./stream.js";

export const openTrailer = (t) => {
  const ids = t.meta.trailers;
  const at = (id) => `https://www.youtube-nocookie.com/embed/${encodeURIComponent(id)}?autoplay=1&rel=0&modestbranding=1`;
  const film = el("iframe", { src: at(ids[0]), title: `The trailer of ${t.title}`, allow: "autoplay; fullscreen; encrypted-media; picture-in-picture", allowfullscreen: "", frameborder: "0" });
  const words = ids.length > 1 ? el("div", { class: "words", role: "tablist", "aria-label": "Trailers" }, ids.slice(0, 5).map((id, i) => el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(!i), "data-ui": "detail.trailer.pick", onclick: (e) => {
    film.src = at(id);
    for (const b of words.children) b.setAttribute("aria-selected", String(b === e.currentTarget));
  } }, `Trailer ${i + 1}`))) : null;
  openDialog({ title: t.title, size: "l", cls: "trailer", closeUi: "detail.trailer.close", // data-ui
    body: [navigator.onLine === false ? el("p", { class: "modal-text" }, "There is no internet here right now, and trailers come from YouTube.") : el("div", { class: "trailer-film" }, film), words] });
};

export const tvLine = (item, from) => {
  const tvs = state.tvs ? state.tvs() : [];
  return item && item.id && tvs.length > 0 && {
    icon: icons.tv, label: tvs.length === 1 ? `Play on ${tvs[0].name}` : "Play on a TV", ui: "detail.playontv", // data-ui
    do: async () => {
      const m = await import("../remote.js");
      const d = await m.chooseDevice(undefined, { confirm: true, what: item.showTitle || item.title });
      if (d) m.playOn(d, item, { position: from > 10 ? Math.max(0, from - 4) : null });
    },
  };
};
const follows = (t) => ((state.profile && state.profile.follows) || []).includes(t.imdbId);
const setFollow = async (t, on) => {
  try {
    const r = await api.follow(state.profile.id, t.imdbId, on, t.title);
    state.profile.follows = r.follows || [];
    toast(on ? "New episodes come by themselves" : "No more new episodes by themselves");
    track("feat", { f: on ? "follow" : "unfollow" });
  } catch (err) { toast((err && err.message) || "That didn't work. Try again."); }
};
const together = async (item, from, to) => {
  try {
    const { createParty, sendPartyState } = await import("../party.js");
    const p = await createParty({ id: item.id, type: item.type, title: item.title, showTitle: item.showTitle, season: item.season, episode: item.episode, cover: item.cover }, to);
    sendPartyState(false, from, "sync");
    navigate(`#/play/${encodeURIComponent(item.id)}?party=${p.code}`);
  } catch (err) { toast((err && err.message) || "That didn't work. Try again."); }
};
const openExtras = (t) => openDialog({ title: "Extras", sub: t.title, size: "s", body: t.lib.extras.map((x) =>
  el("a", { class: "line focusable", href: x.url }, el("b", { dir: "auto" }, x.name), el("span", { class: "val" }, fmtBytes(x.sizeBytes)))) });

// ctx: { t, place(), play(ep, opts), changed(), got(job) }
export const openMore = (anchor, ctx, keys) => {
  const { t } = ctx;
  const place = ctx.place();
  const { ep } = place;
  const p = place.resume ? progressOf(t, ep) : null;
  const from = p ? p.position : 0;
  const file = t.isShow ? ep && ep.local && asEpisode(t, ep) : t.lib && asItem(t);
  const seen = !t.isShow && isWatched(t);
  const versions = (all) => openVersions(t, t.isShow ? ep : null, { all, onChange: ctx.changed, onGet: ctx.got });
  const kids = !!(state.profile && state.profile.kids);
  // (a show's versions, and what is wrong with one, are its episodes': their own menus)
  openMenu(anchor, [
    tvLine(file, from),
    place.resume && { icon: icons.replay, label: "Start from the beginning", do: () => ctx.play(ep, { restart: true }), ui: "detail.restart" }, // data-ui
    !t.isShow && state.profile && { icon: icons.eye, label: seen ? "Mark as not watched" : "Mark as watched", do: () => markWatched(t, [null], !seen, ctx.changed), ui: "detail.watched" }, // data-ui
    t.isShow && state.profile && t.canGet && { icon: icons.bell, label: "Get new episodes by itself", on: follows(t), note: follows(t) ? "On" : "Off", do: () => setFollow(t, !follows(t)), ui: "detail.follow" }, // data-ui
    "-",
    !t.isShow && ((t.canGet && !kids) || copiesOf(t).length > 1) && { icon: icons.versions, label: "Versions", note: copiesOf(t).length > 1 ? String(copiesOf(t).length) : null, do: () => versions(false), ui: "detail.sources" }, // data-ui
    !t.isShow && t.lib && canOfferReplace() && { icon: icons.warn, label: COPY_PROBLEM, do: () => openReplaceSheet({ libraryId: t.lib.id, title: t.title, onAll: () => versions(true) }), ui: "detail.replace" }, // data-ui
    "-",
    file && !kids && { icon: icons.people, label: "Watch together", do: () => askTogether(file, { go: (people) => together(file, from, people.map((p) => p.id)), link: () => together(file, from, []) }), ui: "detail.party" }, // data-ui
    // (on the picture itself until they have begun it)
    place.begun && t.meta && (t.meta.trailers || []).length > 0 && { icon: icons.clapper, label: "Trailer", do: () => openTrailer(t), ui: "detail.trailer" }, // data-ui
    t.lib && (t.lib.extras || []).length > 0 && { icon: icons.film, label: "Extras", do: () => openExtras(t) },
    !t.isShow && t.lib && t.lib.downloadUrl && !matchMedia("(pointer: coarse)").matches && { icon: icons.computer, label: "Save the file to this computer", do: () => showDownloadPicker({ title: t.title, keys: [t.lib.id, t.imdbId].filter(Boolean), files: [{ videoUrl: t.lib.downloadUrl, sizeBytes: t.lib.sizeBytes, subtitles: t.lib.subtitles || [] }] }), ui: "detail.download.device" }, // data-ui
    !file && t.canGet && !kids && (!t.isShow || ep) && { icon: icons.play, label: "Play without waiting", sub: "It may stop now and then", do: async () => { const r = await look(t, ep); if (r.best) playFile(t, ep, r.best, r.streams); else versions(true); }, ui: "detail.source.play" }, // data-ui
    surprise.landedHere() && { icon: icons.replay, label: "Another surprise", do: () => surprise.rollAgain(), ui: "detail.rollagain" }, // data-ui
  ], { label: "More", title: nameOf(t), keys });
};
