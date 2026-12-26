// Help me choose: one title that fills the screen, one honest line that says
// why, when it would end, and two answers: Play, or "Not this". Nothing comes
// twice until everything was shown, and the one before is a press away.
import { el, icons, emptyState, fmtDuration, endsAt, scoreMark, isPhone } from "../ui.js";
import { api } from "../api.js";
import { state, watchState, audienceKey } from "../state.js";
import { navigate } from "../router.js";
import { hero, playButton, moreButton, warmPicture } from "../hero.js";
import { openCardMenu, warmMyList } from "../cardmenu.js";
import { warmTitle } from "../prefetch.js";
import { playNow, placed } from "../playnow.js";
import { pageHref } from "../finds.js";
import { hereFacts, isHere } from "../formats.js";
import { track } from "../usage.js";

const KINDS = [["", "Anything"], ["movie", "A movie"], ["show", "A show"]];
const SKIP = new Set(["continue", "upcoming", "new-episodes", "household", "movies", "shows"]);
const keyOf = (it) => it.imdbId || it.id;
let kept = null; // { owner, kind, past, seen }: back from a title, the same one is there

// Home's own suggestions, in three heaps: what fits you, what is here already,
// what is a little different.
const POPULAR = "Popular right now"; // (all that is said of a person's taste comes with the title: src/media/recs/reason.js)
const heaps = (rows) => {
  const fits = [], here = [], other = [];
  const had = new Set();
  for (const row of rows) {
    if (SKIP.has(row.id)) continue;
    const named = /^(because|theme|person|stretch|franchise)/.test(row.id);
    for (const raw of row.items || []) {
      const it = placed(raw);
      if ((it.season != null && it.type !== "show") || had.has(keyOf(it)) || !(it.cover || it.poster) || watchState(raw).finished) continue;
      had.add(keyOf(it));
      // (a reason, or nothing: "it is here" is not one)
      const why = it.why || (named ? row.title : null) || (row.id.startsWith("trending") ? POPULAR : row.id === "new-movies" ? "A new movie" : null);
      (row.id === "stretch" || row.id.startsWith("trending") ? other : it.inLibrary ? here : fits).push({ it, why });
    }
  }
  return [fits, here, other];
};
// The next one: twice from what fits, once from what is here, once from what is
// different; from the front of its heap, never in the same order.
const TURN = [0, 1, 0, 2];
const nextOf = (all, seen, kind, n) => {
  const left = all.map((h) => h.filter((e) => !seen.has(keyOf(e.it)) && (!kind || e.it.type === kind)));
  if (!left.flat().length) return null;
  for (let i = 0; i < TURN.length; i++) {
    const heap = left[TURN[(n + i) % TURN.length]].slice(0, 6);
    if (heap.length) return heap[Math.floor(Math.random() * heap.length)];
  }
  return null;
};

