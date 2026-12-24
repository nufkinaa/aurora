// Settings, Account: who you are and how you get in.
import { el, toast, openDialog, confirmSheet, reducedMotion } from "../ui.js";
import { state, setProfile, loadProfiles } from "../state.js";
import { api } from "../api.js";
import { paintFace } from "../shell.js";
import { avatarOf, fillAvatar, characterOf, alive } from "../avatar.js";
import { FACES, MOODS } from "../facelist.js";
import { reload } from "../back.js";
import { forgetProfile, ls } from "../store.js";
import { goLine, switchLine, part, prefNow, savePref, hasYou } from "./lines.js";

const COLOURS = [["#e05f2c", "Orange"], ["#8b7bff", "Violet"], ["#2c9fe0", "Blue"], ["#38b26c", "Green"], ["#d94f8a", "Pink"], ["#e0b52c", "Yellow"], ["#7a5cd6", "Purple"], ["#4ec3c9", "Teal"]];
const MIN_PASSWORD = 4; // (the server's rule: src/routes/profiles.js)
const PHOTO_MAX = 2 * 1024 * 1024;

const button = (label, onclick, { primary = false, cls = "", ui = null } = {}) => el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}${cls ? ` ${cls}` : ""}`, "data-ui": ui, onclick }, label);
const field = (label, input, hint = null) => el("label", { class: "set-field" }, el("span", {}, label), input, hint ? el("small", {}, hint) : null);
const input = (attrs) => el("input", { class: "in focusable", type: "text", autocomplete: "off", ...attrs });
// One line under the fields: what is wrong, read out when it appears
const trouble = () => { const n = el("p", { class: "set-trouble", role: "alert" }); n.say = (t) => { n.textContent = t || ""; }; return n; };
const onEnter = (nodes, fn) => { for (const n of nodes) n.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); fn(); } }); };

// ---------- name and face ----------
export const openFace = (redraw) => {
  const p = state.profile;
  const pick = { name: p.name, avatar: p.avatar, color: p.color, avatarImage: p.avatarImage || null, file: null };
  let ownColour = false; // (a character brings the colour it was drawn for, until one is chosen here)
  const name = input({ value: p.name, maxlength: "24", dir: "auto", "aria-label": "Name" });
  const big = alive(el("div", { class: "face-now" }));
  const faces = el("div", { class: "face-grid", role: "radiogroup", "aria-label": "Face", "data-scrolls": "" });
  const colours = el("div", { class: "face-colours", role: "radiogroup", "aria-label": "Colour" });
  const noPhoto = button("Use a face instead", () => { pick.avatarImage = null; pick.file = null; paint(); }, { cls: "small quiet" });
  const err = trouble();
  const offered = FACES.filter((f) => !(f.grown && p.kids));
  const mine = () => (pick.avatarImage ? null : characterOf(pick.avatar));
  const ground = (f) => (f === mine() ? pick.color : f.colour);
  const paint = () => {
    big.replaceChildren(avatarOf(pick, { cls: "avatar huge", px: 112 }));
    noPhoto.hidden = !pick.avatarImage;
    offered.forEach((f, i) => {
      const b = faces.children[i];
      b.setAttribute("aria-checked", String(f === mine()));
      b.firstChild.style.background = ground(f);
    });
    for (const b of colours.children) b.setAttribute("aria-checked", String(b.dataset.colour === pick.color));
    colours.hidden = !!pick.avatarImage;
  };
  // (a face is a colour until it is in sight, or about to be: only then its picture is asked for)
  const sight = new IntersectionObserver((seen) => {
    for (const { target, isIntersecting } of seen) if (isIntersecting) {
      sight.unobserve(target);
      const f = offered[[...faces.children].indexOf(target)];
      fillAvatar(target.firstChild, { avatar: f.id, color: ground(f) }, { px: 40 }); // (the small picture, on every screen)
    }
  }, { rootMargin: "80px 0px", scrollMargin: "80px 0px" });
  for (const f of offered) {
    const b = el("button", { type: "button", class: "focusable", role: "radio", "aria-label": `${f.says}, ${f.look}`, title: `${f.says}, ${f.look.toLowerCase()}`, onclick: () => {
      pick.avatar = f.id;
      if (!ownColour) pick.color = f.colour;
      pick.avatarImage = null;
      pick.file = null;
      paint();
    } }, el("span", { class: "avatar", "aria-hidden": "true" }));
    faces.append(b);
    sight.observe(b);
  }
  for (const [c, word] of COLOURS) colours.append(el("button", { type: "button", class: "focusable", role: "radio", "aria-label": word, "data-colour": c, style: { background: c }, onclick: () => { pick.color = c; ownColour = true; paint(); } }));
  // The moods, as words: "All", and those of the faces that are offered. The others only step aside.
  const showMood = (mood) => {
    for (const w of words.children) {
      const on = w.dataset.mood === mood;
      w.setAttribute("aria-selected", String(on));
      if (on) words.scrollTo({ left: w.offsetLeft - (words.clientWidth - w.offsetWidth) / 2, behavior: reducedMotion() ? "auto" : "smooth" });
    }
    offered.forEach((f, i) => { faces.children[i].hidden = !!mood && f.mood !== mood; });
    faces.scrollTop = 0;
    // (where the whole sheet scrolls, a phone on its side, the faces come up with their word)
    const sheet = words.parentElement;
    sheet.scrollBy({ top: words.getBoundingClientRect().top - sheet.getBoundingClientRect().top, behavior: reducedMotion() ? "auto" : "smooth" });
  };
  const words = el("div", { class: "words", role: "tablist", "aria-label": "Mood" }, [{ id: "", says: "All" }, ...MOODS.filter((m) => offered.some((f) => f.mood === m.id))].map((m) =>
    el("button", { type: "button", class: "focusable", role: "tab", "aria-selected": String(!m.id), "data-mood": m.id, "data-ui": "settings.face.mood", onclick: () => showMood(m.id) }, m.says)));
  const photo = () => {
    const f = el("input", { type: "file", accept: "image/jpeg,image/png,image/webp" });
    f.onchange = () => {
      const file = f.files && f.files[0];
      if (!file) return;
      if (file.size > PHOTO_MAX) return err.say("That picture is too big. Up to 2 MB works.");
      err.say("");
      pick.file = file;
      pick.avatarImage = URL.createObjectURL(file);
      paint();
    };
    f.click();
  };
  const save = async () => {
    const n = name.value.trim();
    if (!n) return name.focus();
    try {
      let next = await api.updateProfile(p.id, { name: n, avatar: pick.avatar, color: pick.color });
      if (pick.file) next = (await api.uploadAvatar(p.id, pick.file)).profile;
      else if (p.avatarImage && !pick.avatarImage) next = (await api.removeAvatar(p.id)).profile;
      state.profile = { ...state.profile, ...next, avatarImage: (next && next.avatarImage) || null };
      paintFace(state.profile);
      d.close("ok");
      loadProfiles().catch(() => {});
      redraw();
    } catch (e) { err.say((e && e.message) || "Couldn't save that. Try again."); }
  };
  onEnter([name], save);
  paint();
  const d = openDialog({
    title: "Name and face", size: "l", cls: "face-dialog", focus: matchMedia("(pointer: coarse)").matches ? big : name,
    body: [el("div", { class: "face-top" }, big, el("div", { class: "face-side" }, name, el("div", { class: "face-photo" }, button("Use a photo", photo, { cls: "small" }), noPhoto))), colours, words, faces, err],
    actions: [button("Cancel", () => d.close()), button("Save", save, { primary: true, ui: "settings.face.save" })],
    onClose: () => { sight.disconnect(); if (pick.file && pick.avatarImage) URL.revokeObjectURL(pick.avatarImage); },
  });
  // (it opens with your own face among the others in sight, and a whole row at the top)
  const own = faces.querySelector('[aria-checked="true"]');
  if (own) {
    const row = own.offsetHeight + parseFloat(getComputedStyle(faces).rowGap);
    faces.scrollTop = row * Math.round((own.offsetTop - (faces.clientHeight - own.offsetHeight) / 2) / row);
  }
};

// ---------- email ----------
const openEmail = (redraw) => {
  const had = (state.user && state.user.email) || "";
  const box = input({ type: "email", value: had, placeholder: "you@example.com", maxlength: "80", autocomplete: "email", "aria-label": "Email" });
  const err = trouble();
  const save = async (value) => {
    try {
      const r = await api.setProfileEmail(state.profile.id, value);
      state.user = r.user || state.user;
      d.close("ok");
      redraw();
    } catch (e) { err.say((e && e.message) || "Couldn't save that. Try again."); }
  };
  onEnter([box], () => save(box.value.trim()));
  const d = openDialog({
    title: "Email", sub: "Sign in with it, and get back in if you forget your password.", size: "s", body: [box, err], focus: box,
    // (somebody known by nothing but the email keeps it)
    actions: [had && (state.user.username || state.user.hasGoogle) ? button("Remove", () => save(""), { cls: "danger" }) : button("Cancel", () => d.close()), button("Save", () => save(box.value.trim()), { primary: true })],
  });
};

// ---------- password: the old one, the new one ----------
// Every other device is signed out by a change, and it says so before. Forgot the old one: a device you
// signed in on yourself lately may set a new one without it (the server decides: passwordOptions).
const OTHERS_OUT = "Your TV and your other devices will then ask you to sign in again.";
const openPassword = (redraw) => {
  const p = state.profile;
  const has = !!p.hasPassword;
  const old = input({ type: "password", autocomplete: "current-password" });
  const fresh = input({ type: "password", autocomplete: "new-password" });
  const err = trouble();
  const oldField = has ? field("Your password now", old) : null;
  let without = false;
  const forgot = el("button", { type: "button", class: "link-btn focusable", hidden: true, "data-ui": "profile.forgotcurrent", onclick: () => {
    without = true;
    oldField.hidden = true;
    forgot.hidden = true;
    note.textContent = `You are signed in here, so a new password is enough. ${OTHERS_OUT}`;
    fresh.focus();
  } }, "I forgot it");
  const note = el("p", { class: "set-hint", hidden: !has }, OTHERS_OUT);
  if (has && state.user && state.user.profileId === p.id) api.passwordOptions().then((o) => { if (o && !o.needsCurrent) forgot.hidden = false; }).catch(() => {});
  // A changed password ends the tokens it opened: this device is let in again with the new one.
  const comeBack = async () => { const { token } = await api.unlockProfile(p.id, fresh.value); await setProfile(state.profile, token); };
  let busy = false;
  const save = async () => {
    if (busy) return;
    err.say("");
    if (fresh.value.length < MIN_PASSWORD) { fresh.focus(); return err.say(`At least ${MIN_PASSWORD} characters.`); }
    busy = true;
    try {
      let out = false;
      if (without) {
        const r = await api.changePassword(fresh.value, undefined, true);
        out = !!(r && r.signedOutOthers);
        if (r && r.token) await setProfile(state.profile, r.token);
      } else {
        await api.setPassword(p.id, fresh.value, has ? old.value : "");
        await comeBack().catch(() => toast("Password changed. Choose your profile once more to carry on."));
      }
      state.profile = { ...state.profile, hasPassword: true };
      d.close("ok");
      toast(out ? "New password saved. Your other devices are signed out." : "New password saved");
      redraw();
    } catch (e) {
      err.say(e && e.status === 401 && !without ? "That is not your password now." : (e && e.message) || "Couldn't save that. Try again.");
    } finally { busy = false; }
  };
  const drop = async () => {
    try {
      await api.setPassword(p.id, "", old.value);
      state.profile = { ...state.profile, hasPassword: false };
      d.close("ok");
      toast("Password removed");
      redraw();
    } catch { err.say("Type your password now first, to remove it."); old.focus(); }
  };
  onEnter([old], () => fresh.focus());
  onEnter([fresh], save);
  const d = openDialog({
    title: has ? "Change your password" : "Choose a password", size: "s", focus: has ? old : fresh,
    body: [oldField, has ? forgot : null, field("New password", fresh), note, err],
    // (where everybody signs in, a profile without a password cannot be)
    actions: [has && state.authMode === "open" ? button("Remove password", drop, { cls: "quiet" }) : button("Cancel", () => d.close()), button("Save", save, { primary: true, ui: "profile.save" })],
  });
};

// ---------- Google ----------
const connectGoogle = async (redraw) => {
  let info = null;
  try { info = await api.serverInfo(); } catch {}
  const { googleFlavor, googleWebFlow } = await import("../google.js");
  const linked = (user) => { state.user = user || state.user; toast("Google is connected"); redraw(); };
  const flavor = googleFlavor(info);
  if (flavor === "web") {
    try { const r = await googleWebFlow("link"); if (r && r.linked) linked(r.user); }
    catch (e) { toast((e && e.message) || "Couldn't connect Google. Try again."); }
    return;
  }
  if (flavor !== "device") return toast("Google can't be connected at this address.");
  // Reached by a bare address, where Google's own window is not allowed: a code for another screen.
  let start = null;
  try { start = await api.googleStart(); } catch (e) { return toast((e && e.message) || "Couldn't reach Google. Try again."); }
  let open = true;
  const d = openDialog({
    title: "Connect Google", size: "s",
    sub: `On your phone, open ${start.verificationUrl.replace(/^https?:\/\//, "")} and type this code:`,
    body: [el("p", { class: "set-code" }, start.userCode)], actions: [button("Cancel", () => d.close())], onClose: () => { open = false; },
  });
  const ask = async () => {
    if (!open) return;
    try {
      const r = await api.googlePoll(start.pollId);
      if (r.ok && r.linkable) { const l = await api.googleLink(start.pollId); d.close("ok"); return linked(l.user); }
      if (r.ok) { d.close(); return toast("That Google account belongs to another profile."); }
    } catch (e) { d.close(); return toast((e && e.message) || "Couldn't connect Google. Try again."); }
    setTimeout(ask, 3000);
  };
  setTimeout(ask, 3000);
};

