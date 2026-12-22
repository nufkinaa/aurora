// The five tools of a title, always the same and in the same order: My List,
// Download, Rate, Share, More. Drawn whole in the first frame; what is not
// known yet only changes a word or a colour.
import { api } from "../api.js";
import { state } from "../state.js";
import { el, icons, toast, haptic } from "../ui.js";
import { openMenu } from "../menu.js";
import { canList, inMyList, loadMyList, setInMyList } from "../mylist.js";
import { canRecommend, openRecommend } from "../recommend.js";
import * as offline from "../offline.js";
import { pickSize, copyHere, whenIndexed, pctOf, ACTIVE } from "../offlineUi.js";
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
export const wordFor = (stars) => (!stars ? null : stars >= 5 ? WORDS[0] : stars >= 3 ? WORDS[1] : WORDS[2]);
const rate = async (t, stars) => {
  const key = t.imdbId || (t.lib && t.lib.id);
  const before = state.ratings[key];
  const set = (n) => { if (n) state.ratings[key] = n; else delete state.ratings[key]; };
  set(stars);
  haptic(8);
  try {
    await api.rate(state.profile.id, key, stars);
    track("feat", { f: "rate" });
  } catch { set(before); toast("That didn't work. Try again."); }
};
export const openRate = (anchor, t, onChange, keys) => {
  const now = wordFor(starsOf(t));
  openMenu(anchor, WORDS.map((w) => ({ icon: w.icon, label: w.label, on: w === now, ui: "detail.rate", /* data-ui */ do: () => { const p = rate(t, w === now ? 0 : w.stars); onChange(); p.then(onChange); } })), { label: "Rate", title: "What did you think?", keys });
};

// ----- Download: onto this device -----
// One file (a film, an episode). -> "Download", "38%", "Downloaded"
export const saveState = (id) => {
  const j = id && offline.jobFor(id);
  if (j && j.state && j.state !== "failed") return { on: j.state, word: j.state === "saving" ? `${pctOf(j.pct)}%` : j.state === "paused" ? "Paused" : "Waiting" };
  return id && copyHere(id) ? { on: "saved", word: "Downloaded" } : { on: null, word: "Download" };
};
export const save = async (item, name) => {
  const s = saveState(item.id);
  if (s.on === "saved") return toast(`${name} is on this device`, null, { label: "Remove", onClick: () => offline.removeSaved(item.id).then(() => toast("Removed from this device")).catch(() => {}) });
  if (ACTIVE(s.on)) return toast(`Downloading ${name}`, null, { label: "Stop", onClick: () => offline.cancelJob(item.id) });
  try {
    await (offline.jobFor(item.id) ? offline.retryJob(item.id, (o) => pickSize(o, { title: name })) : offline.saveItem(item, () => {}, (o) => pickSize(o, { title: name })));
  } catch (err) {
    if (!err || err.name === "AbortError") return;
    if (err.pause === "offline") return toast(`No connection. ${name} goes on when it is back.`);
    toast(/not enough room/i.test(err.message || "") ? "There isn't enough room on this device" : `${name} could not be saved. Try again.`, null, { label: "Downloads", onClick: () => { location.hash = "#/saved"; } });
  }
};
// Not here yet: it comes onto this device by itself when it lands.
export const saveLater = (t, ep) => askWish({ type: t.isShow ? "show" : "movie", imdbId: t.imdbId, title: ep ? ep.title || nameOf(t, ep) : t.title, ...(ep ? { season: ep.season, episode: ep.episode, showTitle: t.title } : {}), poster: t.poster || undefined, duration: t.length || t.runtime || undefined }, nameOf(t, ep));

// ----- the row of five -----
// ctx: { t(): the title or null while it is loading, ready: a promise of it, place(), openMore(anchor, keys), get(ep), changed() }
export const toolRow = (ctx) => {
  const keys = (e) => e.detail === 0;
  // pressed before the title is in (a slow line): done the moment it is
  const when = (fn) => async (e) => { if (!ctx.t()) await ctx.ready; if (ctx.t() && node.isConnected) fn(e, ctx.t()); };
  const canSave = offline.available();
  const list = tool(icons.plus, "My List", { "data-ui": "detail.mylist", onclick: when((e, t) => { setInMyList(asItem(t), !inMyList(asItem(t)), { quiet: true }).then(paint); paint(); }) });
  const down = canSave && tool(icons.download, "Download", { "data-ui": "detail.offline", onclick: when(async (e, t) => {
    if (t.isShow) return openChooser({ title: t.title, id: t.lib && t.lib.id, imdbId: t.imdbId, poster: t.poster, seasons: t.seasons }, { from: ctx.place().ep ? { season: ctx.place().ep.season, episode: ctx.place().ep.episode } : null });
    if (t.lib) return save(t.lib, t.title);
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
    list.disabled = !canList(item);
    const word = wordFor(starsOf(t));
    rateIt.show(word ? word.icon : icons.thumb, word ? word.label : "Rate", false);
    rateIt.classList.toggle("mine", !!word);
    share.disabled = !canRecommend(item);
    if (down) {
      const s = t.isShow ? { on: null, word: "Download" } : t.lib ? saveState(t.lib.id) : wishFor({ type: "movie", imdbId: t.imdbId }) ? { on: "wish", word: "When ready" } : { on: null, word: "Download" };
      down.show(s.on === "saved" ? icons.check : icons.download, s.word, s.on === "saved");
      down.disabled = !t.lib && !t.canGet;
    }
  };
  const stops = [];
  addEventListener("aurora-mylist", paint);
  stops.push(() => removeEventListener("aurora-mylist", paint));
  if (canSave) { stops.push(offline.onJobs(paint), offline.onIndex(paint), onWishes(paint)); whenIndexed().then(paint); }
  if (state.profile) loadMyList().then(paint).catch(() => {});
  return { node, paint, more, stop: () => stops.forEach((f) => f()) };
};
