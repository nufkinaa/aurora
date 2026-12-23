// Putting a title on this device: what a press does and what the button says meanwhile.
// The saving is js/offline.js; the size is asked once for ever (offlinePicker.js).
//
//   lookOf(id)            { st, pct, why, job, copy }: where a title stands here
//   pressDownload(item, anchor)   not here: it downloads. Here or on its way: a small menu
//   downloadLine(item)    the same as a line for a menu (menu.js)
//   saveButton(item, …)   a button that follows it by itself
//   onDownloads(fn)       something about any of it changed
//   saveSeveral(items)    several at one size, one after another
import { el, icons, toast } from "./ui.js";
import { openMenu } from "./menu.js";
import { navigate } from "./router.js";
import { isChild } from "./state.js";
import * as offline from "./offline.js";
import { mark, setMark, words, failWords, ACTIVE, pickSize, whenIndexed, copyHere, copyName, hush, removeCopies, leaving, onLeaving } from "./offlineUi.js";

const openPage = () => navigate("#/downloads");
export const lookOf = (id) => {
  const j = offline.jobFor(id);
  if (j && j.state) return { st: j.state, pct: j.pct || 0, why: j.why || null, job: j };
  const copy = !leaving(id) && copyHere(id);
  return copy ? { st: "saved", pct: 1, copy } : { st: null, pct: 0 };
};
export const onDownloads = (fn) => {
  const off = [offline.onJobs(fn), offline.onIndex(fn), onLeaving(fn)];
  whenIndexed().then(fn);
  return () => off.forEach((f) => f());
};

