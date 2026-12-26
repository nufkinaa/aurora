// Cards and rows. A card is a picture; what is written on it is at most one
// small word. Landscape cards (what you are watching, episodes) carry their
// name and one fact below. Hold or right-click for the title's menu.
import { el, icons, toast, posterImg, backupPosterUrl, artUrl, viewWidth, fmtDuration, endsAt } from "./ui.js";
import { navigate } from "./router.js";
import { state, progressFor } from "./state.js";
import { api } from "./api.js";
import { attachRowArrows } from "./rowArrows.js";
import { attachMenu, canPlay, openCardMenu, playItem } from "./cardmenu.js";
import { warmTitle, warmPress, warmStart, warmOnReach } from "./prefetch.js";
import { warmFirst, warmAllowed, warmScrolling } from "./warm.js";
import { land } from "./land.js";
import { isHere, HERE } from "./formats.js";

// It resumes where it SAYS: its own place, when that is newer than what this
// tab knows (watched on the TV since), is what the player starts from.
const takePlace = (item) => {
  if (!item.id || !item.progress || typeof item.progress !== "object" || !state.progress) return;
  const cur = state.progress[item.id];
  if (!cur || (cur.updatedAt || 0) < (item.progress.updatedAt || 0)) state.progress[item.id] = { ...item.progress };
};
export const openItem = (item) => {
  // A made-up card (a party to join) knows where it goes.
  if (typeof item._open === "function") return item._open();
  takePlace(item);
  state.pressed = item;
  // A stream already chosen once goes straight to the player, with its own
  // stored details (its address cannot be made from the id alone).
  if (item.id?.startsWith("torrent|")) {
    state.pendingItems[item.id] = item;
    navigate(`#/play/${item.id}`);
  } else if (item.source === "stream" && item.imdbId) navigate(`#/discover/${item.type === "show" ? "series" : "movie"}/${item.imdbId}${item.away ? `?s=${item.season}&e=${item.episode}` : ""}`);
  else if (item.type === "show") navigate(`#/show/${item.id}`);
  else if (item.type === "movie") navigate(`#/movie/${item.id}`);
  else if (item.showId) navigate(`#/play/${item.id}`);
};
// What you are watching goes on at once, a film like an episode; one that is
// not here goes to its page with the press on Play already made.
export const goOn = (item) => {
  if (item.away) return navigate(`#/discover/series/${item.imdbId}?s=${item.season}&e=${item.episode}&save=1`);
  if (item.type !== "movie" || !canPlay(item)) return openItem(item);
  takePlace(item);
  playItem(item);
};

export const warmGoOn = (item, how) => { takePlace(item); warmStart(item, how); };

// Where this person is in it: the card's own place or this tab's, the newer.
export const placeIn = (item) => {
  if (item.upNext) return null; // not started yet
  const local = progressFor(item.id) || (item.imdbId && state.streamProgress && state.streamProgress[item.imdbId]) || null;
  const own = item.progress && typeof item.progress === "object" ? item.progress : null;
  return own && (!local || (own.updatedAt || 0) >= (local.updatedAt || 0)) ? own : local;
};
export const timeLeft = (p) => `${fmtDuration(Math.max(60, p.duration - p.position))} left`;

const NEW_MS = 7 * 24 * 3600 * 1000;
export const landscapeOf = (item) => {
  const id = /tt\d+/.exec(`${item.imdbId || ""} ${item.seriesKey || ""}`);
  return id ? `https://images.metahub.space/background/medium/${id[0]}/img` : null;
};


