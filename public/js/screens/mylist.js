// My List: what comes out next, then what you saved. A show with a new episode
// leads; what you have finished lies folded at the bottom.
import { el, icons, toast, emptyState, posterImg, restoreScrollY, releaseInView, isPhone } from "../ui.js";
import { state, pageProgress, watchState } from "../state.js";
import { api } from "../api.js";
import { navigate } from "../router.js";
import { card, openItem } from "../components.js";
import { titleGrid, placeholders, quickList, glide } from "../grid.js";
import { loadMyList, setInMyList } from "../mylist.js";
import { openMenu } from "../menu.js";
import { OFF_LIST } from "../cardmenu.js";
import { attachRowArrows } from "../rowArrows.js";
import { eachDayAnew } from "../newday.js";

const SORT_FROM = 12; // a shorter list is seen at a glance
const SOON = 16; // releases in the row; the calendar has the rest
const CALENDAR_WAIT = 2500;
const byTitle = (a, b) => String(a.title || "").localeCompare(String(b.title || ""));
const SORTS = [
  { id: "added", label: "Latest added" },
  { id: "title", label: "A to Z", by: byTitle },
  { id: "new", label: "Newest", by: (a, b) => (b.year || 0) - (a.year || 0) || byTitle(a, b) },
  { id: "top", label: "Top rated", by: (a, b) => (b.rating || 0) - (a.rating || 0) || byTitle(a, b) },
];
const KINDS = [{ id: "movie", label: "Only movies" }, { id: "show", label: "Only shows" }];
const blank = '<svg viewBox="0 0 24 24"></svg>';

// for this visit, and this person
let kept = null;
const sameTitle = (a, b) => !!(a.imdbId && a.imdbId === b.imdbId) || !!(a.id && a.id === b.id);

const locale = () => { try { return Intl.DateTimeFormat().resolvedOptions().locale || navigator.language; } catch { return "en-GB"; } };
const zone = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || null; } catch { return null; } };

// Episodes that came out in the last two weeks and were not watched: title -> { count, day }
const freshEpisodes = (cal) => {
  const out = new Map();
  for (const d of [...(cal.recent || []), ...(cal.upcoming || []).filter((x) => x.day <= cal.today)]) for (const e of d.items) {
    if (e.type !== "show" || !e.out) continue;
    const n = (e.episodes || []).filter((x) => !(state.episodeProgress[`${e.imdbId}:${x.season}:${x.episode}`] || {}).finished).length;
    if (!n) continue;
    const was = out.get(e.imdbId) || { count: 0, day: "" };
    out.set(e.imdbId, { count: was.count + n, day: d.day > was.day ? d.day : was.day });
  }
  return out;
};

// ---------- Coming up: the next days, each with what it brings ----------
const soonRow = (cal) => {
  let left = SOON;
  const days = [];
  for (const d of cal.upcoming || []) {
    if (left <= 0) break;
    const items = d.items.slice(0, left);
    left -= items.length;
    days.push(el("div", { class: "soon-day" },
      el("div", { class: `soon-when${d.label === "Today" ? " now" : ""}` }, d.label),
      el("div", { class: "soon-list" }, ...items.map((e) => {
        const what = e.kind === "episode" ? String(e.detail || e.what).split(" \u00b7 ")[0] : e.kind === "home" ? "Out at home" : e.what;
        const src = e.poster || (e.item && e.item.cover);
        return el("button", { type: "button", class: "soon-one focusable", "data-ui": "calendar.open", "aria-label": `${d.label}: ${e.title}, ${what}`, onclick: () => openItem(e.item) },
          el("div", { class: "soon-pic" }, src ? posterImg(src, "", "card-poster", "card-fallback", { w: 60, eager: true }) : null),
          el("div", { class: "soon-words" }, el("div", { class: "card-name", dir: "auto" }, e.title), el("div", { class: "card-meta" }, what)));
      }))));
  }
  if (!days.length) return null;
  const scroller = el("div", { class: "row-scroller" }, ...days);
  const section = el("section", { class: "row soon" },
    el("h2", { class: "row-title" }, el("a", { class: "row-link focusable", href: "#/calendar", "data-ui": "mylist.calendar" }, "Coming up", el("span", { html: icons.chevronRight, "aria-hidden": "true" }))),
    scroller);
  attachRowArrows(section, scroller);
  return section;
};

