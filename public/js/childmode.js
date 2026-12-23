// Children mode, for the whole account: every device signed in to it shows only what suits the age
// picked (the server's gate, src/lib/kids.js; docs/children-mode.md). Turning it on is one press;
// the first time the passcode is chosen too. While on, a younger age is one press, an older one or
// leaving takes the passcode. "Forgot it?" takes the account's own password (or Google).
// The same words as the TV app (tv-native/src/childMode.ts). Loaded when first needed.
import { el, toast, openDialog } from "./ui.js";
import { api, forgetWarm } from "./api.js";
import { state, setProfile } from "./state.js";
import { navigate } from "./router.js";
import { ask, whyNot } from "./door.js";

const AGES = [0, 7, 12, 16];
const ageWords = (a) => (a === 0 ? "All ages" : `Up to ${a}`);

const isOn = () => !!(state.profile && state.profile.kids);
const curAge = () => (isOn() ? state.profile.kids.maxAge : null);

// The account changed (here, or on another device): this tab follows. A tab
// on the account becomes a children-mode tab at once — lists dropped and
// asked again, the lock on this browser (setProfile → kidsEnter), the mint
// mark — and back again when it ends. Home is where it lands either way.
// Every device says what happened, in the same words: the one that did it
// and the ones that followed (a person looking at the TV or a phone whose
// page just changed under them is told why). `note` adds the forgot line.
const applyProfile = async (pub, { note = "" } = {}) => {
  if (!pub || !state.profile || pub.id !== state.profile.id) return;
  const was = curAge();
  const now = pub.kids && typeof pub.kids.maxAge === "number" ? pub.kids.maxAge : null;
  if (was === now) return;
  // (ended elsewhere: this browser's lock is void now — take it off; no
  // passcode is asked for a lock that no longer means anything)
  const at = location.hash;
  if (now === null) { try { await api.kidsExit(""); } catch {} }
  await setProfile({ ...state.profile, kids: pub.kids || null, childMode: pub.childMode || null }, state.token);
  const film = /^#\/play\/([^?]+)/.exec(location.hash);
  if (!film) {
    document.getElementById("app").replaceChildren(); // the page of before goes at once, not when Home is there
    // (the lists take a moment on a slow line: whoever left Children mode and opened a page meanwhile stays on it, drawn anew)
    if (now !== null || location.hash === at) navigate("#/");
    window.dispatchEvent(new HashChangeEvent("hashchange"));
  } else if (now !== null) {
    // a film goes on only when it suits the age: what is loaded ahead would play for minutes
    forgetWarm("/api/item/");
    api.item(decodeURIComponent(film[1])).catch((e) => { if (e && e.status >= 400 && e.status < 500) navigate("#/"); });
  }
  if (now === null) toast(`Children mode is off${note ? `. ${note}` : ""}`);
  else toast(`Children mode is on: ${ageWords(now).toLowerCase()}`);
};

// Ask the server how the account stands now, and follow.
let checking = null;
const recheck = () => {
  if (checking || !state.profile) return checking;
  const id = state.profile.id;
  checking = api.profiles()
    .then((list) => applyProfile((list || []).find((p) => p.id === id)))
    .catch(() => {})
    .finally(() => { checking = null; });
  return checking;
};
// (while this tab is the one asking, it follows the answer and not the word of it)
let asking = false;
const ours = async (d, request, more) => {
  asking = true;
  try { const r = await request; if (d) d.close(); await applyProfile(r.profile, more); } finally { asking = false; }
};
// The socket's word: { type: "child_mode", profileId, childMode }.
export const onWord = (msg) => {
  if (!msg || !state.profile || msg.profileId !== state.profile.id) return;
  const now = msg.childMode && typeof msg.childMode.maxAge === "number" ? msg.childMode.maxAge : null;
  if (!asking && now !== curAge()) recheck();
};
// An answer that says who it was filtered for (X-Aurora-Kids) and disagrees
// with this tab: the account changed while this tab was asleep or offline.
export const onAnswer = ({ kids }) => {
  if (!state.profile || state.switching || asking) return;
  const said = kids == null || kids === "" ? null : Number(kids);
  if (said !== curAge()) recheck();
};

