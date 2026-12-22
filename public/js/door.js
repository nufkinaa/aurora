// The door: everything before you are in stands on one night with the planet's edge. A page is a
// question on it (the faces, a password, a code); the last one put up is the one that shows, and
// Back takes it down. The app behind is held still until openDoor(). Look: css/n/door.css.
import { el, icons, reducedMotion } from "./ui.js";
import { horizon, rise } from "./horizon.js";
import { api } from "./api.js";
import { state, setPersonPref } from "./state.js";
import { pushScope, popScope, currentScope } from "./focus.js";
import { PASSWORD_HELP, passwordStrength, tooManyWords } from "./passrules.js";
import { holdBack } from "./back.js";

let night = null; // { node, stage, foot, x, release }
const pages = [];

// Everything else on the page: no keys, no clicks, no screen reader. (And no focus from a mouse
// that only rests somewhere: focus.js does that for a TV's pointer.)
const hold = (node) => {
  const held = [...document.body.children].filter((n) => n !== node && n.id !== "toasts" && !n.inert && n.tagName !== "SCRIPT");
  for (const n of held) n.inert = true;
  node.addEventListener("mouseover", (e) => e.stopPropagation());
  return () => { for (const n of held) n.inert = false; };
};

const back = () => { const p = pages[pages.length - 1]; if (p && p.back) p.back(); };
// (before anything behind the door hears it; a dialog over the door has its own)
const onBack = (e) => {
  if (!night || !pages.length || currentScope() !== pages[pages.length - 1].node) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  back();
};
// The browser's own Back (a phone's swipe) does what the page's Back does.
let letGo = null;
let through = false; // somebody is in: nothing is held any more
const holdIt = () => {
  const top = () => { const p = pages[pages.length - 1]; return p && !p.own && p.back; };
  if (letGo && (!top() || through)) { letGo(); letGo = null; }
  if (!letGo && top() && !through) letGo = holdBack(() => {
    const mine = letGo;
    back();
    if (letGo !== mine) return false; // (another door was put up meanwhile, with its own)
    if (!top()) letGo = null;
    return !!top();
  });
};
const stepLanded = async () => { for (let i = 0; i < 20 && history.state?.over; i++) await new Promise((r) => setTimeout(r, 20)); };
// Escape from inside a field too (focus.js only leaves the field)
const onKey = (e) => {
  if (e.key !== "Escape" || !night || !pages.length || currentScope() !== pages[pages.length - 1].node) return;
  e.preventDefault();
  e.stopPropagation();
  back();
};

const raise = () => {
  if (night) return night;
  const stage = el("div", { class: "door-stage" });
  const foot = el("div", { class: "door-foot" });
  const x = el("button", { type: "button", class: "icon-btn focusable", "aria-label": "Back", "data-ui": "door.back", html: icons.back, onclick: back });
  const node = el("div", { class: "door login-wrap ui-overlay" },
    el("div", { class: "door-top" }, x, el("span", { class: "brand", "aria-hidden": "true" }, el("img", { src: "/icon-180.png", alt: "", width: "28", height: "28" }), "Aurora")),
    stage,
    el("div", { class: "door-ground" }, horizon(0), foot));
  document.documentElement.classList.add("door");
  document.body.append(node);
  window.addEventListener("ui-back", onBack, true);
  window.addEventListener("keydown", onKey, true);
  night = { node, stage, foot, x, release: hold(node) };
  return night;
};
const lower = () => {
  const was = night;
  night = null;
  for (const p of pages.splice(0)) { popScope(p.node); p.gone(); }
  holdIt();
  through = false;
  window.removeEventListener("ui-back", onBack, true);
  window.removeEventListener("keydown", onKey, true);
  was.release();
  was.node.classList.remove("ui-overlay", "login-wrap");
  was.node.inert = true;
  return was.node;
};
// Where the keyboard lands. A finger that has to press a button sees it without a ring on it.
const land = (node, to) => (to.matches("input") || matchMedia("(hover: hover)").matches ? to : node).focus({ preventScroll: true });
const showApp = () => document.documentElement.classList.remove("door");

