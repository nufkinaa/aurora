// What "on this device" is called and looks like, in one place, and the news of it: a copy
// that landed, the next episode kept ready, minutes delivered to the server. Read-only over
// js/offline.js, which does the saving.
import { icons, toast } from "./ui.js";
import { viewer } from "./state.js";
import * as offline from "./offline.js";
import { ls } from "./store.js";

export const PLACE = "On this device";
export const deviceIcon = icons.downloadDevice;
// The file itself (into the computer's own folder, not a copy inside Aurora)
export const fileIcon =
  '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.500 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8.500z"/><path d="M13.500 3v5.500H19"/><path d="M12 11.300v5.900m-2.600-2.500 2.600 2.600 2.600-2.600"/></svg>';

// ---------- the words ----------
export const pctOf = (p) => Math.max(0, Math.min(100, Math.round((Number(p) || 0) * 100)));
export const ACTIVE = (st) => st === "queued" || st === "preparing" || st === "saving" || st === "retrying";
// st: a state of offline.stateOf() (or null: not here). pct 0..1.
export const words = (st, pct = 0, why = null) => {
  switch (st) {
    case "saved": return PLACE;
    case "saving": return `${pctOf(pct)}%`;
    case "preparing": return "Getting ready";
    case "queued": return "Waiting";
    case "retrying": return "Waiting for the connection";
    case "paused": return why === "wifi" ? "Waiting for Wi-Fi" : "Paused";
    case "failed": return "Try again";
    case "waiting": return "When it's ready";
    default: return "Download";
  }
};
// Why a copy did not land, in one line a person can act on.
export const failWords = (error) => (/room/i.test(error || "") ? "Not enough room on this device" : /address/i.test(error || "") ? "Needs the secure address of Aurora" : "It didn't download");

// ---------- the mark ----------
const GLYPH = { saved: icons.check, paused: icons.pause, failed: icons.warn };
export const setMark = (node, st) => {
  if (node.dataset.state !== st) { node.dataset.state = st || "none"; node.innerHTML = GLYPH[st] || deviceIcon; }
  return node;
};
// <i class="dev-mark" data-state>: decoration; what carries it says the state in words
export const mark = (st = "none", _pct = 0, cls = "") => {
  const node = document.createElement("i");
  node.className = "dev-mark" + (cls ? " " + cls : "");
  node.setAttribute("aria-hidden", "true");
  return setMark(node, st);
};

// ---------- who is looking (Children mode sees its own copies only) ----------
let index = null; // offline.js's live Map id -> copy
const mine = (copy) => { const w = viewer(); return !w || !w.kids || (copy && copy.profileId === w.id); };
let indexed = null;
export const whenIndexed = () =>
  indexed || (indexed = offline.refreshIndex().then((map) => (index = map)).catch(() => { indexed = null; return index; }));
// The copy of one title this person may see here (the slim row), or null.
export const copyHere = (id) => { const c = index && index.get(id); return c && mine(c) ? c : null; };
// What a title is called in a line: "Show S1 E2" or the film's name.
export const nameOf = (item) => (item && item.showTitle && item.season != null ? `${item.showTitle} S${item.season} E${item.episode}` : (item && item.title) || "It");

// ---------- removing, with Undo ----------
// The copies leave the screen at once; the bytes go when the line with Undo is gone, or when
// the page is left. leaving(id): is it on its way out? keepCopies(ids): it stays after all.
const UNDO_MS = 5800; // as long as the line is up (ui.js toast)
const out = new Map(); // id -> the batch it leaves with
const outSubs = new Set();
const tellOut = () => { for (const fn of [...outSubs]) { try { fn(); } catch {} } };
export const leaving = (id) => out.has(id);
export const onLeaving = (fn) => { outSubs.add(fn); return () => outSubs.delete(fn); };
const settle = async (b) => {
  clearTimeout(b.timer);
  for (const id of b.ids.filter((x) => out.get(x) === b)) {
    await offline.removeSaved(id).catch(() => {});
    out.delete(id);
  }
  tellOut();
};
if (typeof window !== "undefined") window.addEventListener("pagehide", () => { for (const b of new Set(out.values())) settle(b); });
export const keepCopies = (ids) => { for (const id of ids) out.delete(id); tellOut(); };
export const removeCopies = (ids, say = null) => {
  const b = { ids: [...ids], timer: 0 };
  if (!b.ids.length) return;
  b.timer = setTimeout(() => settle(b), UNDO_MS);
  for (const id of b.ids) out.set(id, b);
  tellOut();
  if (say) toast(say, null, { label: "Undo", onClick: () => keepCopies(b.ids) });
};

// The pictures of what is here: the worker keeps every poster it is asked for (sw.js, /img/*),
// so each is asked for once while there is a connection; after the page settled, one at a time.
const kept = new Set();
const keepCover = async (url) => {
  if (!url || kept.has(url) || navigator.onLine === false || !url.startsWith("/img/")) return;
  kept.add(url);
  try { if (!(await caches.match(url))) await fetch(url); } catch { kept.delete(url); }
};
const keepCovers = async () => {
  let n = 0;
  for (const c of index ? [...index.values()] : []) if (c && c.cover && n++ < 80) await keepCover(c.cover);
};

