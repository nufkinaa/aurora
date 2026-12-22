// Shared pieces of the detail page: the hero block and the library-side
// "My List" button. The page itself lives in discover-detail.js, which serves
// library titles and streamable titles as one screen.
import { el, icons, toast, LIST_ADDED, LIST_REMOVED, listFailedLine, posterImg, artUrl, formatRow, heroArtWidth, heroCover, heroShowsPoster, smooth, haptic, reducedMotion } from "../ui.js";
import { upgradeArt } from "../artUpgrade.js";
import { blurOf } from "../blur.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { starRating } from "../components.js";
import { titleShown } from "../telemetry.js"; // [analytics]
import { untilLeave } from "../router.js";
import { edgeFade } from "../edgefade.js";
import { pushScope, popScope } from "../focus.js";
// My List, on or off. `ref` is what the server keeps: a library id, or a
// title's reference (imdbId, type, title…) when the library has no copy.
export const watchlistButton = (ref) => {
  const mine = (x, libraryId) => (typeof ref === "string" ? libraryId === ref : x.imdbId === ref.imdbId);
  let inList = false;
  const btn = el("button", { "data-ui": "detail.mylist", class: "btn focusable" });

  const paint = () => {
    btn.innerHTML = (inList ? icons.check : icons.plus) + `<span>${inList ? "In My List" : "My List"}</span>`;
  };

  if (state.profile) {
    api.watchlist(state.profile.id).then(({ items }) => {
      inList = items.some((x) => mine(x, x.id));
      paint();
    }).catch(() => {});
  }
  paint();
  // the same title put on (or taken off) the list from a person's sheet
  const onElsewhere = (e) => {
    if (!btn.isConnected) return window.removeEventListener("aurora-watchlist", onElsewhere);
    if (e.detail && mine(e.detail, e.detail.libraryId)) { inList = !!e.detail.inList; paint(); }
  };
  window.addEventListener("aurora-watchlist", onElsewhere);
  untilLeave(() => window.removeEventListener("aurora-watchlist", onElsewhere)); // (the event may never come: router.js)

  btn.addEventListener("click", async () => {
    if (!state.profile) return;
    inList = !inList;
    haptic(8);
    paint();
    try {
      await api.toggleWatchlist(state.profile.id, ref, inList);
      toast(inList ? LIST_ADDED : LIST_REMOVED, inList ? "➕" : "➖");
    } catch {
      // it did not happen: the button goes back, and says so
      const adding = inList;
      inList = !inList;
      paint();
      toast(listFailedLine(adding), "⚠️");
    }
  });
  return btn;
};

export const heroBlock = (item, actions, metaParts, { rateKey = null, serverInfo = null } = {}) => {
  const hero = heroNode(item, actions, metaParts, { rateKey, serverInfo });
  // the two pictures ride on the hero itself (custom properties inherit), so
  // the backdrop layer AND the phone's cover block can both draw from them
  hero.style.setProperty("--hero-art", item.backdrop ? `url("${artUrl(item.backdrop, heroArtWidth())}")` : "none");
  const toneHash = location.hash;
  import("../glassTone.js").then((g) => {
    // the nav floats over the backdrop (the poster, on a phone): tint its glass to match
    if (location.hash !== toneHash) return; // already on another screen
    const phone = window.innerWidth <= 720;
    g.toneNavFromImage(phone && item.cover ? artUrl(item.cover, Math.min(600, heroArtWidth())) : item.backdrop ? artUrl(item.backdrop, heroArtWidth()) : null);
  }).catch(() => {});
  hero.style.setProperty("--hero-poster", item.cover ? `url("${artUrl(item.cover, Math.min(600, heroArtWidth()))}")` : "none");
  {
    const b = blurOf(item.backdrop) || blurOf(item.cover);
    hero.style.setProperty("--hero-blur", b ? `url("${b}")` : "none");
  }
  // painted small on a slow line? the full picture follows when idle (artUpgrade.js)
  if (item.backdrop) upgradeArt(hero, "--hero-art", item.backdrop, () => heroArtWidth({ full: true }));
  // (a phone's title page is headed by the poster: the large one, at once — see heroCover)
  if (item.cover) {
    if (heroShowsPoster()) upgradeArt(hero, "--hero-poster", heroCover(item.cover), () => Math.min(780, heroArtWidth({ full: true })), { now: true });
    else upgradeArt(hero, "--hero-poster", item.cover, () => Math.min(600, heroArtWidth({ full: true })));
  }
  coverDrift(hero);
  titleShown(item.backdrop ? artUrl(item.backdrop, heroArtWidth()) : null); // [analytics] title page → content shown, → backdrop shown
  return hero;
};

