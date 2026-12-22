// The stage: the player's own layer over the page, with Back and the title on it from the first
// moment, the picture that stands in until the film is there, one line of news above the track,
// and the card for when a film will not play.
import { el, icons, artUrl } from "../ui.js";
import { horizon, rise } from "../horizon.js";
import { pushScope } from "../focus.js";
import { track } from "../usage.js";
import { reportError } from "../telemetry.js";
import { trail, trailToast } from "../trail.js";
import { ls } from "../store.js";

const HUB = "https://images.metahub.space";
const WORDS_AFTER_MS = 2000; // a start faster than this says nothing
const LONG_AFTER_MS = 14000;

export const button = (name, icon, ui, onclick, cls = "") =>
  el("button", { type: "button", "data-ui": ui, class: `pbtn focusable ${cls}`.trim(), html: icon, "aria-label": name, title: name, onclick });

export const addStage = (player) => {
  const name = el("div", { class: "player-name", dir: "auto" });
  const sub = el("div", { class: "player-sub", dir: "auto" });
  const top = player.topBar = el("div", { class: "player-top" },
    el("button", { type: "button", "data-ui": "player.back", class: "pbtn focusable player-back", html: icons.back, "aria-label": "Back", onclick: () => player.exit() }),
    el("div", { class: "player-title" }, name, sub));
  const ring = el("div", { class: "player-ring", "aria-hidden": "true" });
  const overlay = player.overlay = el("div", { class: "player waiting" }, ring, top);

  // Who and what: the show and "S3 E5 · Memory", or the film.
  player.paintTitle = () => {
    const { item, isEpisode, localEpisode } = player;
    name.textContent = (isEpisode || localEpisode ? item.showTitle : item.title) || "";
    const own = item.title && !/^Episode \d+$/.test(item.title) ? item.title : "";
    const at = isEpisode ? `S${item.season} E${item.episode}` : localEpisode ? item.epCode : "";
    sub.textContent = at ? [at, own].filter(Boolean).join(" · ") : item._local ? "On this device" : "";
    // (this plays from the device itself: the "No connection" line has nothing to say over it)
    if (item._offline || item._local) overlay.dataset.here = "1";
  };

  // ---------- until the film is there ----------
  const line = el("div", { class: "wait-line", role: "status" });
  // (a film that plays while it is still being fetched says how far that is: torrent.js)
  player.torrentStatus = el("div", { class: "torrent-status hidden", role: "status" }, el("b", { class: "torrent-status-title" }), el("span", { class: "torrent-status-sub" }));
  const art = el("div", { class: "wait-art" });
  const sky = el("div", { class: "wait-sky over-horizon" }, art);
  const edge = el("div", { class: "wait-edge" }, horizon(0));
  const say = el("div", { class: "wait-say" }, line);
  const wait = el("div", { class: "player-wait" }, sky, edge, say);
  overlay.prepend(wait);
  // The title's own picture, the one the page before this showed (so it is there at once).
  player.paintArt = () => {
    const { item } = player;
    const id = (/tt\d+/.exec(String(item.imdbId || item.seriesKey || "")) || [])[0];
    const w = Math.min(1920, Math.ceil(Math.max(innerWidth, (innerHeight * 16) / 9) / 80) * 80);
    const tries = [id && `${HUB}/background/${w * Math.min(2, devicePixelRatio || 1) > 1280 ? "large" : "medium"}/${id}/img`, item.backdrop, item.cover || item.poster]
      .filter((u) => u && !u.startsWith("/img/still/")); // (a still is cut out of the film: the same disk the start is reading)
    if (item._local || !tries.length) return;
    const img = el("img", { alt: "", decoding: "async", fetchpriority: "low" });
    const next = () => { const src = tries.shift(); if (src) img.src = artUrl(src, w); else img.remove(); };
    img.addEventListener("error", next);
    img.addEventListener("load", () => img.classList.add("in"));
    art.append(img);
    next();
    if (!id || (ls.json("aurora-nologo", []) || []).includes(id)) return;
    const logo = el("img", { class: "wait-logo", alt: "", decoding: "async", src: artUrl(`${HUB}/logo/medium/${id}/img`, 440) });
    logo.addEventListener("load", () => logo.classList.add("in"));
    logo.addEventListener("error", () => logo.remove());
    say.prepend(logo);
  };
  // Two seconds in: the sky begins to move, the light goes along the edge, and a line says why.
  const words = () => {
    if (player.errorCard || player.playBlocked || player.isTorrent || line.textContent) return;
    line.textContent = player.usingTranscode && player.currentV === "h264" ? "Preparing it for this screen" : "Getting it ready";
  };
  const slow = setTimeout(() => {
    if (player.exited || !wait.isConnected) return;
    sky.append(rise());
    edge.append(el("div", { class: "wait-light" }, el("div", {}, horizon(1, { sun: false }))));
    wait.classList.add("slow");
    words();
  }, WORDS_AFTER_MS);
  const long = setTimeout(() => {
    if (!player.exited && !player.errorCard && !player.playBlocked && !player.isTorrent) line.textContent = "This one takes longer than usual. Aurora is on it";
  }, LONG_AFTER_MS);
  player.stopWaiting = () => { clearTimeout(slow); clearTimeout(long); };
  const whenHere = [];
  player.waiting = () => overlay.classList.contains("waiting");
  player.whenHere = (fn) => (player.waiting() ? whenHere.push(fn) : fn());
  player.pictureIsHere = () => {
    player.stopWaiting();
    if (!player.waiting()) return;
    overlay.classList.remove("waiting");
    player.showControls();
    for (const fn of whenHere) fn();
    wait.classList.add("gone");
    setTimeout(() => wait.remove(), 400);
  };

  // The ring round the play button, and only for a wait one would notice (css: it comes late).
  player.busy = (on) => overlay.classList.toggle("busy", !!on);

  // ---------- one line of news ----------
  // "Start over", "Back to 41:10", "Your connection is slow…": bottom left above the track, four
  // seconds, one at a time, and it never takes the focus.
  const news = el("div", { class: "player-note", role: "status", "aria-live": "polite" });
  overlay.append(news, player.torrentStatus);
  let newsOff = null;
  player.note = (text, { label = null, run = null, ui = null, ms = 4000 } = {}) => {
    clearTimeout(newsOff);
    if (player.exited && text) return;
    if (text) trailToast(text); // [report trail] the words the viewer read
    news.replaceChildren(...[
      text ? el("span", {}, text) : null,
      text !== null && label ? el("button", { type: "button", "data-ui": ui, class: "note-act focusable", onclick: () => { player.note(null); run(); } }, label) : null,
    ].filter(Boolean));
    if (text !== null && ms) newsOff = setTimeout(() => player.note(null), ms);
    player.settle();
  };
  // News, the skip button and the next card stand just above the controls. On a narrow screen
  // there is one place for them: news goes on top of the other (css), and the subtitles above all.
  player.settle = () => {
    const other = [...overlay.querySelectorAll(".player-skipspot, .player-card")].reduce((h, n) => Math.max(h, n.offsetHeight), 0);
    overlay.style.setProperty("--over", `${other ? other + 10 : 0}px`);
    if (player.placeAllCues) player.placeAllCues();
  };
  player.clearNote = () => clearTimeout(newsOff);

  // ---------- it will not play ----------
  // What happened, in plain words, and the one thing to do about it. Back is where it always is.
  player.errorCard = null;
  const hideErrorCard = player.hideErrorCard = () => {
    if (player.errorCard) player.errorCard.remove();
    player.errorCard = null;
    overlay.classList.remove("failed");
  };
  // (`retry` null: nothing to try again, a file this browser cannot play)
  player.showErrorCard = (message, retry, { title = "The film stopped", back = "Back" } = {}) => {
    if (player.exited) return;
    reportError("media", "the player showed its error card"); // [analytics] that it happened, never the words on it
    trail("err", { w: "card", m: `${title}: ${message}` }); // [report trail] the words the viewer read
    hideErrorCard();
    if (player.closePanel) player.closePanel();
    player.busy(false);
    const go = retry
      ? el("button", { type: "button", "data-ui": "player.retry", class: "btn btn-primary focusable", onclick: () => {
        hideErrorCard();
        player.busy(true);
        track("feat", { f: "player_retry" });
        try { retry(); } catch {}
      } }, "Try again")
      : el("button", { type: "button", "data-ui": "player.back", class: "btn btn-primary focusable", onclick: () => player.exit() }, back);
    player.errorCard = el("div", { class: "player-error", role: "alert" }, el("h2", {}, title), el("p", {}, message), go);
    overlay.append(player.errorCard);
    overlay.classList.add("failed");
    setTimeout(() => { try { go.focus({ preventScroll: true }); } catch {} }, 0);
  };

  player.root.append(overlay);
  pushScope(overlay);

  // Back, from the first moment on: what lies on top closes first, then the player.
  player.onBack = (e) => {
    if (document.querySelector(".modal-backdrop:not(.leaving), .menu-wrap:not(.leaving), .look-notice-wrap, .person-wrap")) return; // a sheet owns Back
    e.preventDefault();
    if (player.closeTop && player.closeTop()) return;
    player.exit();
  };
  document.addEventListener("ui-back", player.onBack);
};
