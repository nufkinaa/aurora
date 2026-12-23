// Home: what you are watching, with the horizon lit as far as you are, then
// the rows. Nobody in progress: one title picked for you.
import { el, emptyState, icons, fmtDuration, endsAt, scoreMark, restoreScrollY, releaseInView, reducedMotion } from "../ui.js";
import { api, forgetWarm, homeAhead, homeHasCome } from "../api.js";
import { state, watchState, isKids } from "../state.js";
import { hero, playButton, moreButton, warmPicture } from "../hero.js";
import { openCardMenu, pageOf, warmMyList } from "../cardmenu.js";
import { shelfRow, continueRow, letGo, goOn, warmGoOn, placeIn, timeLeft, ensureRowFilled, patchShelf } from "../components.js";
import { readyRow } from "../readyRow.js";
import { itemKey, locksFor, mergeHome, visibleMoves } from "../homeMerge.js";
import { CW, cwOf, nextOf, openOn, whole } from "../homeLead.js";
import { navigate } from "../router.js";
import { onMessage } from "../ws.js";
import { allowed as quietLine, fromHome as prefetchFromHome, warmTitle, warmOnReach } from "../prefetch.js";
import { homeUsable } from "../telemetry.js"; // [analytics]
import { wrappedPromo } from "../wrappedPromo.js";
import { ls } from "../store.js";

// Home's last answer, per profile. Coming back to Home paints from it at
// once and the rows are refreshed underneath when the server answers — no
// skeleton between a title page and the rows you just left. It is also kept
// on the device (localStorage), so a cold start — a reload, a new tab, the
// phone's home-screen icon — paints the shelves in its first frame instead of
// a skeleton for as long as the request takes (elia, 2026-10-19: "a faster
// first screen … without the screen changing under the viewer" — the new
// answer is merged in by homeMerge.js's rule, below). On every line now; it
// used to be kept only on a slow one.
//   - per profile, and per AUDIENCE: a kids profile keeps its own copy, per
//     age limit, so a profile that has just been MADE a kids one (or had its
//     limit lowered) is never painted from the rows it was shown before
//     (2026-10-08); the record names its profile and audience and is checked
//     against both;
//   - at most a day old (older: the skeleton, as before);
//   - at most three profiles' copies on one browser (the oldest goes), each
//     at most 600 KB (the household's answer is ~160 KB).
const kidsTag = (pid) =>
  state.profile && state.profile.id === pid && state.profile.kids ? `~k${state.profile.kids.maxAge}` : "";
const HOME_KEY = (pid) => `aurora-home-${pid}${kidsTag(pid)}`;
const HOME_INDEX = "aurora-home-kept";
const HOME_MAX_AGE_MS = 24 * 3600 * 1000;
const HOME_MAX_CHARS = 600 * 1024;
const HOME_MAX_KEPT = 3;
const homeMemo = new Map(); // profile id + audience -> data
const lastHome = (pid) => {
  if (!pid) return null;
  if (homeMemo.has(pid + kidsTag(pid))) return homeMemo.get(pid + kidsTag(pid));
  try {
    const kept = ls.json(HOME_KEY(pid));
    const age = kept ? Date.now() - kept.at : -1;
    if (kept && age >= 0 && age < HOME_MAX_AGE_MS && kept.data && Array.isArray(kept.data.rows) &&
        // (records from before 2026-10-19 carry neither: the key alone vouched for them)
        (kept.pid === undefined || kept.pid === pid) && (kept.aud === undefined || kept.aud === kidsTag(pid))) {
      return kept.data;
    }
  } catch {}
  return null;
};
// The device's copy is written when the page is idle — a 160 KB string is a
// few milliseconds of main thread, not worth spending in the middle of a paint.
const idle = (fn) => (window.requestIdleCallback ? window.requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1500));
const keepOnDevice = (pid, data) => {
  const key = HOME_KEY(pid);
  const aud = kidsTag(pid);
  idle(() => {
    try {
      const text = JSON.stringify({ at: Date.now(), pid, aud, data });
      if (text.length > HOME_MAX_CHARS) return;
      const kept = ls.json(HOME_INDEX, []);
      const next = [key, ...(Array.isArray(kept) ? kept : []).filter((k) => k !== key && typeof k === "string")];
      for (const old of next.slice(HOME_MAX_KEPT)) ls.drop(old);
      if (ls.set(key, text)) ls.setJson(HOME_INDEX, next.slice(0, HOME_MAX_KEPT));
    } catch {}
  });
};
// An answer made for another audience than this profile's now (children
// mode went on or off while it was on its way — api.js marks each answer
// with the X-Aurora-Kids it came with) is never kept, nor painted.
const audOk = (pid, data) =>
  !data || data.auroraKids === undefined || data.auroraKids === kidsTag(pid).slice(2);