// The phone's cover drifts: as the page scrolls up over it the picture moves
// at under half the page's speed and its words fade, and a pull down past the
// top (the rubber band) swells it a little — the Apple TV app's gesture, in
// CSS variables the cover's styles read (glass.css: --py, --pf, --pz). One
// passive scroll listener, one frame per change, gone with the hero. Skipped
// for reduced motion.
const coverDrift = (hero) => {
  if (window.innerWidth > 720 || reducedMotion()) return;
  let raf = 0;
  const paint = () => {
    raf = 0;
    if (!hero.isConnected) return window.removeEventListener("scroll", onScroll);
    const head = hero.querySelector(".detail-head");
    if (!head) return;
    const y = window.scrollY || 0;
    const h = head.offsetHeight || 1;
    if (y > h * 1.2) return; // long gone — nothing to move
    head.style.setProperty("--py", String(Math.max(0, Math.round(y))));
    head.style.setProperty("--pf", Math.min(1, Math.max(0, (y - h * 0.18) / (h * 0.5))).toFixed(3));
    head.style.setProperty("--pz", y < 0 ? Math.min(0.25, -y / 600).toFixed(3) : "0");
  };
  const onScroll = () => { if (!raf) raf = requestAnimationFrame(paint); };
  window.addEventListener("scroll", onScroll, { passive: true });
  untilLeave(() => window.removeEventListener("scroll", onScroll)); // (nobody scrolls a page they have left: router.js)
};

const heroNode = (item, actions, metaParts, { rateKey = null, serverInfo = null } = {}) => {
  return el("div", { class: "detail-hero" },
    (item.backdrop || item.cover) && backdropLayer(item),
    el("div", { class: "hero-fade" }),
    item.cover
      ? posterImg(item.cover, item.title, "detail-poster", "detail-poster card-fallback", { w: 300 })
      : el("div", { class: "detail-poster card-fallback" }, item.title),
    el("div", { class: "detail-info" },
      // The head — kicker, title, the meta line. On wide screens the wrapper
      // is `display: contents` (nothing changes); on a phone it IS the cover:
      // the poster fills it and these three sit on its lower part, so
      // everything above Play is on the picture and Play comes right under
      // it (elia's report from the iPhone).
      el("div", { class: "detail-head" },
      el("div", { class: "hero-kicker" }, item.type === "show" ? "Series" : "Film"),
      el("h1", { class: "detail-title" }, item.title),
      el("div", { class: "detail-meta" },
        item.rating && el("span", { class: "rating-star" }, `★ ${item.rating}`),
        // A node rather than a bare text node so callers can rewrite it in place.
        // A show's line changes with the active season (its year, and when the
        // next episode lands), and there is nothing to hang that on if this is
        // pre-joined into the parent.
        el("span", { class: "detail-meta-parts" }, metaParts.filter(Boolean).join(" · ")),
        item.certificate &&
          el(
            "span",
            { class: "badge badge-age", title: "Age rating" },
            item.certificate,
          ),
        // CC rides in the format row (formatBadges appends it last) — the
        // separate badge that used to follow printed it twice
        formatRow(item, { max: 6 }),
      ),
      ), // .detail-head
      item.genres && item.genres.length > 0 &&
        el("div", { class: "genre-chips" },
          item.genres.map((g) => el("span", { class: "chip static" }, g))
        ),
      item.synopsis && synopsisBlock(item.synopsis),
      rateKey && state.profile &&
        el("div", { class: "detail-rate" },
          el("span", { class: "detail-rate-label" }, "Your rating"),
          starRating(rateKey),
          // What the server holds of this title (the glass side card shows
          // it; the classic look keeps the rating alone). Lines are
          // [text, tone] pairs; tone "ok" reads green, "dim" quiet.
          serverInfo && serverInfo.length > 0 &&
            el("div", { class: "detail-server" },
              el("span", { class: "detail-server-k" }, "On this server"),
              ...serverInfo.map(([text, tone]) => el("div", { class: tone || "" }, text))),
        ),
      actionsBlock(labelled(actions))
    )
  );
};

