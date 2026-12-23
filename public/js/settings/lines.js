// The lines Settings is made of: words on the left, the value at the right. Three kinds: one
// that goes somewhere, one that is on or off, and one with a few choices.
import { el, icons, keysAt, toast, isPhone, isTablet } from "../ui.js";
import { openMenu } from "../menu.js";
import { navigate } from "../router.js";
import { state } from "../state.js";
import { api } from "../api.js";

// Whatever a finger holds has the page You (screens/you.js): what stands there does not stand in a
// group too. (A phone on its side has the computer's bar, and is neither phone nor tablet.)
export const hasYou = () => isPhone() || isTablet() || matchMedia("(pointer: coarse)").matches;

const words = (label, note) => el("span", { class: "line-words" }, el("b", {}, label), note ? el("small", {}, note) : null);

// `to`: an address, or `do`: a function of the line itself. The value may change later: line.show("…")
// (not `value`: a button has one of its own, which turns a function into text)
export const goLine = ({ label, note = null, value = "", icon = null, dot = false, to = null, do: act = null, ui = null, danger = false, chevron = !danger }) => {
  const says = el("span", { dir: "auto" }, value || "");
  const val = el("span", { class: "val" }, says, chevron ? el("i", { class: "line-go", "aria-hidden": "true", html: icons.chevronRight }) : null);
  const attrs = { class: `line focusable${danger ? " danger" : ""}`, "data-ui": ui };
  const kids = [icon && el("span", { class: "line-icon", "aria-hidden": "true", html: icon }), words(label, note), dot && el("i", { class: "menu-dot", role: "img", "aria-label": "New" }), val];
  const line = to && !to.startsWith("#") ? el("a", { ...attrs, href: to }, ...kids)
    : el("button", { ...attrs, type: "button", onclick: () => (to ? navigate(to) : act(line)) }, ...kids);
  line.show = (v) => { says.textContent = v || ""; };
  return line;
};

// `set(on)` may be async and may throw: then the switch goes back and says why.
export const switchLine = ({ label, note = null, on, set, ui = null }) => {
  const knob = el("span", { class: "switch", "aria-hidden": "true" });
  const line = el("button", {
    type: "button", class: "line focusable", role: "switch", "data-ui": ui,
    onclick: async () => {
      const next = line.getAttribute("aria-checked") !== "true";
      line.set(next);
      try { if ((await set(next)) === false) line.set(!next); }
      catch (e) { line.set(!next); toast((e && e.message) || "Couldn't save that. Try again."); }
    },
  }, words(label, note), knob);
  line.set = (v) => { line.setAttribute("aria-checked", String(!!v)); knob.classList.toggle("on", !!v); };
  line.set(on);
  return line;
};

// options: [[value, label, sub]]; `value()` reads the choice now, `set(value)` keeps it.
export const choiceLine = ({ label, note = null, options, value, set, ui = null, other = "" }) => {
  const now = () => { const o = options.find(([v]) => v === value()); return o ? o[1] : other; };
  const line = goLine({
    label, note, value: now(), ui,
    do: (at) => openMenu(at.querySelector(".val"), options.map(([v, l, sub]) => ({
      label: l, sub, on: v === value(), icon: v === value() ? icons.check : "<svg></svg>", // (the words stand on one line)
      do: async () => {
        const was = value();
        if (v === was) return;
        try { await set(v); } catch (e) { toast((e && e.message) || "Couldn't save that. Try again."); }
        line.show(now());
      },
    })), { label, title: label, keys: document.activeElement === at && keysAt(at) }),
  });
  line.refresh = () => line.show(now());
  return line;
};

// A choice that follows the person to every device: on the profile at once, back if the server
// would not take it.
export const prefNow = (key, missing) => { const v = ((state.profile && state.profile.prefs) || {})[key]; return v === undefined ? missing : v; };
export const savePref = async (fields) => {
  const p = state.profile;
  const was = p.prefs;
  p.prefs = { ...(p.prefs || {}), ...fields };
  try { await api.updateProfile(p.id, { prefs: fields }); }
  catch (e) { p.prefs = was; throw e; }
};

// Lines that wait for the server join the end of their part (a part that waits stands last: nothing moves).
export const later = (section, coming) => {
  // (nothing came, and nothing but its name stands there: a name alone says nothing)
  const bare = () => { if (!section.querySelector(".line, p")) section.remove(); };
  Promise.resolve(coming).then((kids) => { section.append(...[kids].flat().filter(Boolean)); bare(); }, bare);
  return section;
};
export const part = (title, ...kids) => el("section", { class: "set-part" }, title ? el("h3", {}, title) : null, ...kids);

// "today", "yesterday", "on Tuesday", "3 weeks ago", "in March 2024"
const DAY = 86400000;
export const sinceWords = (at, now = Date.now()) => {
  if (!at) return "";
  const mid = (t) => new Date(t).setHours(0, 0, 0, 0);
  const days = Math.round((mid(now) - mid(at)) / DAY);
  if (now - at < 5 * 60000) return "just now";
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 7) return `on ${new Date(at).toLocaleDateString("en", { weekday: "long" })}`;
  if (days < 14) return "last week";
  if (days < 60) return `${Math.round(days / 7)} weeks ago`;
  return `in ${new Date(at).toLocaleDateString("en", { month: "long", year: "numeric" })}`;
};