// ---------- a copy landing: one line says so, with the press that plays it ----------
const before = new Map(); // id -> { state, title } of the saves seen last time
// ids that land as part of a batch: the batch says it once
export const hush = new Set();
const auto = new Set(); // the ones "Keep the next episode with me" started
let note = null; // the last line said, and how many it speaks of
const landed = (id, title) => {
  keepCover((copyHere(id) || {}).cover);
  if (hush.has(id) || (location.hash || "").startsWith(`#/play/${id}`)) return;
  const own = auto.delete(id);
  if (!location.hash.startsWith("#/downloads")) { // (there, its picture appears)
    const n = note && note.node.isConnected && !note.node.classList.contains("hide") ? note.n + 1 : 1;
    if (n > 1) note.node.remove();
    note = { n, node: n > 1
      ? toast(`${n} downloads are on this device`, mark("saved"), { label: "Open", onClick: () => { location.hash = "#/downloads"; } })
      : toast(`${title || "It"} is on this device`, mark("saved"), { label: "Play", onClick: () => { location.hash = `#/play/${id}?offline=1`; } }) };
  }
  const c = copyHere(id);
  if (!own && c && c.showId && c.episode != null) setTimeout(nudgeNext, 6200);
};
const titleOf = (j) => (j.item && j.item.showTitle ? nameOf(j.item) : j.title) || (j.item && j.item.title) || "";
const watchLandings = () => {
  const now = new Map(offline.listJobs().map((j) => [j.id, { state: j.state, title: titleOf(j) }]));
  const said = new Set();
  for (const [id, was] of before) if (!now.has(id) && ACTIVE(was.state) && offline.savedNow(id)) { said.add(id); landed(id, was.title); }
  // (this starts in an idle moment after the first screen: the ones that landed before it)
  for (const l of offline.takeLandings()) if (!said.has(l.id) && !now.has(l.id) && offline.savedNow(l.id)) { said.add(l.id); landed(l.id, titleOf(l)); }
  before.clear();
  for (const [id, v] of now) before.set(id, v);
};

// Offered once on a device, when an episode lands and the switch is off; never over something
// playing or an open sheet (the next landing offers it then).
const NUDGE_KEY = "aurora-offline-next-asked";
const nudgeNext = () => {
  if (document.querySelector("#app .player, .ui-overlay:not(.leaving), .modal-backdrop:not(.leaving)")) return;
  if (offline.smartNext.get() || ls.get(NUDGE_KEY)) return;
  if (!ls.set(NUDGE_KEY, "1")) return; // (it could not be remembered: it would be asked for ever)
  toast("Keep the next episode with you from now on?", null, { label: "Yes", onClick: () => { offline.smartNext.set(true); toast("Finish one, and the next one downloads", null, null, { quiet: true }); } });
};

// Minutes watched with no line were kept here and reached the server now: said once, quietly.
let lastDelivered = 0;
export const delivered = (n) => {
  if (!(n > 0) || Date.now() - lastDelivered < 60000) return;
  lastDelivered = Date.now();
  toast("Connected again. Where you stopped is saved.", null, null, { quiet: true });
};

let started = false;
// ---------- no connection: what can't play now rests (html.net-off, lists.css) ----------
const isHere = (item) => !item || !!copyHere(item.id) || (index ? [...index.values()] : []).some((c) => mine(c) && ((c.showId && (c.showId === item.id || c.showId === item.showId && !item.episode)) || (c.imdbId && c.imdbId === item.imdbId && (c.season == null || item.type === "show"))));
let resting = null;
const rest = () => {
  const app = document.getElementById("app");
  const root = document.documentElement;
  if (resting || !app) return;
  const look = () => {
    if (!root.classList.contains("net-off")) { resting.disconnect(); resting = null; return; }
    for (const c of app.querySelectorAll(".card")) if (c._item) c.toggleAttribute("data-rest", !isHere(c._item));
  };
  resting = new MutationObserver(look); // (rows are built as they are scrolled to)
  resting.observe(app, { childList: true, subtree: true });
  resting.observe(root, { attributes: true, attributeFilter: ["class"] });
  whenIndexed().then(look, look);
};
export const start = () => {
  if (started) return;
  started = true;
  addEventListener("aurora-net-off", rest);
  if (document.documentElement.classList.contains("net-off")) rest();
  if (!offline.available()) return;
  let timer = 0;
  offline.onJobs(() => { if (!timer) timer = setTimeout(() => { timer = 0; watchLandings(); }, 120); });
  whenIndexed().then(() => {
    watchLandings();
    if (index && index.size) setTimeout(() => (window.requestIdleCallback || ((fn) => fn()))(() => { keepCovers(); }), 6000);
  });
  offline.smartNext.on((e) => {
    const n = e && e.next;
    if (!n) return;
    const name = n.showTitle && n.season != null ? `${n.showTitle} S${n.season} E${n.episode}` : n.title || "The next episode";
    if (e.type === "saving") { if (n.id) auto.add(n.id); toast(`Downloading ${name} for you`, null, null, { quiet: true }); }
    else if (e.type === "wished") toast(`${name} isn't here yet. It downloads when it is.`, null, null, { quiet: true });
    else if (e.type === "failed") toast(`Couldn't download ${name}`, null, { label: "Open", onClick: () => { location.hash = "#/downloads"; } });
  });
};

// The size question (js/offlinePicker.js), loaded when somebody downloads something.
export const pickSize = (options, opts = {}) => import("./offlinePicker.js").then((m) => m.pickOfflineQuality(options, opts));