// eager: in its row's first screenful, so its picture is asked for at once.
// onRemove(item, node): the row it sits in can let it go (its menu says so).
// words(item): the line under a poster's name; without it a poster has no words.
// open(item): what a press does. going: they are in the middle of it (Continue Watching): which episode, and
// how much is left on a line of its own.
export const card = (item, { wide = false, eager = false, onRemove = null, removeLabel, words = null, open = openItem, going = false } = {}) => {
  const episode = !!item.showId && item.type !== "show";
  const landscape = wide || episode;
  const p = placeIn(item);
  const share = p && p.duration > 0 && !p.finished && p.position > 10 ? Math.min(1, p.position / p.duration) : null;
  const name = item.showTitle || item.title || "";
  const waiting = item.newEpisode ? Math.max(1, item.newEpisodeCount || 1) : 0;
  const number = episode || (item.season != null && item.episode != null) ? `S${item.season} E${item.episode}` : null;
  const left = share !== null ? timeLeft(p) : item.upNext ? (going && item.duration > 0 ? fmtDuration(item.duration) : "Up next") : null;
  const which = going && number ? [number, item.title !== name && item.title].filter(Boolean).join(" \u00b7 ") : null;
  const fact = going ? [which, left].filter(Boolean).join(", ") : [number, item.meta || left].filter(Boolean).join(" \u00b7 ");
  const length = share !== null ? p.duration - p.position : item.upNext ? item.duration : 0;
  // the one word on a picture
  const isNew = !p && ((item.addedAt && Date.now() - item.addedAt < NEW_MS) || (item.hh && item.hh.unseen));
  const mark = item.badge ? item.badge.text
    : waiting > 1 ? `${waiting} new episodes`
    : waiting ? "New episode"
    : isNew ? "New" : null;
  // ...and whether it is on the server: the little play mark its episodes wear too
  const here = !going && isHere(item);

  const still = episode ? item.backdrop || landscapeOf(item) || item.cover : landscape ? landscapeOf(item) || item.backdrop || item.cover : item.cover || item.poster || backupPosterUrl(item);
  const node = el("button", {
    type: "button", "data-ui": "card.open",
    class: `card focusable${landscape ? " wide" : words ? " told" : ""}${share !== null && share >= 0.05 ? " has-track" : ""}`,
    "aria-label": [name, words ? words(item) : fact, mark, here && HERE.toLowerCase()].filter(Boolean).join(", "),
    title: item.why || null, // a suggestion says why it is here
    onclick: () => open(item),
  },
    el("div", { class: "card-pic" },
      still
        ? posterImg(still, name, "card-poster", "card-fallback", { w: landscape ? 380 : 200, eager, backup: landscape ? artUrl(item.backdrop || item.cover || null, 380) : backupPosterUrl(item) })
        : el("div", { class: "card-fallback" }, name),
      here ? el("span", { class: "on-server", title: HERE, "aria-hidden": "true", html: icons.play }) : null,
      mark ? el("span", { class: "mark", "aria-hidden": "true" }, landscape ? mark : mark.replace(/ episodes?$/i, "")) : null, // (a poster is narrow: "5 new")
      share !== null && share >= 0.05 ? el("div", { class: "track", style: `--p:${share.toFixed(4)}` }, el("i")) : null),
    landscape ? el("div", { class: "card-words", "aria-hidden": "true" },
      el("div", { class: "card-name", dir: "auto" }, name),
      ...(going ? [
        which ? el("div", { class: "card-meta", dir: "auto" }, which) : null,
        el("div", { class: "card-meta card-left" }, left || item.year || "\u00a0", length > 0 ? endsAt(length) : null),
      ].filter(Boolean) : [el("div", { class: "card-meta" }, fact || "\u00a0")]),
      el("span", { class: "card-more", role: "button", "aria-label": "More", "data-ui": "card.more", html: icons.more }))
      : words ? el("div", { class: "card-words plain", "aria-hidden": "true" },
        el("div", { class: "card-name", dir: "auto" }, name),
        el("div", { class: "card-meta", dir: "auto" }, words(item) || "\u00a0")) : null);
  node._item = item; // the title this card draws (patchShelf, Home's merge)

  const parentShelf = () => node.parentNode;
  if (item.hh) {
    let anchor = null;
    let parent = null;
    const changed = (at) => at.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
    item._onDismissed = () => { parent = parentShelf(); if (!parent) return; anchor = node.nextSibling; node.remove(); changed(parent); };
    item._onUndismissed = () => { if (!parent || !parent.isConnected || node.isConnected) return; parent.insertBefore(node, anchor && anchor.isConnected ? anchor : null); changed(parent); };
  }
  if (typeof item._open !== "function") {
    const menu = { open, onRemove: onRemove && !item._noRemove ? () => onRemove(item, node) : null, removeLabel };
    attachMenu(node, item, menu);
    const dots = node.querySelector(".card-more");
    if (dots) {
      dots.addEventListener("pointerdown", (e) => e.stopPropagation());
      dots.addEventListener("click", (e) => { e.stopPropagation(); openCardMenu(dots, item, { ...menu, card: true }); });
    }
    // the pointer arriving, or focus, warms the title's page (once, quietly)
    const intent = () => warmTitle(item);
    for (const t of ["pointerenter", "focus", "pointerdown"]) node.addEventListener(t, intent, { passive: true });
    if (open === openItem) node.addEventListener("pointerdown", (e) => { if (e.pointerType === "mouse" && !e.button) warmPress(item); }, { passive: true });
    if (open === goOn) warmOnReach(node, () => warmGoOn(item));
  }
  return node;
};

// `opts.eagerCards`: how many cards at the head of the row load their art at
// once (the rest stay lazy). Only rows in the first screenful should ask.
const rowCards = (items, opts) => {
  const { eagerCards = 0, sub, ...cardOpts } = opts;
  return items.map((item, i) => card(item, { ...cardOpts, eager: i < eagerCards }));
};

