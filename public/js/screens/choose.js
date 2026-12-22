// Help me choose: three films or shows, each with one line that says why it is
// here, and Play on each. "Three others" deals again; nothing comes twice until
// everything was shown.
import { el, icons, emptyState, posterImg, backupPosterUrl, fmtDuration, viewWidth } from "../ui.js";
import { api } from "../api.js";
import { state, watchState, audienceKey } from "../state.js";
import { navigate } from "../router.js";
import { attachMenu, warmMyList } from "../cardmenu.js";
import { playNow, placed } from "../playnow.js";
import { pageHref } from "../finds.js";
import { landscapeOf } from "../components.js";

let kept = null; // { owner, hand, seen }: back from a title, the same three are there
const keyOf = (it) => it.imdbId || it.id;
const SKIP = new Set(["continue", "upcoming", "new-episodes", "household", "movies", "shows"]);

// Home's own suggestions, in three heaps: what fits you, what is here already,
// what is a little different.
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
      const why = it.why || (named ? row.title : null) || (/^(trending|new)/.test(row.id) ? (row.id.startsWith("new") ? "New, and well liked" : "Many people are watching it now") : null);
      const entry = { it, why: why || (it.inLibrary ? "Here, and you have not seen it" : (it.genres || []).slice(0, 2).join(" and ") || "Something new") };
      if (row.id === "stretch" || row.id.startsWith("trending")) other.push(entry);
      else if (it.inLibrary) here.push(entry);
      else fits.push(entry);
    }
  }
  return [fits, here, other];
};
const shuffled = (list) => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
// one from each heap; a heap that is empty is filled from the others
const deal = (all, seen) => {
  const left = all.map((h) => h.filter((e) => !seen.has(keyOf(e.it))));
  // (the best of what fits come first in the first hands, then further down)
  const hand = left.map((h) => shuffled(h.slice(0, 8))[0]).filter(Boolean);
  for (const e of shuffled(left.flat())) { if (hand.length >= 3) break; if (!hand.includes(e)) hand.push(e); }
  if (hand.length < 3 && seen.size) { seen.clear(); return deal(all, seen); }
  for (const e of hand) seen.add(keyOf(e.it));
  return shuffled(hand);
};

export const renderChoose = async (root) => {
  const owner = audienceKey();
  const back = kept && kept.owner === owner ? kept : null;
  const seen = back ? back.seen : new Set();
  let hand = back ? back.hand : null;
  let all = null;

  const box = el("div", { class: "choices" });
  const again = el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": "choose.again", onclick: () => { hand = deal(all, seen); paint(true); } }, "Three others");
  const foot = el("div", { class: "choose-foot" }, again,
    state.profile && state.profile.kids ? null : el("a", { class: "btn focusable", href: "#/group", "data-ui": "choose.together" }, el("span", { html: icons.people, "aria-hidden": "true" }), "Choose with others"));
  const screen = el("div", { class: "screen browse choose" },
    el("header", { class: "browse-head" }, el("h1", { class: "page-title" }, "Help me choose")), box, foot);
  root.append(screen);
  warmMyList();

  const ghost = () => el("div", { class: "choice", "aria-hidden": "true" }, el("div", { class: "choice-art skeleton" }), el("div", { class: "choice-say" }));
  const one = ({ it, why }, i, fresh) => {
    const page = pageHref(it);
    const phone = viewWidth() <= 760;
    const src = (phone ? null : landscapeOf(it)) || it.cover || it.poster;
    const play = el("button", { type: "button", class: "btn small focusable", "data-ui": "choose.play", "aria-label": `Play ${it.title}`, onclick: () => playNow(it, { button: play }), html: `${icons.play}<span>Play</span>` });
    const facts = [it.type === "show" ? "Show" : "Film", it.year, it.duration ? fmtDuration(it.duration) : null].filter(Boolean).join(" \u00b7 ");
    const node = el("article", { class: `choice${fresh ? " fresh" : ""}`, style: `--i:${i}` },
      el("a", { class: "choice-art focusable", href: page, "data-ui": "choose.open", "aria-label": it.title },
        posterImg(src, it.title, "card-poster", "card-fallback", { w: phone ? 110 : 440, eager: true, backup: phone ? backupPosterUrl(it) : it.cover || it.poster })),
      el("div", { class: "choice-say" },
        el("h2", { class: "choice-name", dir: "auto" }, it.title),
        el("div", { class: "card-meta" }, facts),
        el("p", { class: "choice-why", dir: "auto" }, why),
        play));
    attachMenu(node.firstChild, it);
    return node;
  };
  const paint = (fresh = false) => box.replaceChildren(...hand.map((e, i) => one(e, i, fresh)));

  if (hand) paint(); else { box.append(ghost(), ghost(), ghost()); foot.classList.add("wait"); }
  try {
    const { rows } = await api.home(state.profile && state.profile.id);
    all = heaps(rows || []);
    if (all.flat().length < 3) {
      const { items } = await api.catalog({ type: "movie", category: "trending", page: 0 });
      all[2].push(...items.map((it) => ({ it: placed(it), why: "Many people are watching it now" })));
    }
  } catch {
    if (!hand) {
      foot.remove();
      box.replaceWith(emptyState({ title: "Aurora is out of reach", text: "The server may be starting again. Give it a moment.", action: { label: "Try again", ui: "choose.retry", onclick: () => navigate("#/choose") } }));
      return;
    }
    again.hidden = true;
  }
  foot.classList.remove("wait");
  if (!hand) { hand = deal(all, seen); paint(true); }
  return () => { kept = { owner, hand, seen }; };
};