// Where people sign in and this device has not: claim the profile's own sign-in, or sign in.
const signInLine = async (redraw) => {
  let claimable = null;
  try { claimable = (await api.claimable(state.profile.id)).claimable; } catch {}
  if (claimable) return goLine({
    label: "Set up your sign-in", note: "Pick a username once, and every device signs in as you.", ui: "settings.link",
    do: async () => (await import("../claim.js")).showClaimModal(claimable, redraw),
  });
  return goLine({
    label: "Sign in", note: "You are not signed in on this device.", ui: "settings.link",
    do: async () => {
      const { showLoginScreen } = await import("../screens/login.js");
      const r = await showLoginScreen({ skippable: state.authMode !== "closed" });
      if (r && r.user) { state.user = r.user; redraw(); }
    },
  });
};

const deleteMe = async () => {
  const p = state.profile;
  const sure = await confirmSheet({ title: `Delete ${p.name}?`, text: "What you watched, your list and your ratings go with it. This can't be undone.", ok: "Delete", cancel: "Keep it", danger: true });
  if (!sure) return;
  try { await api.deleteProfile(p.id); } catch (e) { return toast((e && e.message) || "Couldn't delete it."); }
  forgetProfile(p.id);
  reload();
};

// Can this server connect Google? Remembered, so the page waits for it once a device at most.
const canGoogle = () => {
  const had = ls.get("aurora-google");
  const ask = api.serverInfo().then((i) => { ls.set("aurora-google", i.google ? "1" : "0"); return !!i.google; }, () => false);
  return had ? had === "1" : Promise.race([ask, new Promise((done) => setTimeout(done, 4000, false))]);
};

