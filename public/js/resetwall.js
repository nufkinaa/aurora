// A new password is due: the admin asked for one, or a profile that signs in with Google has none
// yet (`passwordSetup`). The server is what forces it (src/lib/resetgate.js); this page is the
// polite half, and there is no way past it: Back does nothing, a reload or a link comes straight
// back (main.js), and "Sign out" is the only other thing here.
//
// Who may save one: whoever knows the CURRENT password (a sign-in that has just typed it hands it
// over), or a session the server trusts without it (/api/auth/password/options).
import { api, setAuthToken } from "./api.js";
import { state } from "./state.js";
import { reconnect } from "./ws.js";
import { passwordProblem } from "./passrules.js";
import { doorPage, ask, question, quiet, whyNot, cap } from "./door.js";
import { rememberProfile, forgetProfile, keepHere } from "./store.js";
import { el } from "./ui.js";
import { reload } from "./back.js";

let up = null; // the one on screen: a second ask gets the same promise
export const resetWallUp = () => !!up;

// `profile`: { id, name } whose it is. `currentPassword`: the one just typed, or null. `token`:
// the (restricted) unlock to ask with where there is no session. -> { token, session, user,
// close() }: this device's fresh credentials. The page stays up for the door to open from
// (openDoor), or for close(). "Sign out" never answers: the page reloads.
export const showResetWall = ({ profile = {}, currentPassword = null, token = null, passwordSetup: setup = false } = {}) => {
  if (up) return up;
  if (token) setAuthToken(token);
  up = new Promise((resolve) => {
    let current = currentPassword || "";
    let trusted = setup; // the server wants no old one
    let sending = false;
    const page = doorPage({ cls: "narrow", label: "Choose a new password", onGone: () => { up = null; } });
    const foot = [quiet("Sign out", async () => {
      try { await api.logout(); } catch {}
      setAuthToken(null);
      forgetProfile(profile.id);
      reload();
    })];
    // (for password managers: the name this person signs in with)
    const as = profile.username || (state.user && state.user.profileId === profile.id && (state.user.username || state.user.email)) || profile.name || "";
    const name = profile.name || "you";

    const askOld = (error = "") => {
      const f = ask({ key: "currentPassword", type: "password", autocomplete: "current-password" });
      page.set({ foot, focus: f.input, body: [question({
        title: "Your password now", sub: el("span", {}, `${cap(state.adminName || "the admin")} asked for a new one for `, el("bdi", {}, name), ". First the one you have."), field: f, hiddenName: as,
        onGo: () => { if (!f.value()) return f.say("Type your password."); current = f.value(); askNew(); },
      })] });
      if (error) f.say(error);
    };
    const askNew = () => {
      const f = ask({ key: "newPassword", type: "password", autocomplete: "new-password", isNew: true, personal: () => [profile.name], go: "Save" });
      const send = async () => {
        if (sending) return;
        const pw = f.value();
        const bad = passwordProblem(pw);
        if (bad) return f.say(bad);
        if (current && pw === current) return f.say("That's the old password. Choose a different one.");
        sending = true;
        f.busy(true);
        try {
          const r = current
            ? await api.setPassword(profile.id, pw, current, state.clientId)
            : await api.changePassword(pw, undefined, false, state.clientId, keepHere(profile.id));
          // Everything the profile held before is gone; the answer is what this device goes on with
          // (kept the way an unlock keeps it, so a reload stays inside).
          const fresh = (r && r.token) || null;
          setAuthToken(fresh);
          rememberProfile(profile.id, fresh);
          if (r && r.user) state.user = r.user;
          reconnect(); // (the socket had connected as a stranger's)
          up = null;
          resolve({ token: fresh, session: (r && r.session) || null, user: (r && r.user) || null, close: () => page.close() });
        } catch (e) {
          const said = String((e && e.message) || "");
          if (/wrong password|current password is wrong/i.test(said)) { current = ""; return askOld("That's not it. Try again."); }
          if (e && e.field === "currentPassword") { trusted = false; return askOld(); }
          if (e && [401, 403, 404].includes(e.status)) { // finished on another device, or signed out again
            f.say("This sign-in has ended. One moment.");
            return setTimeout(() => reload(), 1800);
          }
          f.say(whyNot(e));
        } finally { sending = false; f.busy(false); }
      };
      page.set({ foot, focus: f.input, body: [question({
        title: setup ? "Choose a password" : "Choose a new password", hiddenName: as, field: f, onGo: send,
        sub: setup ? "You sign in with Google. A password lets you in where Google can't." : el("span", {}, `${cap(state.adminName || "the admin")} asked for a new one for `, el("bdi", {}, name), "."),
      })] });
    };
    if (current || trusted) askNew();
    else { // (asked before a question is drawn, so that it never changes under somebody's fingers)
      page.set({ foot });
      Promise.race([api.passwordOptions(), new Promise((r) => setTimeout(r, 3000))]).catch(() => null)
        .then((o) => { if (!page.open) return; trusted = !!o && !o.needsCurrent; trusted ? askNew() : askOld(); });
    }
  });
  return up;
};
