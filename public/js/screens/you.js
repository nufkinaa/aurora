// You, on a phone and a tablet: your face, what you've watched, your year and your taste, and the
// groups of Settings, which stand here and have no page before them. A phone has it all under each
// other; a tablet has the names at the left (preferences.js) and one of them beside them.
// (A computer has the menu behind your face, and Settings.)
import { el, isTablet } from "../ui.js";
import { avatarOf, alive } from "../avatar.js";
import { icons } from "../icons.js";
import { state } from "../state.js";
import { api } from "../api.js";
import { navigate, untilLeave } from "../router.js";
import { faceLines, voiceLine } from "../face.js";
import { shelfRow } from "../components.js";
import { wrappedSeason } from "../wrappedPromo.js";
import { goLine } from "../settings/lines.js";

const MOST = 15; // posters of what you watched
const many = (n, one) => `${n.toLocaleString("en")}\u00a0${one}${n === 1 ? "" : "s"}`;
const everWatched = () => [state.progress, state.streamProgress, state.episodeProgress].some((m) => m && Object.keys(m).length);

// The last answer stands there at once; the new one takes its place when it says something else.
let had = null; // { who, said, mine }
const whoNow = () => `${state.profile.id}~${state.profile.kids ? state.profile.kids.maxAge : ""}`;

// A line of what you've watched, as the cards know a title
const titleOf = (t) => (t.libraryId ? { id: t.libraryId, type: t.type, title: t.title, year: t.year, cover: t.cover, imdbId: t.imdbId }
  : t.imdbId ? { source: "stream", type: t.type, imdbId: t.imdbId, title: t.title, year: t.year, poster: t.cover } : null);

// ---------- what is yours: the face, what you watched, your year, your taste ----------
export const yours = ({ redraw }) => {
  const p = state.profile;
  const sums = el("small");
  const head = alive(el("button", { type: "button", class: "you-head focusable", "data-ui": "settings.face", "aria-label": `${p.name}. Change your name and face`, onclick: async () => (await import("../settings/account.js")).openFace(redraw) },
    avatarOf(p, { cls: "avatar big", px: 88 }),
    el("span", { class: "you-who" }, el("b", { class: "page-title", dir: "auto" }, p.name || "You"), sums),
    el("i", { class: "line-go", "aria-hidden": "true", html: icons.chevronRight })));
  const seen = el("div", { class: "you-seen" });
  const roomy = isTablet(); // (what was loved stands there too; a phone has a line for it)
  const lines = el("div", { class: "you-lines" });

  const paint = (mine) => {
    const { items = [], movies = 0, shows = 0, loved = 0, loves = [], sec = 0 } = mine || {};
    sums.textContent = [movies && many(movies, "movie"), shows && many(shows, "show"), sec >= 3600 && many(Math.round(sec / 3600), "hour")].filter(Boolean).join(" \u00b7 ");
    const shelf = (name, list, ui, to) => {
      const s = shelfRow(name, list.map(titleOf).filter(Boolean).slice(0, MOST), { eagerCards: 5 });
      if (s) s.querySelector(".row-title").append(el("button", { type: "button", class: "row-all focusable", "data-ui": ui, "aria-label": `${name}: see all`, onclick: () => navigate(to) }, "See all"));
      return s;
    };
    const row = shelf("What you've watched", items, "settings.history", "#/preferences/watched");
    const love = roomy && shelf("You loved", loves, "settings.taste", "#/taste");
    // (nothing known of it yet: its place is kept, with the pictures still to come)
    seen.replaceChildren(...[row || (!mine && everWatched() && el("section", { class: "row", "aria-hidden": "true" }, el("h2", { class: "row-title" }, "What you've watched"),
      el("div", { class: "row-scroller" }, Array.from({ length: 5 }, () => el("div", { class: "card" }, el("div", { class: "card-pic skeleton" })))))), love].filter(Boolean));
    lines.replaceChildren(...[
      everWatched() && goLine({ icon: icons.calendar, label: "Your year in Aurora", value: wrappedSeason() ? "Until 1 January" : "", to: "#/wrapped", ui: "settings.wrapped" }),
      !love && goLine({ icon: icons.heart, label: "Your taste", value: loved ? `${loved} loved` : "Pick a few you loved", to: "#/taste", ui: "settings.taste" }),
    ].filter(Boolean));
  };
  const who = whoNow();
  if (!had || had.who !== who) had = null;
  paint(had && had.mine);
  const ask = () => api.mine(p.id).then((mine) => {
    const said = JSON.stringify(mine);
    if (who !== whoNow() || (had && had.said === said)) return;
    had = { who, said, mine };
    if (seen.isConnected) paint(mine);
  }).catch(() => { if (!had && seen.isConnected) seen.replaceChildren(); });
  ask();
  return [head, seen, lines];
};

// ---------- the rest of it: Children mode, who else is here, news, a way out ----------
// `make`: a line of the page, or a name at the left of a tablet
export const rest = (make) => {
  const box = el("div", { class: "you-rest" });
  const paint = () => {
    const parts = [[]];
    for (const l of faceLines({ page: true })) if (l === "-") parts.push([]); else if (l) parts[parts.length - 1].push(make(l));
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
  const draw = () => page.replaceChildren(
    ...yours({ redraw: draw }),
    el("section", { class: "you-part" }, el("h3", {}, "Settings"), groups.map((g) => goLine({ icon: g.icon, label: g.label, note: g.note(), to: `#/preferences/${g.id}`, ui: "settings.group" }))),
    rest(line), voiceLine());
  draw();
  root.append(page);
};
