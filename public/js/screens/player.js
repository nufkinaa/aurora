// The player's screen. What plays (the engine) and what you see (the face) live in js/player/,
// one file per subject; this file puts them together, in order, and takes them apart again.
//
// They share one object, `player`: each file adds what it offers to it (player.seekTo,
// player.note…) and uses what the others put there. The engine calls the face only through a
// few words: busy, note, paintPlay, paintPanel, showErrorCard, pictureIsHere, filmEnded.
//   engine  stream ladder begin rescue airplay torrent cues sound seek subtitles place steady
//           local stall session first          (start, hls, picks, cuelook: helpers, no state)
//   face    stage track face panels choose gear season who together next skips end input
import { cameFrom, navStartedAt, untilLeave } from "../router.js";
import { popScope } from "../focus.js";
import { land } from "../land.js";
import { reportActivity } from "../ws.js";
import { party, leaveParty } from "../party.js";
import { setPlayingContext } from "../report.js";
import { playMounted, playGone } from "../telemetry.js";
import { trail } from "../trail.js";
import { sess } from "../store.js";
import { openTitle } from "../player/open.js";
import { applyCueStyle, armTrackSrc } from "../player/cuelook.js";
import { addStage } from "../player/stage.js";
import { addTrack } from "../player/track.js";
import { addFace } from "../player/face.js";
import { addPanels } from "../player/panels.js";
import { addChoose } from "../player/choose.js";
import { addGear } from "../player/gear.js";
import { addSeason } from "../player/season.js";
import { addWho } from "../player/who.js";
import { addStream } from "../player/stream.js";
import { addLadder } from "../player/ladder.js";
import { addBegin } from "../player/begin.js";
import { addRescue } from "../player/rescue.js";
import { addAirplay } from "../player/airplay.js";
import { addTorrent } from "../player/torrent.js";
import { addCues } from "../player/cues.js";
import { addSound } from "../player/sound.js";
import { addSeek } from "../player/seek.js";
import { addSubtitles } from "../player/subtitles.js";
import { addTogether } from "../player/together.js";
import { addPlace } from "../player/place.js";
import { addNext } from "../player/next.js";
import { addSkips } from "../player/skips.js";
import { addEnd } from "../player/end.js";
import { addSteady } from "../player/steady.js";
import { addLocal } from "../player/local.js";
import { addStall } from "../player/stall.js";
import { addSession } from "../player/session.js";
import { addInput } from "../player/input.js";
import { addFirst } from "../player/first.js";

export { paintCuePreview, cuePreview, applyCueStyle } from "../player/cuelook.js";
export { copyableFor, lineKbps, startPlan, prestart, warmPlayback } from "../player/start.js";

// Where the player was opened from. An episode that follows another takes that one's place in
// the history and keeps this; so does a reload.
let origin = null;
const FROM_KEY = "aurora-played-from";
const whereFrom = (hash) => {
  const from = cameFrom();
  const kept = sess.json(FROM_KEY, null);
  if (from && !from.startsWith("#/play/")) origin = from.startsWith("#/party/") ? null : from;
  else if (!from) origin = kept && kept.hash === hash ? kept.from : null;
  // (loaded again in the middle of it: "from the start" was done already, and it goes on)
  const going = !from && !!kept && kept.hash === hash && !!kept.going;
  sess.setJson(FROM_KEY, { hash, from: origin, going });
  return going;
};