const sayFailure = (e, name) => {
  if (e && (e.name === "AbortError" || e.pause === "wifi")) return;
  if (e && e.name === "BusyElsewhere") return void toast(`${name} is downloading in another tab`);
  if (e && e.pause === "offline") return void toast(`No connection. ${name} carries on by itself when it's back.`);
  const line = failWords(e && e.message);
  toast(`${line === "It didn't download" ? `${name} didn't download` : line}`, null, { label: "Open", onClick: openPage });
};
const asking = new Set(); // the size question is up, or the save has not said anything yet
export const download = async (item, { again = false } = {}) => {
  if (asking.has(item.id)) return null;
  asking.add(item.id);
  try {
    const saved = await (again ? offline.retryJob(item.id, pickSize) : offline.saveItem(item, () => {}, pickSize));
    if (saved && saved.controlled === false) toast("Reload Aurora once before you go offline");
    return saved;
  } catch (e) {
    const j = offline.jobFor(item.id);
    if (!(j && j.state === "paused" && j.why === "user")) sayFailure(e, copyName(item));
    return null;
  } finally { asking.delete(item.id); }
};
// What can be done with one that is here or on its way.
export const linesOf = (item) => {
  const L = lookOf(item.id);
  const stop = { icon: icons.close, label: "Stop", do: () => offline.cancelJob(item.id), ui: "download.stop" };
  if (L.st === "saved") return [
    { icon: icons.play, label: "Play", do: () => navigate(`#/play/${item.id}?offline=1`), ui: "download.play" },
    { icon: icons.trash, label: "Remove from this device", do: () => removeCopies([item.id], `Removed ${copyName(item)}`), ui: "download.remove" }];
  if (ACTIVE(L.st)) return [{ icon: icons.pause, label: "Pause", do: () => offline.pauseJob(item.id), ui: "download.pause" }, stop];
  if (L.st === "paused" && L.why === "wifi") return [{ icon: icons.download, label: "Use mobile data this time", do: () => offline.letOnMobile(item.id), ui: "download.mobile" }, stop];
  if (L.st) return [{ icon: L.st === "failed" ? icons.replay : icons.play, label: L.st === "failed" ? "Try again" : "Carry on", do: () => download(item, { again: true }), ui: "download.again" }, stop];
  return [];
};
export const pressDownload = (item, anchor) => {
  const lines = linesOf(item);
  if (lines.length) openMenu(anchor, lines, { label: copyName(item), title: copyName(item) });
  else download(item);
};
export const downloadLine = (item, anchor = null) => {
  if (!offline.available() || isChild() || !item || !item.id) return null;
  const L = lookOf(item.id);
  return { icon: L.st === "saved" ? icons.check : icons.downloadDevice, label: L.st ? words(L.st, L.pct, L.why) : "Download", sub: L.st ? null : "To watch without internet", do: () => pressDownload(item, anchor || document.body), ui: "download.line" };
};

const LOOK = { ep: "icon-btn", rail: "icon-btn", menu: "menu-line", tool: "tool", hero: "btn" };
// variant "tool" (an icon over its word), "hero" (a button), "ep" (a bare icon), "menu" (a line)
export const saveButton = (item, { variant = "hero", ep = null, onLeave = null, ui = null, onPress = null } = {}) => {
  if (!offline.available() || !item || !item.id) return null;
  const name = ep ? ep.label : copyName(item);
  const m = mark("none");
  const word = variant === "ep" || variant === "rail" ? null : el("span", { class: variant === "menu" ? "menu-words" : null });
  const btn = el("button", { type: "button", "data-ui": ui || (variant === "ep" ? "detail.episode.offline" : "detail.offline"), class: `${LOOK[variant] || "btn"} focusable`, onclick: () => { if (onPress) onPress(lookOf(item.id).st); pressDownload(item, btn); } }, m, word);
  const paint = () => {
    const L = lookOf(item.id);
    setMark(m, L.st);
    btn.dataset.state = L.st || "none";
    btn.classList.toggle("on", L.st === "saved");
    const w = (variant === "menu" && L.st === "saving" ? "Downloading, " : "") + words(L.st, L.pct, L.why);
    if (word && word.textContent !== w) word.textContent = w;
    const say = L.st ? `${name}: ${L.st === "saving" ? `downloading, ${words(L.st, L.pct)}` : w}` : `Download ${name} to this device`;
    if (btn.getAttribute("aria-label") !== say) btn.setAttribute("aria-label", say);
  };
  paint();
  const off = onDownloads(paint);
  if (onLeave) onLeave(off);
  return btn;
};

// Several titles in a row, one after another. The size is asked once (unless `quality` is
// given); a language that was asked for the first one is the language of them all. One that is
// paused, stopped or fails does not end the others.
//   items      what offline.saveItem takes, in the order they are saved
//   onSize(q)  the size is known: the first one starts
// -> how many were saved. What stopped it is thrown, with e.done = that number.
export const saveSeveral = async (items, { signal = null, quality = null, onSize = null } = {}) => {
  let done = 0;
  let lang = null; // the language chosen for the first
  // what they come to together, for the size question
  const secs = items.map((it) => it.duration || 0);
  const times = secs[0] > 0 && secs.every((x) => x > 0) ? secs.reduce((a, b) => a + b, 0) / secs[0] : items.length;
  const choose = async (options) => {
    if (lang && options.askSound) {
      options.askSound = false;
      const at = options.audio.findIndex((t) => t && !t.commentary && t.language === lang);
      if (at >= 0) options.chosenAudio = at;
    }
    const asked = options.askSound;
    const q = quality ? offline.qualityLike(quality, options) : await pickSize(options, { times });
    if (q && onSize) { onSize(q); onSize = null; }
    if (q && asked) lang = (options.audio[options.chosenAudio] || {}).language || null;
    return q;
  };
  for (const it of items.slice(1)) offline.queueJob(it);
  for (const it of items) hush.add(it.id);
  try {
    for (const [i, it] of items.entries()) {
      if (i > 0 && !offline.jobFor(it.id)) continue; // (taken off the Downloads page meanwhile)
      let saved = null;
      try {
        saved = await offline.saveItem(it, () => {}, choose, signal);
      } catch (e) {
        if ((signal && signal.aborted) || /not enough room/.test((e && e.message) || "")) throw e;
        const end = await settled(it.id, signal); // paused: the rest waits with it
        if (end === "saved") done++;
        else if (end === "stop") throw e;
        continue;
      }
      if (!saved) break; // the question was closed
      done++;
    }
    return done;
  } catch (e) {
    if (e && typeof e === "object") e.done = done;
    throw e;
  } finally {
    // still waiting their turn after a stop, an error or a closed question: not coming
    for (const it of items) { const j = offline.jobFor(it.id); if (j && j.state === "queued") offline.dismissJob(it.id); }
    setTimeout(() => { for (const it of items) hush.delete(it.id); }, 1500);
  }
};
// One save that stopped inside a batch: "saved" (it carried on and finished), "gone"
// (stopped or failed: on to the next), "stop" (the whole batch was stopped).
const settled = (id, signal) => new Promise((resolve) => {
  let off = null;
  const look = () => {
    const j = offline.jobFor(id);
    const end = signal && signal.aborted ? "stop" : !j ? (offline.savedNow(id) ? "saved" : "gone") : j.state === "failed" ? "gone" : null;
    if (!end) return;
    if (off) off();
    resolve(end);
  };
  off = offline.onJobs(look);
  if (signal) signal.addEventListener("abort", look, { once: true });
  look();
});
// How a batch ended, in one line.
export const sayBatch = (done, e, { of = "", noun = "episode" } = {}) => {
  const n = (k) => `${k} ${noun}${k === 1 ? "" : "s"}${of}`;
  if (!e) return void (done && toast(done === 1 ? `${n(1)} is on this device` : `${n(done)} are on this device`, mark("saved"), { label: "Open", onClick: openPage }));
  if (e.name === "AbortError" || e.pause === "wifi") return;
  if (e.pause === "offline") return void toast("No connection. The rest carries on by itself when it's back.");
  toast(failWords(e.message) === "It didn't download" ? `Not all of them downloaded. ${n(done)} did.` : failWords(e.message), null, { label: "Open", onClick: openPage });
};
