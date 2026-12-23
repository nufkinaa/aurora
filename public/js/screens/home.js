// Home: a title Aurora suggests, large; under it what you are watching, whole
// and on the first screen; then the rows.
import { el, emptyState, icons, fmtDuration, scoreMark, restoreScrollY, releaseInView, afterPictures, reducedMotion, toast } from "../ui.js";
import { api, forgetWarm, homeAhead, homeHasCome } from "../api.js";
import { state, watchState, isKids } from "../state.js";
import { hero, playButton, moreButton, warmPicture } from "../hero.js";
import { canPlay, openCardMenu, pageOf, playItem, warmMyList } from "../cardmenu.js";
import { canList, inMyList, setInMyList } from "../mylist.js";
import { shelfRow, continueRow, warmGoOn, ensureRowFilled, patchShelf } from "../components.js";
import { readyRow } from "../readyRow.js";
import { itemKey, locksFor, mergeHome, visibleMoves } from "../homeMerge.js";
import { CW, cwOf, nextOf, opensOn, picksOf, staysOn } from "../homeLead.js";
import { navigate } from "../router.js";
import { onMessage } from "../ws.js";
import { fromHome as prefetchFromHome, spare, warmTitle, warmOnReach, whenSpare } from "../prefetch.js";
import { homeUsable } from "../telemetry.js"; // [analytics]
import { wrappedPromo } from "../wrappedPromo.js";
import { track } from "../usage.js";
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
// Which suggestion led last, per person on this device, and the one the next visit opens on (homeLead.js opensOn).
const LED = "aurora-led";
const ledOf = (pid) => ls.json(LED, {})[pid] || undefined;
const HERE = "aurora-led-here";
const here = new Set(ls.json(HERE, [])); // the suggestions whose pictures this device has
const keepLed = (pid, ...items) => {
  if (!pid || !items[0]) return;
  const { [pid]: _, ...rest } = ls.json(LED, {});
  ls.setJson(LED, Object.fromEntries([...Object.entries(rest).slice(-5), [pid, items.map(itemKey)]]));
};
// At a start its picture is asked for as soon as it is known which, not once the page is drawn: at once
// from what this device keeps, else when the answer is here.
{
  const pid = ls.get("aurora-profile") || "";
  const warmLead = (home) => {
    const lead = home && opensOn(picksOf(home), ledOf(pid));
    if (lead) warmPicture(lead, "high");
    return !!lead;
  };
  const key = ls.json(HOME_INDEX, []).find((k) => k === `aurora-home-${pid}` || String(k).startsWith(`aurora-home-${pid}~`));
  const kept = pid && key && ls.json(key);
  if (!(kept && Date.now() - kept.at < HOME_MAX_AGE_MS && warmLead(kept.data))) homeAhead(pid).then(warmLead).catch(() => {});
}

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
const rowHigh = new Map(); // how high each shelf really was: one that is built again keeps that room (Safari does not hold the page still when a guess was wrong)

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
const NO_HERO = [];
const AWAY_MS = 30 * 60 * 1000; // gone for this long: it is a new visit
let left = null; // what stood there when Home was left, for coming back to it: { who, item, at }

const begunSince = (at) => [state.progress, state.streamProgress].some((m) => Object.values(m || {}).some((p) => p && !p.finished && p.updatedAt > at));

