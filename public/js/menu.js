// The one menu of the website: a small panel beside the button that opened it,
// a sheet from the bottom on a phone. Every "More" and the menu under your
// face are this. Lines, top to bottom:
//   { icon, label, note, to, do, on, danger, ui }   to: "#/…" or an address; do: a function
//   "-"                                              a hairline (dropped at the ends)
// A falsy line is left out.
import { el, isPhone, isTablet, hasRail } from "./ui.js";
import { navigate } from "./router.js";
import { pushScope, popScope } from "./focus.js";
import { holdBack } from "./back.js";
import { land } from "./land.js";
import { pullAway, holdStill } from "./pull.js";

let open = null; // { anchor, close }

const trim = (lines) => {
  const out = [];
  for (const l of lines) {
    if (!l) continue;
    if (l === "-" && (!out.length || out[out.length - 1] === "-")) continue;
    out.push(l);
  }
  while (out[out.length - 1] === "-") out.pop();
  return out;
};

// `keys`: opened with the keyboard or a remote, so the first line takes the focus.
export const openMenu = (anchor, lines, { label = "Menu", title = null, head = null, at = null, keys = false } = {}) => {
  if (open) {
    const same = open.anchor === anchor;
    open.close(same);
    if (same) return null;
  }
  const phone = isPhone();
  const line = (l) => {
    if (l === "-") return el("hr");
    const here = l.to && l.to.startsWith("#/") && (location.hash || "#/") === l.to;
    const attrs = {
      class: `menu-line focusable${l.danger ? " danger" : ""}`, role: l.on === undefined ? "menuitem" : "menuitemcheckbox",
      "aria-checked": l.on === undefined ? null : String(!!l.on), "aria-current": here ? "page" : null, "data-ui": l.ui || null,
    };
    const kids = [
      l.icon ? el("span", { class: "menu-icon", "aria-hidden": "true", html: l.icon }) : null,
      el("span", { class: "menu-words" }, l.label, l.sub ? el("small", {}, l.sub) : null),
      l.note ? el("span", { class: "end" }, l.note) : null,
      l.dot ? el("i", { class: "menu-dot", "aria-hidden": "true" }) : null,
    ];
    if (l.to && !l.to.startsWith("#")) return el("a", { ...attrs, href: l.to }, ...kids);
    // (what was chosen takes the focus, so the button is not given it back)
    return el("button", { ...attrs, type: "button", onclick: () => { close(!l.to); if (l.to) navigate(l.to); else l.do(); } }, ...kids);
  };
  const panel = el("div", { class: "panel menu", role: "menu", tabindex: "-1", "aria-label": label }, head || (title && phone ? el("div", { class: "menu-title" }, title) : null), ...trim(lines).map(line));
  // A press beside it closes it: a mouse as it goes down, a finger when it has pressed (closed
  // any sooner, the press would go on to whatever lies under the sheet).
  const wrap = el("div", {
    class: "menu-wrap ui-overlay",
    onpointerdown: (e) => { if (e.target === wrap && e.pointerType !== "touch") { e.preventDefault(); close(true); } },
    onclick: (e) => { if (e.target === wrap) close(true); },
  }, panel);

  pullAway(panel, () => close(true));
  holdStill(wrap);

  const items = () => [...panel.querySelectorAll(".menu-line")];
  const onKey = (e) => {
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); return close(true); }
    if (e.key === "Tab") return close(true);
    const step = { ArrowDown: 1, ArrowUp: -1, Home: "first", End: "last" }[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    e.stopPropagation();
    const all = items();
    const i = all.indexOf(document.activeElement);
    const next = step === "first" ? all[0] : step === "last" ? all[all.length - 1] : i < 0 ? all[step > 0 ? 0 : all.length - 1] : all[(i + step + all.length) % all.length];
    if (next) { next.focus({ preventScroll: true }); next.scrollIntoView({ block: "nearest" }); }
  };
  const onBack = (e) => { e.preventDefault(); e.stopImmediatePropagation(); close(true); };
  const onAway = () => close(false);
  // (a tablet turned, or given another width, keeps its menu: it goes where its button went)
  const onResize = () => { if (!isPhone() && !isTablet()) return close(false); at = null; if (anchor.isConnected) stand(); else close(false); };
  const close = (back) => {
    if (!open || open.wrap !== wrap) return;
    open = null;
    letGo();
    window.removeEventListener("keydown", onKey, true);
    document.removeEventListener("ui-back", onBack, true);
    window.removeEventListener("hashchange", onAway);
    window.removeEventListener("resize", onResize);
    popScope(wrap);
    anchor.setAttribute("aria-expanded", "false");
    wrap.classList.add("leaving");
    setTimeout(() => wrap.remove(), 180);
    if (back) land(anchor);
  };
  open = { anchor, wrap, close };
  const letGo = holdBack(() => { close(true); });
  window.addEventListener("keydown", onKey, true);
  document.addEventListener("ui-back", onBack, true);
  window.addEventListener("hashchange", onAway);
  if (!phone || matchMedia("(pointer: coarse)").matches) window.addEventListener("resize", onResize);
  (document.fullscreenElement || document.body).append(wrap);
  anchor.setAttribute("aria-haspopup", "menu");
  anchor.setAttribute("aria-expanded", "true");
  const stand = () => {
    for (const k of ["left", "top", "bottom", "maxHeight"]) panel.style[k] = "";
    if (isPhone()) return;
    // Under the button, their edges on one line; above it when there is no room.
    // (`at`: where a card was held or right-clicked)
    const a = at ? { left: at.x, right: at.x, top: at.y, bottom: at.y - 8 } : anchor.getBoundingClientRect();
    const w = panel.offsetWidth;
    const h = panel.offsetHeight;
    // (from the rail: beside it)
    const beside = hasRail() && anchor.closest(".dock");
    const right = !beside && a.left + w > innerWidth - 12;
    const up = !beside && a.bottom + 10 + h > innerHeight - 12 && a.top - 10 - h > 12;
    panel.style.left = `${Math.max(12, beside ? a.right + 6 : right ? Math.min(a.right, innerWidth - 12) - w : a.left)}px`;
    // (it grows away from its button, and stays inside, when a line comes later)
    const from = up || beside ? "bottom" : "top";
    const gap = up ? innerHeight - a.top + 10 : beside ? innerHeight - a.bottom : a.bottom + 10;
    const edge = Math.max(12, Math.min(gap, innerHeight - 12 - h));
    panel.style[from] = `${edge}px`;
    panel.style.maxHeight = `${innerHeight - 12 - edge}px`;
    panel.style.setProperty("--from", `${right ? "100%" : "0"} ${from === "bottom" ? "100%" : "0"}`);
  };
  stand();
  pushScope(wrap);
  land(keys ? items()[0] : panel);
  return { close, panel };
};