// One page. `back`: what Back does (none: nothing, there is only one way on). `foot`: the quiet
// lines on the planet. `own`: a page with an address of its own (leaving it is the browser's Back
// already). -> { node, set({ body, foot, back, label, focus }), close(), open }
export const doorPage = ({ cls = "", label = "", body = [], foot = [], back: goBack = null, own = false, focus = null, onGone = null } = {}) => {
  const n = raise();
  const from = document.activeElement; // (Back to the page under this one gives it the focus again)
  const node = el("main", { class: `door-page ${cls}`.trim(), role: "dialog", "aria-modal": "true", "aria-label": label, tabindex: "-1" });
  let lines = [];
  const paintTop = () => {
    const p = pages[pages.length - 1];
    if (!night || !p) return;
    for (const q of pages) q.node.hidden = q !== p;
    night.x.hidden = !p.back;
    night.foot.replaceChildren(...p.foot());
    holdIt();
  };
  const page = {
    node, own, back: goBack, foot: () => lines, gone: () => { if (onGone) onGone(); },
    get open() { return pages.includes(page); },
    // whatever was put up over this one goes
    only: () => { while (page.open && pages[pages.length - 1] !== page) pages[pages.length - 1].close(); },
    set: (spec) => {
      if ("back" in spec) page.back = spec.back;
      if (spec.label) node.setAttribute("aria-label", spec.label);
      if (spec.cls) node.className = `door-page ${spec.cls}`;
      if (spec.foot) lines = spec.foot.filter(Boolean);
      if (spec.body) {
        node.replaceChildren(...spec.body.flat().filter(Boolean));
        n.node.scrollTop = 0;
        node.classList.remove("fresh"); void node.offsetWidth; node.classList.add("fresh");
      }
      if (pages[pages.length - 1] === page) paintTop();
      if (spec.focus && currentScope() === node) land(node, spec.focus);
    },
    close: () => {
      const i = pages.indexOf(page);
      if (i < 0) return;
      pages.splice(i, 1);
      popScope(node);
      node.remove();
      page.gone();
      if (pages.length) {
        paintTop();
        const top = pages[pages.length - 1].node;
        if (top.contains(from) && !top.contains(document.activeElement)) land(top, from);
        return;
      }
      const gone = lower();
      showApp();
      gone.classList.add("closing");
      setTimeout(() => gone.remove(), 220);
    },
  };
  pages.push(page);
  n.stage.append(node);
  page.set({ body, foot, focus });
  pushScope(node);
  if (focus) land(node, focus);
  return page;
};

// You are in: the light runs once round the planet's edge, and the app is there behind it.
export const openDoor = () => {
  if (!night) return showApp();
  const node = lower();
  if (reducedMotion()) { showApp(); node.remove(); return; }
  node.classList.add("opening");
  node.querySelector(".door-ground").append(horizon(1));
  node.append(rise());
  const t0 = performance.now();
  let done = false;
  // (the app is shown once its first screen is drawn, or after a moment)
  const show = () => {
    if (done) return;
    done = true;
    window.removeEventListener("aurora-route", show);
    setTimeout(() => {
      if (!night) showApp(); // (the page you came for may stand on the door itself: a TV's code)
      node.classList.add("open");
      setTimeout(() => node.remove(), 900);
    }, Math.max(0, 680 - (performance.now() - t0)));
  };
  window.addEventListener("aurora-route", show);
  setTimeout(show, 1500);
};

// Somebody new sees one page before their first Home: "Pick a few you loved" (screens/taste.js).
// -> its address, or null. Asked of the server once per person, and never makes anybody wait long.
export const firstStop = async ({ anywhere = false } = {}) => {
  // (the door's own step in the history goes before any address is written)
  if (night) { through = true; holdIt(); await stepLanded(); }
  const p = state.profile;
  if (!p || p.kids || (p.prefs && p.prefs.tasteAsked) || (!anywhere && location.hash.length > 2)) return null;
  const r = await Promise.race([api.tasteNew(p.id), new Promise((ok) => setTimeout(ok, 1200))]).catch(() => null);
  if (r && !r.fresh) setPersonPref("tasteAsked", true);
  return (state.firstVisit = !!(r && r.fresh)) ? "#/taste" : null;
};

// A person's picture, whoever draws them
export const faceOf = (p) => el("span", { class: "avatar", "aria-hidden": "true", style: p.avatarImage ? null : { background: p.color || "" } },
  p.avatarImage ? el("img", { src: p.avatarImage, alt: "" }) : p.avatar || (p.name || "").slice(0, 1));

// ---------- a question ----------
let seq = 0;
export const cap = (s) => String(s || "").replace(/^./, (c) => c.toUpperCase());

