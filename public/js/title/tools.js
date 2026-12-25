// The five tools of a title, always the same and in the same order: My List,
// Download, Rate, Share, More. Drawn whole in the first frame; what is not
// known yet only changes a word or a colour.
import { api } from "../api.js";
import { state, isChild } from "../state.js";
import { el, icons, toast, haptic } from "../ui.js";
import { openMenu } from "../menu.js";
import { canList, inMyList, loadMyList, setInMyList } from "../mylist.js";
import { canRecommend, openRecommend } from "../recommend.js";
import * as offline from "../offline.js";
import { pctOf, words, removeCopies } from "../offlineUi.js";
import { lookOf, onDownloads, pressDownload } from "../offlineButtons.js";
import { openChooser } from "../offlineChoose.js";
import { askWish, wishFor, onWishes, removeWish } from "../offlineWish.js";
import { asItem, starsOf, nameOf } from "./data.js";
import { track } from "../usage.js";

export const tool = (icon, word, attrs = {}) => {
  const node = el("button", { type: "button", class: "tool focusable", ...attrs }, el("span", { class: "tool-icon", html: icon }), el("span", { class: "tool-word" }, word));
  node.show = (i, w, on) => {
    if (node._icon !== i) { node.firstChild.innerHTML = i; node._icon = i; }
    node.lastChild.textContent = w;
    node.classList.toggle("on", !!on);
  };
  node._icon = icon;
  return node;
};

// ----- Rate: three words -----
export const WORDS = [{ stars: 5, label: "Loved it", icon: icons.heart }, { stars: 4, label: "It was good", icon: icons.thumb }, { stars: 1, label: "Not for me", icon: icons.thumbDown }];
const wordFor = (stars) => (!stars ? null : stars >= 5 ? WORDS[0] : stars >= 3 ? WORDS[1] : WORDS[2]);
const rate = async (t, stars) => {
  const key = t.imdbId || (t.lib && t.lib.id);
  const before = starsOf(t);
  // (one title, one rating: the answer at the end of a film stands under the library's id)
  const set = (n) => { if (t.lib) delete state.ratings[t.lib.id]; if (n) state.ratings[key] = n; else delete state.ratings[key]; };
  set(stars);
  haptic(8);
  try {
    await api.rate(state.profile.id, key, stars);
    track("feat", { f: "rate" });
  } catch { set(before); toast("That didn't work. Try again."); }
};
const openRate = (anchor, t, onChange, keys) => {
  const now = wordFor(starsOf(t));
  openMenu(anchor, WORDS.map((w) => ({ icon: w.icon, label: w.label, on: w === now, ui: "detail.rate", /* data-ui */ do: () => { const p = rate(t, w === now ? 0 : w.stars); onChange(); p.then(onChange); } })), { label: "Rate", title: "What did you think?", keys });
};

// ----- Download: onto this device -----
// (what a press does, and every state in words: offlineButtons.js; the tool has room for one short word)
const shortly = ({ st, pct }) => (!st ? "Download" : st === "saved" ? "Downloaded" : st === "saving" ? `${pctOf(pct)}%` : st === "paused" ? "Paused" : st === "failed" ? "Try again" : "Waiting");
// Not here yet: it comes onto this device by itself when it lands.
export const saveLater = (t, ep) => askWish({ type: t.isShow ? "show" : "movie", imdbId: t.imdbId, title: ep ? ep.title || nameOf(t, ep) : t.title, ...(ep ? { season: ep.season, episode: ep.episode, showTitle: t.title } : {}), poster: t.poster || undefined, duration: t.length || t.runtime || undefined });

