// Report a problem: one question, four answers and a line if you like. Everything the server
// would otherwise have to ask for (where you were, what was playing, which browser, the last
// client-side errors) goes along by itself.
import { el, icons, toast, openDialog, reducedMotion } from "./ui.js";
import { api } from "./api.js";
import { state } from "./state.js";
import { track, deviceClass } from "./usage.js";
import { netInfo, dataMode } from "./net.js";
import { trailTake, recentRequests, sessionMs } from "./trail.js";
import { safeRoute, short } from "./trail-core.js";
import { uaClass } from "./telemetry-core.js";

// A small ring of the last client errors — window errors, unhandled
// rejections, console.error calls — so a report carries what went wrong
// even when the viewer only saw "it didn't work".
const errors = [];
const remember = (msg) => {
  const line = `${new Date().toISOString().slice(11, 19)} ${String(msg).slice(0, 300)}`;
  errors.push(line);
  if (errors.length > 20) errors.shift();
};
window.addEventListener("error", (e) => remember(`${e.message} @ ${(e.filename || "").split("/").pop()}:${e.lineno}`));
window.addEventListener("unhandledrejection", (e) => remember(`rejection: ${e.reason && (e.reason.message || e.reason)}`));
{
  const orig = console.error.bind(console);
  console.error = (...args) => {
    try { remember(args.map((a) => (a && a.stack) || (typeof a === "object" ? JSON.stringify(a).slice(0, 200) : String(a))).join(" ")); } catch {}
    orig(...args);
  };
}

// The player registers what it's playing (and its start-up marks) so a
// report from inside it says which title and how it started.
let playing = null;
export const setPlayingContext = (ctx) => { playing = ctx; };

let version = null;
const versionP = api.version ? api.version().then((c) => { version = (c && c.version) || null; }).catch(() => {}) : Promise.resolve();

// (Get another version files its report with this whole context: replaceCopy.js → reportContext)
export const appVersion = () => versionP.then(() => version);

// ---------- what goes with a report besides the words ----------
// Every fact is asked for on its own and a failure is only a missing line:
// nothing here may stop a report from going.
const fact = (fn) => { try { const v = fn(); return v == null || v === "" ? undefined : v; } catch { return undefined; } };
const within = (p, ms) => Promise.race([Promise.resolve(p).catch(() => undefined), new Promise((r) => setTimeout(r, ms))]);
const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
// The other profiles' names never go in the trail (a toast saying who joined a party says "someone").
const otherNames = () => (state.profiles || []).filter((p) => p && p.name && (!state.profile || p.id !== state.profile.id)).map((p) => p.name);
const env = async () => {
  const [storage, cache] = await Promise.all([
    within(navigator.storage && navigator.storage.estimate ? navigator.storage.estimate().then((e) => (e && e.quota ? `${gb(e.usage || 0)} used of ${gb(e.quota)}` : undefined)) : undefined, 400),
    within(window.caches ? caches.keys().then((k) => k.filter((n) => /^aurora-/.test(n)).join(", ") || "none") : undefined, 400),
  ]);
  const ua = fact(() => uaClass(navigator.userAgent)) || {};
  const prefs = (state.profile && state.profile.prefs) || {};
  const c = fact(() => navigator.connection);
  return {
    app: "web",
    v: version || undefined,
    browser: ua.browser,
    os: ua.os,
    device: fact(deviceClass),
    screen: fact(() => `${screen.width}×${screen.height} @${Math.round((devicePixelRatio || 1) * 100) / 100}x`),
    viewport: fact(() => `${innerWidth}×${innerHeight}`),
    lang: fact(() => (navigator.languages && navigator.languages.length ? navigator.languages.slice(0, 3).join(", ") : navigator.language)),
    tz: fact(() => Intl.DateTimeFormat().resolvedOptions().timeZone),
    installed: fact(() => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true),
    sw: fact(() => {
      const sw = navigator.serviceWorker;
      if (!sw) return "not available";
      const ctl = sw.controller;
      return ctl ? `${ctl.state} (${short(new URL(ctl.scriptURL).pathname, 40)})` : "not in control";
    }),
    cache,
    storage,
    mem: fact(() => navigator.deviceMemory),
    cores: fact(() => navigator.hardwareConcurrency),
    saveData: fact(() => (c ? !!c.saveData : undefined)),
    dataMode: fact(dataMode),
    motion: fact(reducedMotion),
    subLang: fact(() => prefs.subLang),
    subsDefault: fact(() => (typeof prefs.subsDefault === "boolean" ? prefs.subsDefault : undefined)),
    audioLang: fact(() => prefs.audioLang),
    autoplayNext: fact(() => (typeof prefs.autoplayNext === "boolean" ? prefs.autoplayNext : undefined)),
    kids: fact(() => (state.profile && state.profile.kids ? true : undefined)),
    auth: fact(() => state.authMode),
    signedIn: fact(() => !!state.user),
    server: fact(() => location.origin),
    conn: fact(() => (c ? [c.effectiveType, c.downlink != null ? `${c.downlink} Mbit/s` : "", c.rtt != null ? `${c.rtt} ms` : ""].filter(Boolean).join(", ") : undefined)),
    socket: fact(() => (state.ws ? ["connecting", "open", "closing", "closed"][state.ws.readyState] : "none")),
    client: fact(() => state.clientId),
    up: fact(() => Math.round(sessionMs() / 1000)),
  };
};
// Everything a report sends besides the words: the old fields, and the
// trail, the facts, the player's state and the last request timings.
export const reportContext = async () => {
  await versionP;
  const sentAt = Date.now();
  const facts = await env().catch(() => null);
  let player = null;
  try { player = playing && playing.state ? playing.state() : null; } catch {}
  return {
    route: safeRoute(location.hash),
    title: playing ? playing.title : null,
    itemId: playing ? playing.id : null,
    ua: navigator.userAgent,
    viewport: `${innerWidth}×${innerHeight}`,
    online: navigator.onLine,
    net: (() => {
      const n = netInfo();
      return [n.tier, n.source, n.kbps != null ? `${n.kbps} kbit/s` : null, n.rtt != null ? `${n.rtt} ms` : null].filter(Boolean).join(" · ");
    })(),
    version,
    errors: errors.slice(),
    playMarks: playing && playing.marks ? playing.marks() : [],
    // the start-up of what is playing, step by step from the press (startline.js)
    startup: playing && playing.startup ? playing.startup() : null,
    // [report trail] what the viewer did before (trail.js), what this device is, what the player was doing
    profileId: state.profile ? state.profile.id : null,
    trail: trailTake({ sentAt, names: otherNames() }),
    env: facts,
    player,
    reqs: recentRequests(sentAt),
  };
};

