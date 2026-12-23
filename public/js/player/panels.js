// The panels over the film, one at a time: subtitles and sound, the episodes, the gear, who is
// on the screen, watching together. On a computer beside the buttons, on a phone from the
// bottom. A tap on the picture, Back or the same button closes them; a choice moves its tick and
// the panel stays, so two things can be set in one visit.
//   player.panels.<kind> = { label, build(), closed?(), start? }
import { el, icons, isPhone } from "../ui.js";
import { pushScope, popScope } from "../focus.js";
import { holdBack } from "../back.js";
import { pullAway } from "../pull.js";

// A line that can be chosen. `on` true / false: one of several, with a tick.
export const choice = ({ key = null, words, small = null, on = null, ui = null, run, cls = "", icon = null, end = null }) =>
  el("button", {
    type: "button", "data-ui": ui, "data-key": key || words, class: `menu-line focusable ${cls}`.trim(),
    role: on === null ? null : "menuitemradio", "aria-checked": on === null ? null : String(on), onclick: run,
  },
  el("span", { class: "menu-icon", "aria-hidden": "true", html: icon || (on ? icons.check : "") }),
  el("span", { class: "menu-words", dir: "auto" }, words, small ? el("small", {}, small) : null),
  end);
export const heading = (words) => el("h3", { class: "panel-h" }, words);
// A few words side by side, one of them on: quality, speed.
export const oneOf = (label, list, chosen, run, ui) =>
  el("div", { class: "panel-row" }, el("span", { class: "panel-label" }, label),
    el("div", { class: "words", role: "radiogroup", "aria-label": label }, list.map(([value, words]) =>
      el("button", { type: "button", "data-ui": ui, "data-key": `${label}${value}`, class: `focusable${value === chosen ? " on" : ""}`, role: "radio", "aria-checked": String(value === chosen), onclick: () => run(value) }, words))));

export const addPanels = (player) => {
  const { overlay } = player;
  const kinds = player.panels = {};
  let open = null; // { kind, node, letGo }: the browser's Back (a phone's swipe) closes it too

  player.panelOpen = (kind = null) => !!open && (!kind || open.kind === kind);

  // Upright on a phone a panel comes from the bottom, and the film gives way: the picture and the
  // words under it move up into what is left above it. player.sheet: { top, up } meanwhile.
  const WORDS = 70; // two lines under the picture
  const giveWay = player.giveWay = () => {
    const { video } = player;
    const { clientWidth: w, clientHeight: h } = overlay;
    if (open && h > w && isPhone() && !video.videoWidth) return; // (its stream is made again: where it was)
    player.sheet = null;
    if (open && h > w && isPhone()) {
      const top = h - open.node.offsetHeight;
      const free = (h - Math.min(h, (w * video.videoHeight) / video.videoWidth)) / 2; // the black above it, and under it
      const safe = parseFloat(getComputedStyle(overlay.querySelector(".player-top")).paddingTop) || 0;
      player.sheet = { top, up: Math.max(0, Math.min(h - free + WORDS - top, free - safe)) };
    }
    overlay.style.setProperty("--up", `${player.sheet ? -player.sheet.up : 0}px`);
  };

  const fill = () => {
    const { kind, node } = open;
    const at = node.contains(document.activeElement) ? document.activeElement.dataset.key : null;
    const top = node.scrollTop;
    node.replaceChildren(...[].concat(kinds[kind].build()).filter(Boolean));
    node.scrollTop = top;
    const up = player.sheet && player.sheet.up;
    giveWay();
    if (player.sheet && player.sheet.up !== up) player.placeAllCues();
    if (at) {
      const same = [...node.querySelectorAll("[data-key]")].find((x) => x.dataset.key === at) || node.querySelector("[aria-checked=true]");
      if (same) same.focus({ preventScroll: true });
    }
  };
  // Something it shows has changed: painted again where it stands.
  player.paintPanel = () => { if (open) fill(); };

  const markButton = (kind, on) => {
    const b = player.panelButtons && player.panelButtons[kind];
    if (b) { b.classList.toggle("on", on); b.setAttribute("aria-expanded", String(on)); }
    return b;
  };
  const close = player.closePanel = ({ toButton = true } = {}) => {
    if (!open) return false;
    const { kind, node, letGo } = open;
    open = null;
    letGo();
    popScope(node);
    const b = markButton(kind, false);
    if (toButton && b && node.contains(document.activeElement)) b.focus({ preventScroll: true });
    node.classList.add("leaving");
    setTimeout(() => node.remove(), 200);
    overlay.classList.remove("panel-open");
    giveWay();
    if (kinds[kind].closed) kinds[kind].closed();
    if (!player.exited) { player.showControls(); player.placeAllCues(); }
    return true;
  };
  player.openPanel = (kind) => {
    if (player.exited || !kinds[kind]) return;
    if (open) close({ toButton: false });
    const node = el("div", { class: `panel player-panel at-${kind}`, role: "dialog", "aria-label": kinds[kind].label });
    open = { kind, node, letGo: holdBack(() => { close(); }) };
    if (kinds[kind].start) kinds[kind].start();
    markButton(kind, true);
    pullAway(node, () => close());
    overlay.append(node);
    overlay.classList.add("panel-open");
    player.showControls();
    fill();
    player.placeAllCues(); // (beside it)
    pushScope(node);
    // it opens at what is chosen
    const at = node.querySelector("[data-here]") || node.querySelector("[aria-checked=true]");
    if (at) {
      at.focus({ preventScroll: true });
      node.scrollTop = Math.max(0, at.offsetTop - node.clientHeight / 2 + at.offsetHeight / 2);
    }
  };
  player.togglePanel = (kind) => (player.panelOpen(kind) ? close() : player.openPanel(kind));
};