// ----- the row of five -----
// ctx: { t(): the title or null while it is loading, ready: a promise of it, place(), openMore(anchor, keys), get(ep), changed() }
export const toolRow = (ctx) => {
  const keys = (e) => e.detail === 0;
  // pressed before the title is in (a slow line): done the moment it is
  const when = (fn) => async (e) => { if (!ctx.t()) await ctx.ready; if (ctx.t() && node.isConnected) fn(e, ctx.t()); };
  const canSave = offline.available() && !isChild(); // (Children mode has no downloads)
  const list = tool(icons.plus, "My List", { "data-ui": "detail.mylist", onclick: when((e, t) => { setInMyList(asItem(t), !inMyList(asItem(t)), { quiet: true }).then(paint); paint(); }) });
  const down = canSave && tool(icons.download, "Download", { "data-ui": "detail.offline", onclick: when(async (e, t) => {
    if (t.isShow && t.away) {
      const ids = t.seasons.flatMap((s) => s.episodes).filter((ep) => ep.local).map((ep) => ep.local.id);
      const all = ids.length === 1 ? "1 episode" : `${ids.length} episodes`;
      return openMenu(down, [{ icon: icons.trash, label: "Remove from this device", sub: all, ui: "download.remove", do: () => removeCopies(ids, `Removed ${all} of ${t.title}`) }], { label: t.title, title: t.title, keys: keys(e) });
    }
    if (t.isShow) return openChooser({ title: t.title, id: t.lib && t.lib.id, imdbId: t.imdbId, poster: t.poster, seasons: t.seasons }, { from: ctx.place().ep ? { season: ctx.place().ep.season, episode: ctx.place().ep.episode } : null });
    if (t.lib) return pressDownload(t.lib, down);
    const w = wishFor({ type: "movie", imdbId: t.imdbId });
    if (w) return toast(`${t.title} comes onto this device when it is ready`, null, { label: "Undo", onClick: () => removeWish(w.id) });
    if (await saveLater(t, null)) ctx.get(null, { quiet: true });
  }) });
  const rateIt = tool(icons.thumb, "Rate", { "data-ui": "detail.rate", "aria-haspopup": "menu", onclick: when((e, t) => { if (state.profile) openRate(rateIt, t, ctx.changed, keys(e)); }) });
  const share = tool(icons.recommend, "Share", { "data-ui": "detail.recommend", "aria-haspopup": "dialog", onclick: when((e, t) => { if (canRecommend(asItem(t))) openRecommend(asItem(t)); }) });
  const more = tool(icons.more, "More", { "data-ui": "detail.more", "aria-haspopup": "menu", onclick: when((e) => ctx.openMore(more, keys(e))) });
  const node = el("div", { class: "tools" }, [list, down, rateIt, share, more].filter(Boolean));

  const paint = () => {
    const t = ctx.t();
    if (!t) return;
    const item = asItem(t);
    const listed = inMyList(item);
    list.show(listed ? icons.check : icons.plus, "My List", listed);
    list.setAttribute("aria-pressed", String(listed));
    list.disabled = !!t.away || !canList(item);
    const word = wordFor(starsOf(t));
    rateIt.show(word ? word.icon : icons.thumb, word ? word.label : "Rate", false);
    rateIt.classList.toggle("mine", !!word);
    rateIt.disabled = !!t.away;
    share.disabled = !!t.away || !canRecommend(item);
    more.disabled = !!t.away && !ctx.place().resume;
    if (down) {
      const s = t.isShow ? { st: t.away ? "saved" : null } : t.lib ? lookOf(t.lib.id) : { st: null };
      const wished = !t.isShow && !t.lib && !!wishFor({ type: "movie", imdbId: t.imdbId });
      down.show(s.st === "saved" ? icons.check : icons.download, wished ? "When ready" : shortly(s), s.st === "saved");
      down.setAttribute("aria-label", wished ? "Downloads when it's ready" : s.st ? `Download: ${words(s.st, s.pct, s.why)}` : "Download to this device");
      down.disabled = !t.lib && !t.canGet;
    }
  };
  const stops = [];
  addEventListener("aurora-mylist", paint);
  stops.push(() => removeEventListener("aurora-mylist", paint));
  if (canSave) { stops.push(onDownloads(paint), onWishes(paint)); }
  if (state.profile) loadMyList().then(paint).catch(() => {});
  return { node, paint, more, stop: () => stops.forEach((f) => f()) };
};