// One field, its white arrow, and the line under it that helps or says what is wrong (kept free
// from the start, so nothing moves). `isNew`: a password being chosen.
//   -> { node, input, value(), say(text), note(text), busy(on), focus() }
export const ask = ({ key = "", label = "", labelledby = null, type = "text", autocomplete = "off", value = "", help = "", placeholder = "", go = "Continue", arrow = true, isNew = false, personal = null, onGo, ui = null, ...attrs }) => {
  const id = `ask-${++seq}`;
  const secret = type === "password";
  const input = el("input", {
    class: "in focusable", id, name: key || null, type, autocomplete, placeholder, dir: "auto",
    autocapitalize: "none", autocorrect: "off", spellcheck: "false", "aria-describedby": `${id}-m`,
    "aria-label": label && !labelledby ? label : null, "aria-labelledby": labelledby, enterkeyhint: "go", ...attrs,
  });
  input.value = value; // (as a property: the caret stands after it)
  const first = isNew ? PASSWORD_HELP : help;
  const msg = el("p", { class: "ask-note", id: `${id}-m`, "aria-live": "polite" }, first);
  const send = arrow ? el("button", { type: "submit", class: "ask-go focusable", "aria-label": go, "data-ui": ui, html: icons.back }) : null;
  const eye = secret ? el("button", { type: "button", class: "ask-eye focusable", "aria-label": "Show password", hidden: true }, "Show") : null;
  const node = el("div", { class: `ask${secret ? " secret" : ""}${arrow ? " arrow" : ""}` }, el("div", { class: "ask-box" }, input, eye, send), msg);
  const f = {
    key, node, input, value: () => input.value,
    say: (text) => {
      const t = cap(text);
      msg.textContent = t && !/[.!?]$/.test(t) ? `${t}.` : t;
      input.setAttribute("aria-invalid", "true");
      node.classList.remove("no"); void node.offsetWidth; node.classList.add("no");
      input.focus();
    },
    // wrong: say so, on an empty field
    again: (text) => { input.value = ""; if (eye) eye.hidden = true; f.say(text); },
    note: (text) => { input.removeAttribute("aria-invalid"); msg.textContent = text; },
    busy: (on) => { if (send) { send.classList.toggle("busy", on); send.disabled = on; } node.setAttribute("aria-busy", String(!!on)); },
    focus: () => input.focus(),
  };
  if (eye) eye.addEventListener("click", () => {
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    eye.textContent = show ? "Hide" : "Show";
    eye.setAttribute("aria-label", show ? "Hide password" : "Show password");
    input.focus();
  });
  input.addEventListener("input", () => {
    if (eye) eye.hidden = !input.value;
    f.note(isNew && input.value ? passwordStrength(input.value, personal ? personal() : []).label : first);
  });
  if (secret) {
    const caps = (e) => { if (e.getModifierState && !input.hasAttribute("aria-invalid")) { if (e.getModifierState("CapsLock")) msg.textContent = "Caps Lock is on."; else if (msg.textContent === "Caps Lock is on.") msg.textContent = first; } };
    input.addEventListener("keydown", caps);
    input.addEventListener("keyup", caps);
  }
  if (onGo) f.onGo = onGo;
  return f;
};

// A question on the page: its title, a line if one is needed, the field, and what is under it.
export const question = ({ title, sub = null, face = null, field = null, under = [], onGo = null, hiddenName = null }) => {
  const id = `q-${++seq}`;
  const f = el("form", { class: "door-ask", novalidate: true },
    face, el("h1", { id }, title), sub ? el("p", { class: "door-sub" }, sub) : null,
    // (a password manager files the password under it)
    hiddenName != null ? el("input", { type: "text", name: "username", autocomplete: "username", value: hiddenName, hidden: true, tabindex: "-1", "aria-hidden": "true" }) : null,
    field && field.node, under);
  if (field && !field.input.hasAttribute("aria-label")) field.input.setAttribute("aria-labelledby", id);
  f.addEventListener("submit", (e) => { e.preventDefault(); if (onGo) onGo(); });
  return f;
};
export const quiet = (label, onclick, { ui = null } = {}) => el("button", { type: "button", class: "link-btn focusable", "data-ui": ui, onclick }, label);
export const keepSwitch = (on, set) => {
  const s = el("button", { type: "button", role: "switch", class: "switch focusable", "aria-checked": String(!!on), "data-ui": "signin.keep", "aria-label": "Keep me signed in on this device" });
  const row = el("div", { class: "door-keep" }, el("span", {}, "Keep me signed in on this device"), s);
  row.addEventListener("click", () => { const v = s.getAttribute("aria-checked") !== "true"; s.setAttribute("aria-checked", String(v)); set(v); });
  return row;
};

// Why the server said no, in words. (No answer at all is not a wrong password.)
export const whyNot = (e) => {
  const text = String((e && e.message) || "");
  if (!e || !e.status || /Failed to fetch|NetworkError|Load failed|timed out|Cannot reach/i.test(text)) return "Can't reach Aurora. Check your connection and try again.";
  if (e.status === 429) return /^Too many tries/.test(text) ? text : tooManyWords(e.retryAfter);
  if (e.status >= 500 && (!text || /^\d{3} /.test(text))) return "Something went wrong on the server. Try again in a moment.";
  return text;
};