// How many cards a row builds up front: what fits across the screen plus a
// few in reserve. Home carries a dozen shelves of 24 titles — 240 cards, 480
// tags and 240 images for a phone to lay out before anything else, most of
// them off the right edge. The rest of a shelf is built the moment it is
// scrolled, nudged, or focus walks near its end — the viewer sees the same
// row, it is just not paid for until it is looked at.
// (viewWidth: innerWidth without laying the half-built page out again — ui.js)
const HEAD_COUNT = () => Math.max(8, Math.ceil(viewWidth() / 150) + 4);
const fillRowLater = (scroller, items, opts) => {
  const head = HEAD_COUNT();
  // what the shelf shows: patchShelf (below) puts a newer list here, and the
  // tail is built from whatever it holds when it is built
  scroller._rowItems = items;
  if (items.length <= head) return rowCards(items, opts);
  let filled = false;
  const fill = () => {
    if (filled) return;
    filled = true;
    const all = scroller._rowItems || items;
    const more = rowCards(all.slice(scroller.children.length), { ...opts, eagerCards: 0 });
    scroller.append(...more);
    scroller.removeEventListener("scroll", fill);
    scroller.removeEventListener("focusin", onFocus);
    scroller._fillRow = null;
    // their pictures before the rest of the page's: this shelf is the one
    // being paged (the browser's own lazy-load asks for a card past a
    // shelf's edge only once it is in view — warm.js)
    warmFirst(more.flatMap((n) => [...n.querySelectorAll("img.img-blurup, img.img-fade")]));
  };
  // for whoever needs the whole row NOW (a remembered scroll offset deep
  // into the shelf — see home.js restoreRowScroll)
  scroller._fillRow = fill;
  // any sideways movement — a swipe, the arrows, a D-pad step that scrolls
  scroller.addEventListener("scroll", fill, { passive: true, once: true });
  // ...and focus reaching the last few built cards, before it can get stuck
  // on a card with nothing to its right
  const onFocus = (e) => {
    const kids = [...scroller.children];
    const at = kids.indexOf(e.target.closest(".card"));
    if (at >= 0 && at >= kids.length - 3) fill();
  };
  scroller.addEventListener("focusin", onFocus);
  return rowCards(items.slice(0, head), opts);
};

// A mouse that rests on a shelf is about to page it: the rest of the shelf is
// built then, and its pictures asked for (warm.js), so the first press of the
// arrow brings cards that are already there. Only where pictures may be
// asked for ahead at all (a desktop on a line that is not slow); a pointer
// that only crosses the shelf on its way elsewhere builds nothing, and neither
// does a shelf that is wheeled past under a pointer standing still — building
// cards is work the scroll would pay for.
const REST_MS = 150;
const restOnHover = (section, scroller) => {
  if (!scroller._fillRow) return;
  let t = 0;
  const off = () => {
    clearTimeout(t);
    section.removeEventListener("pointerenter", enter);
    section.removeEventListener("pointerleave", leave);
  };
  const enter = (e) => {
    if (e.pointerType !== "mouse") return;
    if (!scroller._fillRow) return off();
    clearTimeout(t);
    const rested = () => {
      if (!scroller._fillRow) return off();
      if (!section.isConnected || !warmAllowed()) return;
      if (warmScrolling()) { t = setTimeout(rested, REST_MS); return; }
      // (wheeled away meanwhile: the browser may not have said so yet)
      if (!section.matches(":hover")) return;
      scroller._fillRow();
      off();
    };
    t = setTimeout(rested, REST_MS);
  };
  const leave = () => clearTimeout(t);
  section.addEventListener("pointerenter", enter);
  section.addEventListener("pointerleave", leave);
};

// A shelf's tail is built lazily (fillRowLater); asking for a scroll offset
// past what is built must build the rest first, or the offset is clamped.
export const ensureRowFilled = (scroller, x) => {
  if (scroller && scroller._fillRow && x > scroller.scrollWidth - scroller.clientWidth - 2) scroller._fillRow();
};

export const row = (title, items, opts = {}) => {
  if (!items || items.length === 0) return null;
  const scroller = el("div", { class: "row-scroller" },
    rowCards(items, opts)
  );
  const section = el(
    "section",
    { class: "row" },
    el("h2", { class: "row-title" }, title),
    scroller
  );
  attachRowArrows(section, scroller);
  return section;
};

// Full-bleed row (used on home where rows span the page padding themselves)
export const shelfRow = (title, items, opts = {}) => {
  if (!items || items.length === 0) return null;
  const scroller = el("div", { class: "row-scroller" });
  scroller.append(...fillRowLater(scroller, items, opts));
  const section = el(
    "section",
    { class: "row" },
    el("h2", { class: "row-title" }, title, opts.sub && el("span", { class: "row-sub" }, opts.sub)),
    scroller
  );
  attachRowArrows(section, scroller);
  restOnHover(section, scroller);
  section._shelfOpts = opts; // for patchShelf
  return section;
};

