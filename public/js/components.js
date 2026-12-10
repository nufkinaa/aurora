// Shared UI pieces: media cards and horizontal rows.
import { el, icons, fmtDuration, toast, posterImg, backupPosterUrl, viewWidth } from "./ui.js";
import { navigate } from "./router.js";
import { state, progressFor, ratingFor } from "./state.js";
import { api } from "./api.js";
import { attachRowArrows } from "./rowArrows.js";
import * as narrator from "./narrator.js";
import { attachPeek } from "./peek.js";
import { warmTitle } from "./prefetch.js";
import { warmFirst, warmAllowed, warmScrolling } from "./warm.js";
import { addFromRec, fromParts } from "./recommend.js";

// A flat "Rated 3★" wastes a moment the viewer just chose to have; the
// reaction scales with the score instead.
const RATING_QUIPS = {
  1: "brutal",
  2: "not for you, then",
  3: "perfectly fine",
  4: "a good one",
  5: "a favourite!",
};

// 1–5 star control. `key` is a library id or IMDb id; stored per profile.
// Clicking a filled star again clears the rating.
export const starRating = (key) => {
  const wrap = el("div", { class: "star-rating", role: "group", "aria-label": "Your rating" });
  const paint = () => {
    const val = ratingFor(key);
    [...wrap.children].forEach((s, i) => s.classList.toggle("on", i < val));
  };
  for (let i = 1; i <= 5; i++) {
    const star = el("button", { "data-ui": "rating.star",
      class: "star focusable",
      "aria-label": `${i} star${i > 1 ? "s" : ""}`,
      html: "★",
      onclick: async () => {
        if (!state.profile) return;
        const next = ratingFor(key) === i ? 0 : i;
        state.ratings[key] = next || undefined;
        if (!next) delete state.ratings[key];
        paint();
        try {
          await api.rate(state.profile.id, key, next);
          toast(next ? `${next}★ — ${RATING_QUIPS[next]}` : "Rating wiped. We saw nothing.", "⭐");
          // Jokes never get to break a rating: they run after the save, guarded.
          narrator.call("onRate", key);
        } catch {}
      },
    });
    wrap.append(star);
  }
  paint();
  return wrap;
};

export const openItem = (item) => {
  // A synthesized card (a party to join, a download that landed) knows where
  // it goes; nothing else about it is a library item.
  if (typeof item._open === "function") return item._open();
  // A Continue Watching card resumes where it SAYS (cw-fix, 2026-11-19): its
  // own row came with Home's answer, and when it is newer than this tab's copy
  // of the history (watched on the TV since) the player — which may not read
  // the history again for a start moments after the last read — begins there.
  if (item.id && item.progress && typeof item.progress === "object" && state.progress) {
    const cur = state.progress[item.id];
    if (!cur || (cur.updatedAt || 0) < (item.progress.updatedAt || 0)) state.progress[item.id] = { ...item.progress };
  }
  // Resume a streamed title from Continue Watching: hand the stored play-item
  // straight to the player (its transcode URLs etc. aren't reconstructable from
  // the id alone).
  if (item.id?.startsWith("torrent|")) {
    state.pendingItems[item.id] = item;
    navigate(`#/play/${item.id}`);
  }
  // Stream (Discover) titles open the streaming detail page by IMDb id
  else if (item.source === "stream" && item.imdbId) {
    navigate(`#/discover/${item.type === "show" ? "series" : "movie"}/${item.imdbId}`);
  } else if (item.type === "show") navigate(`#/show/${item.id}`);
  else if (item.type === "movie") navigate(`#/movie/${item.id}`);
  else if (item.showId) navigate(`#/play/${item.id}`); // episode
};

const NEW_WINDOW_MS = 7 * 24 * 3600 * 1000;

