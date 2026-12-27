// Subtitles: which line of the list is on, its timing, and the ones that arrive while the film
// plays.
import { state } from "../state.js";
import { subWants } from "../personprefs.js";
import { el } from "../ui.js";
import { api, forgetWarm } from "../api.js";
import { onMessage } from "../ws.js";
import { trail } from "../trail.js";
import { normPick, bestTrackIndex, langOf } from "../lang.js";
import { savedDelay, saveDelay } from "../subdelay.js";
import { playerPrefs } from "../store.js";
import { profilePick } from "./picks.js";
import { trackSrcOf, armTrackSrc } from "./cuelook.js";
import { subName } from "../airplay.js";

export const addSubtitles = (player) => {
  const { subsAbort, armSubs, item, isTorrent, video, remoteStart } = player;
  // What is said about a subtitle's timing: under the chosen one while the panel is open, on the
  // picture when it is not.
  player.timingSaid = null; // { text, done }
  let timingOff = null;
  const sayTiming = (text, done = false) => {
    clearTimeout(timingOff);
    player.timingSaid = text ? { text, done } : null;
    if (done) timingOff = setTimeout(() => { player.timingSaid = null; player.paintPanel(); }, 6000);
    if (player.panelOpen("sound")) player.paintPanel();
    else if (text) player.note(text, { ms: done ? 4000 : 0 });
    else player.note(null);
  };

  for (const [i, t] of (item.subtitles || []).entries()) {
    const track = el("track", {
      kind: "subtitles",
      label: t.label || `Track ${i + 1}`,
      "data-src": t.url,
    });
    armTrackOffset(track);
    video.append(track);
  }

  // Which subtitle track to switch on by itself: the viewer's language if there is one, else
  // `from`; -1 leaves subtitles off.
  const SUB_LANG_NAME = { he: "Hebrew", en: "English", ru: "Russian" };
  // the languages asked for in Settings, in order
  const wanted = player.wantedSubs = () => subWants({ ...((state.profile && state.profile.prefs) || {}), subLang: playerPrefs.get("subLang", "any") });
  const autoTrackIndex = player.autoTrackIndex = (from = 0) => {
    // Precedence, the same on the TV (playback/subTracks.ts autoPick):
    //  1. `subPick`, the last pick by hand in this menu on any device: "off",
    //     or a LANGUAGE (never a track's label), found again as the best track
    //     in it (lang.js bestTrackIndex: full before SDH before forced). A pick
    //     whose language cannot be told is not remembered.
    //  2. Nothing picked, or nothing here in it: Settings (subtitles on or off,
    //     then `subLang`, `subLang2`, then `from`).
    // Older stored values are read as a language by normPick. A phone remote that opened this
    // film says which language itself:
    if (remoteStart && remoteStart.subLang) {
      if (remoteStart.subLang === "off") return -1;
      const i = bestTrackIndex(item.subtitles || [], remoteStart.subLang);
      if (i >= 0) return i;
    }
    const last = normPick(profilePick("subPick"));
    // A file from this device whose subtitles were picked WITH it: they were
    // asked for just now, so one goes on — the remembered or the Settings
    // language when it is among them, else the first one picked.
    if (item._local && (item.subtitles || []).some((t) => t.local)) {
      const want = last && last !== "off" ? last : playerPrefs.get("subLang", "any");
      const i = bestTrackIndex(item.subtitles || [], want);
      return i >= 0 ? i : Math.max(0, (item.subtitles || []).findIndex((t) => t.local));
    }
    if (last === "off") return -1;
    if (last) {
      const i = bestTrackIndex(item.subtitles || [], last);
      if (i >= 0) return i;
    }
    if (!playerPrefs.get("subsDefault", true)) return -1;
    // the same rule as a remembered pick: the best track in that language
    // (a full one before SDH before forced)
    for (const want of wanted()) {
      const i = bestTrackIndex(item.subtitles || [], want);
      if (i >= 0) return i;
    }
    return from;
  };

  // A track that was fetched and came back empty (readyState 2 or 3, no cues): the repair below
  // fetches it again. Not one still waiting for its address (armSubs), which reads ERROR too.
  const settledEmpty = (trackEl) =>
    !!trackEl && !!trackEl.track && trackEl.hasAttribute("src") &&
    (trackEl.readyState === 2 || trackEl.readyState === 3) &&
    (!trackEl.track.cues || trackEl.track.cues.length === 0);

  // ON A TV (AirPlay). Safari gives the TV one subtitle: the first of the element's tracks that is
  // "showing", none when none is. The tracks this page adds are texts inside this device (blob:),
  // which no TV can open; the ones a TV can came with its playlist (js/airplay.js). So while the film
  // is on a TV the one chosen here is switched on among those, and this page's own are all off.
  const elTracks = () => [...video.querySelectorAll("track")];
  let tvTurns = 0; // (Safari may set them its own way as they arrive: put right, and never without end)
  let tvSaid = null;
  const showOnTv = () => {
    const mine = new Set(elTracks().map((t) => t.track));
    const theirs = [...video.textTracks].filter((t) => !mine.has(t) && t.kind !== "metadata");
    const t = player.activeTrack >= 0 ? (item.subtitles || [])[player.activeTrack] : null;
    // (the playlist names the chosen one first)
    const want = (t && (theirs.find((x) => x.label === subName(t.label)) || theirs[0])) || null;
    for (const x of video.textTracks) {
      const mode = x === want ? "showing" : "disabled";
      if (x.mode !== mode) x.mode = mode;
    }
    return !want ? "subs-none" : want.label === subName(t.label) ? "subs-on" : "subs-first";
  };
  const showAgain = () => { if (player.onAir() && tvTurns++ < 20) showOnTv(); };
  // The film goes to a TV, or comes back.
  player.subsOnTv = (on) => {
    tvTurns = 0;
    if (!on) return player.activeTrack >= 0 ? selectTrack(player.activeTrack) : undefined;
    showOnTv();
    // Safari hands the TV the address of every track that has one, with the film's: these it could not open
    for (const t of elTracks()) {
      const src = t.getAttribute("src");
      if (!src || !t.getAttribute("data-src") || !/^blob:/i.test(src)) continue;
      appliedOffset.delete(t.track);
      t.removeAttribute("src");
      if (src !== t.getAttribute("data-src")) { try { URL.revokeObjectURL(src); } catch {} }
    }
  };

  const selectTrack = player.selectTrack = (idx) => {
    const tracks = video.textTracks;
    { const t = idx >= 0 ? (item.subtitles || [])[idx] : null; trail("play", { e: "subtitles", v: idx < 0 ? "off" : (t && !item._local && (t.label || t.lang)) || `track ${idx + 1}` }); } // [report trail]
    if (player.onAir()) {
      player.activeTrack = idx;
      tvTurns = 0;
      showOnTv();
      // (what became of it, a few seconds in: nobody here sees the TV)
      clearTimeout(tvSaid);
      if (idx >= 0) tvSaid = setTimeout(() => { if (!player.exited && player.onAir()) player.mark("airplay", { did: showOnTv() }); }, 4000);
      return player.paintPanel();
    }
    if (idx >= 0) armSubs(elTracks()[idx]);
    for (let i = 0; i < tracks.length; i++) {
      tracks[i].mode = i === idx ? "showing" : "disabled";
    }
    player.activeTrack = idx;
    player.paintPanel();
    // Cues load when a track is activated. One that settled empty is refetched: browsers never
    // retry.
    if (idx >= 0)
      setTimeout(() => {
        const trackEl = elTracks()[idx];
        if (settledEmpty(trackEl)) {
          reloadTrackEl(trackEl);
        } else {
          applyOffsetToTrack(tracks[idx]);
        }
      }, 250);
  };

  // Guarantee only one subtitle track is ever visible. hls.js / the browser can
  // enable a second native track behind our back (causing overlapping subs);
  // this collapses back to our chosen track whenever modes change.
  let enforcingTracks = false;
  const enforceSingleSub = () => {
    if (enforcingTracks) return;
    if (player.onAir()) return showAgain();
    const tt = video.textTracks;
    const showing = [];
    for (let i = 0; i < tt.length; i++)
      if (tt[i].mode === "showing") showing.push(i);
    if (showing.length <= 1) return;
    const keep = showing.includes(player.activeTrack) ? player.activeTrack : showing[0];
    enforcingTracks = true;
    for (let i = 0; i < tt.length; i++)
      tt[i].mode = i === keep ? "showing" : "disabled";
    player.activeTrack = keep;
    enforcingTracks = false;
  };
  video.textTracks.addEventListener("change", enforceSingleSub);
  // (the TV's own come a moment after the film's address is on the element)
  video.textTracks.addEventListener("addtrack", showAgain);
  // A track switched on by something else (the browser's menu, AirPlay) gets its address then,
  // see armTrackSrc. hls.js flips every track for a moment while clearing cues; those read
  // "disabled" again by now.
  video.textTracks.addEventListener("change", () => {
    const els = [...video.querySelectorAll("track")];
    for (const t of els) if (t.track && t.track.mode !== "disabled") armSubs(t);
  });
  // AirPlay sends the subtitle that is on here (js/airplay.js): ask for it now
  video.textTracks.addEventListener("change", () => { if (player.air) player.air.changed(); });

  // Subtitle sync. Cue times are content-absolute, but a transcoded stream's clock starts at
  // streamOffset, so every cue is shifted by that, plus the viewer's own delay. Each cue keeps
  // its original times and is always placed from them: re-anchoring never adds up errors.
  // The delay is PER TRACK (files are timed for different releases) and remembered on this
  // device (subdelay.js).
  const trackOffsets = new Map(); // textTracks index -> seconds
  const trackUrlAt = (idx) => {
    const t = (item.subtitles || [])[idx];
    if (t && t.url) return t.url;
    const el = [...video.querySelectorAll("track")][idx];
    return el ? trackSrcOf(el) : null;
  };
  let delayStore = null;
  try { delayStore = window.localStorage; } catch {}
  const offsetFor = player.offsetFor = (idx) => {
    if (idx < 0) return 0;
    if (!trackOffsets.has(idx)) trackOffsets.set(idx, savedDelay(delayStore, item.id, trackUrlAt(idx)));
    return trackOffsets.get(idx) || 0;
  };
  const setOffset = player.setOffset = (idx, seconds) => {
    trackOffsets.set(idx, seconds);
    saveDelay(delayStore, item.id, trackUrlAt(idx), seconds);
  };
  const appliedOffset = new WeakMap();
  const applyOffsetToTrack = player.applyOffsetToTrack = (tt) => {
    if (!tt || !tt.cues || !tt.cues.length) return;
    const idx = [...video.textTracks].indexOf(tt);
    const shift = (idx >= 0 ? offsetFor(idx) : 0) - player.clockBase;
    if (appliedOffset.get(tt) === shift) return;
    // Snapshot first: `tt.cues` is LIVE and sorted by start time, so writing startTime while
    // walking it re-orders it and skips cues.
    for (const cue of Array.from(tt.cues)) {
      if (cue._t0 === undefined) {
        cue._t0 = cue.startTime;
        cue._t1 = cue.endTime;
      }
      cue.startTime = Math.max(0, cue._t0 + shift);
      cue.endTime = Math.max(0, cue._t1 + shift);
    }
    appliedOffset.set(tt, shift);
    // Chrome quirk: editing cue times on a SHOWING track can leave its
    // active-cue tracking stale — no subtitle renders again until the mode
    // changes. Flip the mode to force the cue index to rebuild.
    if (tt.mode === "showing") {
      tt.mode = "disabled";
      tt.mode = "showing";
    }
  };
  const applyOffsetAll = player.applyOffsetAll = () => {
    for (const tt of video.textTracks) applyOffsetToTrack(tt);
  };
  player.nudgeSubs = (delta) => {
    if (player.activeTrack < 0) return player.note("Turn subtitles on first");
    const next = Math.round((offsetFor(player.activeTrack) + delta) * 10) / 10;
    setOffset(player.activeTrack, next);
    applyOffsetToTrack(video.textTracks[player.activeTrack]); // only this track moves
    // (with the panel open its own line shows the value)
    if (player.panelOpen("sound")) player.paintPanel();
    else player.note(player.delayWords(next));
  };
  player.delayWords = (o) => (o ? `Subtitles ${Math.abs(o).toFixed(1)} s ${o > 0 ? "later" : "earlier"}` : "Subtitles as the file has them");
  // Loaded with ZERO cues means a failed fetch, and browsers never retry one: build the <track>
  // again with a cache-buster.
  const reloadTrackEl = (trackEl) => {
    const src = trackSrcOf(trackEl) || "";
    // (an object URL takes no query — and is never stale: the same one again)
    const bust = /^(blob|data):/i.test(src) ? src : `${src}${src.includes("?") ? "&" : "?"}retry=${Date.now()}`;
    const fresh = el("track", {
      kind: "subtitles",
      label: trackEl.label || "",
      "data-src": bust,
      srclang: trackEl.getAttribute("srclang") || "",
    });
    const wasArmed = trackEl.hasAttribute("src");
    armTrackOffset(fresh);
    const wasShowing = trackEl.track && trackEl.track.mode === "showing";
    video.insertBefore(fresh, trackEl); // same position keeps textTracks order
    { const old = trackEl.getAttribute("src"); if (old && old.startsWith("blob:") && old !== bust) { try { URL.revokeObjectURL(old); } catch {} } }
    // (off BEFORE it is taken out: Chromium keeps a track that leaves while "showing" for good,
    // and its listener with the whole player: test/ui/leaks.test.js)
    try { if (trackEl.track) trackEl.track.mode = "disabled"; } catch {}
    trackEl.remove();
    if (wasShowing) fresh.track.mode = "showing";
    if (wasArmed) armTrackSrc(fresh, subsAbort && subsAbort.signal);
    return fresh;
  };

  // The OLD Resync, still what a torrent stream or an offline copy gets (the
  // server has no film to listen to there): refetch the showing track, drop
  // the manual nudge and re-anchor every track to the stream clock.
  const reloadSubs = () => {
    if (player.activeTrack < 0) return;
    setOffset(player.activeTrack, 0); // back to the file's own timing (and forgotten)
    for (const tt of video.textTracks) appliedOffset.delete(tt);
    // Reload the ACTIVE track from scratch (cache-busted). Its 'load' event
    // re-applies the anchor via armTrackOffset.
    for (const trackEl of [...video.querySelectorAll("track")]) {
      if (trackEl.track && trackEl.track.mode === "showing") reloadTrackEl(trackEl);
    }
    applyOffsetAll(); // re-anchor the non-reloaded (disabled) tracks' state
    sayTiming("Loaded again, with the file's own timing", true);
  };

  // Resync: the server listens to the playing audio track, finds where people talk and lines
  // the subtitle up with it (src/media/subaudio.js, audiosync.js). It works in the background;
  // this polls about once a second and says how far it is. The corrected file is served at the same
  // address for every device, so the track is fetched again and its own delay goes back to 0.
  // No good match: nothing changes.
  const trackPath = (t) => String((t && t.url) || "").replace(/[?#].*$/, "");
  // only a library file's own subtitles: there is a film on the server to listen to
  const resyncable = player.resyncable = (t) =>
    !isTorrent && !item._offline && !!item.id && /^\/stream\/(subtitle|embedded)\//.test(trackPath(t));
  player.resyncing = null; // the track url being matched
  const resyncBody = (t) => ({ id: item.id, track: trackPath(t), audio: player.audioIdx });
  const trackElAt = (idx) => [...video.querySelectorAll("track")][idx];
  // A track's corrected cues: fetched again (cache-busted), the per-track
  // nudge back to 0.
  const refetchTrack = (idx) => {
    const trackEl = trackElAt(idx);
    if (!trackEl) return;
    setOffset(idx, 0);
    appliedOffset.delete(trackEl.track);
    reloadTrackEl(trackEl);
  };
  // what the server now knows about a track (its ★ and timing), by url
  const learnTiming = (url, timing) => {
    const t = (item.subtitles || []).find((x) => trackPath(x) === url);
    if (t && timing !== undefined) t.timing = timing || undefined;
  };
  player.resyncSubs = async () => {
    if (player.activeTrack < 0) return;
    const idx = player.activeTrack;
    const t = (item.subtitles || [])[idx];
    if (!resyncable(t)) return reloadSubs();
    const url = trackPath(t);
    if (player.resyncing) return;
    player.resyncing = url;
    const body = resyncBody(t);
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    let job = null;
    try {
      sayTiming("Listening to the sound…");
      job = await api.subtitleResync(body);
      const until = Date.now() + 5 * 60 * 1000;
      while (job && (job.state === "listening" || job.state === "matching") && !player.exited && Date.now() < until) {
        sayTiming(
          job.state === "matching"
            ? "Matching the lines to what is said…"
            : `Listening to the sound… ${Math.round((job.progress || 0) * 100)}%`,
        );
        await sleep(1000);
        job = await api.subtitleResyncStatus(body);
      }
    } catch (e) {
      player.resyncing = null;
      // an older server without the route: the old reload, said honestly
      // (Express's own 404 carries no `error`: the message is "404 <url>")
      if (e && e.status === 404 && /^404 \//.test(e.message || "")) {
        sayTiming(null);
        return reloadSubs();
      }
      return sayTiming("Aurora didn't answer. Nothing changed", true);
    }
    player.resyncing = null;
    if (player.exited) return;
    if (!job || (job.state !== "done" && job.state !== "failed")) {
      return sayTiming("Still working on it. Look again in a minute", true);
    }
    if (job.timing !== undefined) learnTiming(url, job.timing);
    const words = job.words || "Couldn't match it to the sound. Nothing changed";
    const now = (item.subtitles || []).findIndex((x) => trackPath(x) === url);
    if (job.state === "done" && (job.applied || job.verdict === "in-time")) {
      // the server's correction replaces the nudge (fine tuning stays)
      justSynced.set(url, Date.now());
      if (now >= 0) refetchTrack(now);
    }
    sayTiming(words, true);
  };
  // Back to the file's own timing, for everyone (after a Fix timing, or the
  // server's own correction).
  player.undoResync = async () => {
    const t = (item.subtitles || [])[player.activeTrack];
    if (!resyncable(t)) return;
    const url = trackPath(t);
    try {
      await api.subtitleResyncUndo(resyncBody(t));
      learnTiming(url, { verdict: "original", by: "audio", words: "The file's own timing" });
      justSynced.set(url, Date.now());
      refetchTrack(player.activeTrack);
      sayTiming("Back to the file's own timing", true);
    } catch {
      sayTiming("Aurora didn't answer. Nothing changed", true);
    }
  };
  // tracks this player just re-fetched itself (the server's own "synced"
  // message that follows is not a reason to fetch them again)
  const justSynced = new Map();
  // Cues that load late get the current offset. A hoisted function on purpose: the loop at the
  // top calls it before this line runs.
  function armTrackOffset(trackEl) {
    trackEl.addEventListener("load", () => applyOffsetToTrack(trackEl.track));
  }

  // Torrent subtitles (Hebrew / English / Russian) are fetched asynchronously after play
  // starts — add them as switchable tracks the moment they arrive.
  const addTracks = (tracks) => {
    const have = new Set(
      [...video.querySelectorAll("track")].map(trackSrcOf),
    );
    let firstNew = -1;
    for (const t of tracks) {
      if (have.has(t.url)) continue;
      const trackEl = el("track", {
        kind: "subtitles",
        label: t.label,
        "data-src": t.url,
        srclang: t.lang || "",
      });
      armTrackOffset(trackEl);
      video.append(trackEl);
      // item.subtitles stays in step with the element's tracks: the panel lists it
      if (!item.subtitles) item.subtitles = [];
      if (!item.subtitles.some((s) => s.url === t.url)) item.subtitles.push(t);
      if (firstNew === -1)
        firstNew = video.querySelectorAll("track").length - 1;
    }
    if (firstNew === -1) return;
    player.paintPanel();
    if (player.activeTrack === -1 && !player.autoSubsApplied) {
      player.autoSubsApplied = true;
      const auto = autoTrackIndex(firstNew); // preferred language, else the first new one
      if (auto >= 0) selectTrack(auto);
    }
  };
  const onTorrentSubs = player.onTorrentSubs = (e) => {
    if (e.detail && e.detail.id === item.id) addTracks(e.detail.subtitles);
  };
  document.addEventListener("torrent-subs", onTorrentSubs);
  // subs may already be present if the fetch resolved before the player mounted
  if (isTorrent && item.subtitles && item.subtitles.length)
    addTracks(item.subtitles);
  // Resuming a stream from Continue Watching skips the Discover page's subtitle
  // fetch. Fetch them here — but deferred + re-checked, so on a normal play we
  // don't double-fetch (and double-add) alongside the Discover page's own fetch.
  if (isTorrent && item.imdbId) {
    setTimeout(() => {
      if (player.exited || (item.subtitles && item.subtitles.length)) return;
      const subType = item.season && item.episode ? "series" : "movie";
      api
        .torrentSubtitles(subType, item.imdbId, item.season, item.episode, item.release || null)
        .then(({ subtitles }) => {
          if (subtitles && subtitles.length) addTracks(subtitles);
        })
        .catch(() => {});
    }, 2500);
  }

  // A subtitle that arrives while watching joins the menu, and is switched on when it is in the
  // viewer's language, unless that overrules them: "Off" stays off, a remembered language that
  // is already here stays, a pick by hand in this session is never undone.
  let awaitingAi = null; // the language the server is translating into for this title
  const switchToWanted = (want, words) => {
    const i = bestTrackIndex(item.subtitles || [], want);
    const mine = normPick(profilePick("subPick"));
    const overruled = player.subsPickedByHand || mine === "off" || (mine && mine !== want && bestTrackIndex(item.subtitles || [], mine) >= 0);
    if (i >= 0 && !overruled && i !== player.activeTrack) {
      selectTrack(i);
      if (player.air) player.air.subtitle();
      player.note(words);
    }
  };
  // Auto-subtitles: the language from Settings is missing here, so the server fetches one,
  // keeps it next to the file, and it switches on when it lands.
  if (!isTorrent && !item._offline && playerPrefs.get("subsDefault", true)) {
    const want = playerPrefs.get("subLang", "any");
    // (lang.js: a "he" / "heb" / "iw" tag, or a label in any of its spellings)
    if (SUB_LANG_NAME[want] && !(item.subtitles || []).some((t) => langOf(t) === want)) {
      api.subtitlesFetch(item.id, want)
        .then((r) => {
          // none from the providers: the server translates one (src/media/
          // subai.js) and says so; it arrives with "subtitle_sync" below
          if (!player.exited && r && r.ai && !(r.tracks || []).length) {
            awaitingAi = want;
            player.note("No Hebrew subtitles yet. Aurora is making them, in a few minutes they are here");
          }
          if (player.exited || !r || !r.tracks || !r.tracks.length) return;
          addTracks(r.tracks.map((t) => ({ ...t, lang: t.lang || want })));
          switchToWanted(want, `${SUB_LANG_NAME[want]} subtitles are here`);
        })
        .catch(() => {});
    }
  }
  player.unsubOcr = onMessage("subtitle_ocr", async (msg) => {
    if (msg.status !== "done" || item._local) return;
    try {
      const fresh = await api.item(item.id);
      const have = new Set((item.subtitles || []).map((t) => t.url));
      for (const t of fresh.subtitles || []) {
        if (have.has(t.url)) continue;
        item.subtitles.push(t);
        const trackEl = el("track", {
          kind: "subtitles",
          label: t.label,
          "data-src": t.url,
        });
        armTrackOffset(trackEl);
        video.append(trackEl);
        player.paintPanel();
        if (player.activeTrack === -1) {
          const auto = autoTrackIndex(item.subtitles.length - 1);
          if (auto >= 0) selectTrack(auto);
        }
      }
    } catch {}
  });

  // A subtitle of THIS title was lined up with the sound, here or elsewhere ("subtitle_sync"):
  // learn the new star and timing by url (the menu's order is the <track> order and must not
  // move), refetch the showing track if its timing changed, and move to the starred one only
  // when nobody chose by hand in this session.
  player.unsubSync = onMessage("subtitle_sync", async (msg) => {
    if (!msg || msg.id !== item.id || player.exited) return;
    let fresh;
    // past the read cache (api.js warmed: a minute), or the news is not in
    // the answer — the title opened less than a minute ago
    forgetWarm(`/api/item/${encodeURIComponent(item.id)}`);
    try { fresh = await api.item(item.id); } catch { return; }
    if (player.exited || !fresh) return;
    const byUrl = new Map((fresh.subtitles || []).map((t) => [trackPath(t), t]));
    // tracks new to this title (the server's AI translation): added at the
    // end (the menu's order never moves), and switched on for the viewer who
    // was waiting for that language
    {
      const have = new Set((item.subtitles || []).map(trackPath));
      const added = (fresh.subtitles || []).filter((t) => !have.has(trackPath(t)));
      if (added.length) {
        addTracks(added);
        // (the language this viewer's subtitles follow: the last pick by
        // hand, else Settings — autoTrackIndex)
        const last = normPick(profilePick("subPick"));
        const want = awaitingAi || (SUB_LANG_NAME[last] ? last : playerPrefs.get("subLang", "any"));
        if ((awaitingAi || SUB_LANG_NAME[last] || playerPrefs.get("subsDefault", true)) && SUB_LANG_NAME[want] && added.some((t) => langOf(t) === want)) {
          awaitingAi = null;
          switchToWanted(want, `${SUB_LANG_NAME[want]} subtitles are here`);
        }
      }
    }
    const changed = new Set();
    for (const t of item.subtitles || []) {
      const f = byUrl.get(trackPath(t));
      if (!f) continue;
      if (JSON.stringify(f.timing || null) !== JSON.stringify(t.timing || null)) changed.add(trackPath(t));
      t.timing = f.timing;
      t.star = f.star;
      t.starWhy = f.starWhy;
    }
    const shown = player.activeTrack >= 0 ? (item.subtitles || [])[player.activeTrack] : null;
    if (shown && changed.has(trackPath(shown))) {
      const mine = justSynced.get(trackPath(shown));
      if (!mine || Date.now() - mine > 15000) refetchTrack(player.activeTrack);
    }
    if (shown && !shown.star && !player.subsPickedByHand && player.autoSubsApplied) {
      const lang = langOf(shown);
      const i = lang ? bestTrackIndex(item.subtitles || [], lang) : -1;
      if (i >= 0 && i !== player.activeTrack && item.subtitles[i].star) selectTrack(i);
    }
  });
};
