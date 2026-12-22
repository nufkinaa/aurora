// Settings: five groups. On a computer their names stand at the left and the group beside them;
// on a phone the names are the page, each opens its own.
import { el, icons, emptyState } from "../ui.js";
import { state } from "../state.js";
import { navigate, untilLeave, cameFrom } from "../router.js";
import { playerPrefs, ls } from "../store.js";
import { preferredQuality } from "../offline.js";
import { SIZES } from "../offlinePicker.js";
import { land } from "../land.js";

const GROUPS = [
  { id: "account", label: "Account", note: () => "Name, password, Children mode", load: () => import("../settings/account.js").then((m) => m.account) },
  { id: "watching", label: "Watching", note: () => "Next episode, intros, what you've watched", load: () => import("../settings/watching.js").then((m) => m.watching) },
  { id: "subtitles", label: "Subtitles", note: () => ({ he: "Hebrew", en: "English", ru: "Russian" })[playerPrefs.get("subLang", "any")] ? `${({ he: "Hebrew", en: "English", ru: "Russian" })[playerPrefs.get("subLang", "any")]}, how they look, sound` : "Language, how they look, sound", load: () => import("../settings/subtitles.js").then((m) => m.subtitles) },
  { id: "downloads", label: "Downloads", note: () => { const s = SIZES.find((x) => x.quality === preferredQuality()); return s ? `${s.label} size, notices` : "Size, notices"; }, load: () => import("../settings/downloads.js").then((m) => m.downloads) },
  { id: "devices", label: "Devices", note: () => "Your TVs, where you are signed in, help", load: () => import("../settings/devices.js").then((m) => m.devices) },
];
// A page inside a group
const PAGES = { watched: { of: "watching", label: "What you've watched", load: () => import("../settings/watching.js").then((m) => m.watched) } };

const phone = () => matchMedia("(max-width: 760px)").matches;

export const renderPreferences = async (root, { group } = {}) => {
  if (!state.profile) return navigate("#/");
  const page = PAGES[group] || null;
  const up = page ? `#/preferences/${page.of}` : "#/preferences";
  const screen = el("div", { class: "screen page-pad set" });
  root.append(screen);

  // ---------- a phone's first page: the five names ----------
  if (!group && phone()) {
    screen.append(el("h1", { class: "page-title" }, "Settings"),
      el("nav", { class: "set-list", "aria-label": "Settings" }, GROUPS.map((g) => el("a", { class: "line focusable", href: `#/preferences/${g.id}`, "data-ui": "settings.group" },
        el("span", { class: "line-words" }, el("b", {}, g.label), el("small", {}, g.note())), el("span", { class: "val" }, el("i", { class: "line-go", "aria-hidden": "true", html: icons.chevronRight }))))));
    return;
  }

  // ---------- the names at the left, one group beside them ----------
  let now = page ? GROUPS.find((g) => g.id === page.of) : GROUPS.find((g) => g.id === group) || GROUPS.find((g) => g.id === ls.get("aurora-settings-group")) || GROUPS[0];
  const main = el("section", { class: "set-main" });
  const side = el("nav", { class: "set-side", "aria-label": "Settings" }, GROUPS.map((g) => el("a", {
    class: "focusable", href: `#/preferences/${g.id}`, "data-ui": "settings.group", "data-t": g.label,
    // (another group is not another page: the names stay, Back leaves Settings)
    onclick: (e) => { if (page || phone() || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(g); },
  }, g.label)));
  const mark = () => [...side.children].forEach((a, i) => (GROUPS[i] === now ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  screen.append(
    el("header", { class: "set-top" }, el("h1", { class: "page-title" }, "Settings")),
    el("div", { class: "set-body" }, side, main));

  // What a group listens to is let go when another one takes its place.
  let turn = 0;
  let gone = false;
  untilLeave(() => { gone = true; });
  const draw = async () => {
    const mine = ++turn;
    const what = page || now;
    mark();
    const back = page || phone() ? el("button", { type: "button", class: "set-back focusable", "data-ui": "settings.back", onclick: () => (cameFrom() === up ? history.back() : navigate(up)) }, el("i", { "aria-hidden": "true", html: icons.chevronLeft }), page ? now.label : "Settings") : null;
    const show = (kids) => main.replaceChildren(...[back, el("h2", {}, what.label), ...kids].flat().filter(Boolean));
    // (its name stands there while its lines wait for the server)
    if (!main.firstChild) show([]);
    let kids;
    try { kids = await (await what.load())({ redraw: draw }); }
    catch (e) { console.error(e); kids = [emptyState({ title: "Couldn't open this", text: "Try again in a moment.", action: { label: "Try again", onclick: draw } })]; }
    if (mine !== turn || gone) return;
    const at = document.activeElement && main.contains(document.activeElement) ? [...main.querySelectorAll(".focusable")].indexOf(document.activeElement) : -1;
    show(kids);
    if (at >= 0) land(main.querySelectorAll(".focusable")[at]);
  };
  const open = (g) => {
    if (g === now) return;
    now = g;
    ls.set("aurora-settings-group", g.id);
    history.replaceState(history.state, "", `#/preferences/${g.id}`);
    if (scrollY > 200) scrollTo({ top: 0 });
    draw();
  };
  await draw();
};