export const renderMyList = async (root) => {
  const pid = state.profile ? state.profile.id : null;
  const back = kept && kept.pid === pid ? kept : null;
  const st = { sort: "added", kind: null, open: false, y: 0, made: 0, ...(back || {}) };
  const phone = isPhone();

  const tools = el("div", { class: "list-tools" });
  const head = el("header", { class: "browse-head" }, el("h1", { class: "page-title" }, "My List"), tools);
  const body = el("div");
  const screen = el("div", { class: "screen browse" }, head, body);
  root.append(screen);
  body.append(el("div", { class: "grid" }, ...placeholders(phone ? 9 : 14)));

  let gone = null; // the page was left
  const days = () => api.calendar(pid, locale(), zone());
  if (pid) eachDayAnew(days);
  const calendar = pid ? days().catch(() => null) : Promise.resolve(null);
  let list;
  let cal;
  try {
    [{ items: list }, cal] = pid
      ? await Promise.all([api.watchlist(pid), Promise.race([calendar, new Promise((r) => setTimeout(() => r(undefined), CALENDAR_WAIT))]), pageProgress().catch(() => {}), loadMyList().catch(() => {})])
      : [{ items: [] }, null];
  } catch {
    body.replaceChildren(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", ui: "mylist.retry", onclick: () => navigate("#/list") } }));
    return;
  }

  // ---------- the list, in its order ----------
  let fresh = cal ? freshEpisodes(cal) : new Map();
  const withNews = (i) => {
    const n = i.type === "show" && i.imdbId ? fresh.get(i.imdbId) : null;
    return n ? { ...i, newEpisode: true, newEpisodeCount: n.count, _day: n.day } : i;
  };
  const isDone = (i) => !i.newEpisode && watchState(i).finished;
  let all = list.map(withNews); // latest added first, as the server has it
  const order = (items) => {
    const kind = st.kind ? items.filter((i) => (i.type === "show" ? "show" : "movie") === st.kind) : items;
    const by = (SORTS.find((s) => s.id === st.sort) || SORTS[0]).by;
    const sorted = by ? [...kind].sort(by) : kind;
    return [...sorted.filter((i) => i.newEpisode).sort((a, b) => (a._day < b._day ? 1 : -1)), ...sorted.filter((i) => !i.newEpisode)];
  };

  let soon = null; // the "Coming up" row
  const picking = new Set();
  let edit = false;
  const make = (item, i) => {
    const n = quickList(card(item, { eager: i < 12, onRemove: () => setInMyList(item, false), removeLabel: OFF_LIST }), item);
    n.append(el("span", { class: "picked", html: icons.check, "aria-hidden": "true" }));
    return n;
  };
  const grid = titleGrid({ make });
  const seen = titleGrid({ make });
  const fold = el("section", { class: "fold" },
    el("button", { type: "button", class: "fold-head focusable", "data-ui": "mylist.watched", onclick: () => { st.open = !st.open; paintFold(); } }, "Watched", el("span", { html: icons.chevronDown, "aria-hidden": "true" })),
    seen.node);
  const paintFold = () => {
    fold.hidden = !seen.items.length;
    fold.classList.toggle("open", st.open);
    fold.firstChild.setAttribute("aria-expanded", String(st.open));
    seen.node.hidden = !st.open;
    if (st.open) seen.look();
  };
  // nothing left to see above the fold, or nothing at all
  const paintEmpty = () => {
    const none = !all.length;
    head.hidden = false;
    tools.hidden = none && !!soon;
    grid.say(grid.items.length ? null : none
      ? emptyState({ title: "Nothing saved yet", text: "Add what you want to watch, and it waits for you here.", action: { label: "Find something", href: "#/movies", ui: "mylist.browse" } })
      : st.kind && !seen.items.length ? emptyState({ compact: true, text: st.kind === "show" ? "No shows on your list." : "No movies on your list." })
      : emptyState({ compact: true, text: "You have watched everything here.", action: { label: "Find something new", href: "#/movies", ui: "mylist.browse", primary: false } }));
  };
  const lay = (opts) => {
    const items = order(all);
    grid.set(items.filter((i) => !isDone(i)), opts);
    seen.set(items.filter(isDone));
    paintFold();
    paintEmpty();
    paintTools();
    releaseInView(grid.box);
  };

  // ---------- off the list, and back ----------
  const lost = []; // { item, from, at }
  const take = (item) => {
    const from = grid.items.some((x) => sameTitle(x, item)) ? grid : seen;
    const mine = from.items.find((x) => sameTitle(x, item));
    if (!mine) return;
    lost.push({ item: mine, from, at: from.items.indexOf(mine), rank: all.indexOf(mine) });
    all = all.filter((x) => x !== mine);
    picking.delete(mine);
    from.drop(mine);
  };
  const give = (item) => {
    let i = lost.length - 1;
    while (i >= 0 && !sameTitle(lost[i].item, item)) i--;
    if (i < 0) { // (put on the list in another tab)
      if (all.some((x) => sameTitle(x, item))) return;
      all.unshift(item);
      return (isDone(item) ? seen : grid).put(item, 0);
    }
    const [l] = lost.splice(i, 1);
    all.splice(Math.max(0, l.rank), 0, l.item);
    l.from.put(l.item, l.at);
  };
  const onList = (e) => {
    const { item, on } = e.detail;
    glide(grid.box, () => (on ? give(item) : take(item)));
    paintFold();
    paintEmpty();
    paintTools();
  };
  addEventListener("aurora-mylist", onList);
  // marked as watched from its menu: into the fold (or out of it again)
  const onWatched = (e) => {
    const mine = all.find((x) => sameTitle(x, e.detail.item));
    if (!mine) return;
    const to = isDone(mine) ? seen : grid;
    const from = to === seen ? grid : seen;
    if (!from.items.includes(mine)) return;
    glide(grid.box, () => { from.drop(mine); to.put(mine, 0); });
    paintFold();
    paintEmpty();
  };
  addEventListener("aurora-watched", onWatched);
  // the history had moved on another device (state.js pageProgress): what is finished now goes into the fold
  const onHistory = () => { for (const item of [...all]) onWatched({ detail: { item } }); };
  addEventListener("aurora-history", onHistory);

  // ---------- several at once ----------
  const bin = el("button", { type: "button", class: "btn danger focusable", "data-ui": "mylist.remove", onclick: async () => {
    const items = [...picking];
    setEdit(false);
    const done = await Promise.all(items.map((i) => setInMyList(i, false, { quiet: true })));
    const off = items.filter((_, i) => done[i]);
    if (off.length) toast(off.length === 1 ? `${off[0].showTitle || off[0].title} is off My List` : `${off.length} titles off My List`, null, { label: "Undo", onClick: () => { for (const i of off.reverse()) setInMyList(i, true, { quiet: true }); } });
  } });
  const bar = el("div", { class: "pick-bar", hidden: true }, bin);
  const paintPick = () => {
    bin.replaceChildren(el("span", { html: icons.trash, "aria-hidden": "true" }), picking.size > 1 ? `Remove ${picking.size}` : "Remove");
    bar.hidden = !edit || !picking.size;
  };
  const setEdit = (on) => {
    edit = on;
    picking.clear();
    for (const n of screen.querySelectorAll(".card[aria-pressed]")) n.removeAttribute("aria-pressed");
    screen.classList.toggle("picking", on);
    paintTools();
    paintPick();
  };
  const swallow = (e) => { if (edit && e.target.closest(".card")) e.stopPropagation(); };
  body.addEventListener("pointerdown", swallow, true); // (no hold menu while choosing)
  body.addEventListener("contextmenu", (e) => { if (edit) { e.preventDefault(); e.stopPropagation(); } }, true);
  body.addEventListener("click", (e) => {
    const c = edit && e.target.closest(".card");
    if (!c || !c._item) return;
    e.preventDefault();
    e.stopPropagation();
    if (picking.has(c._item)) picking.delete(c._item); else picking.add(c._item);
    c.setAttribute("aria-pressed", String(picking.has(c._item)));
    paintPick();
  }, true);

  // ---------- the words at the top ----------
  const sortBtn = el("button", { type: "button", class: "btn small quiet focusable tune", "data-ui": "browse.sort.open", onclick: (e) => {
    const tick = (on) => (on ? icons.check : blank);
    openMenu(sortBtn, [
      ...SORTS.map((s) => ({ label: s.label, icon: tick(st.sort === s.id), on: st.sort === s.id, do: () => { st.sort = s.id; lay(); }, ui: "browse.option.pick" })),
      "-",
      ...KINDS.map((k) => ({ label: k.label, icon: tick(st.kind === k.id), on: st.kind === k.id, do: () => { st.kind = st.kind === k.id ? null : k.id; lay(); }, ui: "browse.option.pick" })),
    ], { label: "Sort and filter", title: "Sort and filter", keys: e.detail === 0 });
  } });
  const editBtn = el("button", { type: "button", class: "btn small quiet focusable edit", "data-ui": "mylist.edit", onclick: () => setEdit(!edit) });
  const paintTools = () => {
    const on = [st.sort !== "added" && SORTS.find((s) => s.id === st.sort).label, st.kind && KINDS.find((k) => k.id === st.kind).label].filter(Boolean);
    sortBtn.classList.toggle("set", on.length > 0);
    sortBtn.setAttribute("aria-label", on.length ? `Sort and filter: ${on.join(", ")}` : "Sort and filter");
    sortBtn.replaceChildren(el("span", { class: "tune-icon", html: icons.sort, "aria-hidden": "true" }), el("span", { class: "tune-words" }, on.join(", ") || "Sort and filter"));
    editBtn.textContent = edit ? "Done" : "Edit";
    tools.replaceChildren(...[soon || edit ? null : calendarBtn, (all.length >= SORT_FROM || st.kind || st.sort !== "added") && !edit ? sortBtn : null, all.length ? editBtn : null].filter(Boolean));
  };

  // (nothing in the next days: the calendar still has its way in)
  const calendarBtn = el("a", { class: "icon-btn focusable", href: "#/calendar", "data-ui": "mylist.calendar", "aria-label": "Calendar", title: "Calendar", html: icons.calendar });

  // ---------- on the page ----------
  if (!root.isConnected) { grid.stop(); seen.stop(); removeEventListener("aurora-mylist", onList); removeEventListener("aurora-watched", onWatched); removeEventListener("aurora-history", onHistory); return; }
  soon = cal ? soonRow(cal) : null;
  body.replaceChildren(...[soon, grid.node, fold, bar].filter(Boolean));
  lay({ upTo: st.made });
  if (cal === undefined) calendar.then((late) => { // (a slow answer: only while nobody has begun to look)
    if (!late || gone || scrollY > 10 || edit) return;
    cal = late;
    fresh = freshEpisodes(late);
    for (const i of [...grid.items]) { const n = withNews(i); if (n !== i) { all[all.indexOf(i)] = n; grid.swap(i, n); } }
    soon = soonRow(late);
    if (soon) { body.prepend(soon); paintTools(); }
  });
  const stopScroll = restoreScrollY(st.y);

  return () => {
    gone = true;
    kept = { pid, sort: st.sort, kind: st.kind, open: st.open, y: scrollY || 0, made: grid.made };
    stopScroll();
    grid.stop();
    seen.stop();
    removeEventListener("aurora-mylist", onList);
    removeEventListener("aurora-watched", onWatched);
    removeEventListener("aurora-history", onHistory);
  };
};