// ---------- the actions under a title ----------
// ONE thing to do (Play, Resume, Save & watch), a few more with their words,
// and the rest behind "More" (2026-12-11: a film's page had eleven buttons of
// equal weight in three or four wrapped rows, and nothing told the eye which
// one mattered).
//
// A PHONE (720px and under) keeps what it had: the primary across the page,
// then ONE strip of tiles that scrolls sideways (responsive.css, glass.css).
// The strip says that it goes on (elia, 2026-11-10): its tiles are sized so
// half of one is cut by the edge, and the side that has more fades
// (js/edgefade.js).
//
// A WIDER SCREEN lays the same buttons out as
//   row 1   the primary, beside it its other half (Start over; Stream
//           instead; Roll again) and, while a TV is on, Play on TV
//   row 2   the ones pressed most, with their words: Save to this device /
//           Choose episodes, My List, Trailer — then More (•••)
//   More    everything else, as a menu (the site's .menu)
// They are the SAME nodes in every place — their ids, their state, their
// press — so nothing is copied and nothing goes stale: a node only moves.
//
// Nothing here ever wraps to a new line, whatever comes and goes (a TV coming
// on, a download starting, "My List" turning into "In My List"). fit() sees
// to that by measuring: in row 2 a button gives up its words when the row is
// too narrow for them (the most familiar icon first — it then says its name
// in a tooltip); in row 1 the primary's other half goes to the top of More
// when the row cannot hold it. Room for the TV button is kept whether a TV is
// on or not, so the row is the same either way.
const WIDE = "(min-width: 721px)";
// where an action lives on a wide screen (a node can say otherwise: data-slot)
const SLOT = {
  "detail.restart": "lead",
  "detail.rollagain": "lead",
  "detail.playontv": "cast",
  "detail.offline": "row",
  "detail.offline.choose": "row",
  "detail.mylist": "row",
  "detail.trailer": "row",
  "detail.offline.wish": "late", // arrives by itself while a download is on its way
};
// row 2, left to right. Trailer is last: it can arrive a moment after the page
// (with the catalogue's details), and then only More moves.
const ROW = ["detail.offline", "detail.offline.choose", "detail.mylist", "detail.trailer"];
const slotOf = (b) => (b.dataset && b.dataset.slot) || SLOT[b.getAttribute("data-ui")] || "menu";
// The order in which row 2 gives up its words: a latecomer first, then
// Trailer, then My List (a plus is My List everywhere). The device button is
// last: its words are where the page says "Saving 43%" and "Saved on this
// device" — a state has to stay readable, and must not cost the others their
// words at the moment a save starts.
const SHRINK = ["detail.offline.wish", "detail.trailer", "detail.mylist", "detail.offline.choose", "detail.offline"];
// the menu's second group: about the copy and what you have seen, not about the title
const TIDY = new Set(["detail.download.device", "detail.watched"]);
const MORE_ICON = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2.1"/><circle cx="12" cy="12" r="2.1"/><circle cx="19" cy="12" r="2.1"/></svg>';

