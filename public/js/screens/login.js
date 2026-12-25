// Getting in without a face to press: signing in, asking for a profile, a forgotten password, a new
// one. One question at a time, on the door (js/door.js). A profile IS the account, so a sign-in
// answers with the profile and its unlock: nothing else is asked after it.
import { el } from "../ui.js";
import { avatarOf } from "../avatar.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { googleFlavor, googleWebFlow } from "../google.js";
import { passwordProblem } from "../passrules.js";
import { doorPage, ask, question, quiet, keepSwitch, whyNot, cap } from "../door.js";
import { ls, rememberProfile, keepHere, setKeep } from "../store.js";

// Google's four-colour G (their geometry)
const GOOGLE_G = `<svg viewBox="0 0 48 48" aria-hidden="true" focusable="false"><path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"/><path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"/><path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"/><path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"/></svg>`;

const admin = () => state.adminName || "the admin";
// Who was kept signed in here last (a server that shows no faces before somebody is in)
const LAST = "aurora-last";
// …and a link to a title that brought somebody to the door
const SENT = /^#\/(movie|show|discover|franchise|party|group)\/./;
const sentHere = () => (SENT.test(location.hash) ? "The page you were sent opens right after." : /^#\/pair\/./.test(location.hash) ? `The TV is next.${inApp()}` : null);
// An iPhone's camera opens Safari, which knows nothing of a sign-in in the app on the Home Screen:
// there the TV's code can be typed, with nothing to sign in to.
export const inApp = () => {
  const code = (/^#\/pair\/([A-Za-z0-9]{6})/.exec(location.hash) || [])[1];
  return navigator.standalone === false && code ? ` Aurora is on your Home Screen? Open it there: Settings, Devices, Sign in a TV, and type ${code.toUpperCase()}.` : "";
};
const button = (label, onclick, { primary = false, ui = null, html = null } = {}) =>
  el("button", { type: "button", class: `btn focusable${primary ? " btn-primary" : ""}`, "data-ui": ui, onclick, ...(html ? { html } : {}) }, ...(html ? [] : [label]));

// view: "signin", "signup", "forgot" (with `profile`), "reset" (with `token`, from an emailed
// link), "google" (with `google`, what googleFinishHere brought). `skippable`: there is a way on without signing in. `stay`: the caller opens the door
// (openDoor) itself, so the page waits for it. -> { user, profile, profileToken }, or null.
export const showLoginScreen = ({ view = "signin", profile = null, token = null, google: came = null, skippable = false, stay = false } = {}) => new Promise((resolve) => {
  let info = null; // the server's ways: { googleWeb, googleDevice }
  let ways = {}; // of a new password: { google, email }
  let timer = 0; // a page that waits for somebody
  let answer = null;
  const first = view;
  const page = doorPage({ cls: "narrow", label: "Sign in", onGone: () => { clearTimeout(timer); resolve(answer); } });
  const out = () => page.close(); // (nobody is in: null)
  const facts = Promise.all([
    api.serverInfo().then((i) => { info = i; if (i && i.adminName) state.adminName = i.adminName; }).catch(() => {}),
    api.resetOptions().then((o) => { ways = o || {}; }).catch(() => {}),
  ]);

  const show = ({ body, foot = [], back = null, focus = null, label }) => { clearTimeout(timer); page.set({ body, foot, back, focus, label }); };
  // Every sign-in ends here. `typed`: the password it was made with.
  const done = async (res, typed = null) => {
    if (res.mustReset && res.profile) {
      rememberProfile(res.profile.id, res.profileToken);
      const { showResetWall } = await import("../resetwall.js");
      const fresh = await showResetWall({ profile: res.profile, currentPassword: typed, token: res.profileToken || null, passwordSetup: !!res.passwordSetup });
      res = { ...res, mustReset: false, profileToken: fresh.token || null, session: fresh.session || res.session, user: fresh.user || res.user };
      if (!stay) fresh.close();
    }
    const p = res.profile;
    if (p && state.authMode === "closed" && keepHere(p.id)) ls.setJson(LAST, { id: p.id, as: (res.user && (res.user.username || res.user.email)) || "", name: p.name, avatar: p.avatar, color: p.color });
    // (who is signed in, for a start with no connection: offline.js)
    if (navigator.serviceWorker && navigator.serviceWorker.controller) api.warmOffline("/api/me").catch(() => {});
    answer = res;
    if (stay) resolve(res); else page.close();
  };
  // A button that comes only where the server can do it, under what is already there
  const later = (make) => { const at = el("div", { class: "door-more" }); facts.then(() => { const n = make(); if (n && at.isConnected) at.append(n); }); return at; };
  const googleBtn = (purpose, say, label = "Continue with Google", ui = null) =>
    later(() => googleFlavor(info) && button("", () => google(purpose, say), { ui, html: `${GOOGLE_G}<span>${label}</span>` }));

  // ---------- signing in ----------
  const askAccess = () => quiet("New here? Ask for a profile", () => signup(), { ui: "signin.tab.request" });
  const signin = (as = "", error = "") => {
    // (a password manager fills both at once: then there is no second question)
    const filled = el("input", { type: "password", name: "password", autocomplete: "current-password", class: "sr", tabindex: "-1", "aria-hidden": "true" });
    const f = ask({ key: "username", label: "Username or email", autocomplete: "username", maxlength: "80", value: as, placeholder: "Username or email" });
    const go = () => {
      const who = f.value().trim();
      if (!who) return f.say("Type your username or email.");
      password({ as: who, typed: filled.value });
    };
    show({
      label: "Sign in", back: skippable ? out : null, focus: f.input, foot: [askAccess()],
      body: [question({ title: "Sign in", sub: sentHere(), field: f, onGo: go, under: [filled, googleBtn("login", (t) => f.say(t)), skippable ? el("div", { class: "door-links" }, quiet("Not now", out)) : null] })],
    });
    if (error) f.say(error);
  };
  const password = ({ as, known = null, typed = "" }) => {
    const id = known ? known.id : "";
    let keep = keepHere(id);
    let sending = false;
    const f = ask({ key: "password", label: "Password", type: "password", autocomplete: "current-password", placeholder: "Password", value: typed, go: "Sign in" });
    const go = async () => {
      if (sending) return;
      if (!f.value()) return f.say("Type your password.");
      sending = true;
      f.busy(true);
      try {
        const pw = f.value();
        const res = await api.login(as, pw, keep);
        setKeep(res.profile.id, keep);
        await done(res, pw);
      } catch (e) { f.say(e && e.status === 401 && e.code === "wrong" ? (known ? "That's not it. Try again." : "Those two don't match. Try again.") : whyNot(e)); }
      finally { sending = false; f.busy(false); }
    };
    show({
      label: "Your password", back: known ? null : () => signin(as), focus: f.input, foot: known ? [askAccess()] : [],
      body: [question({
        title: known ? el("span", { dir: "auto" }, known.name) : "Your password", field: f, onGo: go, hiddenName: as,
        face: known ? el("div", { class: "door-face big" }, avatarOf(known, { px: 148 })) : null,
        sub: known ? null : el("span", { dir: "auto" }, as),
        under: [
          keepSwitch(keep, (on) => { keep = on; }),
          el("div", { class: "door-links" }, quiet("Forgot your password?", () => forgot({ as }), { ui: "signin.forgot" }), known ? quiet("Someone else", () => { ls.drop(LAST); signin(); }) : null),
        ],
      })],
    });
    if (typed) go();
  };

  // ---------- asking for a profile ----------
  // `g`: what Google has already said ({ pollId, email, name })
  const want = { name: "", email: "", username: "", password: "", note: "" };
  const signup = (g = null) => {
    if (g && g.name && !want.name) want.name = g.name.slice(0, 24);
    const leave = first === "signup" ? out : () => signin();
    const name = (error = "") => {
      const f = ask({ key: "name", autocomplete: "name", autocapitalize: "words", maxlength: "24", value: want.name, help: "Everybody here sees it under your face." });
      show({
        label: "Ask for a profile", back: leave, focus: f.input,
        foot: first === "signup" ? [] : [quiet("I have a profile. Sign in", () => signin(), { ui: "signin.tab.signin" })],
        body: [question({
          title: "What's your name?", field: f, under: g ? null : [googleBtn("signup", (t) => f.say(t))],
          onGo: () => { want.name = f.value().trim(); if (!want.name) return f.say("Type your name."); (g ? password2 : how)(); },
        })],
      });
      if (error) f.say(error);
    };
    // One of the two is enough. The email can also bring a new password.
    const how = (error = "", byName = !!want.username && !want.email) => {
      const f = byName
        ? ask({ key: "username", autocomplete: "username", maxlength: "24", value: want.username, help: "Letters and numbers." })
        : ask({ key: "email", type: "email", inputmode: "email", autocomplete: "email", maxlength: "80", placeholder: "you@example.com", value: want.email });
      show({
        back: () => name(), focus: f.input,
        body: [question({
          title: byName ? "Pick a username" : "Your email", field: f,
          sub: byName ? "You sign in with it." : "You sign in with it, and it gets you back in if you forget your password.",
          under: [el("div", { class: "door-links" }, quiet(byName ? "Use my email" : "No email? Pick a username", () => { want.email = ""; want.username = ""; how("", !byName); }))],
          onGo: () => {
            const v = f.value().trim();
            if (!v) return f.say(byName ? "Type a username." : "Type your email.");
            if (!byName && !/^\S+@\S+\.\S+$/.test(v)) return f.say("That doesn't look like an email.");
            want[byName ? "username" : "email"] = v;
            password2();
          },
        })],
      });
      if (error) f.say(error);
    };
    const password2 = (error = "") => {
      const f = ask({ key: "password", type: "password", autocomplete: "new-password", isNew: true, value: want.password, personal: () => [want.name, want.username, want.email, g && g.email] });
      show({
        back: () => (g ? name() : how()), focus: f.input,
        body: [question({
          title: "Choose a password", field: f, hiddenName: want.email || want.username || (g && g.email) || "", sub: g ? "For devices where you can't use Google." : null,
          onGo: () => { want.password = f.value(); const bad = passwordProblem(want.password); if (bad) return f.say(bad); note(); },
        })],
      });
      if (error) f.say(error);
    };
    const note = () => {
      let sending = false;
      const f = ask({ key: "note", label: `A word to ${admin()}`, maxlength: "200", autocapitalize: "sentences", value: want.note, placeholder: "It's Dana, from upstairs", arrow: false });
      const go = button("Send", null, { primary: true });
      go.type = "submit";
      const send = async () => {
        if (sending) return;
        sending = true;
        want.note = f.value().trim();
        go.classList.add("busy");
        try {
          await api.signupRequest({ name: want.name, username: want.username, email: g ? "" : want.email, password: want.password, note: want.note, pollId: g ? g.pollId : undefined });
          sent();
        } catch (e) {
          const at = { name, username: (t) => how(t, true), email: (t) => how(t, false), password: password2 }[e && e.field];
          if (at) at(whyNot(e)); else f.say(whyNot(e));
        } finally { sending = false; go.classList.remove("busy"); }
      };
      show({ back: () => password2(), focus: f.input, body: [question({ title: `A word to ${admin()}?`, sub: "So it's clear who is asking. You can leave it empty.", field: f, under: [go], onGo: send })] });
    };
    const sent = () => {
      const ok = button("Done", leave, { primary: true });
      show({
        back: leave, focus: ok,
        body: [question({ title: `${cap(admin())} has your request`, sub: state.authMode === "closed" ? `Once it's approved, sign in here with ${g ? "Google or " : ""}what you just chose.` : "Once it's approved, your face is here on the first page.", under: [ok] })],
      });
    };
    name();
  };

  // ---------- a forgotten password ----------
  // `as`: what was typed to sign in; `profile`: the face it is for. Each way ends in newPassword.
  const forgot = ({ as = "" } = {}) => {
    const goBack = profile || first === "forgot" ? out : () => signin(as);
    const others = (say, more = []) => later(() => el("div", { class: "door-links" },
      ways.google && googleFlavor(info) ? quiet("Use Google", () => google("reset", say), { ui: "signin.reset.google" }) : null,
      ...more, quiet(`I have a code from ${admin()}`, () => code({ as }), { ui: "signin.reset.code" })));
    facts.then(() => {
      if (!page.open) return;
      if (ways.email) {
        const f = ask({ key: "username", label: "Your email or username", autocomplete: "username", maxlength: "80", placeholder: "Your email", value: as, ui: "signin.reset.email" });
        const send = async () => {
          const who = f.value().trim();
          if (!who) return f.say("Type your email.");
          f.busy(true);
          try { await api.resetEmail(who); mailed(who); } catch (e) { f.say(whyNot(e)); } finally { f.busy(false); }
        };
        return show({
          label: "A new password", back: goBack, focus: f.input,
          body: [question({ title: "Forgot your password?", sub: "We send you a link to choose a new one.", field: f, onGo: send, under: [others((t) => f.say(t), [quiet(`No email? Ask ${admin()}`, () => askAdmin({ as: f.value().trim() || as }), { ui: "signin.reset.admin" })])] })],
        });
      }
      askAdmin({ as, goBack, others });
    });
  };
  const mailed = (who) => {
    const ok = button("Done", profile || first === "forgot" ? out : () => signin(who), { primary: true });
    show({ back: () => forgot({ as: who }), focus: ok, body: [question({ title: "Check your email", sub: `If there is a profile with ${who}, a link is on its way. It works for 30 minutes.`, under: [ok] })] });
  };
  const askAdmin = ({ as = "", goBack = () => forgot({ as }), others = null }) => {
    const f = profile ? null : ask({ key: "username", label: "Your username or email", autocomplete: "username", maxlength: "80", placeholder: "Username or email", value: as });
    const wrong = el("p", { class: "ask-note", role: "alert" });
    const say = f ? (t) => f.say(t) : (t) => { wrong.textContent = t; };
    const go = f ? null : button(`Ask ${admin()}`, () => send(), { primary: true, ui: "signin.reset.admin" });
    const send = async () => {
      const who = f ? f.value().trim() : "";
      if (f && !who) return f.say("Type your username or email.");
      if (f) f.busy(true); else go.disabled = true;
      try { const r = profile ? await api.resetRequestFor(profile.id, "") : await api.resetRequest(who, ""); waiting({ as: who, ticket: r.ticket }); }
      catch (e) { say(whyNot(e)); }
      finally { if (f) f.busy(false); else go.disabled = false; }
    };
    show({
      label: "A new password", back: goBack, focus: f ? f.input : go,
      body: [question({ title: "Forgot your password?", sub: `${cap(admin())} gets a message. After a yes, you choose a new one right here.`, field: f, onGo: send, under: [go, f ? null : wrong, others ? others(say) : null] })],
    });
  };
  const waiting = ({ as, ticket }) => {
    const title = `${cap(admin())} has your message`;
    const line = el("p", { class: "door-wait", role: "status" }, el("i", { "aria-hidden": "true" }), "Waiting for a yes");
    show({ back: () => forgot({ as }), body: [question({ title, sub: "Keep this page open. When it's approved you choose a new password here.", under: [line, el("div", { class: "door-links" }, quiet(`I have a code from ${admin()}`, () => code({ as }), { ui: "signin.reset.code" }))] })] });
    const end = (text) => { line.textContent = text; line.classList.add("ended"); };
    const look = async () => {
      try {
        const s = await api.resetStatus(ticket);
        if (s.status === "approved" && s.token) return newPassword({ token: s.token, name: s.name, as });
        if (s.status === "declined") return end(`${cap(admin())} said no to this one. Ask in person.`);
        if (s.status === "expired" || s.status === "used") return end("This has ended. Ask again if you still need it.");
      } catch {}
      if (page.open && line.isConnected) timer = setTimeout(look, document.hidden ? 15000 : 4000);
    };
    timer = setTimeout(look, 4000);
  };
  const code = ({ as = "" }) => {
    if (!profile && !as) {
      const f = ask({ key: "username", label: "Your username or email", autocomplete: "username", maxlength: "80", placeholder: "Username or email" });
      return show({ back: () => forgot({}), focus: f.input, body: [question({ title: "Who are you?", field: f, onGo: () => (f.value().trim() ? code({ as: f.value().trim() }) : f.say("Type your username or email.")) })] });
    }
    const f = ask({ key: "code", autocomplete: "one-time-code", maxlength: "12", autocapitalize: "characters", placeholder: "K7M4-Q2PX", class: "in code focusable" });
    const send = async () => {
      if (!f.value().trim()) return f.say("Type the code.");
      f.busy(true);
      try {
        const r = profile ? await api.resetWithCodeFor(profile.id, f.value()) : await api.resetWithCode(as, f.value());
        newPassword({ token: r.token, name: r.name, as });
      } catch (e) { f.say(whyNot(e)); } finally { f.busy(false); }
    };
    show({ back: () => forgot({ as }), focus: f.input, body: [question({ title: "The code", sub: `${cap(admin())} can give you one. It works once, for 30 minutes.`, field: f, onGo: send })] });
  };

  const newPassword = ({ token: t, name, as = "" }) => {
    let others = true;
    let sending = false;
    const f = ask({ key: "newPassword", type: "password", autocomplete: "new-password", isNew: true, personal: () => [name], go: "Save and sign in" });
    const sw = el("button", { type: "button", role: "switch", class: "switch focusable", "aria-checked": "true", "aria-label": "Sign out everywhere else" });
    const row = el("div", { class: "door-keep", onclick: () => { others = !others; sw.setAttribute("aria-checked", String(others)); } }, el("span", {}, "Sign out everywhere else"), sw);
    const send = async () => {
      if (sending) return;
      const bad = passwordProblem(f.value());
      if (bad) return f.say(bad);
      sending = true;
      f.busy(true);
      try { const pw = f.value(); await done(await api.resetComplete(t, pw, others, keepHere(profile ? profile.id : "")), pw); }
      catch (e) { f.say(whyNot(e)); }
      finally { sending = false; f.busy(false); }
    };
    show({
      label: "Choose a new password", back: first === "signin" ? () => signin(as) : out, focus: f.input,
      body: [question({ title: "Choose a new password", sub: name ? el("span", { dir: "auto" }, `For ${name}`) : null, hiddenName: as || name || "", field: f, onGo: send, under: [row] })],
    });
  };
  // From an emailed link (#/reset/<token>)
  const link = async () => {
    show({ body: [question({ title: "One moment" })] });
    try { newPassword({ token, name: (await api.resetCheck(token)).name }); }
    catch (e) { show({ back: out, body: [question({ title: "This link has ended", sub: "It works once, for 30 minutes.", under: [button("Get a new one", () => forgot(), { primary: true })] })] }); }
  };

  // ---------- Google ----------
  // In its own window where Google allows this address; else a code for another screen.
  const got = (r, say, pollId) => {
    if (r.reset) return newPassword({ token: r.reset.token, name: r.reset.name });
    if (r.user && r.profile) return done(r);
    if (r.signup) return signup({ pollId: r.pollId || pollId, email: r.signup.email, name: r.signup.name });
    say("Google didn't finish. Try again.");
  };
  const google = async (purpose, say) => {
    if (googleFlavor(info) === "web") {
      try { got(await googleWebFlow(purpose, keepHere()), say); } catch (e) { say(cap(e && e.message) || "Google didn't finish. Try again."); }
      return;
    }
    let start;
    try { start = await api.googleStartFor(purpose === "login" ? "signin" : purpose); } catch (e) { return say(whyNot(e)); }
    const goBack = () => (purpose === "signup" ? signup() : purpose === "reset" ? forgot() : signin());
    const trouble = (text) => { goBack(); setTimeout(() => { const n = page.node.querySelector(".ask-note"); if (n) n.textContent = text; }, 0); };
    const url = start.verificationUrl.replace(/^https?:\/\/(www\.)?/, "");
    const line = el("p", { class: "door-wait", role: "status" }, el("i", { "aria-hidden": "true" }), "This page goes on by itself");
    show({
      label: "Continue with Google", back: goBack,
      body: [question({ title: "Type this code at Google", sub: el("span", {}, "On your phone, open ", el("a", { class: "door-a focusable", href: start.verificationUrl, target: "_blank", rel: "noopener" }, url)), under: [el("p", { class: "door-code", "aria-label": [...start.userCode].filter((c) => c !== "-").join(" ") }, start.userCode), line] })],
    });
    const look = async () => {
      try { const r = await api.googlePoll(start.pollId, keepHere()); if (r.ok) return got(r, trouble, start.pollId); } catch (e) { return trouble(whyNot(e)); }
      if (page.open && line.isConnected) timer = setTimeout(look, 3000);
    };
    timer = setTimeout(look, 3000);
  };

  const last = state.authMode === "closed" ? ls.json(LAST) : null;
  if (view === "signup") signup();
  else if (view === "forgot") forgot();
  else if (view === "reset" && token) link();
  else if (view === "google" && came) { if (came.got) got(came.got, (t) => signin("", t)); else signin("", came.error); }
  else if (last && last.as && !skippable) password({ as: last.as, known: last });
  else signin();
});