// A shelf on screen takes a newer list IN PLACE (screens/home.js, the merge
// in homeMerge.js): a card whose title and data are unchanged (the same
// object) stays the very node it is — its picture, its focus, its place;
// a slot that holds another card now, or the same title with new data
// (progress, a NEW tag), gets a new card in the same place, faded in softly
// (.card-swap); cards past the new end go, new ones are added after the
// built ones, and an unbuilt tail is built from the new list when it is
// reached. Never the node that holds focus. -> false when this is not a shelf.
export const patchShelf = (section, items, { title = null, sub = null } = {}) => {
  const scroller = section && section.querySelector(".row-scroller");
  if (!scroller || !section._shelfOpts) return false;
  const old = scroller._rowItems || [];
  const { eagerCards, sub: _sub, ...cardOpts } = section._shelfOpts;
  const nodes = [...scroller.children];
  const lazy = typeof scroller._fillRow === "function";
  const upTo = lazy ? Math.min(items.length, nodes.length) : items.length;
  const active = document.activeElement;
  // Continue Watching (`_live`): the focused card is replaced too, and the
  // new one takes the focus — back from the player, focus is on the card that
  // was pressed, and what it draws is an episode old.
  const live = !!section._live;
  for (let i = 0; i < upTo; i++) {
    const node = nodes[i];
    if (node && (node._item || old[i]) === items[i]) continue;
    const focused = !!(node && active && node.contains(active));
    if (focused && !live) continue;
    const next = card(items[i], cardOpts);
    if (node) {
      next.classList.add("card-swap");
      node.replaceWith(next);
      if (focused) land(next);
    } else scroller.append(next);
  }
  for (let i = nodes.length - 1; i >= upTo; i--) {
    if (lazy && i < items.length) continue;
    // (a live shelf's focused card that is gone: focus to the one before it)
    const refocus = live && active && nodes[i].contains(active);
    nodes[i].remove();
    if (refocus && scroller.lastElementChild) land(scroller.lastElementChild);
  }
  scroller._rowItems = items;
  if (title != null) {
    const h = section.querySelector(".row-title");
    if (h) h.replaceChildren(title, ...(sub ? [el("span", { class: "row-sub" }, sub)] : []));
  }
  return true;
};

// Takes a title off Continue Watching, with the way back. `put(on)` is told
// when it is off the page (false) and when it is back (true).
export const letGo = async (item, put) => {
  const pid = state.profile.id;
  const p = placeIn(item); // kept for the way back
  const undo = (back) => ({ label: "Undo", onClick: () => back().then(() => put(true), () => toast("Couldn't undo that")) });
  put(false);
  try {
    if (item.upNext && item.showId) {
      // (an "up next" card has no place of its own: the show is told to wait)
      await api.dismissUpNext(pid, item.showId, item.id);
      toast("Removed until you watch it again", null, undo(() => api.dismissUpNext(pid, item.showId, item.id, true)));
      return;
    }
    await api.clearProgress(pid, item.id);
    toast("Removed", null, p && p.duration ? undo(() => {
      // a stream's stored details went with its place: they go back too
      let meta;
      if (String(item.id).startsWith("torrent|")) { const { progress, upNext, ...rest } = item; meta = rest; }
      return api.saveProgress(pid, item.id, p.position, p.duration, meta, { undo: true, ...(p.updatedAt > 0 ? { at: p.updatedAt } : {}) });
    }) : null);
  } catch {
    put(true);
    toast("Couldn't remove it. Try again.");
  }
};

// put(false): a card off its shelf; put(true): back where it was. The shelf itself may have
// gone meanwhile (it was the last card, and an answer came): Home is asked for it then.
export const offAndOn = (item, node) => {
  const parent = node.parentNode;
  const anchor = node.nextSibling;
  const row = node.closest("[data-row-id]")?.dataset.rowId;
  return (on) => {
    if (!parent || !parent.isConnected) return void (on && row && dispatchEvent(new CustomEvent("aurora-put-back", { detail: { row, item } })));
    if (on) parent.insertBefore(node, anchor && anchor.isConnected ? anchor : null);
    else node.remove();
    parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
  };
};

// What you are watching: landscape, with how much is left. Its cards can go.
export const continueRow = (title, items, extra = {}) => {
  const row = shelfRow(title, items, {
    ...extra,
    wide: true,
    going: true,
    open: goOn,
    removeLabel: "Remove from this row",
    onRemove: (item, node) => letGo(item, offAndOn(item, node)),
  });
  if (row) {
    row._live = true; // (patchShelf: its focused card is replaced too)
    row.classList.add("going");
  }
  return row;
};
