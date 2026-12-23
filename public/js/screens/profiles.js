// Who is watching: the faces, and the password of the one you press, in its place. The person who
// used this device last stands first and larger. The page is js/door.js.
import { el, reducedMotion } from "../ui.js";
import { api, setAuthToken, trustEarly } from "../api.js";
import { state, setProfile, loadProfiles, recentProfileIds } from "../state.js";
import { avatarOf, alive } from "../avatar.js";
import { doorPage, ask, question, quiet, keepSwitch, whyNot, cap } from "../door.js";
import { rememberProfile, savedToken, keepHere, setKeep } from "../store.js";
import { showClaim } from "../claim.js";
import { showLoginScreen } from "./login.js";
import { showResetWall } from "../resetwall.js";
import { bringToken } from "../session.js";
import { profilePicked } from "../telemetry.js"; // [analytics]

// From this many faces on, a field to find one
const SEARCH_FROM = 13;

// Children mode holds this browser and somebody else was pressed: its passcode first, unless the
// way leads to a profile at least as strict (the rule of POST /api/kids/enter). true: go on.
// The server is what counts, so no answer holds nobody here. `got.pin` keeps the accepted code.
const leaveKidsFirst = async (target, got) => {
  let st = null;
  try { st = await api.kidsStatus(); } catch { return true; }
  const lock = st && st.lock;
  if (!lock || lock.profile === target.id) return true;
  const limit = target.kids && typeof target.kids.maxAge === "number" ? target.kids.maxAge : null;
  if (limit !== null && typeof lock.maxAge === "number" && limit <= lock.maxAge) return true;
  const from = state.profiles.find((x) => x.id === lock.profile);
  return askCode({
    title: "Leave Children mode",
    sub: `Its passcode, please${from ? ` (${from.name})` : ""}.`,
    act: async (pin) => {
      await api.kidsExit(pin);
      got.pin = pin;
      setAuthToken(null); // (the child's unlock must not ride the next person's requests)
    },
  });
};

// Four to six digits, on a page of its own. true once `act` took them, false on Back.
const askCode = ({ title, sub, act }) => new Promise((resolve) => {
  let ok = false;
  const f = ask({ key: "pin", type: "password", inputmode: "numeric", pattern: "[0-9]*", maxlength: "6", placeholder: "Passcode" });
  const page = doorPage({
    cls: "narrow", label: title, back: () => page.close(), onGone: () => resolve(ok), focus: f.input,
    body: [question({ title, sub, field: f, onGo: async () => {
      const pin = f.value().trim();
      if (!/^\d{4,6}$/.test(pin)) return f.say("The passcode is 4 to 6 digits.");
      f.busy(true);
      try { await act(pin); ok = true; page.close(); }
      catch (e) { f.again(whyNot(e)); }
      finally { f.busy(false); }
    } })],
  });
});

// A profile with no password: the server is asked all the same, and only its yes opens it. Where
// the house has a code it answers `pinRequired`. -> its answer, or null on Back.
const unlockOpen = async (p, pin = "") => {
  try { return await api.unlockProfile(p.id, "", pin, null); }
  catch (e) { if (!(e && e.pinRequired)) throw e; }
  let meta = null;
  await askCode({
    title: "Grown-ups only", sub: `${p.name} has no password, so the household passcode opens it.`,
    act: async (typed) => { meta = await api.unlockProfile(p.id, "", typed, null); },
  });
  return meta;
};