const ANSWERS = ["It won't play", "It stops or stutters", "It's the wrong title", "Something else"];
// of: { id, title }: "something else" about one title was pressed already, so only the words are asked
export const showReportSheet = ({ hint = "", of = null } = {}) => {
  if (document.querySelector(".report")) return;
  let answer = of ? "Something else" : null;
  const about = of ? of.title : playing && playing.title;
  const box = el("textarea", { class: "in focusable", rows: 2, dir: "auto", "aria-label": "More about it", placeholder: of ? "What happened?" : about ? "Anything to add? (optional)" : "Which title? What did you see? (optional)" });
  const trouble = el("p", { class: "set-trouble", role: "status" });
  const picks = ANSWERS.map((label) => el("button", {
    type: "button", class: "line focusable", role: "radio", "aria-checked": "false", "data-ui": "report.answer",
    onclick: () => {
      answer = label;
      for (const [i, b] of picks.entries()) b.setAttribute("aria-checked", String(ANSWERS[i] === label));
      if (label === "Something else") { box.placeholder = "What happened?"; box.focus(); }
      ready();
    },
  }, el("span", { class: "line-words" }, el("b", {}, label)), el("span", { class: "tick", "aria-hidden": "true", html: icons.check })));
  // ("something else" says nothing by itself: it needs the line)
  const ready = () => { sendBtn.disabled = !answer || (answer === "Something else" && !box.value.trim()); };
  const send = async () => {
    const more = box.value.trim();
    const text = answer === "Something else" ? more : more ? `${answer}: ${more}` : answer;
    sendBtn.disabled = true;
    trouble.textContent = "";
    try {
      await api.report(`${text}${hint ? `\n\n(${hint})` : ""}`, of ? { ...(await reportContext()), title: of.title || null, itemId: of.id } : await reportContext(), state.profile ? state.profile.name : null);
      track("feat", { f: "report" });
      dlg.close();
      toast("Sent. You'll hear when it's fixed.");
    } catch (e) {
      trouble.textContent = (e && e.message) || "Couldn't send it. Try again in a moment.";
      sendBtn.disabled = false;
    }
  };
  const sendBtn = el("button", { type: "button", class: "btn btn-primary focusable", "data-ui": "report.send", disabled: true, onclick: send }, "Send");
  box.addEventListener("input", ready);
  const dlg = openDialog({
    title: "What went wrong?", sub: about || null, size: "s", cls: "pick-one report", focus: () => (of ? box : picks[0]),
    body: [
      of ? null : el("div", { role: "radiogroup", "aria-label": "What went wrong?" }, picks), box, trouble,
      el("p", { class: "set-hint" }, "Your last steps in Aurora and facts about this device go along. Nothing you typed, except a search."),
    ],
    actions: [sendBtn],
  });
};

// What you reported and the admin has since marked fixed: said once, on your next visit.
export const sayFixed = async () => {
  if (!state.profile || /^#\/(play|party)/.test(location.hash)) return;
  const { reports = [] } = await api.reportsFixed(state.profile.id).catch(() => ({}));
  if (!reports.length) return;
  const say = reports[0].text.split("\n")[0];
  toast(reports.length > 1 ? `${reports.length} things you reported are fixed. Thank you.` : `Fixed: “${say.length > 60 ? `${say.slice(0, 58)}…` : say}”. Thank you.`);
};