export const account = async ({ redraw }) => {
  const p = state.profile;
  const u = state.user;
  const kid = p.kids || null;
  const connect = !!(u && !kid && !u.hasGoogle && (await canGoogle()));
  const who = el("button", { type: "button", class: "line who focusable", "data-ui": "settings.face", onclick: () => openFace(redraw) },
    avatarOf(p, { cls: "avatar big", px: 64 }), el("span", { class: "line-words" }, el("b", { dir: "auto" }, p.name), u && u.username ? el("small", {}, `@${u.username}`) : null),
    el("span", { class: "val" }, "Change"));
  // (the first line, Children mode and Sign out stand on You, where there is one)
  return [
    !hasYou() && who,
    part(null,
      u && !kid && goLine({ label: "Email", value: u.email || "Add", ui: "settings.email", do: () => openEmail(redraw) }),
      !kid && goLine({ label: "Password", value: p.hasPassword ? "Change" : "None", ui: "settings.password", do: () => openPassword(redraw) }),
      u && !kid && (u.hasGoogle || connect) && (u.hasGoogle
        ? el("div", { class: "line" }, el("b", {}, "Google"), el("span", { class: "val done" }, "Connected"))
        : goLine({ label: "Google", value: "Connect", note: "Sign in with one tap.", ui: "settings.google", do: () => connectGoogle(redraw) })),
      !u && !kid && state.authMode && state.authMode !== "open" && (await signInLine(redraw)),
      !hasYou() && goLine({
        label: kid ? "Leave Children mode" : "Children mode", ui: "child.open",
        note: kid ? "Takes the passcode." : "Only what suits a child, on every device signed in as you.",
        value: kid ? (kid.maxAge === 0 ? "All ages" : `Up to ${kid.maxAge}`) : "Off",
        do: () => document.dispatchEvent(new CustomEvent("aurora-child-mode")),
      }),
      !kid && switchLine({ label: "Help improve Aurora", note: "Shares which buttons you use. Never what you watch, search or type.", on: prefNow("usageStats", true) !== false, set: (on) => savePref({ usageStats: on }), ui: "settings.usage" }),
      !hasYou() && u && !kid && goLine({ label: "Sign out", danger: true, ui: "you.signout", do: () => document.dispatchEvent(new CustomEvent("aurora-sign-out")) }),
      !kid && state.authMode === "open" && state.profiles.length > 1 && goLine({ label: "Delete this profile", danger: true, ui: "settings.delete", do: deleteMe })),
  ];
};
