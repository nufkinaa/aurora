// Settings: five groups. A computer has their names at the left and the group beside them. On a phone
// and a tablet the names stand on You (you.js): a phone opens a group as a page of its own, a tablet
// shows it beside them.
import { el, icons, emptyState, isPhone, isTablet } from "../ui.js";
import { state } from "../state.js";
import { navigate, untilLeave, cameFrom } from "../router.js";
import { playerPrefs, ls } from "../store.js";
import { preferredQuality } from "../offline.js";
import { SIZES } from "../offlinePicker.js";
import { land } from "../land.js";
import { voiceLine } from "../face.js";
import { hasYou, prefNow } from "../settings/lines.js";
import { yours, rest, youPage } from "./you.js";

const GROUPS = [
  { id: "account", label: "Account", icon: icons.lock, note: () => (state.user ? "Email, password" : "Password"), load: () => import("../settings/account.js").then((m) => m.account) },
  { id: "watching", label: "Watching", icon: icons.film, note: () => `${playerPrefs.get("autoplayNext", true) ? "Plays the next episode" : "Waits after an episode"}, ${prefNow("skipIntros", false) === true ? "skips intros" : "keeps intros"}`, load: () => import("../settings/watching.js").then((m) => m.watching) },
  { id: "subtitles", label: "Subtitles", icon: icons.cc, note: () => `${{ he: "Hebrew", en: "English", ru: "Russian" }[playerPrefs.get("subLang", "any")] || "Language"}, how they look, sound`, load: () => import("../settings/subtitles.js").then((m) => m.subtitles) },
  { id: "downloads", label: "Downloads", icon: icons.download, note: () => { const s = SIZES.find((x) => x.quality === preferredQuality()); return s ? `${s.label} size, notices` : "Size, notices"; }, load: () => import("../settings/downloads.js").then((m) => m.downloads) },
  { id: "devices", label: "Devices", icon: icons.tv, note: () => (state.profile.kids ? "This device" : "Your TVs, where you are signed in"), load: () => import("../settings/devices.js").then((m) => m.devices) },
];
// (Children mode has no downloads, and nothing in Account but what stands on You)
const groupsNow = () => GROUPS.filter((g) => !state.profile.kids || (g.id !== "downloads" && !(g.id === "account" && hasYou())));
// A page inside a group, or (where there is one) inside You
const PAGES = { watched: { of: "watching", label: "What you've watched", load: () => import("../settings/watching.js").then((m) => m.watched) } };

const kindNow = () => (isPhone() ? "phone" : isTablet() ? "tablet" : "wide");
// A tablet's window made narrow, a phone turned back upright: the page that kind of screen has.
// (A phone laid on its side keeps the page it shows.)
const keepKind = () => {
  const drawn = kindNow();
  const look = () => { const now = kindNow(); if (now !== drawn && now !== "wide") dispatchEvent(new HashChangeEvent("hashchange")); };
  addEventListener("resize", look);
  untilLeave(() => removeEventListener("resize", look));
};

export const renderYou = (root) => {
  if (!state.profile) return navigate("#/");
  if (!hasYou()) return location.replace("#/preferences/account"); // (the menu behind the face has the rest)
  keepKind();
  return isPhone() ? youPage(root, groupsNow()) : settings(root, null);
};
export const renderPreferences = (root, { group } = {}) => {
  if (!state.profile) return navigate("#/");
  if (!group && hasYou()) return location.replace("#/you"); // (its address from before)
  keepKind();
  return settings(root, group);
};

const settings = async (root, group) => {
  const phone = isPhone();
  const tablet = !phone && hasYou(); // (a phone on its side has a tablet's page)
  const groups = groupsNow();
  const page = PAGES[group] || null;
  const inYou = !!page && hasYou();
  const home = { id: null, label: "You", to: "#/you", icon: icons.person }; // (a tablet's first name)
  const of = (id) => groups.find((g) => g.id === id);
  let now = tablet && (!group || page) ? home : page ? of(page.of) : of(group) || of(ls.get("aurora-settings-group")) || groups[0];
  const up = inYou || phone ? { label: "You", to: "#/you" } : { label: now.label, to: `#/preferences/${now.id}` };

  const main = el("section", { class: "set-main" });
  const names = tablet ? [home, ...groups] : groups;
  const name = (g) => el("a", {
    class: "focusable", href: g.to || `#/preferences/${g.id}`, "data-ui": g === home ? "nav.you" : "settings.group", "data-t": g.label,
    // (another group is not another page: the names stay, Back leaves Settings)
    onclick: (e) => { if (page || phone || e.ctrlKey || e.metaKey || e.shiftKey) return; e.preventDefault(); open(g); },
  }, tablet && el("span", { class: "line-icon", "aria-hidden": "true", html: g.icon }), g.label);
  const links = names.map(name);
  // (the rest of You: words like the others, that open or do something)
  const also = (l) => el("button", { type: "button", class: "focusable", "data-ui": l.ui, onclick: () => (l.to ? navigate(l.to) : l.do()) }, el("span", { class: "line-icon", "aria-hidden": "true", html: l.icon }), el("span", { dir: "auto" }, l.label), l.dot && el("i", { class: "menu-dot", role: "img", "aria-label": "New" }));
  const side = el("nav", { class: `set-side${tablet ? " iconed" : ""}`, "aria-label": tablet ? "You and Settings" : "Settings" },
    ...(tablet ? [el("div", { class: "you-part" }, links[0]), el("div", { class: "you-part" }, el("h3", {}, "Settings"), ...links.slice(1)), rest(also)] : links));
  const mark = () => links.forEach((a, i) => (names[i] === now ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  root.append(el("div", { class: `screen page-pad set${tablet ? " beside" : ""}` },
    tablet ? null : el("header", { class: "set-top" }, el("h1", { class: "page-title" }, "Settings")),
    el("div", { class: "set-body" }, side, main)));

  // What a group listens to is let go when another one takes its place.
  let turn = 0;
  let gone = false;
  untilLeave(() => { gone = true; });
  const draw = async () => {
    const mine = ++turn;
    const what = page || now;
    mark();
    main.classList.toggle("mine", what === home);
    if (what === home) return main.replaceChildren(...yours({ redraw: draw }), voiceLine());
    // Back: to where one came from, by its name if that is the page this one belongs to
    const from = cameFrom();
    const back = page || phone ? el("button", { type: "button", class: "set-back focusable", "data-ui": "settings.back", onclick: () => (from ? history.back() : navigate(up.to)) }, el("i", { "aria-hidden": "true", html: icons.chevronLeft }), !from || from === up.to ? up.label : "Back") : null;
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
    if (g !== home) ls.set("aurora-settings-group", g.id);
    history.replaceState(history.state, "", g.to || `#/preferences/${g.id}`);
    if (scrollY > 200) scrollTo({ top: 0 });
    draw();
  };
  await draw();
};
