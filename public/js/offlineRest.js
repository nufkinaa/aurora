// With no connection, a page that needs the server rests: it does not fail, and it does not
// send the person Home without a word.
//
//   unreachable(err)        was that failure "Aurora is out of reach"?
//   restTitle(screen, …)    the page of a title that is not on this device (one that is has its
//                           page: offlinePage.js), and the one button that helps
//   restPlay(id)            the player's side: the copy on this device plays;
//                           with none, one calm line and back where you were
//   restBlank()             a screen that could not be built at all: the same
//                           resting page in its place — never a blank
//   away()                  is Aurora out of reach right now? (asked before
//                           the player opens on an answer the worker kept)
// Loaded only on those failure paths (a dynamic import).
import { el, toast, emptyState } from "./ui.js";
import { state, viewer } from "./state.js";
import { navigate, cameFrom } from "./router.js";
import * as offline from "./offline.js";

// A request that never got an answer: nobody was there (`net`, js/api.js), a
// fetch that failed, one that ran out of time. A refusal (a kids profile, a
// title that is gone) is an answer — not this.
export const unreachable = (err) =>
  navigator.onLine === false || !!(err && (err.net || err.timeout || (!err.status && err.name !== "AbortError")));

// what the app already knows of it without asking anybody
const known = (id) => {
  const lib = state.library;
  if (!lib) return null;
  return (lib.movies || []).find((x) => x.id === id) || (lib.shows || []).find((x) => x.id === id) || null;
};

export const restTitle = async (screen, { id, source = "library" } = {}) => {
  const entry = location.hash;
  const k = source === "library" ? known(id) : null;
  const title = (k && k.title) || null;
  const cover = (k && k.cover) || null;
  const go = (hash) => () => navigate(hash);
  const text = title ? "It isn't on this device, so it waits for the connection." : "This page waits for the connection.";
  const page = emptyState({
    title: title || "No connection", text, cls: "rest",
    action: [
      offline.available() ? { label: "What's on this device", ui: "saved.rest.open", onclick: go("#/downloads") } : null,
      { label: "Try again", ui: "saved.rest.retry", primary: !offline.available(), onclick: go(entry) },
    ].filter(Boolean),
  });
  if (cover) {
    const img = el("img", { class: "rest-pic", src: cover, alt: "" });
    img.onerror = () => img.remove();
    page.querySelector(".empty-arc").replaceWith(img);
  }
  screen.replaceChildren(page);
  const first = page.querySelector(".focusable");
  if (first && document.activeElement === document.body) { try { first.focus({ preventScroll: true }); } catch {} }
};

// A screen whose making failed because Aurora is out of reach, and that drew
// nothing: the resting page in its place. It goes when the next screen opens.
export const restBlank = () => {
  const app = document.getElementById("app");
  if (!app || app.querySelector(".screen, .player") || (app.innerText || "").trim()) return null;
  const host = app.querySelector(".route-host") || app;
  const screen = el("div", { class: "screen" });
  host.replaceChildren(screen);
  window.addEventListener("aurora-route-start", () => screen.remove(), { once: true });
  return restTitle(screen, { id: null, source: "page" });
};

// Is Aurora out of reach now? The device says so itself (no connection); when
// only the line at the bottom says so, one request that asks nothing settles it.
export const away = async () => {
  if (navigator.onLine === false) return true;
  if (!document.documentElement.classList.contains("net-off")) return false;
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 2500);
    const res = await fetch("/api/server-info", { method: "HEAD", cache: "no-store", signal: ctl.signal });
    clearTimeout(t);
    return !res.ok;
  } catch { return true; }
};

// The player was asked for a title and Aurora did not answer. True when this
// took care of it (the caller only returns).
export const restPlay = async (id) => {
  const entry = location.hash;
  const film = (await offline.listSavedFor(viewer()).catch(() => [])).find((c) => c.id === id);
  if (location.hash !== entry) return true;
  if (film) {
    // the copy on this device, in place of the page that could not open
    try { history.replaceState(null, "", `#/play/${id}?offline=1`); } catch {}
    navigate(`#/play/${id}?offline=1`);
    return true;
  }
  toast("No connection, and this one isn't on this device");
  if (cameFrom()) history.back();
  else navigate(offline.available() ? "#/downloads" : "#/");
  return true;
};