// The start, step by step from the press (startline.js), and what is written down about it.
const addMarks = (player) => {
  const { item, isTorrent, isEpisode, startSteps } = player;
  player.t0 = startSteps.mount = performance.now();
  player.playMarks = [];
  // (torrents: the server's record of that one)
  player.reportMark = (name, extra) => {
    if (!isTorrent || !item.infoHash) return;
    try {
      fetch(`/api/torrents/perf-mark/${item.infoHash}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, ms: 0, ...extra }),
      }).catch(() => {});
    } catch {}
  };
  // (`at`: when it happened, if that is not now: a frame's own time)
  player.mark = (name, extra = {}, at = null) => {
    const ms = Math.round((at == null ? performance.now() : at) - player.t0);
    if ((name === "path" || name === "decision") && startSteps.decide == null) startSteps.decide = at == null ? performance.now() : at;
    player.playMarks.push({ name, ms, ...extra });
    trail("play", { e: "mark", mk: name, path: extra.path, why: extra.why, v: extra.v, to: extra.to, stage: extra.stage, did: extra.did, details: extra.details, from: extra.from, at: extra.at }); // [report trail]
    if (isTorrent || item._offline) return;
    try {
      fetch(`/api/play-mark/${encodeURIComponent(item.id)}`, {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name, ms, ...extra }), keepalive: true,
      }).catch(() => {});
    } catch {}
  };
  player.mark("mount", { container: item.container || null, video: item.video && item.video.codec, audio: item.audio && item.audio.codec });
  playMounted(); // [analytics] nothing is sent until its first frame
  player.startup = null;
  // (a file of this device: its name stays here, not in a report either)
  if (!item._local) setPlayingContext({ id: item.id, title: isEpisode ? `${item.showTitle} S${item.season}E${item.episode}` : item.title, marks: () => player.playMarks.slice(), startup: () => player.startup, state: () => player.playerState() });
};

// Subtitles wait for the picture: the first fetch of one that lies in the film reads the whole
// film on the server's disk. So: once the first frame is up and 15 s are loaded, or 3 s later.
const addSubsWait = (player) => {
  const { startSteps } = player;
  const held = [];
  const abort = player.subsAbort = typeof AbortController === "function" ? new AbortController() : null;
  const signal = abort && abort.signal;
  // (only what is still on by then: one picked and left again meanwhile is not fetched)
  const free = () => {
    startSteps.subsFree = true;
    while (held.length) { const t = held.shift(); if (t.track && t.track.mode !== "disabled") armTrackSrc(t, signal); }
  };
  player.armSubs = (trackEl) => {
    if (!trackEl) return;
    if (startSteps.subsFree) armTrackSrc(trackEl, signal);
    else if (!held.includes(trackEl)) held.push(trackEl);
  };
  player.subsLater = () => {
    const from = performance.now();
    const check = () => {
      if (player.exited) return;
      const { buffered: b, currentTime: t } = player.video;
      let ahead = 0;
      try { for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.3 && b.end(i) > t) ahead = b.end(i) - t; } catch {}
      if (ahead >= 15 || performance.now() - from >= 3000) return free();
      startSteps.subsCheck = setTimeout(check, 500);
    };
    check();
  };
  // (a start that never shows a frame gets its subtitles in the end all the same)
  startSteps.subsTimer = setTimeout(free, 20000);
  // Cleared with the player: a waiting timer that holds the tracks holds the whole player in
  // memory (test/ui/leaks.test.js). So does a fetch that is still going.
  player.stopSubs = () => {
    clearTimeout(startSteps.subsTimer);
    clearTimeout(startSteps.subsCheck);
    held.length = 0;
    if (abort) abort.abort();
  };
};

export const renderPlayer = async (root, { id }) => {
  const entryHash = location.hash;
  const again = whereFrom(entryHash);
  const startSteps = { open: performance.now() };
  const pressed = navStartedAt();
  const player = {
    root, entryHash, startSteps,
    asked: id, // (with several files of one title the server may open another one: the item's own id)
    pressAt: pressed > 0 && startSteps.open - pressed < 60000 ? pressed : startSteps.open,
    restart: entryHash.includes("restart=1") && !again,
    // its place is kept from here on
    going: () => { const kept = sess.json(FROM_KEY, null); if (kept && kept.hash === entryHash && !kept.going) sess.setJson(FROM_KEY, { ...kept, going: true }); },
    exited: false,
    item: {},
    inParty: () => !!party.current,
  };
  // The player that was opened is not the page any more (every wait on the way asks).
  player.gone = () => player.exited || location.hash !== entryHash;
  // One entry in the history however many episodes go by, and none that starts the film again.
  // (an open panel has an entry of its own, back.js: closed first, or that one would be left)
  const fromHere = (go) => {
    if (player.closePanel) player.closePanel({ toButton: false });
    if (!(history.state && history.state.over)) return go();
    let gone = false;
    const once = () => { if (!gone) { gone = true; go(); } };
    window.addEventListener("popstate", () => setTimeout(once, 0), { once: true });
    setTimeout(once, 400);
  };
  // (the film gives its place in the history: Back from there leads to where it was opened from)
  player.goPlay = (hash) => fromHere(() => location.replace(hash));
  // A title's page. When the film was opened from that very page (`ids`: the names it goes by),
  // it is the same entry again, or Back would pass the page twice.
  player.goPage = (hash, ids = []) => fromHere(() => {
    const page = (origin || "").split("?")[0];
    if (!page || !ids.includes(decodeURIComponent(page.split("/").pop()))) return location.replace(hash);
    window.addEventListener("hashchange", () => location.replace(`${page}?${hash.split("?")[1] || ""}`), { once: true });
    history.back();
  });

  // ---------- leaving ----------
  // To the page the player was opened from; opened from nowhere (a link, a new tab), to the
  // film's own page.
  let sure = false;
  player.exit = () => {
    if (player.exited) return;
    if (player.inParty() && party.role === "host" && party.current.members.length > 1 && !sure) {
      sure = true;
      setTimeout(() => { sure = false; }, 6000);
      const others = party.current.members.filter((m) => m.id !== party.me);
      const next = others.find((m) => !m.away) || others[0];
      return player.note(next ? `${next.name} will have it when you leave` : "The others stay", { label: "Leave", ui: "player.back", run: () => player.exit(), ms: 6000 });
    }
    if (player.report) player.report(); // the last seconds played, before it says it is gone
    player.exited = true;
    if (player.saveProgress) player.saveProgress();
    reportActivity("Browsing");
    const { item } = player;
    const page = item.returnHash ? item.returnHash
      : item._local || item._offline ? "#/saved"
        : item.showId ? `#/show/${encodeURIComponent(item.showId)}`
          : item.id && !player.isTorrent ? `#/movie/${encodeURIComponent(item.id)}` : "#/";
    fromHere(() => {
      if (!origin) return location.replace(page);
      // (a history with nothing behind it does not move: then the page itself. Any move ends the
      // wait: the same film may be open again by then)
      const stuck = setTimeout(() => location.replace(page), 600);
      window.addEventListener("hashchange", () => clearTimeout(stuck), { once: true });
      history.back();
    });
  };
  // Nobody watches this here any more: the server stops making it and the encoder is free. A
  // beacon, so it leaves with a tab that closes too.
  const sayBye = () => {
    const link = player.airLink && player.airLink(); // (sent to a TV, jitMode is off: what plays is the link's)
    if (!(player.jitMode || link) || player.isTorrent || !player.item.id) return;
    const said = link ? new Blob([JSON.stringify({ link })], { type: "application/json" }) : undefined;
    try { navigator.sendBeacon(`/stream/transcode/${encodeURIComponent(player.item.id)}/jit/bye`, said); } catch {}
  };

  // Everything it holds outside itself is let go, in this order, however it is left and however
  // far it got.
  const letGo = () => {
    const did = (fn) => { try { if (fn) fn(); } catch {} };
    if (!player.exited) {
      did(player.report);
      if (!player.item._local) reportActivity("Browsing");
    }
    player.exited = true;
    did(player.closePanel);
    document.documentElement.classList.remove("film");
    for (const stop of [player.stopWaiting, player.stopSubs, player.clearNote, player.stopSkips, player.stopEnd, player.stopInput]) did(stop);
    for (const t of [...(player.scrubTimers || []), player.skipHideTimer, startSteps.startupTimer, player.partyStartTimer, player.partyLandTimer, player.rebufferTimer, player.seekDebounce, player.hlsRecoverTimer, player.controlsTimer]) clearTimeout(t);
    playGone(); // [analytics]
    for (const t of [player.saveTimer, player.partySync, player.partyDrift, player.torrentPoll, player.statusPoll, player.stallTimer, player.audioProbe, player.keepAlive, player.stallWatch, player.fileKick]) clearInterval(t);
    for (const undo of player.unsubParty || []) did(undo);
    // a host who walks out leaves it running for the others
    if (!player.keepParty) leaveParty({ handover: party.role === "host" && !!party.current && party.current.members.length > 1 });
    setPlayingContext(null);
    did(player.air && (() => player.air.destroy()));
    did(player.msRelease); // now, before the next player claims the lock screen
    did(player.prefetchCtrl && (() => player.prefetchCtrl.abort()));
    did(player.dismissUpNext);
    did(player.saveProgress);
    const { video } = player;
    if (video) {
      did(() => video.pause());
      did(player.hls && (() => player.hls.destroy()));
      player.hls = null;
      window.removeEventListener("pagehide", sayBye);
      sayBye();
      // The subtitles go with the player: Chromium keeps every text track on a list of the
      // DOCUMENT, and one still on its <video> holds the whole player in memory
      // (test/ui/leaks.test.js).
      did(() => {
        for (const tt of video.textTracks) tt.mode = "disabled";
        for (const t of [...video.querySelectorAll("track")]) {
          const u = t.getAttribute("src");
          if (u && u.startsWith("blob:") && t.getAttribute("data-src") !== u) did(() => URL.revokeObjectURL(u));
          t.remove();
        }
      });
      video.removeAttribute("src");
      video.load();
    }
    const doc = { "nav-move": [player.onNavMove, player.onAnyInput], "media-key": [player.onMediaKey, player.onAnyInput], keydown: [player.onKey], "ui-back": [player.onBack], "torrent-subs": [player.onTorrentSubs], visibilitychange: [player.onHidden], fullscreenchange: [player.onFull], webkitfullscreenchange: [player.onFull] };
    for (const [ev, list] of Object.entries(doc)) for (const fn of list) if (fn) document.removeEventListener(ev, fn);
    if (player.onAnyInput) window.removeEventListener("keydown", player.onAnyInput, true);
    if (player.onOnline) window.removeEventListener("online", player.onOnline);
    if (player.onLiftResize) window.removeEventListener("resize", player.onLiftResize);
    if (player.applyPlayerOptions) window.removeEventListener("aurora:player-options", player.applyPlayerOptions);
    did(player.fx && (() => player.fx.dispose()));
    for (const undo of [player.unsubOcr, player.unsubSync, player.unRemote, player.offTvBtn]) did(undo);
    did(player.closePanel);
    popScope(player.overlay);
  };
  untilLeave(letGo);

  // ---------- opening ----------
  document.documentElement.classList.add("film");
  addStage(player); // black, with Back on it, at once
  if (!(await openTitle(player, id.split("?")[0]))) return;
  player.paintTitle();
  player.paintArt();
  addMarks(player);
  addSubsWait(player);
  addStream(player);
  player.overlay.prepend(player.video);
  addLadder(player);
  addBegin(player);
  addTrack(player);
  addFace(player);
  addPanels(player);
  window.addEventListener("pagehide", sayBye);
  await player.begin(); // the film's first request leaves here
  if (player.gone()) return;
  for (const add of [
    addRescue, addAirplay, addTorrent, addCues, addSound, addSeek, addSubtitles, addSeason, addTogether, addPlace, addNext,
    addSkips, addEnd, addSteady, addLocal, addStall, addSession, addChoose, addGear, addWho, addInput, addFirst,
  ]) add(player);
  applyCueStyle();
  player.paintVolume();
  player.paintPlay();
  player.showControls();
  player.whenHere(() => { if (!player.panelOpen()) land(player.playBtn); });
  player.video.addEventListener("playing", () => player.learnName().catch(() => {}), { once: true });
};