const rememberHome = (pid, data, { device = true } = {}) => {
  if (!pid || !data || !Array.isArray(data.rows) || !audOk(pid, data)) return;
  homeMemo.set(pid + kidsTag(pid), data);
  if (device) keepOnDevice(pid, data);
};
// At a start the billboard's picture is asked for as soon as it is known which, not once the page is
// drawn: the line stood idle in between.
homeAhead(ls.get("aurora-profile") || "").then((home) => {
  const { lead, pick } = home ? openOn(home) : {};
  if (lead || pick) warmPicture(lead || pick, "high");
}).catch(() => {});

// The new answer only partly on screen and nothing touched for this long: the
// shelves on screen take it in place, slot by slot (homeMerge.js "idle").
const IDLE_APPLY_MS = 5000;
// A scroll (or a focus move) has ended: the shelves that left the screen take
// the new answer ("quiet" again, with the new view).
const VIEW_SETTLE_MS = 250;

// Session-lived scroll memory (module scope survives route changes)
let opened = false; // since the page was loaded
let homeScrollY = 0;
// ...and where each shelf was scrolled sideways (row id -> scrollLeft), so
// coming back from a title finds the row you were browsing where you left
// it, instead of every shelf snapped back to its first card.
const rowScrollX = new Map();

// Put a shelf back where it was. Rows below the fold are `content-visibility:
// auto` — they have no layout yet, so a scrollLeft written now is clamped to
// 0; those wait until the row is about to come on screen.
const restoreRowScroll = (section, x) => {
  const scroller = section.querySelector(".row-scroller");
  if (!scroller || !x) return;
  const apply = () => {
    ensureRowFilled(scroller, x); // the shelf's tail may not be built yet
    scroller.scrollTo({ left: x, behavior: "instant" });
  };
  apply();
  if (scroller.scrollLeft >= x - 2 || !window.IntersectionObserver) return;
  const io = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    io.disconnect();
    apply();
  }, { rootMargin: "320px 0px" });
  io.observe(section);
};

// Nobody touches the page: after this long it goes on to the next title, this many times.
const TURN_MS = 10000;
const TURNS = 18;
// The one a visit ended on, for coming back to it: { pid, turned, own, at }.
let leftOn = null;
const LEFT_ON_MS = 10 * 60 * 1000;
const ownOf = (shown) => itemKey(cwOf(whole(shown))[0]);

// What the first screen says about it.
const leadSpec = (item, { onMore }) => {
  const p = placeIn(item);
  const share = p && p.duration > 0 && !p.finished ? p.position / p.duration : 0;
  const episode = item.season != null && item.episode != null;
  const length = (p && p.duration) || item.duration || 0;
  const more = moreButton(null, { "data-ui": "home.hero.more" });
  more.onclick = (e) => onMore(more, e.detail === 0);
  const page = pageOf(item);
  return {
    item,
    p: share,
    small: episode ? `${item.upNext ? "Up next \u00b7 " : ""}S${item.season} E${item.episode}${item.showTitle && item.title && item.title !== item.showTitle ? ` \u00b7 ${item.title}` : ""}` : [item.year, (item.genres || [])[0]].filter(Boolean).join(" \u00b7 "),
    big: length ? [share > 0 ? timeLeft(p) : fmtDuration(length), endsAt(share > 0 ? length - p.position : length)] : null,
    actions: [
      warmOnReach(playButton(share > 0 && p.position > 10 ? "Resume" : "Play", () => goOn(item), { "data-ui": "home.hero.play" }), () => warmGoOn(item)),
      page && el("a", { class: "btn focusable", href: page, "data-ui": "home.hero.details" }, episode ? "Episodes" : "Details"),
      more,
    ],
  };
};
const pickSpec = (item, { onMore }) => {
  const more = moreButton(null, { "data-ui": "home.hero.more" });
  more.onclick = (e) => onMore(more, e.detail === 0);
  const here = item.source !== "stream" && item.type !== "show";
  return {
    item,
    p: 0,
    facts: [
      el("span", {}, "Picked for you"),
      scoreMark(item.rating),
      item.year ? el("span", {}, String(item.year)) : null,
      item.duration ? el("span", {}, fmtDuration(item.duration)) : null,
      (item.genres || [])[0] ? el("span", { class: "kind" }, item.genres[0]) : null,
    ].filter(Boolean),
    story: item.synopsis || null,
    actions: [
      here
        ? warmOnReach(playButton("Play", () => navigate(`#/play/${item.id}`), { "data-ui": "home.hero.play" }), () => warmGoOn(item))
        : el("a", { class: "btn btn-primary focusable", href: pageOf(item), "data-ui": "home.hero.details" }, "Have a look"),
      more,
    ],
  };
};

