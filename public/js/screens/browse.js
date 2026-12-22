// Movies and Shows: the word, the genres as words, one "Sort and filter", then
// posters. What is popular leads, and titles that are on the server are woven in
// among them with a green tick, so there is always something that plays at once.
import { el, icons, emptyState, restoreScrollY, releaseInView, viewWidth } from "../ui.js";
import { state, loadLibrary, watchState, audienceKey } from "../state.js";
import { api } from "../api.js";
import { card } from "../components.js";
import { titleGrid, quickList, repaintQuick, glide } from "../grid.js";
import { warmMyList } from "../cardmenu.js";
import { openMenu } from "../menu.js";
import { onMessage } from "../ws.js";

const latest = (a, b) => (b.addedAt || 0) - (a.addedAt || 0);
const SORTS = [
  { id: "popular", label: "Popular", catalog: "trending", local: latest },
  { id: "added", label: "Recently added", local: latest }, // (what came to this server last, so only what is here)
  { id: "new", label: "Newest", catalog: "new", local: (a, b) => (b.year || 0) - (a.year || 0) || latest(a, b) },
  { id: "top", label: "Top rated", catalog: "top", local: (a, b) => (b.rating || 0) - (a.rating || 0) },
];
const ADDED = "+added"; // "Recently added" as a word beside the genres
const WEAVE = 5; // after this many popular titles, one that is on the server
const EMPTY = 4; // this many pages in a row with nothing new are the end (Children mode takes nearly all of them out)
const TICK = (on) => (on ? icons.check : '<svg viewBox="0 0 24 24"></svg>');
const bare = (t) => String(t || "").toLowerCase().normalize("NFD").replace(/[^\p{L}\p{N}]+/gu, "");

// Where you were, per page, for this visit: a title and Back lands on the same
// genre, the same posters, the same place. One person's only (a children's
// profile is never handed a grown-up's pages).
const kept = new Map();
addEventListener("aurora-profile", (e) => { if (e.detail && e.detail.relist) kept.clear(); });

// Words that scroll sideways. The one you chose moves to the middle; a mouse has
// a small arrow at the end for the rest.
const wordRow = (label, onPick) => {
  const words = el("div", { class: "words genres", role: "group", "aria-label": label });
  const next = el("button", { type: "button", class: "genres-more", tabindex: "-1", "aria-hidden": "true", html: icons.chevronRight });
  const box = el("div", { class: "genre-box" }, words, next);
  const atEnd = () => words.scrollLeft + words.clientWidth >= words.scrollWidth - 4;
  next.onclick = () => words.scrollTo({ left: atEnd() ? 0 : words.scrollLeft + words.clientWidth * 0.7, behavior: "smooth" });
  const fit = () => { next.hidden = words.scrollWidth <= words.clientWidth + 4; };
  if (typeof ResizeObserver === "function") new ResizeObserver(fit).observe(words);
  const paint = (list, chosen) => {
    words.replaceChildren(...list.map((w) => el("button", {
      type: "button", class: `focusable${w.id === chosen ? " on" : ""}`, "aria-pressed": String(w.id === chosen), "data-ui": "browse.genre.pick",
      onclick: (e) => {
        if (e.currentTarget.classList.contains("on")) return;
        for (const b of words.children) { const on = b === e.currentTarget; b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on)); }
        centre(e.currentTarget, "smooth");
        onPick(w.id);
      },
    }, w.label)));
    fit();
    const on = words.querySelector(".on");
    if (on && chosen) requestAnimationFrame(() => centre(on, "instant"));
  };
  const centre = (b, behavior) => words.scrollTo({ left: b.offsetLeft - (words.clientWidth - b.offsetWidth) / 2, behavior });
  return { box, paint };
};

const KINDS = [{ type: "movie", title: "Movies", href: "#/movies" }, { type: "show", title: "Shows", href: "#/shows" }];