// What stands on the picture. Its buttons: Play, its page, My List in one press, the rest.
const pickSpec = (item, { onMore }) => {
  const more = moreButton(null, { "data-ui": "home.hero.more" });
  more.onclick = (e) => onMore(more, e.detail === 0);
  const list = canList(item) && el("button", { type: "button", class: "btn btn-icon focusable", "data-ui": "home.hero.mylist", onclick: () => setInMyList(item, !inMyList(item)).catch(() => {}) });
  const paint = () => {
    const on = inMyList(item);
    list.innerHTML = on ? icons.check : icons.plus;
    list.classList.toggle("on", on);
    list.title = on ? "Remove from My List" : "Add to My List";
    list.setAttribute("aria-label", list.title);
  };
  if (list) { list._paint = paint; paint(); }
  const film = canPlay(item);
  const play = playButton("Play", () => (film ? playItem(item) : import("../playnow.js").then((m) => m.playNow(item, { button: play }), () => navigate(pageOf(item)))), { "data-ui": "home.hero.play" });
  return {
    item,
    p: 0,
    why: item.why || null,
    facts: [
      scoreMark(item.rating),
      item.year ? el("span", {}, String(item.year)) : null,
      item.type === "show" ? el("span", {}, "Show") : item.duration ? el("span", {}, fmtDuration(item.duration)) : null,
      (item.genres || [])[0] ? el("span", { class: "kind" }, item.genres[0]) : null,
      item.source === "stream" && !item.ready ? el("span", {}, "Not here yet") : null, // (Play fetches it: its page says how long)
    ].filter(Boolean),
    story: item.synopsis || null,
    actions: [
      film ? warmOnReach(play, () => warmGoOn(item)) : play,
      el("a", { class: "btn focusable", href: pageOf(item), "data-ui": "home.hero.details" }, "Details"),
      list,
      more,
    ].filter(Boolean),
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
  // (begun on any device, or put away here: not a suggestion any more, whatever an older answer says)
  const away = new Set();
  const begun = (x) => { const w = watchState(x); return w.started || w.finished || away.has(itemKey(x)); };
  // Back from a title: the one they left. A new visit: the one after the last, as this device's copy has
  // them, because that one's picture is here already.
  const back = left && left.who === pid + madeFor && Date.now() - left.at < AWAY_MS ? left.item : null;
  let pick = back || (answer && opensOn(picksOf(answer, begun), ledOf(pid)));
  // At a start the server's answer is often here already: the page is made of it at once, not of
  // the kept one and then changed. The same back from the first film they began: there was no row of what
  // they are watching when they left, and it would push the others down when it came.
  let come = null;
  const first = answer && left && !cwOf(answer).length && begunSince(left.at);
  if (answer && (first || (!opened && homeHasCome(pid)))) {
    come = await Promise.race([api.home(pid).catch(() => null), new Promise((r) => setTimeout(r, first ? 400 : 100, null))]);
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
  let picks = picksOf(answer, begun);
  pick = staysOn(answer, pick, begun) || opensOn(picks, ledOf(pid));
  // (the merge below is about the rows: the large picture has its own rule)
  let suggested = answer.hero;
  const rowsOf = (home) => ({ ...home, hero: NO_HERO });
  const data = rowsOf(answer);

  // ----- the first screen -----
  let top = null;
  const onMore = (item) => (anchor, keys) => openCardMenu(anchor, item, {
    paged: true,
    listed: true,
    first: [
      nextOf(picks, item) && { icon: icons.switch, label: "Suggest another", do: () => turnTo(nextOf(picks, item), true), ui: "home.hero.another" },
      item.imdbId && { icon: icons.thumbDown, label: "Not for me", do: () => notForMe(item), ui: "home.hero.dismiss" },
    ],
  }, { keys });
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
  // A finger drawn across it goes to the next one, or back. (Not from the very edge: that is the browser's own.)
  const swipes = (node) => {
    let from = null;
    const say = node.querySelector(".hero-say");
    const settle = () => { from = null; for (const k of ["transition", "translate", "opacity"]) say.style[k] = ""; };
    const by = (e) => { const t = e.changedTouches[0]; return [t.clientX - from.x, t.clientY - from.y]; };
    node.addEventListener("touchstart", (e) => {
      const t = e.touches[0];
      if (from) settle(); // (a second finger)
      from = e.touches.length === 1 && !e.target.closest(".notes") && picks.length > 1 && t.clientX > 24 && t.clientX < innerWidth - 24 ? { x: t.clientX, y: t.clientY } : null;
    }, { passive: true });
    node.addEventListener("touchmove", (e) => {
      if (!from) return;
      const [x, y] = by(e);
      if (!from.on && Math.abs(y) > 10 && Math.abs(y) > Math.abs(x)) return settle(); // (it scrolls the page)
      if (!from.on) {
        if (Math.abs(x) < 10) return;
        from.on = true;
        const to = nextOf(picks, pick, x < 0 ? 1 : -1);
        if (to) warmPicture(to, "high"); // (it is on its way while the finger still draws)
      }
      say.style.transition = "none";
      say.style.translate = `${Math.round(x * 0.35)}px 0`;
      say.style.opacity = Math.max(0.25, 1 - Math.abs(x) / 260).toFixed(2);
    }, { passive: true });
    node.addEventListener("touchend", (e) => {
      if (!from) return;
      const [x] = by(e);
      const to = from.on && Math.abs(x) > 56 && nextOf(picks, pick, x < 0 ? 1 : -1);
      settle();
      if (to) { track("feat", { f: "hero_swipe" }); turnTo(to, true); }
    }, { passive: true });
    node.addEventListener("touchcancel", settle, { passive: true });
    // Its name leads to its page; under a finger the picture does too.
    node.addEventListener("click", (e) => {
      const on = (what) => e.composedPath().some((n) => n.matches?.(what)); // (a button may have drawn itself anew by now)
      if (on(".hero-name") || (!on("a, button") && matchMedia("(pointer: coarse)").matches)) { track("feat", { f: "hero_open" }); navigate(pageOf(pick)); }
    });
  };
  // The picture of the next one, which the next visit opens on, is fetched while nothing else is: once this one
  // has been on the page for a moment.
  let ahead = 0;
  const led = () => { const next = nextOf(picks, pick); keepLed(pid, pick, ...(next && here.has(itemKey(next)) ? [next] : [])); };
  const warmNext = () => whenSpare(() => {
    const x = screen.isConnected && nextOf(picks, pick);
    if (x && !here.has(itemKey(x))) warmPicture(x, "low", () => { here.add(itemKey(x)); ls.setJson(HERE, [...here].slice(-20)); if (pick) led(); });
  });
  cleanups.push(() => clearTimeout(ahead));
  const paintTop = () => {
    if (!pick) { if (top) { top.node.remove(); top = null; } return trail(null); }
    const spec = pickSpec(pick, { onMore: onMore(pick) });
    if (top) top.set(spec);
    else {
      top = hero(spec);
      screen.prepend(top.node);
      warmTitle(pick);
      swipes(top.node);
    }
    led();
    trail(pick);
    clearTimeout(ahead);
    ahead = setTimeout(warmNext, 2500);
  };
  const onList = () => { for (const n of screen.querySelectorAll('[data-ui="home.hero.mylist"]')) n._paint(); };
  addEventListener("aurora-mylist", onList);
  cleanups.push(() => removeEventListener("aurora-mylist", onList));
  // Not for me: gone, here and from what the server suggests, and the next one stands there.
  const notForMe = async (item) => {
    const say = (verdict) => api.tasteAnswer(pid, { imdbId: item.imdbId, id: item.id, title: item.title, verdict });
    const key = itemKey(item);
    const next = nextOf(picks, item);
    const were = suggested;
    // (out of what this device keeps too: the next visit is painted from that)
    const keep = (hero) => {
      suggested = hero;
      picks = picksOf({ ...shown, hero }, begun);
      rememberHome(pid, { ...(fresh || shown), hero });
      forgetWarm("/api/home");
    };
    away.add(key);
    keep(were.filter((x) => itemKey(x) !== key));
    if (screen.isConnected && pick && itemKey(pick) === key) turnTo(next, true);
    const putBack = () => {
      away.delete(key);
      keep(were);
      if (screen.isConnected) turnTo(item, true);
    };
    const told = say("nope");
    toast("You won't see it here again", null, { label: "Undo", onClick: () => { putBack(); told.then(() => say(null)).catch(() => toast("Couldn't undo that")); } });
    told.catch(() => { if (away.has(key)) { putBack(); toast("That didn't work. Try again."); } });
  };
  paintTop();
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

  // Someone is watching together right now: one line, one press to join. It comes late, so it lies on the
  // picture, over its corner, where it moves nothing (without a picture: after the first row, as the year's).
  const parties = el("div", { class: "notes" });
  const paintParties = (list) => parties.replaceChildren(...(list || []).filter((p) => p.code).map((p) => {
    const words = p.mine ? `You are watching ${p.title} together` : `${p.host} is watching ${p.title}`;
    return el("div", { class: "note" }, el("button", { type: "button", class: "note-go focusable", "data-ui": "home.party", "data-party": p.code, "aria-label": `${words}. Join`, onclick: () => navigate(`#/party/${p.code}`) },
      el("span", { html: icons.people, class: "note-icon", "aria-hidden": "true" }),
      el("span", { class: "note-words" }, words),
      el("b", {}, "Join", p.mine ? null : el("span", { class: "note-who", dir: "auto" }, p.host)))); // (on a phone's picture: "Join Dana")
  }));
  api.parties(state.profile && state.profile.id).then((d) => paintParties(d.parties)).catch(() => {});
  cleanups.push(onMessage("party_list", ({ parties: list }) => paintParties(list)));

  const rowsHost = el("div", { class: "home-rows" });
  const watched = [state.progress, state.streamProgress, state.episodeProgress].some((p) => p && Object.keys(p).length);
  const promo = watched && !isKids() && wrappedPromo(state.profile); // the year, until 1 January
  if (promo) promo.classList.add("home-year");
  under.append(rowsHost, el("a", { class: "btn focusable home-choose", href: "#/choose", "data-ui": "home.choose" }, "Help me choose")); // (screens/choose.js)

  const lines = [parties, promo].filter(Boolean);
  let placed = false;
  const placeLines = () => {
    const first = rowsHost.querySelector("[data-row-id]");
    if (top && parties.parentNode !== top.node) top.node.append(parties);
    const late = lines.filter((n) => (n === parties ? !top : !placed || n.isConnected)); // (the year's, once put away, does not come back)
    if (!first) return void (!top && under.prepend(parties));
    if (!late.length || first.nextElementSibling === late[0]) return;
    first.after(...late);
    placed = true;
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
      if (rowHigh.has(r.id)) node.style.containIntrinsicSize = `auto ${rowHigh.get(r.id)}px`;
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
    placeLines();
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
  // Continue Watching takes a new answer at once, also where it is on the screen. A press in that very moment
  // was meant for the card that stood there (or for what stood there before the row came).
  let stood = null;
  const cwCards = () => [...rowsHost.querySelectorAll(`[data-row-id="${CW}"] .row-scroller > .card`)].slice(0, 12);
  rowsHost.addEventListener("click", (e) => {
    const card = e.isTrusted && e.detail && stood && Date.now() - stood.at < 500 && e.target.closest(`[data-row-id="${CW}"] .card`);
    if (!card) return;
    const was = stood.cards.find(([, l, r]) => e.clientX >= l && e.clientX < r);
    if (was && was[0] === itemKey(card._item)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (was && !e.target.closest(".card-more")) cwCards().find((c) => itemKey(c._item) === was[0])?.click();
  }, { capture: true });
  // The page now shows `next` instead of `prev`: only what differs is touched.
  const patchRows = (prev, next) => {
    ++renderToken; // a first-render pump still adding shelves stops; they are built here
    if (cwOf(prev) !== cwOf(next)) stood = { at: Date.now(), cards: cwCards().map((c) => { const b = c.getBoundingClientRect(); return [itemKey(c._item), b.left, b.right]; }) };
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
      while (lines.includes(cursor)) cursor = cursor.nextElementSibling;
      if (node === cursor) { cursor = node.nextElementSibling; continue; }
      rowsHost.insertBefore(node, cursor);
      if (at.get(node)) node.querySelector(".row-scroller").scrollTo({ left: at.get(node), behavior: "instant" });
    }
    placeLines();
  };
  let idleTimer = 0;
  let viewTimer = 0;
  // Continue Watching, and there was none a moment ago. The merge keeps an empty shelf empty, so the row
  // comes in here: while nobody has touched the page yet, or once everything has been still for a while,
  // at the top of the page.
  const watchingWaits = () => cwOf(fresh).length > 0 && !cwOf(shown).length;
  const withWatching = (still) => (!watchingWaits() || (touched && !still) ? shown : withRow(CW));
  const withRow = (id) => {
    const row = fresh.rows.find((r) => r.id === id);
    if (!row || shown.rows.some((r) => r.id === id && r.items.length)) return shown;
    const rows = shown.rows.filter((r) => r.id !== id);
    rows.splice(fresh.rows.indexOf(row), 0, row);
    return { ...shown, rows };
  };
  let putBack = null; // the id of a shelf somebody has just asked for (onPutBack)
  const applyFresh = (mode) => {
    if (!fresh || !shown || !screen.isConnected) return;
    const before = shown;
    const v = look();
    lastLook = v;
    shown = withWatching(mode === "idle" && !v.focus && scrollY < innerHeight * 0.3);
    if (putBack) shown = withRow(putBack);
    putBack = null;
    const locks = locksFor(mode, v, shown.rows);
    const r = mergeHome(shown, fresh, locks);
    if (r.home !== before) {
      const moved = visibleMoves(before, r.home, v);
      patchRows(before, r.home);
      shown = r.home;
      screen.dataset.homeMoved = String((Number(screen.dataset.homeMoved) || 0) + (mode === "quiet" ? moved : 0));
    }
    pending = r.pending || watchingWaits();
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
  // The large picture never changes because an answer came: the title that stands there stays, in the
  // answer's words, until it is begun or put away.
  let touched = false;
  const takeFresh = (raw) => {
    raw = withoutTakenOff(raw);
    rememberHome(pid, raw);
    suggested = raw.hero;
    picks = picksOf(raw, begun);
    pick = staysOn(raw, pick, begun) || opensOn(picks);
    if (!screen.isConnected) return;
    fresh = rowsOf({ ...raw, rows: raw.rows.map(waits) });
    paintTop();
    paintNothing(fresh);
    placeLines();
    applyFresh("quiet");
  };
  const refresh = () => { touched = false; forgetWarm("/api/home"); return api.home(pid).then(takeFresh).catch(() => {}); };
  // ----- while nobody touches it -----
  // The large picture goes on, slowly, through the suggestions. The first press, key or scroll stops it
  // where it stands, until Home is opened again.
  let turnTimer = 0;
  let turns = 0;
  let turnedAt = 0;
  let turnedFrom = null;
  const turnTo = (item, asked = false) => {
    turnedFrom = pick;
    turnedAt = asked ? 0 : Date.now();
    pick = item;
    paintTop();
    paintNothing(shown);
    placeLines();
  };
  const mayTurn = () => screen.isConnected && scrollY < 40 && !(film && film.busy) && spare() && !document.querySelector("dialog[open], [aria-modal=true]");
  const waitTurn = () => {
    clearTimeout(turnTimer);
    if (turns >= TURNS || reducedMotion()) return;
    turnTimer = setTimeout(() => {
      const next = nextOf(picks, pick);
      if (next && mayTurn()) warmPicture(next);
      turnTimer = setTimeout(() => {
        const to = nextOf(picks, pick);
        if (to && mayTurn()) { turns++; turnTo(to); }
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
    left = { who: pid + madeFor, item: pick, at: Date.now() };
  });
  // A press in the very moment it turned was meant for the title that stood there.
  screen.addEventListener("click", (e) => {
    const button = e.isTrusted && Date.now() - turnedAt < 450 && e.target.closest(".hero-do [data-ui]");
    if (!button || !turnedFrom) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    turnedAt = 0;
    turnTo(turnedFrom);
    top.node.querySelector(`[data-ui="${button.dataset.ui}"]`)?.click();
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
  // Undo for the last card of a shelf that has gone since: the shelf comes back, in its place
  const onPutBack = async ({ detail: { row, item } }) => {
    for (const k of [item.id, itemKey(item)]) takenOff.get(row)?.delete(k);
    forgetWarm("/api/home");
    const raw = await api.home(pid).catch(() => null);
    putBack = row;
    if (raw) takeFresh(raw);
  };
  addEventListener("aurora-put-back", onPutBack);
  cleanups.push(() => removeEventListener("aurora-put-back", onPutBack));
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
      rememberHome(pid, { ...r.home, hero: suggested }, { device: false });
    } else if (shown) rememberHome(pid, { ...shown, hero: suggested }, { device: false });
  });

  renderRows(data.rows);
  requestAnimationFrame(homeUsable); // [analytics] the first row's cards are on the screen
  try { performance.mark("aurora-home-rows", { detail: { from: screen.dataset.homeSrc } }); } catch {}
  prefetchFromHome(answer); // the next titles, quietly, at idle
  // The film they are in is one press away: its start is prepared, as on its page.
  const soon = setTimeout(() => { const [on] = cwOf(shown); if (on) warmGoOn(on, { soft: true }); }, 1500);
  cleanups.push(() => clearTimeout(soon));
  setTimeout(warmMyList, 1500);
  if (painted) api.home(pid).then((next) => {
    takeFresh(next);
    try { performance.mark("aurora-home-fresh"); } catch {}
  }).catch(() => {});
  else {
    fresh = shown;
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
  // marked as watched from a menu here: the large picture or the card moves on at once
  addEventListener("aurora-watched", refresh);
  cleanups.push(() => removeEventListener("aurora-watched", refresh));
  cleanups.push(onMessage("household_recs", (msg) => { if (!msg || !msg.profile || msg.profile === pid) again(); }));
  let seenAt = Date.now();
  let hidAt = seenAt;
  const onVisible = () => {
    const now = Date.now();
    if (document.visibilityState !== "visible") return void (hidAt = now);
    // (away for half an hour, with the app left open: a new visit, so another suggestion)
    const next = now - hidAt > AWAY_MS && scrollY < 40 && !(film && film.busy) && nextOf(picks, pick);
    if (next) { turnTo(next); turns = 0; waitTurn(); }
    if (!movedMeanwhile && now - seenAt < 15000) return;
    seenAt = now;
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
      if (node.offsetHeight) rowHigh.set(node.dataset.rowId, node.offsetHeight);
    }
    stopRestore();
    for (const fn of cleanups) fn();
  };
};