export const renderHome = async (root) => {
  const screen = el("div", { class: "screen home" });
  root.append(screen);
  const cleanups = [];
  const pid = state.profile?.id;
  const kids = !!state.profile?.kids;
  const madeFor = kidsTag(pid);

  // The page's own outline while the first answer is on its way.
  const outline = () => el("div", { "aria-hidden": "true" },
    el("section", { class: "hero" }, el("div", { class: "hero-art over-horizon" }), el("div", { class: "hero-say" },
      el("div", { class: "skeleton", style: "width:min(340px,70vw);height:84px" }),
      el("div", { class: "skeleton", style: "width:160px;height:30px;margin-top:22px" }),
      el("div", { class: "skeleton", style: "width:150px;height:54px;margin-top:22px" }))),
    ...[0, 1].map(() => el("section", { class: "row" }, el("div", { class: "row-scroller" },
      ...Array.from({ length: 9 }, () => el("div", { class: "card" }, el("div", { class: "card-pic skeleton" })))))));

  // (what somebody told them to watch and they have begun since is not waiting any more)
  const waits = (r) => (r.id === "household" ? { ...r, items: (r.items || []).filter((x) => !watchState(x).started) } : r);
  let answer = lastHome(pid);
  // (at a start the server's answer is often here already: the page is made of it at once, not of
  // the kept one and then changed)
  let come = null;
  if (answer && !opened && homeHasCome(pid)) {
    come = await Promise.race([api.home(pid).catch(() => null), new Promise((r) => setTimeout(r, 100, null))]);
    if (come && !audOk(pid, come)) come = null;
    if (come) rememberHome(pid, (answer = come));
  }
  opened = true;
  if (answer) answer = { ...answer, rows: answer.rows.map(waits) };
  const painted = !!answer && !come; // from what this device kept: asked again below
  screen.dataset.homeSrc = painted ? "snapshot" : "network"; // (tests, timing bench)
  if (!answer) {
    screen.append(outline());
    try {
      answer = await api.home(pid);
      if (!audOk(pid, answer)) { forgetWarm("/api/home"); answer = await api.home(pid); }
      rememberHome(pid, answer);
    } catch {
      screen.replaceChildren(emptyState({
        title: "Can't reach Aurora",
        text: "Check your connection, or give it a moment.",
        action: { label: "Try again", ui: "home.retry", onclick: () => navigate("#/") },
      }));
      return;
    }
    screen.replaceChildren();
  }
  const back = leftOn && leftOn.pid === pid && Date.now() - leftOn.at < LEFT_ON_MS && leftOn.own === itemKey(cwOf(answer)[0]) ? leftOn : {};
  let data = openOn(answer, { turned: back.turned, full: !!back.turned });

  // ----- the first screen -----
  let top = null;
  const onMore = (item, live) => (anchor, keys) => openCardMenu(anchor, item, live
    ? { paged: true, removeLabel: "Stop watching this", onRemove: () => letGo(item, (on) => (on ? refresh() : dropLead(item))) }
    : { paged: true }, { keys });
  const specOf = (home) => home.lead ? leadSpec(home.lead, { onMore: onMore(home.lead, true) })
    : home.pick ? pickSpec(home.pick, { onMore: onMore(home.pick, false) }) : null;
  // A suggestion's trailer, in the picture, for whoever is looking (a computer's: js/quietTrailer.js).
  let film = null;
  let filmFor = null;
  const trail = (item) => {
    filmFor = item;
    if (film) return film.on(item, top && top.node);
    if (!item || !matchMedia("(min-width: 1000px) and (hover: hover)").matches) return;
    film = { on() {}, stop() {}, busy: false }; // (one is on its way)
    import("../quietTrailer.js").then((m) => {
      if (!screen.isConnected) return;
      film = m.quietTrailer({ onEnd: () => waitTurn() });
      film.on(filmFor, top && top.node);
    }).catch(() => {});
  };
  cleanups.push(() => film && film.stop());
  // What they were watching has stood there for a moment: its start is prepared, as on its page.
  let stood = null;
  cleanups.push(() => clearTimeout(stood));
  const paintTop = (home) => {
    clearTimeout(stood);
    if (home.lead) stood = setTimeout(() => warmGoOn(home.lead, { soft: true }), 1500);
    const spec = specOf(home);
    if (!spec) { if (top) { top.node.remove(); top = null; } return; }
    if (top) top.set(spec);
    else {
      top = hero(spec);
      screen.prepend(top.node);
      warmTitle(spec.item);
    }
    trail(home.lead ? null : spec.item);
  };
  paintTop(data);
  const under = el("div", {});
  screen.append(under);
  // Nothing at all to show: the page says so, for as long as that is true.
  let nothing = null;
  const paintNothing = (home) => {
    under.className = top ? "under-hero" : "no-hero";
    if (top || home.rows.some((r) => (r.items || []).length)) { nothing?.remove(); nothing = null; }
    else if (!nothing) under.before(nothing = emptyState({
      title: kids ? "Nothing for this age yet" : "Nothing here yet",
      text: kids ? "Titles that fit appear here by themselves." : "Movies and shows appear here as soon as they are in the library.",
    }));
  };
  paintNothing(data);

  // Someone is watching together right now: one line, one press to join.
  const parties = el("div", { class: "notes" });
  under.append(parties);
  const paintParties = (list) => parties.replaceChildren(...(list || []).filter((p) => p.code).map((p) =>
    el("div", { class: "note" }, el("button", { type: "button", class: "note-go focusable", "data-ui": "home.party", "data-party": p.code, onclick: () => navigate(`#/party/${p.code}`) },
      el("span", { html: icons.people, class: "note-icon", "aria-hidden": "true" }),
      el("span", { class: "note-words" }, p.mine ? `You are watching ${p.title} together` : `${p.host} is watching ${p.title}`),
      el("b", {}, "Join")))));
  api.parties(state.profile && state.profile.id).then((d) => paintParties(d.parties)).catch(() => {});
  cleanups.push(onMessage("party_list", ({ parties: list }) => paintParties(list)));

  const rowsHost = el("div", { class: "home-rows" });
  const watched = [state.progress, state.streamProgress, state.episodeProgress].some((p) => p && Object.keys(p).length);
  const promo = watched && !isKids() && wrappedPromo(state.profile); // the year, until 1 January; it stands after the first row
  if (promo) promo.classList.add("home-year");
  under.append(rowsHost, el("a", { class: "btn focusable home-choose", href: "#/choose", "data-ui": "home.choose" }, "Help me choose")); // (screens/choose.js)

  const placeYear = () => {
    const first = promo && rowsHost.querySelector("[data-row-id]");
    if (first && first.nextElementSibling !== promo) first.after(promo);
  };

  // Progressive render: the first few shelves fill the space under the hero
  // and paint immediately; the rest (offscreen) are appended one-per-frame so
  // navigating to Home feels instant on a weak TV. No visible shift — the
  // deferred shelves are below the fold and land within a few frames.
  let renderToken = 0;
  const EAGER_ROWS = 3;
  // `idx`: the row's position — the first few are on screen at once, so their
  // leading cards fetch their art eagerly (the rest stay lazy).
  const buildRow = (r, idx) => {
    const eagerCards = idx < EAGER_ROWS ? 3 : 0;
    const node =
      r.id === CW && state.profile
        ? continueRow(r.title, r.items, { eagerCards })
        : r.id === "ready" && state.profile ? readyRow(r.title, r.items, { eagerCards })
        : shelfRow(r.title, r.items, { eagerCards, ...(r.id === "household" && { words: (x) => x.meta }) }); // (who it is from)
    if (node) {
      node.dataset.rowId = r.id;
      node.dataset.kind = r.id === "continue" ? "continue" : "shelf";
      node.dataset.sig = rowSig(r);
      if (r.id === "household") syncShowAll(node, r);
    }
    return node;
  };
  // "Recommended by your household": its title leads to all of them, when
  // there are more than the row shows (the server says: `more`)
  const syncShowAll = (node, r) => {
    const h = node.querySelector(".row-title");
    const had = h.querySelector(".row-all");
    if (had) had.remove();
    if (r.more) h.append(el("a", { class: "row-all focusable", href: "#/household", "data-ui": "home.hh.all", "aria-label": `See all ${r.total || ""} recommended` }, "See all"));
  };
  // Append, then put the shelf back where it was (a detached node can't scroll).
  rowsHost.addEventListener("scroll", (e) => { const row = e.target.closest?.("[data-row-id]"); if (row) row._scrolled = true; }, { capture: true, passive: true });
  const place = (node, r) => {
    if (!node) return;
    rowsHost.append(node);
    restoreRowScroll(node, rowScrollX.get(r.id));
    if (rowScrollX.get(r.id)) node._scrolled = true;
  };
  // What a shelf shows, as one string: a refresh only rebuilds the shelves
  // whose contents actually changed (see the library_updated handler).
  const rowSig = (r) =>
    r.title + "|" + (r.items || []).map((i) => `${i.id || i.imdbId}:${i.newEpisodeCount || 0}:${(i.badge && i.badge.text) || ""}`).join(",");

  const renderRows = (rows) => {
    const token = ++renderToken;
    rowsHost.innerHTML = "";
    rows.slice(0, EAGER_ROWS).forEach((r, i) => place(buildRow(r, i), r));
    placeYear();
    // (the cards of these that are in view are asked for now; the rest wait
    // until the pictures on screen are in — ui.js)
    releaseInView(rowsHost);

    let i = EAGER_ROWS;
    const pump = () => {
      if (token !== renderToken) return; // superseded by a newer render
      if (i >= rows.length) return;
      place(buildRow(rows[i], i), rows[i]);
      i++;
      setTimeout(pump, 0); // setTimeout, not rAF: robust if frames are throttled
    };
    if (rows.length > EAGER_ROWS) setTimeout(pump, 0);
  };
  // ----- fresh data, without moving what the viewer is looking at -----
  // The server's newer answer goes in by homeMerge.js's rule: the shelves
  // from the top down to the last one on screen keep their places, the cards
  // on screen keep theirs (their data — progress, a NEW tag — updates in
  // place), the focused card never moves, the title the page opened on stays; the
  // rest takes the new answer at once, and the held parts catch up at the
  // natural moments: a scroll that ends ("quiet" again, with the new view),
  // five seconds without a touch ("idle": on-screen shelves update slot by
  // slot, cross-faded), leaving Home ("away": what comes back is the new
  // answer, around the place you left).
  let shown = data; // what the page shows now
  let fresh = null; // the newest answer
  let pending = false;
  const rowNodes = () => {
    const m = new Map();
    for (const node of rowsHost.children) if (node.dataset.rowId) m.set(node.dataset.rowId, node);
    return m;
  };
  // What the viewer can see, in the merge's terms.
  const look = () => {
    const vh = window.innerHeight;
    const vw = window.innerWidth;
    const ids = shown.rows.map((r) => r.id);
    const rows = [];
    let above = 0;
    for (const node of rowsHost.children) {
      const id = node.dataset.rowId;
      if (!id) continue;
      const i = ids.indexOf(id);
      const box = node.getBoundingClientRect();
      if (box.bottom <= 0) { above = Math.max(above, i + 1); continue; }
      if (box.top >= vh || box.height === 0) continue;
      let from = -1;
      let to = 0;
      const cards = node.querySelector(".row-scroller");
      [...(cards ? cards.children : [])].forEach((c, j) => {
        const b = c.getBoundingClientRect();
        if (b.width > 0 && b.right > 0 && b.left < vw) {
          if (from < 0) from = j;
          to = j + 1;
        }
      });
      rows.push({ id, from: Math.max(0, from), to });
    }
    let focus = null;
    const a = document.activeElement;
    const c = a && a.closest ? a.closest("[data-row-id] .row-scroller > .card") : null;
    if (c && rowsHost.contains(c) && c._item) {
      const id = c.closest("[data-row-id]").dataset.rowId;
      const r = shown.rows.find((x) => x.id === id);
      const index = r ? r.items.findIndex((x) => x === c._item || itemKey(x) === itemKey(c._item)) : -1;
      if (index >= 0) focus = { rowId: id, key: itemKey(c._item), index };
    }
    return { rows, above, focus };
  };
  let lastLook = null;
  // The page now shows `next` instead of `prev`: only what differs is touched.
  const patchRows = (prev, next) => {
    ++renderToken; // a first-render pump still adding shelves stops; they are built here
    const have = rowNodes();
    const at = new Map(); // where each shelf is scrolled to: asked while nothing has moved yet
    for (const node of have.values()) if (node._scrolled) at.set(node, node.querySelector(".row-scroller").scrollLeft);
    const prevById = new Map(prev.rows.map((r) => [r.id, r]));
    const want = new Set(next.rows.map((r) => r.id));
    const nodes = [];
    next.rows.forEach((r, i) => {
      const node = have.get(r.id);
      const before = prevById.get(r.id);
      if (!(r.items || []).length) return; // a shelf with nothing in it draws nothing
      if (node && before === r) return nodes.push(node);
      if (node &&
          patchShelf(node, r.items, before && before.title === r.title && (before.sub || "") === (r.sub || "") ? {} : { title: r.title, sub: r.sub || "" })) {
        node.dataset.sig = rowSig(r);
        if (r.id === "household") syncShowAll(node, r);
        return nodes.push(node);
      }
      const built = buildRow(r, i);
      if (!built) return;
      if (node) node.replaceWith(built);
      nodes.push(built);
    });
    for (const [id, node] of have) if (!want.has(id) || !nodes.includes(node)) node.remove();
    // into the new order, moving only what is out of place (a node that is
    // already where it belongs is never re-inserted: that resets a scroller)
    let cursor = rowsHost.firstElementChild;
    for (const node of nodes) {
      if (promo && cursor === promo) cursor = promo.nextElementSibling;
      if (node === cursor) { cursor = node.nextElementSibling; continue; }
      rowsHost.insertBefore(node, cursor);
      if (at.get(node)) node.querySelector(".row-scroller").scrollTo({ left: at.get(node), behavior: "instant" });
    }
    placeYear();
  };
  let idleTimer = 0;
  let viewTimer = 0;
  // "Also watching" begins with the second title somebody is in the middle of. The merge keeps
  // an empty shelf empty, so the row comes in here: while nobody has touched the page yet, or once
  // everything has been still for a while, at the top of the page.
  const alsoWaits = () => {
    const also = fresh.rows.find((r) => r.id === CW);
    return !!also && also.items.length > 0 && !cwOf(shown).length;
  };
  const withAlso = (still) => {
    if (!alsoWaits() || (touched && !still)) return shown;
    const also = fresh.rows.find((r) => r.id === CW);
    const rows = shown.rows.filter((r) => r.id !== CW);
    rows.splice(fresh.rows.indexOf(also), 0, also);
    return { ...shown, rows };
  };
  const applyFresh = (mode) => {
    if (!fresh || !shown || !screen.isConnected) return;
    const before = shown;
    const v = look();
    lastLook = v;
    shown = withAlso(mode === "idle" && !v.focus && scrollY < innerHeight * 0.3);
    const locks = locksFor(mode, v, shown.rows);
    const r = mergeHome(shown, fresh, locks);
    if (r.home !== before) {
      const moved = visibleMoves(before, r.home, v);
      patchRows(before, r.home);
      shown = r.home;
      screen.dataset.homeMoved = String((Number(screen.dataset.homeMoved) || 0) + (mode === "quiet" ? moved : 0));
    }
    pending = r.pending || alsoWaits();
    screen.dataset.homeFresh = pending ? "pending" : "merged";
    // "idle" counts from the viewer's last touch, not from the server's last
    // answer: a new answer does not put it off (onActivity does)
    if (!pending) {
      clearTimeout(idleTimer);
      idleTimer = 0;
    } else if (!idleTimer) idleTimer = setTimeout(onIdle, IDLE_APPLY_MS);
  };
  const onIdle = () => {
    idleTimer = 0;
    applyFresh("idle");
  };
  // The first screen follows the answer: the same title takes its new place
  // and words at once; another title takes over only while nobody has touched
  // the page yet, or once the first screen is out of sight.
  let touched = false;
  let sentAway = null; // the title just let go from the first screen
  const takeFresh = (raw) => {
    raw = withoutTakenOff(raw);
    if (sentAway) raw = { ...raw, rows: raw.rows.map((r) => (r.id === CW ? { ...r, items: r.items.filter((x) => x.id !== sentAway) } : r)) };
    rememberHome(pid, raw);
    const was = shown.lead || shown.pick;
    const hold = touched && scrollY < innerHeight * 0.7 && was && itemKey(was) !== null;
    fresh = openOn(raw, { keep: hold && shown.lead ? itemKey(shown.lead) : null, turned: shown.turned, on: shown.pick, full: shown.full });
    if (hold && shown.pick && !shown.turned && fresh.pick) fresh.pick = shown.pick;
    if (!screen.isConnected) return;
    paintTop(fresh);
    paintNothing(fresh);
    shown = { ...shown, lead: fresh.lead, pick: fresh.pick, turned: fresh.turned, heroKept: fresh.heroKept };
    applyFresh("quiet");
  };
  const refresh = () => { sentAway = null; touched = false; forgetWarm("/api/home"); return api.home(pid).then(takeFresh).catch(() => {}); };
  const dropLead = (item) => {
    sentAway = item.id;
    const rest = whole({ ...shown, lead: null });
    touched = false;
    takeFresh({ ...rest, rows: rest.rows.map((r) => (r.id === CW ? { ...r, items: r.items.filter((x) => x.id !== item.id) } : r)) });
  };
  // ----- while nobody touches it -----
  // The first screen goes on, slowly, to a few titles picked for this person and back. The first press,
  // key or scroll stops it where it stands, until Home is opened again.
  let turnTimer = 0;
  let turns = 0;
  let turnedAt = 0;
  let turnedFrom = null;
  const turnTo = (key) => {
    const before = shown;
    turnedFrom = shown.turned;
    turnedAt = Date.now();
    shown = openOn(whole(shown), { turned: key, full: true });
    if (fresh) fresh = openOn(whole(fresh), { turned: key, full: true });
    paintTop(shown);
    patchRows(before, shown);
  };
  const mayTurn = () => screen.isConnected && scrollY < 40 && !(film && film.busy) && quietLine() && !document.querySelector("dialog[open], [aria-modal=true]");
  const waitTurn = () => {
    clearTimeout(turnTimer);
    if (turns >= TURNS || reducedMotion()) return;
    turnTimer = setTimeout(() => {
      const next = nextOf(shown);
      if (next && mayTurn()) warmPicture(next);
      turnTimer = setTimeout(() => {
        const to = nextOf(shown);
        if (to !== undefined && mayTurn()) { turns++; turnTo(to && itemKey(to)); }
        waitTurn();
      }, TURN_MS * 0.4);
    }, TURN_MS * 0.6);
  };
  const stopTurns = () => { clearTimeout(turnTimer); turnTimer = 0; turns = TURNS; };
  const STOPS = ["pointerdown", "keydown", "wheel", "touchstart"];
  for (const t of STOPS) document.addEventListener(t, stopTurns, { passive: true, capture: true });
  const onMouse = () => { if (turnTimer) waitTurn(); }; // (somebody is there, reading)
  document.addEventListener("mousemove", onMouse, { passive: true });
  screen.addEventListener("focusin", (e) => { if (e.target.closest(".hero")) stopTurns(); }); // (a screen reader's own keys never come here)
  cleanups.push(() => {
    for (const t of STOPS) document.removeEventListener(t, stopTurns, { capture: true });
    document.removeEventListener("mousemove", onMouse);
    clearTimeout(turnTimer);
    leftOn = shown.turned ? { pid, turned: shown.turned, own: ownOf(shown), at: Date.now() } : null;
  });
  // A press in the very moment it turned was meant for the title that stood there.
  screen.addEventListener("click", (e) => {
    const button = e.isTrusted && Date.now() - turnedAt < 450 && e.target.closest(".hero-do [data-ui]");
    if (!button) return;
    // (the white one is "Resume" on one title and "Have a look" on another)
    const same = button.matches(".btn-primary") ? ".hero-do .btn-primary" : `[data-ui="${button.dataset.ui}"]`;
    e.preventDefault();
    e.stopImmediatePropagation();
    turnedAt = 0;
    turnTo(turnedFrom);
    top.node.querySelector(same)?.click();
  }, { capture: true });
  waitTurn();

  // anything the viewer does puts "idle" off; a scroll or a focus move that
  // has ended is the moment for shelves that left the screen to catch up
  const onActivity = (e) => {
    if (e.isTrusted) touched = true;
    if (!pending) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(onIdle, IDLE_APPLY_MS);
    if (e.type === "scroll" || e.type === "focusin") {
      clearTimeout(viewTimer);
      viewTimer = setTimeout(() => applyFresh("quiet"), VIEW_SETTLE_MS);
    }
    if (e.type === "pointerdown" || e.type === "keydown") lastLook = look();
  };
  // (a mouse on its way to a card: nothing moves under it)
  const onMove = () => {
    if (!idleTimer) return;
    clearTimeout(idleTimer);
    idleTimer = setTimeout(onIdle, IDLE_APPLY_MS);
  };
  // A card taken off a shelf by hand (Continue Watching's ✕) — or put back
  // (Undo, a failed removal): what the page shows is read back from the shelf,
  // and a removed title leaves the newest answer too, so no merge returns it.
  // ...and stays gone from any answer that was already on its way when it
  // was taken off (a Home fetched a moment before "Not for me" still has it)
  const takenOff = new Map(); // row id -> Set of item keys
  // On a live shelf (Continue Watching) a card is taken off by its OWN id, not
  // its series (itemKey): the same series with another card — watched on, on
  // the TV — is not what was taken off. And once an answer comes back without
  // that card the server has it too: the entry goes, so the series can come
  // back for the rest of the visit when it is watched again (cw-fix).
  const liveRow = (id) => !!((shown && shown.rows.find((r) => r.id === id)) || {}).live;
  const offKey = (id, x) => (liveRow(id) ? (x && x.id) || itemKey(x) : itemKey(x));
  const withoutTakenOff = (home) => {
    if (!takenOff.size || !home || !Array.isArray(home.rows)) return home;
    return { ...home, rows: home.rows.map((r) => {
      const off = takenOff.get(r.id);
      if (!off || !off.size) return r;
      const items = (r.items || []).filter((x) => !off.has(offKey(r.id, x)));
      if (r.live) for (const k of [...off]) if (!(r.items || []).some((x) => offKey(r.id, x) === k)) off.delete(k);
      return { ...r, items };
    }) };
  };
  rowsHost.addEventListener("aurora-shelf-changed", (e) => {
    const section = e.target && e.target.closest ? e.target.closest("[data-row-id]") : null;
    const scroller = section && section.querySelector(".row-scroller");
    if (!scroller || !shown) return;
    const id = section.dataset.rowId;
    const built = [...scroller.children].map((c) => c._item).filter(Boolean);
    const all = scroller._rowItems || [];
    const last = Math.max(-1, ...built.map((x) => all.indexOf(x)));
    const items = scroller._fillRow ? [...built, ...all.slice(last + 1).filter((x) => !built.includes(x))] : built;
    const before = (shown.rows.find((r) => r.id === id) || { items: [] }).items;
    const gone = new Set(before.filter((x) => !items.includes(x)).map((x) => offKey(id, x)));
    const off = takenOff.get(id) || new Set();
    for (const k of gone) off.add(k);
    for (const x of items) off.delete(offKey(id, x)); // put back (Undo)
    takenOff.set(id, off);
    scroller._rowItems = items;
    shown = { ...shown, rows: shown.rows.map((r) => (r.id === id ? { ...r, items } : r)) };
    if (fresh && gone.size) fresh = { ...fresh, rows: fresh.rows.map((r) => (r.id === id ? { ...r, items: r.items.filter((x) => !gone.has(offKey(id, x))) } : r)) };
  });
  const ACTIVITY = ["scroll", "pointerdown", "keydown", "wheel", "touchstart", "focusin"];
  for (const t of ACTIVITY) document.addEventListener(t, onActivity, { passive: true, capture: true });
  document.addEventListener("pointermove", onMove, { passive: true });
  cleanups.push(() => {
    for (const t of ACTIVITY) document.removeEventListener(t, onActivity, { capture: true });
    document.removeEventListener("pointermove", onMove);
    clearTimeout(idleTimer);
    clearTimeout(viewTimer);
    // (Children mode went on or off: what stood here was for somebody else)
    if (kidsTag(pid) !== madeFor) return;
    // leaving Home ("away"): what comes back is the new answer, around the
    // place the viewer left (the shelves above it and the one they were in)
    if (fresh && pending && shown) {
      const v = screen.isConnected ? look() : lastLook || { rows: [], above: 0, focus: null };
      const r = mergeHome(shown, fresh, locksFor("away", v, shown.rows));
      rememberHome(pid, whole(r.home), { device: false });
    } else if (shown) rememberHome(pid, whole(shown), { device: false });
  });

  renderRows(data.rows);
  requestAnimationFrame(homeUsable); // [analytics] the first row's cards are on the screen
  try { performance.mark("aurora-home-rows", { detail: { from: screen.dataset.homeSrc } }); } catch {}
  prefetchFromHome(answer); // the next titles, quietly, at idle
  setTimeout(warmMyList, 1500);
  if (painted) api.home(pid).then((next) => {
    takeFresh(next);
    try { performance.mark("aurora-home-fresh"); } catch {}
  }).catch(() => {});
  else {
    fresh = data;
    screen.dataset.homeFresh = "merged";
  }

  // The library changed, somebody recommended something, or this tab was away
  // while you watched on the TV: ask again. Merged as any answer is.
  const again = async () => {
    try {
      const next = await api.home(pid);
      if (screen.isConnected) takeFresh(next); else rememberHome(pid, next);
    } catch {}
  };
  cleanups.push(onMessage("library_updated", again));
  // begun, finished or taken off on another device of yours
  let movedMeanwhile = false; // (while this tab was not looked at)
  cleanups.push(onMessage("home_moved", (msg) => {
    if (msg.profile !== pid) return;
    if (document.visibilityState === "visible") again(); else movedMeanwhile = true;
  }));
  // marked as watched from a menu here: the big one or its card moves on at once
  addEventListener("aurora-watched", refresh);
  cleanups.push(() => removeEventListener("aurora-watched", refresh));
  cleanups.push(onMessage("household_recs", (msg) => { if (!msg || !msg.profile || msg.profile === pid) again(); }));
  let seenAt = Date.now();
  const onVisible = () => {
    if (document.visibilityState !== "visible" || (!movedMeanwhile && Date.now() - seenAt < 15000)) return;
    seenAt = Date.now();
    movedMeanwhile = false;
    again();
  };
  document.addEventListener("visibilitychange", onVisible);
  cleanups.push(() => document.removeEventListener("visibilitychange", onVisible));

  const stopRestore = restoreScrollY(homeScrollY); // back from a title: where you were

  return () => {
    homeScrollY = scrollY || 0;
    for (const node of rowsHost.querySelectorAll("[data-row-id]")) {
      const scroller = node.querySelector(".row-scroller");
      if (scroller) rowScrollX.set(node.dataset.rowId, scroller.scrollLeft);
    }
    stopRestore();
    for (const fn of cleanups) fn();
  };
};