// A button without its words (row 2, when there is no room for them): the
// round icon button, named by a tooltip and for a screen reader.
const iconOnly = (b, on) => {
  if (b.hasAttribute("data-icon-only") !== on) {
    b.toggleAttribute("data-icon-only", on);
    b.classList.toggle("btn-icon", on);
  }
  if (on && (b.dataset.named || !b.title)) {
    // (My List has no title of its own: its words are its name, and they change)
    const name = (b.textContent || "").replace(/\s+/g, " ").trim();
    if (name) { b.title = name; b.setAttribute("aria-label", name); b.dataset.named = "1"; }
  } else if (!on && b.dataset.named) {
    b.removeAttribute("title");
    b.removeAttribute("aria-label");
    delete b.dataset.named;
  }
};

// ---------- More (•••) ----------
// One at a time. The actions themselves are the menu's lines: each wears the
// menu's classes while the menu is open and goes back to being a button (in
// the page's hidden holder) when it closes.
let moreOpen = null;
const closeMore = (refocus = false) => { if (moreOpen) moreOpen(refocus); };
const worn = new WeakMap();
const wear = (b, on) => {
  if (on) {
    worn.set(b, { icon: b.classList.contains("btn-icon"), role: b.getAttribute("role") });
    b.classList.remove("btn", "btn-icon");
    b.classList.add("menu-item");
    b.setAttribute("role", "menuitem");
  } else {
    const was = worn.get(b) || {};
    worn.delete(b);
    b.classList.remove("menu-item");
    b.classList.add("btn");
    if (was.icon) b.classList.add("btn-icon");
    if (was.role) b.setAttribute("role", was.role); else b.removeAttribute("role");
  }
};
const openMoreMenu = (anchor, holder) => {
  closeMore();
  const items = [...holder.children];
  if (!items.length) return;
  const node = el("div", { class: "menu detail-more-menu ui-overlay", role: "menu", "aria-label": "More" });
  let group = null;
  for (const b of items) {
    const g = TIDY.has(b.getAttribute("data-ui")) ? "tidy" : "title";
    if (group && g !== group) node.append(el("div", { class: "menu-sep", role: "separator" }));
    group = g;
    wear(b, true);
    node.append(b);
  }
  document.body.append(node);
  // Under the button, its left edge on the button's; above it when the page
  // has no room below (the row sits low on the first screen). It stays with
  // its button while the page scrolls, on the side it opened on.
  const w = node.offsetWidth;
  const h = node.offsetHeight;
  let below = null;
  const place = () => {
    const r = anchor.getBoundingClientRect();
    const first = below === null;
    if (first) below = r.bottom + 8 + h <= window.innerHeight - 8 || r.top - 8 - h < 8;
    // (no room to the right of the button: the two right edges meet instead)
    const left = Math.max(8, r.left + w <= window.innerWidth - 8 ? r.left : r.right - w);
    node.style.left = `${Math.round(left)}px`;
    node.style.top = `${Math.round(below ? r.bottom + 8 : r.top - 8 - h)}px`;
    if (first) node.style.transformOrigin = `${Math.round(r.left + r.width / 2 - left)}px ${below ? "top" : "bottom"}`;
    return r;
  };
  node.style.position = "fixed";
  place();
  anchor.setAttribute("aria-expanded", "true");

  const close = (refocus = false) => {
    if (moreOpen !== close) return;
    moreOpen = null;
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("pointerdown", onDown, true);
    document.removeEventListener("ui-back", onBack);
    window.removeEventListener("resize", onAway);
    window.removeEventListener("scroll", onScroll, true);
    window.removeEventListener("hashchange", onAway);
    cancelAnimationFrame(raf);
    popScope(node);
    const hadFocus = node.contains(document.activeElement);
    for (const b of items) {
      if (b.parentNode !== node) continue; // (taken off the page meanwhile)
      wear(b, false);
      holder.append(b);
    }
    node.remove();
    anchor.setAttribute("aria-expanded", "false");
    if ((refocus || hadFocus) && anchor.isConnected) anchor.focus({ preventScroll: true });
  };
  // (the menu's own keys go no further: the app's arrow-key navigation would
  // move the focus a second time, and read Escape as Back)
  const onKey = (ev) => {
    const lines = items.filter((b) => b.parentNode === node && !b.disabled && !b.hidden);
    const i = lines.indexOf(document.activeElement);
    const own = () => { ev.preventDefault(); ev.stopPropagation(); };
    const go = (k) => lines[(k + lines.length) % lines.length]?.focus({ preventScroll: true });
    if (ev.key === "Escape") { own(); close(true); }
    else if (ev.key === "ArrowDown") { own(); go(i + 1); }
    else if (ev.key === "ArrowUp") { own(); go(i < 0 ? -1 : i - 1); }
    else if (ev.key === "Home") { own(); go(0); }
    else if (ev.key === "End") { own(); go(-1); }
    else if (ev.key === "ArrowLeft" || ev.key === "ArrowRight") own();
    else if (ev.key === "Tab") close(true); // (and Tab then goes on from the button)
  };
  const onDown = (ev) => { if (!node.contains(ev.target) && !anchor.contains(ev.target)) close(false); };
  const onBack = (ev) => { ev.preventDefault(); close(true); };
  const onAway = () => close(false);
  // the page moved under it: it follows its button, and goes when the button has left the screen
  let raf = 0;
  const onScroll = (ev) => {
    if (node.contains(ev.target)) return; // (its own list scrolling)
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      if (moreOpen !== close) return;
      const r = place();
      if (r.bottom < 0 || r.top > window.innerHeight || !anchor.getClientRects().length) close(false);
    });
  };
  // A line pressed: the menu closes FIRST (the focus is back on the button, the
  // action is a button in the page again), then the action's own press runs —
  // so a sheet it opens hands the focus back to More when it closes.
  node.addEventListener("click", (ev) => {
    const line = ev.target.closest && ev.target.closest(".menu-item");
    if (line && node.contains(line)) close(true);
  }, true);
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("pointerdown", onDown, true);
  document.addEventListener("ui-back", onBack);
  window.addEventListener("resize", onAway);
  window.addEventListener("scroll", onScroll, { passive: true, capture: true });
  window.addEventListener("hashchange", onAway);
  moreOpen = close;
  pushScope(node); // (the arrows and a hovering pointer stay in the menu; focuses its first line)
};