// ---------- the sheet: one dialog, each step drawn on it ----------
const button = (label, onclick, { primary = false, ui = null } = {}) => el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}`, "data-ui": ui, onclick }, label);
const ages = (now, onPick) => {
  const row = el("div", { class: "ages", role: "radiogroup", "aria-label": "Who is watching?" });
  const mark = (a) => { for (const b of row.children) b.setAttribute("aria-checked", String(Number(b.dataset.age) === a)); };
  row.append(...AGES.map((a) => el("button", { type: "button", role: "radio", class: "focusable", "data-age": String(a), "data-ui": "child.age", "aria-label": ageWords(a), onclick: () => onPick(a, mark) }, a === 0 ? "All ages" : String(a))));
  mark(now);
  return row;
};
// What a child finds, in plain words
const sees = (a) => el("ul", { class: "child-sees" },
  el("li", {}, a === 0 ? "Only movies and shows made for all ages." : `Only movies and shows rated ${a} and under.`),
  el("li", {}, "Search and Home show nothing else."),
  el("li", {}, "No downloads, and nobody switches to another person."));
const passcode = (more = {}) => ask({ key: "pin", label: "Passcode", type: "password", inputmode: "numeric", pattern: "[0-9]*", maxlength: "6", placeholder: "Passcode", arrow: false, ...more });
const onEnter = (f, go) => f.input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); go(); } });
const PIN = /^\d{4,6}$/;

const turnOn = (d, view) => {
  let age = 7;
  let busy = false;
  const list = el("div", {}, sees(age));
  const first = !view.passcodeSet;
  // (chosen once and in plain sight, so it is typed once)
  const f = first ? passcode({ type: "text", label: "Choose a passcode", placeholder: "4 to 6 digits", help: "You leave Children mode with it. Aurora remembers it for next time." }) : null;
  const go = async () => {
    if (busy) return;
    const body = { maxAge: age };
    if (first) {
      if (!PIN.test(f.value().trim())) return f.say("The passcode is 4 to 6 digits.");
      body.newPasscode = f.value().trim();
    }
    busy = true;
    on.disabled = true;
    try { await ours(d, api.childModeOn(state.profile.id, body)); }
    catch (e) { if (f) f.say(whyNot(e)); else toast(whyNot(e)); }
    finally { busy = false; on.disabled = false; }
  };
  const on = button("Turn on", go, { primary: true, ui: "child.on" });
  if (f) onEnter(f, go);
  d.set({
    title: "Children mode", sub: "On every device signed in as you, until you leave it.", focus: f && matchMedia("(hover: hover)").matches ? f.input : on,
    body: [ages(age, (a, mark) => { age = a; mark(a); list.replaceChildren(sees(a)); }), list, f && el("h3", { class: "child-code" }, "A passcode, so only you can leave"), f && f.node],
    actions: [button("Cancel", () => d.close()), on],
  });
};

const whileOn = (d, view) => {
  const now = curAge();
  let age = now;
  let busy = false;
  const f = passcode();
  const older = () => age > now;
  const go = async () => {
    if (busy) return;
    const pin = f.value().trim();
    if (!PIN.test(pin)) return f.say("The passcode is 4 to 6 digits.");
    busy = true;
    try {
      await ours(d, older() ? api.childModeOn(state.profile.id, { maxAge: age, passcode: pin }) : api.childModeOff(state.profile.id, pin));
    } catch (e) { f.again(whyNot(e)); }
    finally { busy = false; }
  };
  const off = button("Leave Children mode", go, { primary: true, ui: "child.off" });
  const pick = async (a, mark) => {
    if (a < now) { // (it only shows less: no passcode)
      try { await ours(d, api.childModeOn(state.profile.id, { maxAge: a })); }
      catch (e) { f.say(whyNot(e)); }
      return;
    }
    age = a;
    mark(a);
    off.textContent = older() ? `Allow ${ageWords(a).toLowerCase()}` : "Leave Children mode";
    off.dataset.ui = older() ? "child.age" : "child.off";
    f.input.focus();
  };
  onEnter(f, go);
  d.set({
    title: "Children mode is on", sub: "Something older, or leaving, takes the passcode.", focus: f.input,
    body: [ages(now, pick), f.node, el("button", { type: "button", class: "link-btn focusable child-forgot", "data-ui": "child.forgot", onclick: () => forgot(d, view) }, "Forgot it?")],
    actions: [button("Cancel", () => d.close()), off],
  });
};

const forgot = (d, view) => {
  const ways = view.forgot || {};
  const prove = (proof) => ours(d, api.childModeForgot(state.profile.id, proof), { note: "You choose a new passcode next time." });
  let busy = false;
  const f = ways.password ? ask({ key: "password", label: "Your password", type: "password", autocomplete: "current-password", placeholder: "Your password", arrow: false }) : null;
  const wrong = el("p", { class: "ask-note", role: "alert" });
  const say = (t) => (f ? f.say(t) : (wrong.textContent = t));
  const go = async () => {
    if (busy) return;
    if (!f.value()) return f.say("Type your password.");
    busy = true;
    try { await prove({ password: f.value() }); }
    catch (e) { f.again(whyNot(e)); }
    finally { busy = false; }
  };
  const google = async () => {
    try {
      const { googleWebFlow } = await import("./google.js");
      const r = await googleWebFlow("childmode");
      if (!r || !r.childReset) return say("That Google account is not this one's.");
      await prove({ googleToken: r.childReset.token });
    } catch (e) { say((e && e.message) || "Google didn't finish. Try again."); }
  };
  if (f) onEnter(f, go);
  d.set({
    title: "Forgot the passcode?", focus: f ? f.input : null,
    sub: ways.password || ways.google ? "Prove it's you: that turns Children mode off, and you choose a new passcode next time." : `Ask ${state.adminName}: the passcode can be cleared on the admin page.`,
    body: [f ? f.node : wrong],
    actions: [button("Back", () => whileOn(d, view)), ways.google && button("Use Google", google, { ui: "child.google" }), f && button("Turn it off", go, { primary: true, ui: "child.forgot" })],
  });
};

// …with Google, where its answer comes to a fresh page (google.js oneWindow)
export const forgotWithGoogle = async (googleToken) => {
  try { await ours(null, api.childModeForgot(state.profile.id, { googleToken }), { note: "You choose a new passcode next time." }); }
  catch (e) { toast(whyNot(e)); }
};

// The menu's "Children mode" / "Leave Children mode".
export const openChildMode = async () => {
  if (!state.profile) return;
  let view = null;
  try { view = await api.childMode(state.profile.id); } catch (e) {
    return toast((e && e.message) || "Couldn't open Children mode");
  }
  // (the account changed meanwhile on another device: follow it first)
  if (!!view.on !== isOn() || (view.on && view.maxAge !== curAge())) {
    await applyProfile({ ...state.profile, kids: view.on ? { maxAge: view.maxAge } : null, childMode: view.on ? { maxAge: view.maxAge, since: view.since } : null });
  }
  const d = openDialog({ title: "Children mode", size: "s", cls: "child-sheet" });
  (view.on ? whileOn : turnOn)(d, view);
};
