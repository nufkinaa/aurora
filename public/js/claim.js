// A name to sign in with, once per person (while the server moves to sign-ins, and from Settings
// for whoever has none): the username, a password if there never was one, and an email if wanted.
import { toast } from "./ui.js";
import { api } from "./api.js";
import { state } from "./state.js";
import { keepHere } from "./store.js";
import { passwordProblem } from "./passrules.js";
import { doorPage, ask, question, quiet, whyNot } from "./door.js";

// claimable: { suggestedUsername, hasPassword, name } from api.claimable
export const showClaim = (claimable, { profileId = state.profile && state.profile.id, onDone, onCancel } = {}) => {
  const said = { username: claimable.suggestedUsername || "", password: "", email: "" };
  let done = false;
  let sending = false;
  const page = doorPage({ cls: "narrow", label: "Your sign-in", back: () => page.close(), onGone: () => { if (!done && onCancel) onCancel(); } });
  const step = (spec, f, back) => page.set({ back, body: [question({ ...spec, field: f, hiddenName: said.username })], focus: f.input });

  const name = (error = "") => {
    const f = ask({ key: "username", autocomplete: "username", maxlength: "24", value: said.username, help: "Letters and numbers." });
    step({
      title: "Pick a username", sub: "You sign in with it from now on, on every device.",
      onGo: () => {
        said.username = f.value().trim();
        if (!said.username) return f.say("Type a username.");
        (claimable.hasPassword ? email : password)();
      },
    }, f, () => page.close());
    f.input.select();
    if (error) f.say(error);
  };
  const password = (error = "") => {
    const f = ask({ key: "newPassword", type: "password", autocomplete: "new-password", isNew: true, personal: () => [said.username, claimable.name], value: said.password });
    step({
      title: "Choose a password", sub: "You have none yet. It opens your profile and signs you in.",
      onGo: () => {
        said.password = f.value();
        const bad = passwordProblem(said.password);
        if (bad) return f.say(bad);
        email();
      },
    }, f, () => name());
    if (error) f.say(error);
  };
  const email = (error = "") => {
    const f = ask({ key: "email", type: "email", inputmode: "email", autocomplete: "email", maxlength: "80", placeholder: "you@example.com", value: said.email });
    const go = async () => {
      if (sending) return;
      sending = true;
      f.busy(true);
      try {
        const r = await api.claimAccount({
          profileId, username: said.username, email: said.email, keep: keepHere(profileId),
          ...(claimable.hasPassword ? {} : { password: said.password }),
        });
        const user = r.session ? r.user : null; // (not kept here: only this tab is in)
        state.user = user;
        done = true;
        toast(`From now on you sign in as ${r.user.username}`);
        if (onDone) await onDone(user);
        page.close();
      } catch (e) {
        const why = whyNot(e);
        if (/password/i.test(why)) password(why);
        else if (/email/i.test(why)) f.say(why);
        else if (e && e.status && e.status < 500 && e.status !== 429) name(why);
        else f.say(why);
      } finally { sending = false; f.busy(false); }
    };
    step({
      title: "Add your email", sub: "It gets you back in if you forget your password.",
      onGo: () => { said.email = f.value().trim(); if (!said.email) return f.say("Type your email, or press Not now."); go(); },
      under: [quiet("Not now", () => { said.email = ""; go(); })],
    }, f, () => (claimable.hasPassword ? name() : password()));
    if (error) f.say(error);
  };
  name();
};
export const showClaimModal = (claimable, onClaimed, opts = {}) => showClaim(claimable, { ...opts, onDone: onClaimed });