// `eager`: this card is in its row's first screenful — fetch the poster now
// rather than when the lazy-load margin says so (see posterImg).
export const card = (item, { wide = false, onRemove = null, showKind = false, eager = false } = {}) => {
  const isEpisode = !!item.showId && item.type !== "show";
  // Both keys, on purpose: a library-backed list card may carry progress
  // under its STREAM identity (watched via Discover before the download).
  const local =
    progressFor(item.id) ||
    (item.imdbId && state.streamProgress && state.streamProgress[item.imdbId]) ||
    null;
  // A Continue Watching card comes with the server's own row (`progress`),
  // read with the row itself — this tab's copy of the history is only as new
  // as its last read, so a film watched on the TV since showed its old spot,
  // or no bar at all ("new") on the episode the TV had moved to. The newer of
  // the two wins. An "up next" card has not been started (cw-fix, 2026-11-19).
  const own = item.progress && typeof item.progress === "object" ? item.progress : null;
  const prog = item.upNext
    ? null
    : own && (!local || (own.updatedAt || 0) >= (local.updatedAt || 0))
      ? own
      : local;
  const pct =
    prog && prog.duration > 0 && !prog.finished
      ? Math.min(100, (prog.position / prog.duration) * 100)
      : null;
  // (a household recommendation not looked at yet is new too)
  const isNew = ((item.addedAt && Date.now() - item.addedAt < NEW_WINDOW_MS) || (item.hh && item.hh.unseen)) && !prog;
  // Glass look only: how much is left, under the label of a card mid-way.
  const glass = document.documentElement.dataset.look === "glass";
  const left =
    glass && prog && pct !== null && prog.duration > 0
      ? `${Math.max(1, Math.round((prog.duration - prog.position) / 60))} min left`
      : null;

  // A New Episodes card is a show poster, so on its own it cannot say the one
  // thing the row exists to tell you: which episode is waiting.
  //
  // The episode NUMBER only, deliberately. A poster carries the show's name set
  // large across its own bottom third, which is exactly where a card label sits —
  // repeating the title there put the word "Silo" on top of the artwork's own
  // "SILO". The row heading and the poster already say which show this is.
  const newEp = item.newEpisode;
  const waiting = newEp && item.newEpisodeCount > 1 ? item.newEpisodeCount : 0;
  const behind = waiting ? ` · ${waiting} new` : "";
  // a household recommendation's "From Dana and 2 others", in its two parts
  // (recommend.js fromParts) when they are those words
  const metaParts = () => {
    const parts = item.hh && fromParts((item.hh.from || []).map((f) => f.name));
    if (!parts || parts.join(" ").trim().replace(/[\u2068\u2069]/g, "") !== item.meta) return [item.meta];
    return [el("span", { class: "who-a" }, parts[0]), parts[1] ? " " : null, parts[1] ? el("span", { class: "who-b" }, parts[1]) : null];
  };
  const labelFor = () => {
    if (isEpisode) {
      return el("div", { class: "card-label" },
        el("span", { class: "card-sub" }, item.showTitle || ""),
        `S${item.season} E${item.episode} · ${item.title}`,
        (item.meta || left) && el("span", { class: "card-meta" }, item.meta || left));
    }
    if (item.meta) {
      return el("div", { class: "card-label" }, item.title, el("span", { class: "card-meta" }, ...metaParts()));
    }
    if (newEp) {
      return el("div", { class: "card-label" }, `S${newEp.season} E${newEp.episode}${behind}`);
    }
    // (a film mid-way says what is left too, like an episode does)
    return el("div", { class: "card-label" }, item.title, wide && left && el("span", { class: "card-meta" }, left));
  };
  const label = labelFor();
  // a household recommendation's "+" (one press to My List) owns the card's
  // top-right corner, as the remove ✕ does on Continue Watching
  const hhAdd = !!item.hh && !!state.profile && !onRemove;
  // Series or film: only where the row it sits in mixes the two, and never on
  // an episode (its own label already reads "S3 E2") or a card with a button
  // in that corner (the remove ✕, the "+")
  const kindTag = showKind && !isEpisode && !onRemove && !hhAdd;
  const showLabel = wide || isEpisode || item.upNext || !!newEp || !!item.meta;

  const node = el(
    "button",
    { "data-ui": "card.open",
      class: [
        "card focusable",
        wide || isEpisode ? "wide" : "poster",
        showLabel && "has-label",
        item.hh && "hh",
      ]
        .filter(Boolean)
        .join(" "),
      // The visible label drops the show name, so the accessible one carries both
      // it and the episode — and it starts with what the label shows, so a
      // screen reader's name matches the words on the card (the tags below
      // are decoration and sit outside the name).
      "aria-label": (newEp
        ? `${item.title}, S${newEp.season} E${newEp.episode}${behind}` // reads as the label prints it
        : isEpisode
          ? `${item.showTitle ? `${item.showTitle} ` : ""}S${item.season} E${item.episode} · ${item.title}`
          : item.title) +
        // every word printed on the card, so the spoken name never disagrees
        // with what a sighted person reads off it (a11y label-content rule);
        // "stream" and "series"/"film" are also useful things to hear
        [
          item.source === "stream" && !item.badge && "stream",
          item.badge && String(item.badge.text || "").toLowerCase(),
          kindTag && (item.type === "show" ? "series" : "film"),
          isNew && "new",
          item.meta || left,
        ].filter(Boolean).map((w) => `, ${w}`).join(""),
      // the recommender's honesty: hover a recommended card and it says WHY
      ...(item.why ? { title: item.why } : {}),
      onclick: () => openItem(item),
    },
    // sized for the card (wide cards are 300px, posters 176px; the server
    // scales the artwork to about twice that for sharp screens)
    // no cover of its own, or one that won't load: the backup poster (by
    // IMDb id, other sources) before the titled tile. Episode stills have no
    // backup — a show poster in a 16:9 frame would be worse than the tile.
    // A wide card is a landscape frame: it takes the title's landscape art
    // when there is one. A poster cropped to 16:10 is a forehead and a logo.
    (wide && !isEpisode && item.backdrop) || item.cover || (!isEpisode && backupPosterUrl(item))
      ? posterImg((wide && !isEpisode && item.backdrop) || item.cover || backupPosterUrl(item), item.title, "card-poster", "card-fallback", {
          w: wide || isEpisode ? 480 : 180,
          eager,
          backup: isEpisode || wide ? null : backupPosterUrl(item),
        })
      : el("div", { class: "card-fallback" }, item.title),
    el("div", { class: "card-shade" }),
    // The tag words are drawn by CSS from data-t (components.css) rather than
    // written into the DOM: text inside the button that isn't in its name
    // trips the label-in-name accessibility rule, and the name already says
    // "stream" / "film" in words.
    // (the STREAM corner tag is gone — elia, 2026-10-06: most of the catalogue
    // streams, so it was on nearly every poster and said nothing)
    // Tonight-row state (glass look): READY · plays from disk, LIVE · a party, NEW
    item.badge && el("span", { class: `card-tag ${item.badge.tone || ""}`, "aria-hidden": "true", "data-t": item.badge.text }),
    // Series or film (kindTag, above)
    kindTag &&
      el("span", {
        class: `card-tag kind ${item.type === "show" ? "series" : "film"}`,
        "aria-hidden": "true",
        html:
          (item.type === "show" ? icons.series : icons.film) +
          `<span data-t="${item.type === "show" ? "SERIES" : "FILM"}"></span>`,
      }),
    isNew && el("span", { class: "card-new", "aria-hidden": "true", "data-t": "NEW" }),
    pct !== null && el("div", { class: "card-progress" }, el("div", { style: { width: pct + "%" } })),
    showLabel && label,
    // a household recommendation: one press puts it on My List (the card
    // stays, marked, until Home is next refreshed — then it has left the row)
    hhAdd &&
      el("span", { "data-ui": "card.hh.add",
        class: "card-hhadd",
        role: "button",
        title: "Add to My List",
        "aria-label": "Add to My List",
        html: icons.plus,
        // a tap here is not a tap on the card: the card must not take the
        // focus (its lifted, ringed look — and a row that scrolls to it).
        // (A pointer focuses what it is over anyway: focus.js.)
        onmousedown: (e) => e.preventDefault(),
        onclick: async (e) => {
          e.stopPropagation();
          e.preventDefault();
          if (document.activeElement === node && matchMedia("(hover: none)").matches) node.blur();
          if (node.classList.contains("hh-added")) return;
          if (await addFromRec(item)) markListed(true);
        },
      }),
    onRemove && !item._noRemove &&
      el("span", { "data-ui": "card.remove",
        class: "card-remove",
        role: "button",
        title: "Remove from Continue Watching",
        html: icons.close,
        onclick: (e) => {
          e.stopPropagation();
          onRemove(item, node);
        },
      })
  );
  // the title this card draws, by identity: a shelf patched in place
  // (patchShelf) and Home's view of what is on screen read it
  node._item = item;
  // a household recommendation: what its peek sheet's buttons do to this card
  function markListed(on) {
    node.classList.toggle("hh-added", !!on);
    const b = node.querySelector(".card-hhadd");
    if (b) {
      b.innerHTML = on ? icons.check : icons.plus;
      b.title = on ? "In My List" : "Add to My List";
      b.setAttribute("aria-label", b.title);
    }
  }
  if (item.hh) {
    item._onListed = (on) => { if (node.isConnected) markListed(on); };
    item._onDismissed = () => {
      const parent = node.parentNode;
      if (!parent) return;
      node._hhAnchor = node.nextSibling;
      node.remove();
      parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
      node._hhParent = parent;
    };
    item._onUndismissed = () => {
      const parent = node._hhParent;
      if (!parent || !parent.isConnected || node.isConnected) return;
      parent.insertBefore(node, node._hhAnchor && node._hhAnchor.isConnected ? node._hhAnchor : null);
      parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
    };
  }
  // Hold (or right-click) for the peek sheet — synthesized cards (a party to
  // join, a download that landed) have nothing to peek at.
  if (typeof item._open !== "function") {
    attachPeek(node, item, { open: openItem, onRemove: onRemove && !item._noRemove ? (it) => onRemove(it, node) : null });
    // intent: the pointer arriving, focus landing or a finger touching down
    // warms this title's page (prefetch.js — cached, low priority, once)
    const intent = () => warmTitle(item);
    node.addEventListener("pointerenter", intent);
    node.addEventListener("focus", intent);
    node.addEventListener("pointerdown", intent, { passive: true });
  }
  // [offline-look] the "on this device" mark — only set while this device holds something (js/offlineUi.js)
  if (state.cardMark) state.cardMark(node, item);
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
  const scroller = el("div", { class: "row-scroller", style: { paddingLeft: 0, paddingRight: 0 } },
    rowCards(items, opts)
  );
  const section = el(
    "section",
    { class: "row" },
    el("h2", { class: "row-title", style: { paddingLeft: 0, paddingRight: 0 } }, title),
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
    // `opts.sub` is the quiet reason line the glass look shows beside a title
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
  // was pressed, and it went on drawing E3 (and its old bar) while the row's
  // data said E4 (cw-fix, 2026-11-19)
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
      if (focused) next.focus({ preventScroll: true });
    } else scroller.append(next);
  }
  for (let i = nodes.length - 1; i >= upTo; i--) {
    if (lazy && i < items.length) continue;
    // (a live shelf's focused card that is gone: focus to the one before it)
    const refocus = live && active && nodes[i].contains(active);
    nodes[i].remove();
    if (refocus && scroller.lastElementChild) scroller.lastElementChild.focus({ preventScroll: true });
  }
  scroller._rowItems = items;
  if (title != null) {
    const h = section.querySelector(".row-title");
    if (h) h.replaceChildren(title, ...(sub ? [el("span", { class: "row-sub" }, sub)] : []));
  }
  return true;
};

