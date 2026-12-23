// Settings, Devices: your TVs, what they and this device do by themselves, and who is signed in
// as you.
import { el, toast, promptSheet, confirmSheet } from "../ui.js";
import { state } from "../state.js";
import { api, setAuthToken } from "../api.js";
import { rememberProfile } from "../store.js";
import { untilLeave } from "../router.js";
import { dataMode, setDataMode } from "../net.js";
import * as remote from "../remote.js";
import { showReportSheet } from "../report.js";
import { goLine, switchLine, choiceLine, part, later, prefNow, savePref, sinceWords, hasYou } from "./lines.js";

const installed = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;

// ---------- your TVs ----------
const tvPart = () => {
  const list = el("div", {});
  const paint = () => {
    const tvs = remote.getDevices().filter((d) => d.kind === "tv" || d.wall);
    list.replaceChildren(...tvs.map((d) => goLine({ label: d.name, note: remote.deviceLine(d).replace(/^Ready$/, "On"), value: "Remote", to: `#/remote/${encodeURIComponent(d.deviceId)}`, ui: "settings.tv" })));
  };
  paint();
  untilLeave(remote.onDevices(paint));
  // "Automatic" is one word for two settings the TV app reads (the person's, on every TV)
  const rate = switchLine({ label: "Match the movie's frame rate", note: "Slow camera moves stay smooth. The screen goes dark for a second when a movie starts.", on: prefNow("matchFrameRate", "auto") !== "off", ui: "settings.tvauto", set: (on) => savePref({ matchFrameRate: on ? "auto" : "off" }) });
  const surround = switchLine({ label: "Surround sound", note: "Dolby and DTS go to your TV or soundbar as they are.", on: prefNow("surround", "auto") !== "stereo", ui: "settings.tvauto", set: (on) => savePref({ surround: on ? "auto" : "stereo" }) });
  const own = el("div", { class: "set-under" }, rate, surround);
  const auto = prefNow("matchFrameRate", "auto") !== "off" && prefNow("surround", "auto") !== "stereo";
  own.hidden = auto;
  return part("Your TVs", list,
    goLine({ label: "Sign in a TV", note: "Type the code the TV shows.", to: "#/pair", ui: "settings.pair" }),
    !installed() && goLine({ label: "Get the apps", note: "For your TV, phone and computer.", to: "/install", ui: "settings.apps" }),
    switchLine({ label: "Automatic picture and sound", note: "Your TVs pick what suits them.", on: auto, ui: "settings.tvauto", set: async (on) => {
      own.hidden = on;
      if (!on) return;
      await savePref({ matchFrameRate: "auto", surround: "auto" });
      rate.set(true); surround.set(true);
    } }), own);
};

// ---------- this device ----------
const thisPart = () => part("This device",
  remote.targetAllowed() && goLine({ label: "Name", value: remote.deviceName(), ui: "settings.devname", do: async (line) => {
    const v = await promptSheet({ title: "This device's name", text: "Your phone calls it this.", value: remote.deviceName(), placeholder: remote.defaultDeviceName(), ok: "Save" });
    if (v) { remote.setDeviceName(v); line.show(remote.deviceName()); }
  } }),
  remote.targetAllowed() && switchLine({ label: "Let my phone play here", note: "Start and control movies on this device from your phone.", on: remote.targetEnabled(), ui: "settings.target", set: (on) => remote.setTargetEnabled(on) }),
  choiceLine({
    label: "Internet use", ui: "settings.internet", value: dataMode, set: setDataMode,
    options: [["auto", "Automatic", "Lighter only when your line is slow"], ["saver", "Use less", "Smaller pictures and lighter video, always"], ["full", "Best picture", "Never lighter, even if it has to wait"]],
  }));

