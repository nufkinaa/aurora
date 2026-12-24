// The next episode: which one it is, the card that offers it at the credits, and going there.
import { el, icons, airDay, fmtAirDate } from "../ui.js";
import { api } from "../api.js";
import { refreshProgress } from "../state.js";
import { party, setPartyItem } from "../party.js";
import * as offline from "../offline.js";
import { localNext } from "../localplay.js";
import { track } from "../usage.js";
import { trail } from "../trail.js";
import { playerPrefs, sess } from "../store.js";
import { prestart } from "./start.js";

const COUNT_KNOWN_S = 8; // the credits were found: nothing is cut
const COUNT_GUESS_S = 15;
const AWAKE_MS = 2.5 * 3600 * 1000; // this long without a touch and it asks before going on
const RUN_KEY = "aurora-auto-run"; // { touch, to }: carried into what starts by itself

export const nameOf = (next, short = false) => {
  const at = next.epCode || (next.season != null ? `S${next.season} E${next.episode}` : "");
  const own = next.title && !/^Episode \d+$/.test(next.title) ? next.title : "";
  return short ? at : [at, own].filter(Boolean).join(" · ") || next.title || "";
};

export const addNext = (player) => {
  const { item, isTorrent, isEpisode, localEpisode, nextBtn, overlay } = player;
  // A streamed episode knows its show by the IMDb id; it has no show of the library.
  const isStreamEpisode = player.isStreamEpisode = !!(isTorrent && item.imdbId && item.season && item.episode);
  player.afterThis = null; // no next one yet, but it is known when: { season, episode, released }

  // ---------- is anyone there? ----------
  // The time of the last touch goes with what starts by itself, so a night of episodes adds up.
  {
    const run = sess.json(RUN_KEY, null);
    player.lastTouch = run && (run.to === item.id || run.to === player.asked) && run.touch ? run.touch : Date.now();
    sess.drop(RUN_KEY);
  }
  player.noteInput = () => { player.lastTouch = Date.now(); };
  player.asleep = () => !player.inParty() && Date.now() - player.lastTouch > AWAKE_MS;
  player.carryTouch = (to) => sess.setJson(RUN_KEY, { touch: player.lastTouch, to });

  const findNextEpisode = async () => {
    if (item._local) return localNext(item); // the next file of the same show, on this device
    // A saved copy: the next SAVED episode, with or without a server. None saved: the server is asked.
    if (item._offline) {
      const n = await offline.nextSaved(item).catch(() => null);
      if (n) return { ...n, _savedCopy: true };
    }
    if (!isEpisode && !isStreamEpisode) return null;
    // One rule for every app (src/media/nextep.js). On disk: it may start by itself. Not on
    // disk: offered, never started.
    const r = await api.nextEpisode(isEpisode ? { id: item.id } : { imdbId: item.imdbId, season: item.season, episode: item.episode, title: item.title, year: item.year });
    if (r && r.next) return r.next.kind === "library" ? r.next : { ...r.next, _stream: true };
    player.afterThis = (r && r.soon) || null;
    return null;
  };

  // The next one is about to be asked for: its record goes where the next player reads it, and
  // its first pieces are made ready. Library files only, once.
  let warmed = null;
  const warmNext = (next) => {
    if (!next || next._stream || next._savedCopy || isTorrent || item._offline || warmed === next.id) return;
    warmed = next.id;
    api.item(next.id, { low: true }).then((it) => { if (!player.exited && it) prestart(it, { low: true }); }).catch(() => {});
    refreshProgress().catch(() => {});
  };

  // ---------- the card ----------
  // Small, bottom right, over the credits. It never takes the focus from the film: Enter still
  // pauses, and N goes on.
  player.upNextEl = null;
  player.upNextShown = false;
  player.nextAtEnd = null; // the film ends before the count does: it goes on to this one then
  let counting = null;
  player.nextCard = ({ kicker, title, art = null, scene = false, count = 0, go, going = "Play", goUi = "player.upnext.play", icon = icons.play, stay = "Watch the credits", stayUi = "player.upnext.dismiss", onStay = null, big = false }) => { // data-ui
    const said = el("span", { class: "card-count", role: "timer" });
    const light = el("i");
    player.showCard(el("div", { class: `player-card upnext${big ? " big" : ""}` },
      art ? el("div", { class: "card-art" }, el("img", { src: art, alt: "", decoding: "async", onerror: (e) => e.target.parentNode && e.target.parentNode.remove() })) : null,
      el("div", { class: "next-words" }, el("small", {}, kicker), el("b", { dir: "auto" }, title), scene ? el("small", {}, "There is a scene after the credits") : null),
      el("div", { class: "card-do" },
        el("button", { type: "button", "data-ui": goUi, class: "btn btn-primary focusable", onclick: () => { player.noteInput(); go(false); } }, el("span", { class: "card-icon", "aria-hidden": "true", html: icon }), el("span", {}, going), count ? said : null),
        el("button", { type: "button", "data-ui": stayUi, class: "btn quiet focusable", onclick: () => { player.noteInput(); player.dismissUpNext(); if (onStay) onStay(); } }, stay)),
      count ? el("div", { class: "card-bar", "aria-hidden": "true" }, light) : null));
    if (!count) return;
    let left = count;
    said.textContent = String(left);
    light.style.transitionDuration = `${count}s`;
    requestAnimationFrame(() => requestAnimationFrame(() => { light.style.transform = "none"; }));
    counting = setInterval(() => {
      if (player.exited) return clearInterval(counting);
      if (player.panelOpen()) return; // (somebody is choosing something)
      left--;
      said.textContent = String(Math.max(0, left));
      if (left <= 0) go(true);
    }, 1000);
  };
  player.dismissUpNext = () => {
    clearInterval(counting);
    player.nextAtEnd = null;
    if (!player.upNextEl) return;
    player.upNextEl.remove();
    player.upNextEl = null;
    player.settle();
  };
  player.showCard = (card) => {
    player.dismissUpNext();
    player.upNextEl = card;
    overlay.append(card);
    player.settle();
  };
  // Two and a half hours without a touch: it waits to be asked.
  player.stillThere = (go) => {
    track("feat", { f: "still_watching_shown" });
    player.nextCard({
      kicker: "Nobody touched anything for a while", title: "Still watching?", big: true,
      go: () => { track("feat", { f: "still_watching_keep" }); go(); }, going: "Keep watching", goUi: "player.stillwatching.keep", // data-ui
      stay: "Stop here", stayUi: "player.stillwatching.done", onStay: () => { track("feat", { f: "still_watching_done" }); player.exit(); }, // data-ui
    });
  };
  // May something start by itself after this one?
  player.mayGoOn = () => playerPrefs.get("autoplayNext", true) && !(player.inParty() && party.role === "guest");

  player.showUpNext = async () => {
    if (player.upNextShown) return;
    player.upNextShown = true;
    let next;
    try { next = player.nextKnown || await findNextEpisode(); } catch { setTimeout(() => { player.upNextShown = false; }, 4000); return; } // asked again
    if (player.exited) return;
    if (!next) return player.endOfShow();
    warmNext(next);
    const auto = !next._stream && player.mayGoOn();
    const go = (byItself) => {
      if (byItself && !player.inParty()) player.carryTouch(next.id);
      player.goNext(next);
    };
    if (auto && player.asleep()) return player.stillThere(() => go(false));
    player.nextCard({
      // a season's last: what comes is the next season, and it says so
      kicker: next.season != null && item.season != null && next.season !== item.season ? `Season ${next.season} is here` : "Next episode",
      title: nameOf(next),
      art: !next._stream && next.id && !next._savedCopy && !next._localFile ? `/img/still/${encodeURIComponent(next.id)}` : null,
      scene: player.creditsScene,
      count: auto ? (player.creditsStart ? COUNT_KNOWN_S : COUNT_GUESS_S) : 0,
      go, going: next._stream ? "Choose a version" : "Play",
    });
    player.nextAtEnd = auto ? next : null;
  };

  player.goNext = (next) => {
    trail("play", { e: "next", to: next && (next.season != null ? `S${next.season}E${next.episode}` : next.id) }); // [report trail]
    player.dismissUpNext();
    player.saveProgress();
    const inParty = player.inParty();
    if (inParty && party.role === "guest") return player.note("The next episode starts when the host starts it");
    if (next._stream) return player.goPlay(`#/discover/series/${next.imdbId || item.imdbId}?s=${next.season}&e=${next.episode}`);
    // The party comes along: the others are told and follow, and the next player finds it running.
    player.keepParty = inParty;
    if (inParty) setPartyItem(player.partySnapshotOf(next));
    player.keepNativeFs(next.id);
    player.goPlay(`#/play/${next.id}${inParty ? `?party=${party.current.code}` : next._savedCopy ? "?offline=1" : next._localFile ? "?local=1" : ""}`);
  };

  // When it is known that another one comes and when: "New episode on Friday"
  player.whenNext = () => {
    const s = player.afterThis;
    const at = s && s.released ? new Date(s.released) : null;
    if (!at || !(at > new Date())) return null;
    const days = (at - Date.now()) / 86400000;
    return days < 7 ? `The next episode comes on ${airDay(s.released).toLocaleDateString("en", { weekday: "long" })}` : `The next episode comes on ${fmtAirDate(s.released)}`;
  };

  // The button learns what is next a moment after the start
  if (isEpisode || localEpisode) {
    setTimeout(async () => {
      if (player.exited) return;
      const n = await findNextEpisode().catch(() => null);
      if (!n || player.exited) return;
      player.nextKnown = n;
      nextBtn.title = `Next: ${nameOf(n)}`;
      nextBtn.classList.remove("hidden");
      for (const ev of ["pointerenter", "focus", "touchstart"]) nextBtn.addEventListener(ev, () => warmNext(n), { passive: true });
    }, 1500);
  }
};
