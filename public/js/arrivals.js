// Downloads as they happen: the list is read for whoever is in, kept right by
// the live socket, drawn as the ring round your face, and said once when
// something you asked for is ready (from then on Home has it: "Ready to watch").
import { toast } from "./ui.js";
import { state, downloads } from "./state.js";
import { api } from "./api.js";
import { emit, onMessage } from "./ws.js";
import { playNext } from "./router.js";
import { paintBusy } from "./shell.js";
import { isNews } from "./news.js";
import { readyText } from "./readyNotice.js";
import { watchArrivals } from "./recommend.js";
import { ls } from "./store.js";

// Another version of yours that ended without you (it failed, or the admin took it back)
const replaceEndedLine = (job) => {
  if (!job || !job.replaces || !job.mine) return null;
  const name = job.title || "That title";
  if (job.status === "error") return `${name}: the other copy didn't come through. Yours stays.`;
  if (job.status === "declined") return `${name}: ${state.adminName} said no to another copy. Yours stays.`;
  if (job.status === "canceled" && job.canceledBy === "admin") return `${name}: ${state.adminName} stopped the other copy. Yours stays.`;
  return null;
};

const MOVING = ["pending", "approved", "downloading"];

// The ring: everything you asked for that is on its way. (The next episode,
// fetched ahead by itself, never lights it: nobody asked for it.)
const paint = () => {
  const moving = [...downloads.values()].filter((j) => j.mine && !j.smart && MOVING.includes(j.status));
  paintBusy({
    share: moving.length ? moving.reduce((s, j) => s + (j.progress || 0), 0) / moving.length : null,
    news: isNews(),
  });
};

// ---------- the number on the app's icon ----------
// Things that landed while the installed app was in the background.
let badgeN = 0;
const badge = (n) => {
  badgeN = n;
  try { (n ? navigator.setAppBadge?.(n) : navigator.clearAppBadge?.())?.catch?.(() => {}); } catch {}
};
const bumpBadge = () => { if (document.hidden) badge(badgeN + 1); };

// ---------- the list ----------
// "Mine" is decided by the server per profile, so it is read again when the
// profile changes. A read that failed is asked again by itself, and on the
// socket's welcome (whatever happened in between never reached this tab).
const RETRY_MS = [3000, 8000, 20000, 30000];
let readFor; // the profile the list was read for
let failed = false;
let tries = 0;
let timer = 0;
const pidNow = () => (state.profile ? state.profile.id : null);
const listOf = (res) => (Array.isArray(res) ? res : res.downloads || []);
const heard = (ok) => { state.downloadsFailed = !ok; emit({ type: "downloads_read", ok }); };

const read = async () => {
  const pid = pidNow();
  if (!pid || (pid === readFor && !failed)) return; // (at the door there is nobody to read it for)
  readFor = pid;
  askedAt = Date.now();
  clearTimeout(timer);
  try {
    const list = listOf(await api.downloads(pid));
    if (pidNow() !== pid) return;
    tries = 0;
    const late = failed;
    failed = false;
    // (after a failure an open page hears each one as it hears a reconnect)
    if (late) for (const job of list) emit({ type: "download_update", job, caughtUp: true });
    else for (const j of list) downloads.set(j.id, j);
    paint();
    heard(true);
  } catch {
    readFor = undefined;
    failed = true;
    if (!state.downloadsFailed) heard(false);
    timer = setTimeout(read, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
  }
};
let askedAt = 0;
const catchUp = async () => {
  const pid = pidNow();
  if (!pid) return;
  askedAt = Date.now();
  try {
    const list = listOf(await api.downloads(pid));
    if (pidNow() !== pid) return;
    readFor = pid;
    failed = false;
    tries = 0;
    if (state.downloadsFailed !== false) heard(true);
    const ids = new Set(list.map((j) => j.id));
    for (const id of [...downloads.keys()]) if (!ids.has(id)) emit({ type: "download_removed", id });
    for (const job of list) emit({ type: "download_update", job, caughtUp: true });
  } catch {}
};

// Somebody looks at the list (the Downloads page opened, the app brought back to it): it is
// asked for again. A phone that slept has missed what the socket said meanwhile, and hears
// only half a minute later that the socket is dead.
export const lookAgain = () => { if (readFor !== undefined && Date.now() - askedAt > 5000) catchUp(); };

const pushOn = () => ls.get("aurora-push") === "1";
// A film is on: a finished download may say one quiet line, nothing more.
const watching = () => !!document.querySelector(".player");

// `caughtUp`: from a list read after a gap, not live. state.waitingFor: the
// title page that shows it getting ready starts it by itself (screens/title.js),
// for who is looking at it: with the page behind a sheet or another tab it is said here
const pageStarts = (job) => job.id === state.waitingFor && document.visibilityState === "visible" && !document.querySelector(".ui-overlay:not(.leaving)");
const onUpdate = ({ job, caughtUp }) => {
  if (!job) return;
  const was = downloads.get(job.id);
  if (!caughtUp && was && was.status !== job.status) {
    const ended = replaceEndedLine(job); // another version that ended without you
    if (ended) toast(ended);
  }
  const landed = was && job.status === "done" && job.libraryId && job.mine && !job.smart && !job.seenAt && !pageStarts(job) && !(was.status === "done" && was.libraryId);
  downloads.set(job.id, job);
  paint();
  // (the server's words, the same on the TV and the phone; the person can
  // switch the notice off: Settings, "Tell me when it's ready")
  const on = ((state.profile && state.profile.prefs) || {}).readyNotice !== false;
  const text = landed ? readyText(job, on) : null;
  if (!text) return;
  if (on) bumpBadge();
  const name = job.label || job.title;
  if (watching()) toast(on && !job.langLine ? `${name} is ready` : text, null, null, { quiet: true });
  else toast(text, null, { label: "Play", onClick: () => playNext(`#/play/${job.libraryId}`) });
  try {
    // (with Web Push on, the server's own notification is the one)
    if (on && document.hidden && !pushOn() && ls.get("aurora-notify-ready") === "1" && "Notification" in window && Notification.permission === "granted") {
      const n = new Notification("Ready to watch", { body: name, tag: `aurora-ready-${job.id}` });
      n.onclick = () => { window.focus(); playNext(`#/play/${job.libraryId}`); n.close(); };
    }
  } catch {}
};

export const watchDownloads = () => {
  read();
  addEventListener("aurora-profile", (e) => {
    paint();
    // (Children mode went on or off: the same person, another list)
    if (e.detail && e.detail.relist && pidNow() === readFor) catchUp();
    else read();
  });
  addEventListener("aurora-news", paint);
  addEventListener("hashchange", () => setTimeout(() => { read(); paint(); }, 0));
  let welcomes = 0;
  onMessage("welcome", () => { if (++welcomes > 1 || failed) catchUp(); });
  onMessage("download_update", onUpdate);
  onMessage("download_removed", ({ id }) => { if (id && downloads.delete(id)) paint(); });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) badge(0); });
  if (!document.hidden) badge(0);
  watchArrivals(); // somebody recommended something to you
  onMessage("household_recs", (msg) => { if (state.profile && (!msg || !msg.profile || msg.profile === state.profile.id)) bumpBadge(); });
};