export const renderChoose = async (root) => {
  const owner = audienceKey();
  const back = kept && kept.owner === owner ? kept : null;
  const seen = back ? back.seen : new Set();
  let kind = back ? back.kind : "";
  let past = back ? back.past : []; // what was shown, the one on screen last
  let all = null;
  let ahead = null; // the one after, its picture already asked for
  const facts = new Map(); // key -> what the catalogue says about it

  const words = el("div", { class: "words choose-kinds", role: "tablist", "aria-label": "What kind" });
  const screen = el("div", { class: "screen choosing" }, el("h1", { class: "sr" }, "Help me choose"), words);
  root.append(screen);
  warmMyList();
  let top = null;
  const foot = el("div", { class: "choose-foot" });

  const take = () => {
    let e = nextOf(all, seen, kind, seen.size);
    if (!e && seen.size) { // everything was shown: from the start
      for (const k of all.flat()) if (!kind || k.it.type === kind) seen.delete(keyOf(k.it));
      const now = past[past.length - 1];
      if (now && all.flat().length > 1) seen.add(keyOf(now.it));
      e = nextOf(all, seen, kind, seen.size);
    }
    return e;
  };
  const lookAhead = () => { ahead = take(); if (ahead) { warmPicture(ahead.it); learn(ahead.it); } };
  const learn = async (it) => {
    if (facts.has(keyOf(it))) return;
    facts.set(keyOf(it), null);
    const got = await (it.imdbId ? api.discoverMeta(it.type === "show" ? "show" : "movie", it.imdbId) : api.item(it.inLibrary)).catch(() => null);
    facts.set(keyOf(it), got);
    if (got && screen.isConnected && past.length && past[past.length - 1].it === it) paint();
  };

  const spec = ({ it, why }) => {
    const m = facts.get(keyOf(it)) || {};
    const show = it.type === "show";
    const score = it.rating || m.rating;
    const mins = show ? 0 : it.duration || (parseInt(m.runtime, 10) || 0) * 60;
    const seasons = show ? (m.seasons || []).filter((s) => +s.number > 0).length : 0;
    const more = moreButton((e) => openCardMenu(more, it, { paged: true }, { keys: e.detail === 0 }), { "data-ui": "choose.more" });
    const go = playButton("Play", () => { track("feat", { f: "choose_play" }); playNow(it, { button: go }); }, { "data-ui": "choose.play", "aria-label": `Play ${it.title}` });
    return {
      item: { ...it, id: it.imdbId || it.id },
      p: 0,
      facts: [
        scoreMark(score),
        it.year ? el("span", {}, String(it.year)) : null,
        show ? el("span", {}, seasons ? `${seasons} season${seasons === 1 ? "" : "s"}` : "Show") : mins ? el("span", {}, fmtDuration(mins)) : null,
        ...hereFacts(it),
        mins && isHere(it) ? endsAt(mins) : null,
        ...(it.genres || m.genres || []).slice(0, 1).map((g) => el("span", { class: "kind" }, g)),
      ].filter(Boolean),
      small: why,
      story: it.synopsis || m.synopsis || null,
      actions: [go,
        el("button", { type: "button", class: "btn focusable", "data-ui": "choose.again", onclick: () => { track("feat", { f: "choose_next" }); step(); } }, "Not this"),
        el("a", { class: "btn focusable choose-details", href: pageHref(it), "data-ui": "choose.open" }, "Details"),
        more],
    };
  };
  const paint = () => {
    const e = past[past.length - 1];
    if (!top) { top = hero(spec(e), { tag: "h2", cls: "choose-hero" }); screen.querySelector(".choose-hero")?.remove(); words.after(top.node); } else top.set(spec(e));
    // (the last one before it of the kind that is asked for now)
    let was = past.length - 2;
    while (was >= 0 && kind && past[was].it.type !== kind) was--;
    const before = past[was];
    const small = isPhone();
    foot.replaceChildren(...[
      before && el("button", { type: "button", class: "btn quiet small focusable", "data-ui": "choose.back", "aria-label": `Back to ${before.it.title}`, onclick: () => { past = past.slice(0, was + 1); ahead = e; paint(); } }, el("span", { html: icons.back, "aria-hidden": "true" }), el("span", { dir: "auto" }, small ? "Previous" : `Back to ${before.it.title}`)),
      !(state.profile && state.profile.kids) && el("a", { class: "btn quiet small focusable", href: "#/group", "data-ui": "choose.together" }, el("span", { html: icons.people, "aria-hidden": "true" }), "Choose together"),
    ].filter(Boolean));
  };
  const step = () => {
    const e = ahead || take();
    if (!e) return none();
    seen.add(keyOf(e.it));
    past = [...past.slice(-20), e];
    paint();
    learn(e.it);
    warmTitle(e.it);
    lookAhead();
  };
  const none = () => {
    top = null;
    screen.querySelector(".choose-hero")?.remove();
    screen.querySelector(".empty")?.remove();
    words.after(state.profile?.kids ? emptyState({ title: "Nothing for this age yet", text: "Titles that fit appear here by themselves." })
      : emptyState({ title: `No ${kind === "show" ? "show" : "movie"} to suggest yet`, text: "Watch or rate a few titles, and suggestions follow." }));
  };
  const paintKinds = () => words.replaceChildren(...KINDS.map(([k, label]) => el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(k === kind), "data-ui": "choose.kind", onclick: () => {
    if (k === kind) return;
    kind = k;
    ahead = null;
    paintKinds();
    screen.querySelector(".empty")?.remove();
    const now = past[past.length - 1];
    if (now && (!kind || now.it.type === kind)) { if (!top) paint(); return lookAhead(); }
    if (all) step();
  } }, label)));

  paintKinds();
  if (past.length) paint();
  else words.after(el("section", { class: "hero choose-hero", "aria-hidden": "true" }, el("div", { class: "hero-art over-horizon" }), el("div", { class: "hero-say" },
    el("div", { class: "skeleton", style: "width:min(340px,70vw);height:84px" }), el("div", { class: "skeleton", style: "width:210px;height:22px;margin-top:22px" }), el("div", { class: "skeleton", style: "width:240px;height:54px;margin-top:22px" }))));
  screen.append(foot);
  try {
    const { rows } = await api.home(state.profile && state.profile.id);
    all = heaps(rows || []);
    if (all.flat().length < 3) {
      const { items } = await api.catalog({ type: "movie", category: "trending", page: 0 }).catch(() => ({ items: [] }));
      all[2].push(...items.map((it) => ({ it: placed(it), why: POPULAR })));
    }
  } catch {
    if (!past.length) return void screen.replaceChildren(emptyState({ title: "Can't reach Aurora", text: "Check your connection, or give it a moment.", action: { label: "Try again", ui: "choose.retry", onclick: () => navigate("#/choose") } }));
    all = all || [[], [], []];
  }
  if (screen.isConnected) { if (!past.length) step(); else if (all.flat().length) { learn(past[past.length - 1].it); lookAhead(); } }
  return () => { kept = { owner, kind, past, seen }; };
};