// ---------- signed in as you ----------
// One line per device: a browser that signed in many times is one device to a person.
const FIRST = 5;
const labelOf = (s) => {
  const d = s.device;
  if (!d || typeof d !== "object") return String(d || "") || "Another device";
  if (s.kind === "tv") return "Aurora on a TV";
  const os = d.os && d.os !== "Other" ? d.os : "";
  if (s.kind === "phone") return `Aurora app${os ? ` on ${os}` : ""}`;
  const where = os || (d.device && d.device !== "Other" ? d.device : "");
  return d.browser && d.browser !== "Other" ? `${d.browser}${where ? ` on ${where}` : ""}` : where || "Another device";
};
const groupSessions = (rows) => {
  const by = new Map();
  for (const s of rows) {
    const label = labelOf(s);
    const g = by.get(label) || { label, keys: [], at: 0, current: false };
    if (s.current) g.current = true; else g.keys.push(s.key);
    g.at = Math.max(g.at, s.lastSeenAt || 0);
    by.set(label, g);
  }
  return [...by.values()].sort((a, b) => b.current - a.current || b.at - a.at);
};
const signedIn = async () => {
  let rows = null;
  try { rows = (await api.accountSessions()).sessions || []; } catch {}
  if (!rows) return el("p", { class: "set-hint" }, "Couldn't read the list. Try again in a moment.");
  const box = el("div", {});
  let all = false;
  const paint = () => {
    const groups = groupSessions(rows);
    const lines = groups.slice(0, all ? groups.length : FIRST).map((g) => el("div", { class: "line" },
      el("span", { class: "line-words" }, el("b", {}, g.label), el("small", {}, g.current ? (g.keys.length ? `This one, and ${g.keys.length === 1 ? "another" : `${g.keys.length} others`} like it` : "This one") : `Last used ${sinceWords(g.at)}`)),
      g.keys.length > 0 ? el("button", { type: "button", class: "btn small quiet focusable", "data-ui": "settings.signout.one", "aria-label": g.current ? `Sign out the other ${g.label}` : `Sign out ${g.label}`, onclick: async (e) => {
        const b = e.currentTarget;
        b.disabled = true;
        try {
          for (const key of g.keys) await api.revokeSession(key);
          rows = rows.filter((r) => !g.keys.includes(r.key));
          paint();
        } catch { b.disabled = false; toast("Couldn't sign it out. Try again."); }
      } }, g.current ? `Sign out ${g.keys.length === 1 ? "the other" : "the others"}` : "Sign out") : null));
    box.replaceChildren(...lines, ...[
      !all && groups.length > FIRST && el("button", { type: "button", class: "btn small quiet focusable set-all", "data-ui": "settings.devices.all", onclick: () => { all = true; paint(); } }, `All ${groups.length}`),
      rows.length > 1 && goLine({ label: "Sign out everywhere else", danger: true, ui: "settings.signout.all", do: async () => {
        const sure = await confirmSheet({ title: "Sign out everywhere else?", text: "Your TVs, phones and other browsers will ask you to sign in again.", ok: "Sign out", cancel: "Not now", danger: true });
        if (!sure) return;
        try {
          const r = await api.signOutEverywhere(state.profile.id, state.clientId);
          // (every unlock token of the profile just ended, this tab's too)
          if (r.token) { state.token = r.token; setAuthToken(r.token); rememberProfile(state.profile.id, r.token); }
          rows = rows.filter((x) => x.current);
          paint();
          toast("Only this device is signed in now");
        } catch (e) { toast((e && e.message) || "Couldn't do that. Try again."); }
      } }),
    ].filter(Boolean));
  };
  paint();
  return box;
};

export const devices = async () => {
  const kid = !!state.profile.kids;
  const tvs = !kid && tvPart();
  if (tvs) await remote.firstDevices();
  return [
    tvs,
    thisPart(),
    !hasYou() && part("Help", // (on a phone and a tablet these two stand on You)
      goLine({ label: "What's new", to: "#/new", ui: "settings.whatsnew" }),
      goLine({ label: "Report a problem", ui: "you.report", do: () => showReportSheet() })),
    !kid && state.user && later(part("Signed in as you"), signedIn()),
  ];
};
