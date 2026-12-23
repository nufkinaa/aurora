// You, on a phone and a tablet: your face, what you've watched, your year and your taste, and the
// groups of Settings, which stand here and have no page before them. A phone has it all under each
// other; a tablet has the names at the left (preferences.js) and one of them beside them.
// (A computer has the menu behind your face, and Settings.)
import { el, isPhone } from "../ui.js";
import { avatarOf, alive } from "../avatar.js";
import { icons } from "../icons.js";
import { state } from "../state.js";
import { api } from "../api.js";
import { navigate, untilLeave } from "../router.js";
import { faceLines, voiceLine } from "../face.js";
import { isNews } from "../news.js";
import { shelfRow, patchShelf } from "../components.js";
import { goLine } from "../settings/lines.js";

const MOST = 15; // posters of what you watched
const many = (n, one) => `${n.toLocaleString("en")}\u00a0${one}${n === 1 ? "" : "s"}`;
const everWatched = () => [state.progress, state.streamProgress, state.episodeProgress].some((m) => m && Object.keys(m).length);

// The last answer stands there at once; what the new one changes is changed in its place.
let had = null; // { who, said, mine }
const whoNow = () => `${state.profile.id}~${state.profile.kids ? state.profile.kids.maxAge : ""}`;
addEventListener("aurora-forgotten", () => { had = null; });

// A line of what you've watched, as the cards know a title: the same object while nothing about it
// changes (a shelf keeps the cards of those: components.js patchShelf)
const known = new Map();
const titleOf = (t) => {
  const it = t.libraryId ? { id: t.libraryId, type: t.type, title: t.title, year: t.year, cover: t.cover, imdbId: t.imdbId }
    : t.imdbId ? { source: "stream", type: t.type, imdbId: t.imdbId, title: t.title, year: t.year, poster: t.cover } : null;
  if (!it) return null;
  const key = JSON.stringify(it);
  if (known.size > 200) known.clear();
  if (!known.has(key)) known.set(key, it);
  return known.get(key);
};

// ---------- what is yours: the face, what you watched, your year, your taste ----------
export const yours = ({ redraw, news = false }) => {
  const p = state.profile;
  const roomy = !isPhone(); // (what you loved stands there too; a phone has a line for it)
  const sums = el("small");
  const head = alive(el("button", { type: "button", class: "you-head focusable", "data-ui": "settings.face", "aria-label": `${p.name}. Change your name and face`, onclick: async () => (await import("../settings/account.js")).openFace(redraw) },
    avatarOf(p, { cls: "avatar big", px: 88 }),
    el("span", { class: "you-who" }, el("b", { class: "page-title", dir: "auto" }, p.name || "You"), sums),
    el("span", { class: "you-edit", "aria-hidden": "true" }, "Edit")));
  const seen = el("div", { class: "you-seen" });
  const lines = el("div", { class: "you-lines" });
  const shelves = new Map(); // name -> its section
  const shelf = (name, list, { word, ui, to }) => {
    const items = list.map(titleOf).filter(Boolean).slice(0, MOST);
    const was = shelves.get(name);
    if (was && items.length && patchShelf(was, items)) return was;
    const s = shelfRow(name, items, { eagerCards: 5 });
    if (s) s.querySelector(".row-title").append(el("button", { type: "button", class: "row-all focusable", "data-ui": ui, "aria-label": `${name}: ${word.toLowerCase()}`, onclick: () => navigate(to) }, word));
    shelves.set(name, s);
    return s;
  };
  const coming = () => el("section", { class: "row", "aria-hidden": "true" }, el("h2", { class: "row-title" }, "What you've watched"),
    el("div", { class: "row-scroller" }, Array.from({ length: 5 }, () => el("div", { class: "card" }, el("div", { class: "card-pic skeleton" })))));

  // mine: null while it is asked for, {} when nobody answers
  let drawn = null;
  const paint = (mine) => {
    const { items = [], movies = 0, shows = 0, loved = null, loves = [], sec = 0 } = mine || {};
    sums.textContent = [movies && many(movies, "movie"), shows && many(shows, "show"), sec >= 3600 && many(Math.round(sec / 3600), "hour")].filter(Boolean).join(" \u00b7 ");
    // (nothing known of it yet: its place is kept, with the pictures still to come)
    const row = shelf("What you've watched", items, { word: "See all", ui: "settings.history", to: "#/preferences/watched" }) || (!mine && everWatched() && coming());
    const love = roomy && shelf("You loved", loves, { word: "Add more", ui: "settings.taste", to: "#/taste" });
    const want = [row, love].filter(Boolean);
    if (want.length !== seen.children.length || want.some((n, i) => seen.children[i] !== n)) seen.replaceChildren(...want);
    // (where a shelf may still come over them, the lines wait for the answer)
    const say = roomy && !mine ? null : `${loved}|${!!love}`;
    if (say === null || say === drawn) return;
    drawn = say;
    lines.replaceChildren(...[
      news && goLine({ icon: icons.new, label: "What's new", dot: true, to: "#/new", ui: "you.new" }), // (what the green dot on your face is about, where it is seen)
      everWatched() && goLine({ icon: icons.calendar, label: "Your year in Aurora", to: "#/wrapped", ui: "settings.wrapped" }),
      !love && goLine({ icon: icons.heart, label: "Your taste", value: loved ? `${loved} loved` : loved === 0 ? "Pick a few you loved" : "", to: "#/taste", ui: "settings.taste" }),
    ].filter(Boolean));
  };
  const who = whoNow();
  if (!had || had.who !== who) had = null;
  let shown = had && had.said; // (what THIS one shows: the page may be drawn anew before the answer is here)
  paint(had && had.mine);
  api.mine(p.id).then((mine) => {
    const said = JSON.stringify(mine);
    if (who !== whoNow()) return;
    had = { who, said, mine };
    if (said === shown || !seen.isConnected) return;
    shown = said;
    paint(mine);
  }).catch(() => { if (!shown && seen.isConnected) paint({}); });
  return [head, seen, lines];
};

// ---------- the rest of it: Children mode, who else is here, news, a way out ----------
// `make`: a line of the page, or a name at the left of a tablet
// `without`: a line that stands elsewhere on the page
export const rest = (make, without = null) => {
  const box = el("div", { class: "you-rest" });
  const paint = () => {
    const parts = [[]];
    for (const l of faceLines({ page: true })) if (l && without && l.ui === without) continue; else if (l === "-") parts.push([]); else if (l) parts[parts.length - 1].push(make(l));
    box.replaceChildren(...parts.filter((x) => x.length).map((x) => el("div", { class: "you-part" }, x)));
  };
  paint();
  addEventListener("aurora-news", paint);
  untilLeave(() => removeEventListener("aurora-news", paint));
  return box;
};

// ---------- a phone's page ----------
export const youPage = (root, groups) => {
  const line = (l) => goLine({ ...l, value: l.value || l.end || "", chevron: l.opens !== false && !l.danger });
  const page = el("div", { class: "screen page-pad you set" });
  const news = isNews(); // (as it was when the page was opened: a line does not move under a finger)
  const draw = () => page.replaceChildren(
    ...yours({ redraw: draw, news }),
    el("section", { class: "you-part" }, el("h3", {}, "Settings"), groups.map((g) => goLine({ icon: g.icon, label: g.label, note: g.note(), to: `#/preferences/${g.id}`, ui: "settings.group" }))),
    rest(line, news ? "you.new" : null), voiceLine());
  draw();
  root.append(page);
};
