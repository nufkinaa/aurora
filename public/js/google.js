// Google sign-in helpers shared by the login screen, the request-access form,
// and Preferences' "Connect Google". Two flavors, one picker:
//   web    — the normal popup every site uses (authorization-code redirect).
//            Needs a hostname Google can redirect to: localhost or a real
//            domain, never a raw LAN IP.
//   device — the "type this code on your phone" flow. Works anywhere; it's
//            what the TV uses, and the fallback for IP-address origins.
import { api } from "./api.js";
import { ls } from "./store.js";

export const googleFlavor = (info) => {
  if (!info) return null;
  const ipHost = /^(\d{1,3}\.){3}\d{1,3}$/.test(location.hostname);
  // (googleApp: the server says its web sign-in can come back to this
  // address — a real domain, or a private test instance's stand-in)
  if (info.googleWeb && (!ipHost || info.googleApp)) return "web";
  if (info.googleDevice) return "device";
  return null;
};

// What this browser has asked Google, until the answer is in: { here, intent, keep, back, at }.
// `here` is a word only this browser knows; the server hands the answer to nobody else.
const ASKED = "aurora-google";
const begin = (intent, keep) => {
  const here = Array.from(crypto.getRandomValues(new Uint8Array(24)), (b) => (b % 36).toString(36)).join("");
  const back = /^#\/google\//.test(location.hash) ? "#/" : location.hash || "#/";
  ls.setJson(ASKED, { here, intent, keep, back, at: Date.now() });
  return { here, url: `/api/auth/google/web-start?intent=${encodeURIComponent(intent)}&here=${here}` };
};
// An iPhone's Home Screen app has one window. A second one opens as a browser laid over the app,
// with no tie to the page that asked, and when Google comes back to Aurora's address iOS closes
// it and loads that address in the app: the page that asked is gone. So the app's own window goes
// to Google, and the answer finishes in a fresh page (#/google/<state>, main.js).
const oneWindow = () => navigator.standalone === true;

// That fresh page: -> { asked, got } or { asked, error }.
export const googleFinishHere = async (state) => {
  const asked = ls.json(ASKED) || {};
  ls.drop(ASKED);
  try { return { asked, got: await api.googleWebFinish(state, asked.keep, asked.here) }; }
  catch (e) { return { asked, error: (e && e.message) || "Google didn't finish. Try again." }; }
};

// Run the web flow in a window of its own (or in this one: then the page goes away and
// this never settles). Resolves with /web-finish's payload:
//   {ok, user, profile, profileToken}  — a known Google identity, signed in
//   {ok, linked, user}                 — intent "link" completed
//   {ok, signup: {email, name}, pollId} — verified but unknown → request access
export const googleWebFlow = (intent = "login", keep = undefined) =>
  new Promise((resolve, reject) => {
    const { here, url } = begin(intent, keep);
    const w = oneWindow() ? null : window.open(url, "aurora-google", "width=480,height=680,menubar=no,toolbar=no");
    // (also where the browser blocks a second window. Asked first whether Aurora is in reach:
    // this window has no way back from a page that did not come)
    if (!w) return void fetch("/api/ping", { cache: "no-store" }).then((r) => { if (!r.ok) throw 0; location.assign(url); }).catch(() => { ls.drop(ASKED); reject(new Error("Can't reach Aurora. Check your connection and try again.")); });
    let settled = false;
    let got = false;
    const cleanup = () => {
      ls.drop(ASKED);
      clearInterval(iv);
      window.removeEventListener("message", onMsg);
    };
    const finish = (fn, v) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn(v);
    };
    const onMsg = async (e) => {
      if (e.origin !== location.origin || !e.data || !e.data.auroraGoogle) return;
      got = true;
      try {
        finish(resolve, await api.googleWebFinish(e.data.auroraGoogle.state, keep, here));
      } catch (err) {
        finish(reject, err);
      }
    };
    // the popup closing without ever messaging us = the person bailed
    const iv = setInterval(() => {
      if (w.closed && !got) finish(reject, new Error("Google sign-in was closed."));
    }, 700);
    window.addEventListener("message", onMsg);
  });