// `onChosen(profile)` once somebody is in: it opens the door (openDoor). `dismissable`: over the
// running app, so Back returns to it. `pick`: whose password to ask for straight away.
export const showProfileGate = (onChosen, { dismissable = false, pick = null } = {}) => {
  let chosen = null; // whose password is being asked
  let asked = null; // …and was, before Back
  let busy = false;
  let early = ""; // typed on the last person's face, before the field was there
  let last = null; // the person in the first place
  let kept = state.user; // who is kept signed in on this browser
  let lock; // Children mode's hold on this browser, once the server has said
  const leave = dismissable ? () => page.close() : null;
  const page = doorPage({ cls: "faces", label: "Who is watching?", back: leave });
  const note = el("p", { class: "door-note", role: "alert" });
  const say = (text, again = null) => note.replaceChildren(text, ...(again ? [" ", el("button", { type: "button", class: "link-btn focusable", onclick: again }, "Try again")] : []));

  const enter = async (p, token, meta) => {
    state.user = (meta && meta.user) || null; // (an unlock may keep this device signed in)
    profilePicked(); // [analytics] a face accepted -> Home usable
    await setProfile(p, token);
    bringToken();
    onChosen(p);
  };
  // Where sign-ins are being set up: a name to sign in with, once. Back: nothing is kept.
  const enterNamed = async (p, token, meta) => {
    if (state.authMode === "transition" && !(meta && meta.user && meta.user.claimed)) {
      setAuthToken(token || null);
      let claimable = null;
      try { claimable = (await api.claimable(p.id)).claimable; } catch {}
      if (claimable) {
        return showClaim(claimable, {
          profileId: p.id, name: p.name,
          onDone: (u) => enter(p, token, { ...meta, user: u }),
          onCancel: () => { if (meta && meta.user) api.logout().catch(() => {}); state.user = null; setAuthToken(null); faces(); },
        });
      }
    }
    return enter(p, token, meta);
  };

  // ---------- the password, in the face's place ----------
  const askPassword = (p) => {
    chosen = p;
    const f = ask({ key: "password", label: `Password for ${p.name}`, type: "password", autocomplete: "current-password", placeholder: "Password", go: "Open", value: early, ui: "profile.unlock" });
    early = "";
    let keep = keepHere(p.id);
    let sending = false;
    const go = async () => {
      const typed = f.value();
      if (sending) return;
      if (!typed) return f.say("Type your password.");
      sending = true;
      f.busy(true);
      try {
        let res = await api.unlockProfile(p.id, typed, "", p.kids ? null : keep);
        if (!p.kids) setKeep(p.id, keep);
        // The admin asked for a new password: the old one proved who this is and opens nothing
        // else. Remembered, so a reload lands on the same question.
        if (res.mustReset) {
          rememberProfile(p.id, res.token);
          const fresh = await showResetWall({ profile: p, currentPassword: typed, token: res.token || null, passwordSetup: !!res.passwordSetup });
          res = { ...res, mustReset: false, token: fresh.token, ...(fresh.user ? { user: fresh.user } : {}) };
        }
        await enterNamed(p, res.token, res);
      } catch (e) {
        const wrong = e && e.status === 401;
        if (wrong) return f.again("That's not it. Try again.");
        f.say(e && e.status === 403 ? `${p.name} is locked. Ask ${state.adminName}.` : whyNot(e));
      } finally { sending = false; f.busy(false); }
    };
    const others = state.profiles.length > 1;
    page.set({
      back: !others || (leave && p === pick) ? leave : faces, label: p.name, // (picked in the menu: Back is the page it was opened over)
      body: [question({
        title: el("span", { dir: "auto" }, p.name), face: el("div", { class: "door-face big" }, avatarOf(p, { px: 148 })), field: f, onGo: go, hiddenName: p.name,
        under: [
          p.kids ? null : keepSwitch(keep, (on) => { keep = on; }),
          el("div", { class: "door-links" },
            quiet("Forgot your password?", async () => {
              const res = await showLoginScreen({ view: "forgot", profile: p, stay: true });
              if (res && (res.profileToken || res.token)) enterNamed(p, res.profileToken || res.token, res);
            }, { ui: "profile.forgot" }),
            others ? quiet("Someone else", () => faces()) : null),
        ],
      })],
      foot: others ? [] : [add()], focus: f.input,
    });
    return f;
  };

  const add = () => quiet("New here? Ask for a profile", async () => {
    const r = await showLoginScreen({ view: "signup", stay: true });
    if (r && r.user && r.profile) return enter(r.profile, r.profileToken || null, { user: r.user }); // (Google knew them)
    faces();
  }, { ui: "profile.add" });

  // ---------- pressing a face ----------
  const refused = async (p, e) => {
    const status = e && e.status;
    const said = String((e && e.message) || "");
    if (status === 401 && /wrong password/i.test(said)) { // it has one now
      await faces();
      const now = state.profiles.find((x) => x.id === p.id);
      return now && now.hasPassword ? open(now) : say(`Couldn't open ${p.name}.`, () => open(now || p));
    }
    if (status === 404) { await faces(); return say(`${p.name} isn't here any more.`); }
    if (status === 403 && /locked by admin/i.test(said)) { await faces(); return say(`${p.name} is locked. Ask ${state.adminName}.`); }
    if (e && (e.signinRequired || e.passwordResetRequired || e.signedOut)) return; // (the app acts on these)
    if (status === 403) return say(`${cap(said || `Couldn't open ${p.name}`).replace(/[.!?]?$/, ".")}`);
    say(whyNot(e), () => open(p));
  };
  const place = (p, from) => {
    const was = from && from.isConnected && from.querySelector(".avatar").getBoundingClientRect();
    askPassword(p);
    if (was) glide(page.node.querySelector(".door-face .avatar"), was);
  };
  const open = async (p, from = null) => {
    if (busy) return;
    say("");
    if (p.locked) return say(`${p.name} is locked. Ask ${state.adminName}.`);
    // (at once, inside the press: a phone opens its keyboard only then)
    if (p.hasPassword && lock === null && !savedToken(p.id) && !(kept && kept.profileId === p.id)) return place(p, from);
    busy = true;
    if (from) from.classList.add("busy");
    try {
      const got = {};
      if (!(await leaveKidsFirst(p, got))) return;
      if (!p.hasPassword) {
        let meta = null;
        try { meta = await unlockOpen(p, got.pin || ""); } catch (e) { return await refused(p, e); }
        if (meta) await enterNamed(p, meta.token || null, meta);
        return;
      }
      // Kept signed in here, or this tab still holds the unlock: nothing to type, and for
      // somebody signed in nothing to wait for (session.js bringToken).
      if (kept && kept.profileId === p.id) {
        trustEarly();
        return await enterNamed(p, savedToken(p.id), { user: kept });
      }
      const tok = savedToken(p.id);
      if (tok) {
        setAuthToken(tok);
        try { await api.profileState(p.id); return await enterNamed(p, tok, {}); } catch { setAuthToken(null); }
      }
      place(p, from);
    } finally { busy = false; if (from) from.classList.remove("busy"); }
  };
  // the pressed face goes to the place where its password is asked
  const glide = (node, was) => {
    if (!node || reducedMotion()) return;
    const now = node.getBoundingClientRect();
    node.animate([
      { transform: `translate(${was.left + was.width / 2 - now.left - now.width / 2}px, ${was.top + was.height / 2 - now.top - now.height / 2}px) scale(${was.width / now.width})` },
      { transform: "none" },
    ], { duration: 380, easing: "cubic-bezier(.22, .8, .24, 1)" });
  };

  // ---------- the faces ----------
  const face = (p, big = false) => el("button", {
    type: "button", "data-of": p.id, class: `door-face focusable${big ? " big" : ""}${p.locked ? " locked" : ""}`, "data-ui": "profile.pick",
    onclick: (e) => open(p, e.currentTarget),
  }, avatarOf(p, { px: big ? 148 : 116, lazy: !big }), el("span", { class: "door-name", dir: "auto" }, p.name, p.kids ? el("small", {}, "Children") : null));

  const paint = () => {
    const all = [...state.profiles].sort((a, b) => (a.name || "").localeCompare(b.name || ""));
    const recent = recentProfileIds().map((id) => all.find((p) => p.id === id)).filter(Boolean);
    // (one person in the house: nothing to choose)
    if (all.length === 1 && all[0].hasPassword && !all[0].locked && !(kept && kept.profileId === all[0].id)) return void askPassword(all[0]);
    last = recent.find((p) => !p.locked) || (all.length === 1 ? all[0] : null);
    const rest = [...recent, ...all.filter((p) => !recent.includes(p))].filter((p) => p !== last);
    const row = el("div", { class: "door-row" }, rest.map((p) => face(p)));
    const find = all.length < SEARCH_FROM ? null : el("input", { class: "in door-find focusable", type: "search", placeholder: "Find your name", "aria-label": "Find your name", autocomplete: "off", dir: "auto" });
    let hit = null; // the one that is meant: Enter opens it
    if (find) find.addEventListener("keydown", (e) => { if (e.key === "Enter" && hit && !hit.locked) { e.preventDefault(); open(hit, row.querySelector(`[data-of="${hit.id}"]`)); } });
    if (find) find.addEventListener("input", () => {
      const q = find.value.trim().toLowerCase();
      const hits = q ? all.filter((p) => (p.name || "").toLowerCase().includes(q)) : rest;
      page.node.classList.toggle("looking", !!q);
      hit = q ? hits.find((p) => (p.name || "").trim().toLowerCase() === q) || (hits.length === 1 ? hits[0] : null) : null;
      row.replaceChildren(...(hits.length ? hits.map((p) => face(p)) : [el("p", { class: "door-none" }, `Nobody here is called “${find.value.trim()}”.`)]));
    });
    page.set({
      back: leave, label: "Who is watching?", foot: [add()],
      cls: `faces${last ? "" : " even"}${all.length > 8 ? " lots" : ""}${all.length >= SEARCH_FROM ? " many" : ""}`,
      body: [el("h1", { class: "sr" }, "Who is watching?"), last ? face(last, true) : null, find, row, note],
    });
    // (a face, never the search field: a remote should not open a keyboard to pick one)
    const first = (asked && page.node.querySelector(`.door-face[data-of="${asked.id}"]`)) || page.node.querySelector(".door-face:not(.locked)");
    if (first) first.focus({ preventScroll: true });
  };
  const faces = async () => {
    asked = chosen || asked;
    chosen = null;
    early = "";
    page.only();
    say("");
    page.node.classList.remove("looking");
    if (state.profiles.length) paint();
    await loadProfiles().catch(() => {});
    if (!chosen && page.open) paint();
  };

  alive(page.node);
  // On a computer the last person can simply start typing their password; in a full house,
  // with nobody known, the letters are a name.
  page.node.addEventListener("keydown", (e) => {
    page.node.classList.add("keys"); // (from here on the face that has the keyboard shows it)
    if (chosen || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === " ") return;
    const on = document.activeElement;
    if (!on || !on.matches(".door-face")) return;
    const find = page.node.querySelector(".door-find");
    if (find && !on.matches(".big")) return find.focus(); // (the letter lands in it)
    if (!on.matches(".big") || !last || !last.hasPassword) return;
    e.preventDefault();
    early += e.key;
    open(last, on);
  });
  api.kidsStatus().then((st) => { lock = (st && st.lock) || null; }).catch(() => {});
  if (dismissable) api.me().then((m) => { kept = m.user || null; }).catch(() => {});

  if (pick) open(pick);
  else faces();
};