// Continue Watching cards get a remove (✕) affordance
export const continueRow = (title, items, profileId, api, extra = {}) => {
  const opts = {
    ...extra,
    wide: true,
    onRemove: async (item, node) => {
      // Captured BEFORE the clear so Undo can put the exact row back (the
      // newer of the card's own row and this tab's copy, as the card drew it).
      const mine = progressFor(item.id);
      const own = item.progress && typeof item.progress === "object" ? item.progress : null;
      const prev = own && (!mine || (own.updatedAt || 0) >= (mine.updatedAt || 0)) ? own : mine;
      const parent = node.parentNode;
      const anchor = node.nextSibling;
      node.remove();
      // (Home keeps what the shelf shows in step with the page)
      if (parent) parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true }));
      try {
        // An "up next" card is synthesized from the PREVIOUS episode's finished
        // progress — its own id has no progress row, so clearProgress on it was
        // a silent no-op and the card came back on the next visit.
        if (item.upNext && item.showId) {
          await api.dismissUpNext(profileId, item.showId, item.id);
          toast("Hidden from Continue Watching", "✅");
        } else {
          await api.clearProgress(profileId, item.id);
          toast(
            "Removed from Continue Watching",
            "✅",
            prev && prev.duration
              ? {
                  label: "Undo",
                  onClick: async () => {
                    try {
                      // A stream card's clear deletes its WHOLE stored
                      // play-item (streamItems row: cover, videoUrl,
                      // transcodeBase…), not just progress — undo must send
                      // the full item back or the rebuilt card is a zombie
                      // with no id/poster/URL that can never be removed.
                      const isStream =
                        typeof item.id === "string" && item.id.startsWith("torrent|");
                      let meta;
                      if (isStream) {
                        const { progress, upNext, ...rest } = item;
                        meta = rest;
                      }
                      // (`at`: back in its old place in the row, not first;
                      // `undo`: the series the ✕ took off comes back with it)
                      await api.saveProgress(profileId, item.id, prev.position, prev.duration, meta,
                        { undo: true, ...(prev.updatedAt > 0 ? { at: prev.updatedAt } : {}) });
                      if (parent && parent.isConnected) { parent.insertBefore(node, anchor && anchor.isConnected ? anchor : null); parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true })); }
                    } catch {
                      toast("Couldn't undo that", "⚠️");
                    }
                  },
                }
              : null,
          );
        }
      } catch {
        // The clear FAILED — a vanished card would be a lie; put it back.
        if (parent && parent.isConnected) { parent.insertBefore(node, anchor && anchor.isConnected ? anchor : null); parent.dispatchEvent(new CustomEvent("aurora-shelf-changed", { bubbles: true })); }
        toast("Couldn't remove — try again", "⚠️");
      }
    },
  };
  const row = shelfRow(title, items, opts);
  if (row) row._live = true; // (patchShelf: its focused card is replaced too)
  return row;
};

export const metaLine = (item) => {
  const parts = [];
  if (item.year) parts.push(String(item.year));
  if (item.type === "show") parts.push(`${item.episodeCount} episodes`);
  if (item.duration) parts.push(fmtDuration(item.duration));
  return parts;
};