const actionsBlock = (actions) => {
  closeMore(); // (the hero is rebuilt with the same nodes when late details arrive)
  const list = (actions || []).filter(Boolean);
  // as the page made them: a wide arrangement of an earlier hero is undone
  for (const b of list) {
    if (b.dataset && b.dataset.promoted) { delete b.dataset.promoted; b.classList.remove("btn-primary"); }
    if (b.hasAttribute && b.hasAttribute("data-icon-only")) iconOnly(b, false);
  }
  const primary = list.filter((b) => b.classList && b.classList.contains("btn-primary"));
  const rest = list.filter((b) => !primary.includes(b));
  const strip = el("div", { class: "detail-actions-more" });
  const root = el("div", { class: "detail-actions" }, primary, rest.length ? strip : null);
  strip.append(...rest);
  if (rest.length) edgeFade(strip, { when: "(max-width: 720px)" });
  if (typeof matchMedia !== "function" || typeof ResizeObserver !== "function") return root;

  // ----- a wide screen -----
  const holder = el("div", { class: "detail-actions-rest", hidden: true });
  const more = el("button", {
    "data-ui": "detail.more", type: "button", class: "btn btn-icon focusable detail-more",
    title: "More", "aria-label": "More", "aria-haspopup": "menu", "aria-expanded": "false", html: MORE_ICON,
    onclick: () => (more.getAttribute("aria-expanded") === "true" ? closeMore(true) : openMoreMenu(more, holder)),
  });
  const wide = matchMedia(WIDE);
  const leads = rest.filter((b) => slotOf(b) === "lead");
  const cast = rest.find((b) => slotOf(b) === "cast") || null;
  const widths = new WeakMap(); // a lead's width, from when it was last in the row
  let promoted = null; // "Choose episode" as the primary, when the page has none

  const arrange = () => {
    closeMore();
    for (const b of list) if (b.hasAttribute("data-icon-only")) iconOnly(b, false);
    if (promoted) { delete promoted.dataset.promoted; promoted.classList.remove("btn-primary"); promoted = null; }
    const late = [...root.children, ...strip.children].filter((c) => !list.includes(c) && slotOf(c) === "late");
    if (!wide.matches) {
      // a phone: the primary, what arrived by itself, then the one strip
      more.remove();
      holder.remove();
      for (const p of [...primary].reverse()) root.prepend(p);
      for (const l of late) root.append(l);
      strip.hidden = false;
      strip.append(...rest);
      if (rest.length) root.append(strip); else strip.remove();
      return;
    }
    // a page with nothing to play at once (a show that is not here yet): its
    // way to the episodes is the primary
    if (!primary.length) {
      promoted = rest.find((b) => b.getAttribute("data-ui") === "detail.sources") || null;
      if (promoted) { promoted.dataset.promoted = "1"; promoted.classList.add("btn-primary"); }
    }
    for (const p of [...primary, promoted].filter(Boolean).reverse()) root.prepend(p);
    root.append(strip, holder);
    const at = (b) => { const i = ROW.indexOf(b.getAttribute("data-ui")); return i < 0 ? ROW.length : i; };
    const rows = rest.filter((b) => b !== promoted && slotOf(b) === "row").sort((a, b) => at(a) - at(b));
    for (const b of rest) {
      if (b === promoted) continue;
      const slot = slotOf(b);
      if (slot === "lead" || slot === "cast") root.insertBefore(b, strip);
      else if (slot !== "row") holder.append(b);
    }
    strip.append(...rows);
    if (cast) root.insertBefore(cast, strip); // the TV button ends the row
    strip.append(...late, more);
    fit();
  };

  // What arrived by itself next to the primary and belongs in row 2 ("This
  // device too", while a download is on its way): before More, so only More moves.
  const adopt = () => {
    for (const c of [...root.children]) {
      if (c === strip || c === holder || list.includes(c) || slotOf(c) !== "late") continue;
      strip.insertBefore(c, more.parentNode === strip ? more : null);
    }
  };

  const fit = () => {
    if (!wide.matches || !root.isConnected) return;
    const W = root.clientWidth;
    if (!W) return;
    const gap = parseFloat(getComputedStyle(root).columnGap) || 0;
    const there = (c) => !c.hidden && c.offsetWidth > 0;
    // ----- row 1 -----
    let used = 0;
    for (const c of root.children) {
      if (c === strip || c === holder || c === cast || leads.includes(c) || !there(c)) continue;
      used += (used ? gap : 0) + c.offsetWidth;
    }
    // (the TV button's room, as an icon, is kept whether a TV is on or not)
    const iconW = more.offsetWidth || 48;
    const keep = cast ? gap + iconW : 0;
    const firstOther = () => [...holder.children].find((c) => !leads.includes(c)) || null;
    for (const b of leads) {
      const inRow = b.parentNode === root;
      if (inRow && there(b)) widths.set(b, b.offsetWidth);
      const w = widths.get(b) || 0;
      const fits = used + (used ? gap : 0) + w + keep <= W;
      if (fits) {
        if (!inRow) { closeMore(); root.insertBefore(b, cast && cast.parentNode === root ? cast : strip); }
        used += (used ? gap : 0) + w;
      } else if (inRow) { closeMore(); holder.insertBefore(b, firstOther()); }
    }
    if (cast && cast.parentNode === root && !cast.hidden) {
      iconOnly(cast, false);
      if (used + (used ? gap : 0) + cast.offsetWidth > W) iconOnly(cast, true);
    }
    // ----- row 2 -----
    more.hidden = !holder.children.length && more.getAttribute("aria-expanded") !== "true";
    const kids = [...strip.children].filter((c) => c !== more);
    for (const k of kids) iconOnly(k, false);
    strip.hidden = !kids.some((k) => !k.hidden) && more.hidden;
    if (!strip.hidden) {
      const order = [...kids].sort((a, b) => {
        const at = (x) => { const i = SHRINK.indexOf(x.getAttribute("data-ui")); return i < 0 ? SHRINK.length : i; };
        return at(a) - at(b);
      });
      for (const k of order) {
        if (strip.scrollWidth <= strip.clientWidth) break;
        if (!k.hidden) iconOnly(k, true);
      }
    }
    mo.takeRecords(); // (what fit() itself moved is not news)
  };

  // Whatever changes in the block — a button arriving or leaving, a TV coming
  // on, words changing — is fitted again before the next frame is drawn.
  const mo = new MutationObserver(() => {
    if (!root.isConnected) return;
    if (wide.matches) { adopt(); fit(); }
  });
  mo.observe(root, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ["hidden"] });
  let lastW = -1;
  let seen = false;
  const ro = new ResizeObserver(() => {
    if (!root.isConnected) { if (seen) stop(); return; } // (this hero was replaced)
    seen = true;
    const w = root.clientWidth;
    if (w === lastW) return;
    lastW = w;
    fit();
  });
  ro.observe(root);
  const onMode = () => { if (root.isConnected) arrange(); };
  wide.addEventListener("change", onMode);
  const stop = () => {
    ro.disconnect();
    mo.disconnect();
    wide.removeEventListener("change", onMode);
  };
  untilLeave(() => { stop(); closeMore(); });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { lastW = -1; fit(); }).catch(() => {});
  if (wide.matches) arrange();
  return root;
};