const browse = (type) => async (root) => {
  const { title } = KINDS.find((k) => k.type === type);
  const owner = audienceKey(); // whoever this page is made for
  const mine = kept.get(type);
  const back = mine && mine.owner === owner ? mine : null;
  const st = { genre: "", sort: "popular", unseen: false, here: false, got: [], page: -1, hasMore: true, y: 0, made: 0, ...(back || {}), failed: false }; // (coming back asks again for what could not be loaded)
  const sort = () => SORTS.find((s) => s.id === st.sort) || SORTS[0];
  const hereOnly = () => st.here || st.sort === "added";
  const oneOf = title.toLowerCase();

  // ---------- the top ----------
  const genres = wordRow("Genres", (g) => {
    if (g === ADDED) Object.assign(st, { genre: "", sort: "added", byWord: true });
    else { st.genre = g; if (st.byWord) Object.assign(st, { sort: "popular", byWord: false }); }
    ask();
  });
  const tune = el("button", { type: "button", class: "btn small quiet focusable tune", "data-ui": "browse.sort.open", onclick: (e) => openTune(e.detail === 0) });
  const head = el("header", { class: "browse-head" },
    el("div", { class: "browse-kinds" }, ...KINDS.map((k) => (k.type === type
      ? el("h1", { class: "page-title" }, k.title)
      : el("a", { class: "page-title other focusable", href: k.href, "data-ui": k.type === "show" ? "nav.shows" : "nav.movies" }, k.title)))),
    genres.box, tune);
  const openTune = (keys) => {
    const pick = (id) => () => { if (st.sort !== id) { Object.assign(st, { sort: id, byWord: id === "added" && !st.genre }); paintGenres(); ask(); } };
    openMenu(tune, [
      ...SORTS.map((s) => ({ label: s.label, icon: TICK(s.id === st.sort), on: s.id === st.sort, do: pick(s.id), ui: "browse.option.pick" })),
      "-",
      { label: "Not watched yet", icon: TICK(st.unseen), on: st.unseen, do: () => { st.unseen = !st.unseen; lay(); }, ui: "browse.unwatched" },
      { label: "On this server", icon: TICK(hereOnly()), on: hereOnly(), do: () => {
        const was = hereOnly();
        st.here = !was;
        if (st.sort === "added") { Object.assign(st, { sort: "popular", byWord: false }); paintGenres(); }
        if (st.here || st.got.length) lay(); else ask();
      }, ui: "browse.here" },
    ], { label: "Sort and filter", title: "Sort and filter", keys });
  };
  const paintTune = () => {
    const on = [st.sort !== "popular" && !st.byWord && sort().label, st.unseen && "Not watched yet", st.here && "On this server"].filter(Boolean);
    tune.classList.toggle("set", on.length > 0);
    tune.setAttribute("aria-label", on.length ? `Sort and filter: ${on.join(", ")}` : "Sort and filter");
    tune.replaceChildren(el("span", { class: "tune-icon", html: icons.sort, "aria-hidden": "true" }), el("span", { class: "tune-words" }, on.join(", ") || "Sort and filter"));
  };

  // ---------- the posters ----------
  let lib = null;
  let byId = new Map();
  const known = (items) => { lib = items; byId = new Map(items.map((i) => [String(i.id), i])); };
  // A title of the catalogue is the server's own copy when it is here.
  const own = (m) => (m.inLibrary && byId.get(String(m.inLibrary))) || lib.find((i) => bare(i.title) === bare(m.title) && (!i.year || !m.year || Math.abs(i.year - m.year) <= 1)) || null;
  const asCard = (m) => { const o = own(m); return o ? { ...o, imdbId: m.imdbId } : { ...m, source: "stream", cover: m.poster || m.cover || null }; };
  const fits = (i) => (!st.genre || (i.genres || []).includes(st.genre)) && (!st.unseen || !watchState(i).finished);
  const locals = () => lib.filter(fits).sort(sort().local);

  let taken = new Set(); // what is in the list already
  let since = 0;
  const keyOf = (i) => (i.source === "stream" ? i.imdbId : `lib:${i.id}`);
  const weave = (found) => {
    const out = [];
    const push = (i) => { const k = keyOf(i); if (taken.has(k)) return false; taken.add(k); out.push(i); return true; };
    const rest = st.sort === "popular" ? locals().filter((i) => !taken.has(keyOf(i))) : [];
    for (const m of found.map(asCard)) {
      if (st.unseen && watchState(m).finished) continue;
      if (push(m)) since++;
      if (since >= WEAVE) { since = 0; while (rest.length && !push(rest.shift())); }
    }
    if (!st.hasMore) for (const i of locals()) push(i); // (the last page: whatever is here and has not come up)
    return out;
  };

  const grid = titleGrid({
    make: (item, i) => quickList(card(item, { eager: i < 12 }), item),
    more: () => { if (!hereOnly()) next(); },
  });

  const nothing = () => emptyState(st.genre || st.unseen || st.here
    ? { title: "Nothing fits that", text: st.genre ? `No ${st.genre.toLowerCase()} ${oneOf} here with these filters.` : `No ${oneOf} left with these filters.`, action: { label: `Show all ${oneOf}`, ui: "browse.filter.clear", onclick: () => { Object.assign(st, { genre: "", unseen: false, here: false, sort: "popular", byWord: false }); paintGenres(); ask(); } } }
    : state.profile && state.profile.kids ? { title: "Nothing for this age yet", text: `${title} that fit appear here by themselves.` }
    : { title: "Nothing here yet", text: `${title} appear here as soon as they are in the library.` });

  // The list from what is known now: another filter, or the first pages again.
  const lay = ({ upTo = 0 } = {}) => {
    paintTune();
    if (!lib) return;
    taken = new Set();
    since = 0;
    const items = hereOnly() ? locals() : weave(st.got);
    grid.set(items, { upTo });
    if (hereOnly() || !st.hasMore) { if (!items.length) grid.say(nothing()); } else if (!st.failed) next();
    if (st.failed && !hereOnly()) trouble();
    releaseInView(grid.box);
  };

  // Another genre or order: the posters on screen dim, and are replaced when the
  // new ones are here.
  let seq = 0;
  let busy = false;
  let empty = 0;
  const ask = () => {
    seq++;
    empty = 0;
    busy = false;
    Object.assign(st, { got: [], page: -1, hasMore: true, failed: false });
    paintTune();
    scrollTo({ top: 0, behavior: "instant" });
    if (!lib) return; // (pressed before the page knows what is here: it starts with this)
    if (hereOnly()) return lay();
    if (grid.made) grid.box.classList.add("stale");
    else { grid.set([]); grid.wait(18); }
    next();
  };
  const trouble = () => {
    grid.wait(0);
    grid.box.classList.remove("stale");
    if (!st.got.length) {
      const l = locals();
      taken = new Set(l.map(keyOf));
      grid.set(l);
    }
    grid.say(el("div", { class: "grid-note" }, el("p", {}, grid.items.length ? "The rest could not be loaded." : "This page could not be loaded."),
      el("button", { type: "button", class: "btn small focusable", "data-ui": "browse.retry", onclick: () => { st.failed = false; grid.say(); next(); } }, "Try again")));
  };
  const next = async () => {
    if (!lib || busy || !st.hasMore || st.failed) return;
    busy = true;
    const my = seq;
    const first = st.page < 0;
    if (!first) grid.wait(12);
    let res = null;
    try { res = await api.catalog({ type, category: sort().catalog, genre: st.genre || null, page: st.page + 1 }); } catch {}
    if (my !== seq || !root.isConnected) return;
    busy = false;
    if (!res) { st.failed = true; return trouble(); }
    st.page++;
    const seen = new Set(st.got.map((i) => i.imdbId));
    const found = (res.items || []).filter((i) => i.imdbId && !seen.has(i.imdbId));
    empty = found.length ? 0 : empty + 1;
    st.hasMore = !!res.hasMore && empty < EMPTY;
    st.got.push(...found);
    grid.wait(0);
    if (first) { taken = new Set(); since = 0; grid.set(weave(found)); releaseInView(grid.box); } else grid.add(weave(found));
    if (!grid.items.length && !st.hasMore) grid.say(nothing());
    else if (found.length === 0 && st.hasMore) next(); // (a page of titles that were there already)
  };

  // ---------- on the page ----------
  let genreList = [];
  const paintGenres = () => genres.paint([{ id: "", label: "All" }, { id: ADDED, label: "Recently added" }, ...genreList.map((g) => ({ id: g, label: g }))], st.genre || (st.sort === "added" ? ADDED : ""));
  paintGenres();
  paintTune();
  const screen = el("div", { class: "screen browse" }, head, grid.node);
  root.append(screen);
  grid.wait(viewWidth() < 760 ? 12 : 21);
  api.catalogGenres(type).then((r) => { genreList = r.genres || []; paintGenres(); }).catch(() => {});
  try { const l = await loadLibrary(); known(type === "show" ? l.shows : l.movies); } catch { known([]); }
  if (st.page >= 0 || hereOnly()) lay({ upTo: st.made });
  else next();
  const stopScroll = restoreScrollY(st.y);
  warmMyList().then(() => repaintQuick(grid.box));

  const onList = () => repaintQuick(grid.box);
  addEventListener("aurora-mylist", onList);
  // Something arrived on the server while the page is open: its poster gets its
  // tick where it is. Only a page of what is here takes it in (at its top, while
  // nobody has scrolled), and lets go of what is gone.
  const off = onMessage("library_updated", async () => {
    let l;
    try { l = await loadLibrary(true); } catch { return; }
    if (!screen.isConnected) return;
    known(type === "show" ? l.shows : l.movies);
    if (hereOnly()) {
      const now = locals();
      const has = (list, i) => list.some((x) => x.id === i.id);
      const gone = grid.items.filter((i) => !has(now, i));
      const more = scrollY < 40 ? now.filter((i) => !has(grid.items, i)) : [];
      if (!gone.length && !more.length) return;
      if (!grid.items.length) return lay();
      glide(grid.box, () => { for (const i of gone) grid.drop(i); for (const i of more) grid.put(i, now.indexOf(i)); });
      if (!grid.items.length) lay();
      return;
    }
    for (const i of [...grid.items]) if (i.source === "stream" && own(i)) grid.swap(i, asCard(i));
  });
  return () => {
    kept.set(type, { ...st, owner, y: scrollY || 0, made: grid.made });
    stopScroll();
    grid.stop();
    off();
    removeEventListener("aurora-mylist", onList);
  };
};

export const renderMovies = browse("movie");
export const renderShows = browse("show");
