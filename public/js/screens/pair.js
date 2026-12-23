// Sign in a TV. #/pair: type the code the TV shows. #/pair/:code, where the phone's camera lands
// from the QR on the TV: who is asking, and one press signs that TV in as you. On the door's
// night (js/door.js); a phone nobody is signed in on signs in first, on the same page.
import { el } from "../ui.js";
import { api } from "../api.js";
import { state } from "../state.js";
import { navigate } from "../router.js";
import { doorPage, ask, question, quiet, whyNot } from "../door.js";
import { showLoginScreen, inApp } from "./login.js";

// What a TV writes (src/lib/devicepair.js): six, without 0 O 1 I L
const CODE = /^[ABCDEFGHJKMNPQRSTUVWXYZ2-9]{6}$/;
const TOO_MANY = "Too many tries. Wait a few minutes, then try again.";

export const renderPair = async (root, params) => {
  const code = String(params.code || "").toUpperCase();
  root.append(el("div", { class: "screen" }));
  const home = () => navigate("#/");
  const page = doorPage({ cls: "narrow", label: "Sign in a TV", back: home, own: true });
  const button = (label, onclick, ui = null) => el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": ui, onclick }, label);
  const say = (title, sub, act, links = []) => page.set({ body: [question({ title, sub, under: [act, links.length ? el("div", { class: "door-links" }, links) : null] })], foot: [], focus: act });

  if (!code) {
    const f = ask({ key: "code", label: "The code on the TV", class: "in code focusable", maxlength: "6", placeholder: "K7M4Q2", autocapitalize: "characters" });
    f.input.addEventListener("input", () => { f.input.value = f.input.value.toUpperCase().replace(/[^A-Z0-9]/g, ""); });
    const go = async () => {
      const c = f.value();
      if (!CODE.test(c)) return f.say("The code is six letters and numbers.");
      f.busy(true);
      try { await api.devicePairDescribe(c); navigate(`#/pair/${c}`); }
      catch (e) { f.say(e && e.status === 429 ? TOO_MANY : e && e.status === 404 ? "No TV shows that code now. It changes every five minutes." : whyNot(e)); f.input.select(); }
      finally { f.busy(false); }
    };
    page.set({
      body: [question({ title: "Sign in a TV", sub: "Type the code on the TV's screen.", field: f, onGo: go })], focus: f.input,
      foot: [el("a", { class: "link-btn focusable", href: "/install#tv" }, "No Aurora on the TV yet?")],
    });
    return () => page.close();
  }

  const show = async () => {
    page.set({ body: [question({ title: "One moment" })] });
    let info = null;
    try { info = await api.devicePairDescribe(code); }
    catch (e) {
      if (e && e.status === 429) return say("Slow down a little", TOO_MANY, button("Back to Aurora", home));
      if (e && e.status !== 404) return say("Can't reach Aurora", "Check your connection, or give it a moment.", button("Try again", show));
    }
    if (!page.open) return;
    if (!info) return say("That code has ended", "A code lives five minutes. The TV has a new one by now.", button("Type the new code", () => navigate("#/pair")));
    if (info.approved) return say("Look at the TV", "It's signing in.", button("Done", home));
    if (!state.user) {
      return say("Who are you?", `Sign in, and the TV is next.${inApp()}`, button("Sign in", async () => {
        const r = await showLoginScreen({ skippable: true });
        if (r && r.user) { state.user = r.user; show(); }
      }));
    }
    const who = info.device ? [info.device.device, info.device.os].filter((x) => x && x !== "Other").join(", ") : "";
    const wrong = el("p", { class: "ask-note", role: "alert" });
    const yes = button("Yes, sign it in", async () => {
      yes.disabled = true;
      try { await api.devicePairApprove(code); say("Look at the TV", "It's signing in as you.", button("Done", home)); }
      catch (e) { wrong.textContent = whyNot(e); yes.disabled = false; }
    });
    page.set({ focus: yes, body: [question({
      title: "Sign this TV in?", sub: el("span", {}, `${who || "A TV"} shows this code. It gets in as `, el("bdi", {}, state.user.name || state.user.username), "."),
      under: [el("p", { class: "door-code", "aria-label": [...code].join(" ") }, code), yes, wrong, el("div", { class: "door-links" }, quiet("That's not my TV", home))],
    })] });
  };
  show();
  return () => page.close();
};