// Both pictures handed to CSS as variables (the same trick the home
// billboard uses): the landscape art for wide screens, the POSTER for a
// portrait phone, where a 16:9 crop is a sliver of someone's shoulder.
// Sized for the screen: a 1920px catalogue backdrop is a megabyte a phone
// never needed (the server resizes, imgvariant.js). setProperty, not the
// style object — custom properties can't be assigned as properties.
const backdropLayer = (item) => el("div", { class: `hero-backdrop ${item.backdrop ? "sharp" : ""}` });

// The phone draws the secondary actions as icon tiles with a word under
// each; an icon-only button (download to device, mark watched) carries its
// word in `title` — copy it into a span the tile can show. Hidden on wide
// screens (details.css: .btn-label).
const labelled = (actions) => {
  for (const b of actions || []) {
    if (!b || !b.querySelector || b.querySelector(".btn-label")) continue;
    // no readable word on it: an icon-only button, or an emoji alone (📱)
    const text = (b.textContent || "").replace(/[\p{Extended_Pictographic}\s\uFE0F]/gu, "");
    if (text) continue;
    // the shorter of the two names — a title is often a whole sentence
    const names = [b.getAttribute("aria-label"), b.getAttribute("title")].filter(Boolean).sort((a, c) => a.length - c.length);
    const word = names[0];
    if (word) b.append(el("span", { class: "btn-label" }, word.replace(/\s*[—–-].*$/, "").replace(/\s+(?:on|to) this device$/, "")));
  }
  return actions;
};

// The synopsis is clamped (five lines wide, three on a phone) — and used to
// be cut there with no way to read the rest. A "More" appears only when
// something was actually cut, and toggles the clamp.
const synopsisBlock = (text) => {
  const p = el("p", { class: "detail-synopsis" }, text);
  const more = el("button", { "data-ui": "detail.synopsis.more", class: "syn-more focusable hidden", type: "button" }, "More");
  more.addEventListener("click", () => smooth(() => {
    const open = p.classList.toggle("open");
    more.textContent = open ? "Less" : "More";
  }));
  const check = () => {
    if (!p.isConnected || p.classList.contains("open")) return;
    more.classList.toggle("hidden", p.scrollHeight <= p.clientHeight + 2);
  };
  requestAnimationFrame(check);
  setTimeout(check, 400); // fonts / late metadata
  return el("div", { class: "detail-synopsis-wrap" }, p, more);
};
