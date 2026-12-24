// The film's own element and the stream on it: the file itself, an hls.js stream, a converted
// one; starting it, mending it, and changing its sound or its quality.
import { party } from "../party.js";
import { track } from "../usage.js";
import { reportError } from "../telemetry.js";
import { trail } from "../trail.js";
import { dataMode } from "../net.js";
import { audioPick, sameAudio } from "../lang.js";
import { sndParam } from "../sound.js";
import { takeRemoteStart } from "../remote.js";
import { lineTimeOnly, nativeStartUrl } from "../playstart.js";
import { ls } from "../store.js";
import { twinAhead } from "../airplay.js";
import { filmElement } from "./element.js";
import { rememberPick, audioTrackName } from "./picks.js";
import { nativeHlsFor, audioRemuxFor, videoTranscodeFor, copyableFor, lineKbps, rememberLine, startAudioIdx, slowHeight } from "./start.js";
import { loadHlsScript, progressiveOn, preLoaderFor, lineFirstLoader, patientAbrFor } from "./hls.js";

// How much further back than its own few seconds a resume may land to begin where a segment does.
const EASY_BACK_S = 10;

export const addStream = (player) => {
  const { startSteps, item, isTorrent, mark } = player;
  // ---------- element tree ----------
  const video = player.video = filmElement();

  // Sound the browser cannot decode (AC-3, E-AC-3, DTS) plays through the server's remux: video
  // copied, audio to AAC.
  const audioNeedsRemux = player.audioNeedsRemux = () => audioRemuxFor(item, video);

  // HEVC, AV1 and 10-bit video: each device decides by canPlayType and takes the transcode when
  // it cannot decode the file.

  // The container counts as much as the codec: an iPhone decodes HEVC but cannot open an MKV.
  // Asking about the real container starts on the right path at once.
  const videoNeedsTranscode = player.videoNeedsTranscode = () => videoTranscodeFor(item, video);

  // iPhone: Safari's native HLS, never hls.js. Hls.isSupported() is true there since iOS 17.1,
  // but webkitEnterFullscreen (the only fullscreen an iPhone has) breaks on MSE elements.
  // iPhone only: desktop Safari keeps hls.js.
  const nativeHlsOnly = player.nativeHlsOnly = nativeHlsFor(video);

  // Can this device decode the codec once repackaged? Then a cheap copy does it and no h264
  // encode is needed.
  const codecCopyable = player.codecCopyable = (v) => copyableFor(v, video, nativeHlsOnly);

  player.hls = null;
  // AirPlay (js/airplay.js), made with the controls below. While the film plays on a TV,
  // nothing here may put another stream on the element: every (re)start asks onAir() first; the
  // controller puts the local stream back (airBack).
  player.air = null;
  const onAir = player.onAir = () => !!player.air && player.air.active();
  // The address a local stream goes on the element at: its AirPlay twin where iOS may hand the
  // address to a TV (js/airplay.js, "THE IPHONE"), else itself.
  const airSrc = player.airSrc = (u) => {
    // (the film's first address, before the controls are made: the link asked for with its page)
    try { return (player.air ? player.air.twin(u) : item._local ? null : twinAhead(item, u)) || u; } catch { return u; }
  };
  // Set while the element is re-pointed at the same stream (the twin, a
  // retry): the timeline that comes back is the one it had, so the
  // loadedmetadata handler below must not apply the saved resume point.
  player.quietLoad = false;
  // Rebuilds after a FATAL hls.js error, counted per burst: four quick tries, then a message; a
  // failure more than a window later starts a new count, so an outage that ends is picked up.
  const HLS_MAX_RECOVERIES = 4;
  const HLS_RECOVERY_WINDOW_MS = 30000;
  player.hlsRecoveries = 0;
  let lastRecoveryAt = 0;
  // (hls.js's own mend of a media error: at most this often — see mseAgain)
  const MEDIA_MEND_EVERY_MS = 20000;
  let lastMediaMendAt = 0;
  // (assigned further down, with the stall watcher's state it reads; a media
  // error before that is mended by hls.js alone)
  player.mseAgain = () => false;
  // when the element last paused ITSELF on an error (0: it did not, it has
  // played since, or the viewer has pressed since): such a pause is a stall
  // to the stall watcher, not the viewer's pause
  player.errorPausedAt = 0;
  // hls.js's appends refused on one stream: that many and the media under it
  // is gone bad (it can go on refusing for ever without a fatal error —
  // measured with every append refused: 267 refusals in 30 s, nothing fatal)
  const APPEND_FAILS_MAX = 6;
  let appendFails = 0;
  let appendFailsGen = -1;
  player.hlsRecoverTimer = null;
  // Shared with the stall recovery far below; declared here because startHls can run before the
  // rest of this function has. Nothing else may live in it.
  //  url      what the current hls stream was built from (a rebuild asks it again)
  //  inFlight hls.js has a segment request out
  //  netAt    when hls.js last did anything on the network
  //  hold     {gen, pos, at, carded}: a rebuild is coming back to media time `pos`
  //  userAt   when the viewer (or the party) last asked for a seek
  const stall = player.stall = { url: null, lad: null, inFlight: false, netAt: 0, hold: null, userAt: 0 };
  // Where a stream just put on the element is heading, on its own clock, until the element gets
  // there. Meanwhile the element reads 0, and a restart "from here" would open the film at
  // 0:00.
  player.landing = null;
  // Start playback and cope with the browser refusing: audible video may only start inside the
  // tap that asked, and that tap is long gone by now. NotAllowedError means blocked (show the
  // button); AbortError only means a newer source replaced this one.
  player.playBlocked = false;
  // (the person pressed play: it is watched over again, and the wait for the picture is a wait like any)
  video.addEventListener("play", () => { if (player.playBlocked) { player.playBlocked = false; player.note(null); } });
  const tryPlay = player.tryPlay = () => {
    const p = video.play();
    if (!p || !p.catch) return;
    // These handlers run as microtasks, after the player's screen has been built.
    p.then(() => {
      player.playBlocked = false;
    }).catch((err) => {
      if (player.exited || !err || err.name !== "NotAllowedError") return;
      // The `autoplay` attribute can still have started playback even though
      // our explicit play() was refused (measured in Chrome) — don't tell
      // someone to press play while the film is already running.
      if (!video.paused) return;
      player.playBlocked = true;
      mark("refused");
      player.busy(false);
      player.paintPlay();
      player.showControls();
      // watching together: the big "Tap to join in", which lands where the others are
      if ((party.current || /[?&]party=/.test(location.hash)) && player.askToJoin) return player.askToJoin();
      player.note("Press play to start");
    });
  };

  const startDirect = player.startDirect = () => {
    if (player.exited || onAir()) return;
    mark("path", { path: "direct" });
    // An MP4's index has the line to itself: when it took two seconds or more, its rate is what
    // this line carries (lineKbps), and the next start may be a stream instead.
    if (!isTorrent && !item._offline && item.index && item.index.bytes >= 500000) {
      const t0d = performance.now();
      video.addEventListener("loadedmetadata", () => {
        const ms = performance.now() - t0d;
        if (ms >= 2000 && video.currentSrc && video.currentSrc.includes(item.videoUrl)) rememberLine((item.index.bytes * 8) / ms);
      }, { once: true });
    }
    if (startSteps.ask == null) startSteps.ask = performance.now();
    video.src = airSrc(item.videoUrl);
    tryPlay();
  };

  // `lad`: this url is a ladder's master playlist — { pick, startH } (see
  // tryJitSwitch). Anything else is a single stream and the ladder is off.
  const startHls = player.startHls = (url, startAt = 0, lad = null) => {
    if (player.exited || onAir()) return;
    player.landing = startAt > 0.5 ? startAt : null;
    if (startSteps.ask == null) startSteps.ask = performance.now();
    if (player.holdNext) {
      player.holdNext = false;
      player.holdFrame();
    }
    const gen = ++player.hlsGen;
    player.ladderAsked = !!lad;
    player.ladderOn = false;
    if (!lad) player.ladderPick = "auto";
    stall.lad = lad; // a rebuild of this stream is a ladder again (see ladderNow)
    stall.url = url; // (stall recovery) what a rebuild of this stream asks for
    stall.inFlight = false;
    stall.netAt = Date.now();
    player.excuseUntil = Date.now() + 15000; // a new stream buffers before it plays
    player.watchFrom = Date.now() + 6000; // ...and the line watcher lets it settle
    clearTimeout(player.hlsRecoverTimer);
    if (nativeHlsOnly) {
      // Skips the 530 KB hls.js bundle on iPhones. Legacy jobs bake the offset into the
      // playlist (startAt 0); a jit stream is the whole film, so its position becomes a native
      // seek once the timeline exists.
      if (player.hls) {
        try {
          player.hls.destroy();
        } catch {}
        player.hls = null;
      }
      // ...and the jit playlist says where that is (?start=: EXT-X-START), so the phone does
      // not fetch the top of the film first. The seek below is for a player that ignores the
      // tag.
      video.src = airSrc(nativeStartUrl(url, startAt));
      if (startAt > 0) {
        const once = () => {
          video.removeEventListener("loadedmetadata", once);
          try {
            if (Math.abs((video.currentTime || 0) - startAt) > 0.5) video.currentTime = startAt;
          } catch {}
        };
        video.addEventListener("loadedmetadata", once);
      }
      tryPlay();
      return;
    }
    loadHlsScript()
      .then(() => {
        if (player.exited || gen !== player.hlsGen) return;
        if (window.Hls && window.Hls.isSupported()) {
          if (player.hls) {
            try {
              player.hls.destroy();
            } catch {}
            player.hls = null;
            // Reset the element between instances: attaching a fresh MediaSource right after
            // detaching a well-fed one wedges Chrome for ~20 s. load() ends the teardown at
            // once.
            try {
              video.removeAttribute("src");
              video.load();
            } catch {}
          }
          // Coming back to a film lands where the segment with that moment begins, a few seconds
          // earlier: nothing before the moment is thrown away, so the picture is there with the
          // first bytes instead of when the line has carried everything up to it (a thin far
          // line: 7 s). Everywhere else the second is the second: others watch along, a remote
          // named it, or the picture was already here.
          const easy = startAt > 0 && startAt === player.resumeAt && !remoteStart && !player.firstFrameMarked && !player.inParty();
          let land = startAt;
          // Patient manifest and fragment loading: a torrent-backed playlist can take 15-30 s
          // to answer, and hls.js's defaults give up at ~10 s.
          player.hls = new window.Hls({
            maxBufferLength: 45,
            // Start at the beginning of the playlist, never -1: while ffmpeg runs there is no
            // ENDLIST, so hls.js takes the playlist for live and would start at its edge,
            // minutes into the film.
            startPosition: startAt,
            startOnSegmentBoundary: easy, // (settled when the playlist is here, below)
            // The manifest and the first rendition playlist were asked for
            // while hls.js itself was loading (prestart): take those answers.
            pLoader: preLoaderFor(window.Hls),
            ...(patientAbrFor(window.Hls) ? { abrController: patientAbrFor(window.Hls) } : {}),
            // …and hls.js's idea of the line starts from what it carried
            // last time (lineKbps), not from its stock half megabit.
            ...(lad && lineKbps() ? { abrEwmaDefaultEstimate: lineKbps() * 1000 } : {}),
            // segments played as they arrive: see progressiveOn
            ...(progressiveOn() ? { progressive: true } : {}),
            // We manage subtitle <track>s ourselves; stop hls.js from also
            // auto-enabling one (which showed two subtitle tracks at once).
            subtitleDisplay: false,
            manifestLoadingTimeOut: 60000,
            manifestLoadingMaxRetry: 8,
            manifestLoadingRetryDelay: 2000,
            manifestLoadingMaxRetryTimeout: 60000,
            levelLoadingTimeOut: 60000,
            levelLoadingMaxRetry: 8,
            levelLoadingRetryDelay: 2000,
            // (the old keys as a policy: they wait 2 s after a TIMEOUT too, and a load that
            // went silent should be asked again at once)
            fragLoadPolicy: {
              default: {
                maxTimeToFirstByteMs: 60000,
                maxLoadTimeMs: 60000,
                timeoutRetry: { maxNumRetry: 8, retryDelayMs: 0, maxRetryDelayMs: 0 },
                errorRetry: { maxNumRetry: 8, retryDelayMs: 2000, maxRetryDelayMs: 8000 },
              },
            },
          });
          // The wait for a segment's first byte is the server making it, not a slow line. It is
          // taken off before hls.js samples it, and again at the first byte, where hls.js's
          // emergency rule would drop a finished segment for a lighter rung.
          try { if (player.hls.config && player.hls.config.loader) player.hls.config.fLoader = lineFirstLoader(player.hls.config.loader); } catch {}
          if (easy) player.hls.once(window.Hls.Events.LEVEL_LOADED, (_e, d) => {
            const f = ((d && d.details && d.details.fragments) || []).find((x) => x.start <= startAt && x.start + x.duration > startAt);
            const near = f && startAt - f.start <= Math.min(EASY_BACK_S, startAt / 2);
            if (near) player.landing = player.landedAt = land = f.start;
            else player.hls.config.startOnSegmentBoundary = false;
          });
          if (window.Hls.Events.FRAG_LOADED) player.hls.on(window.Hls.Events.FRAG_LOADED, (_e, d) => {
            try { lineTimeOnly(d && (d.part && d.part.stats && d.part.stats.loaded ? d.part.stats : d.frag && d.frag.stats)); } catch {}
          });
          let refused = 0;
          player.hls.on(window.Hls.Events.ERROR, (_evt, data) => {
            if (!data.fatal && data.details === "bufferAppendError" && !player.exited && gen === player.hlsGen) {
              if (appendFailsGen !== gen) { appendFailsGen = gen; appendFails = 0; }
              if (++appendFails === APPEND_FAILS_MAX && !player.probing) player.mseAgain("append");
              return;
            }
            // A jit stream the server refuses (404 on its own picture, see jitFallback) is left
            // once, never retried. An encoded rung's 404 is the ladder's business, below.
            if (!player.exited && gen === player.hlsGen && data.response && data.response.code === 404 && player.jitFallback && player.jitFallback.url === url) {
              // (judged by the failed request's own address: dropped rungs shift the level
              // indexes)
              const failed = String(data.url || (data.context && data.context.url) || (data.frag && (data.frag.url || data.frag.relurl)) || "");
              // (an offset encode's own address names its height too: only a jit
              // address is a ladder rung)
              const rung = /\/jit\//.test(failed) && /[?&]v=h264-/.test(failed);
              if (failed ? !rung : !player.ladderOn) {
                const f = player.jitFallback;
                player.jitFallback = null;
                const at = player.effTime() > 0.5 ? player.effTime() : startAt || 0;
                mark("jit-refused", { at: Math.round(at), details: data.details });
                player.holdNext = true;
                f.run(at);
                return;
              }
            }
            // Recover from transient network/media errors instead of dying
            if (!data.fatal) {
              // The list came, its pieces are refused, and hls.js goes on asking for minutes:
              // the viewer is told (the same card as begin.js; it goes when the film plays).
              if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && gen === player.hlsGen && ++refused >= 4 && !isTorrent && player.waiting() && !player.errorCard && !player.probing) player.noStart();
              return;
            }
            if (player.exited || gen !== player.hlsGen) return; // we already moved on (see hlsGen)
            reportError("media", `hls ${data.type} ${data.details}`, { ctx: { code: (data.response && data.response.code) || 0, fatal: 1 } }); // [analytics]
            // A seek is in flight, so this is the stream being left: rebuilding it would
            // restart the OLD offset and take bandwidth from the seek. If the seek fails, it is
            // restored there.
            if (player.probing) {
              // Note that it died, so a failed seek knows to rebuild it (at the
              // frame the seek paused on) rather than leaving a dead player.
              player.abandonedFatal = true;
              player.busy(true);
              if (isTorrent && item.infoHash) player.startTorrentOverlay(false);
              return;
            }
            if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
              // hls.js's own mend first (a fresh MediaSource). When a second one comes straight
              // after, the stream is built again here, a bounded number of times, then the card
              // (mseAgain): otherwise it mends for ever with the picture still.
              const nowM = Date.now();
              if (nowM - lastMediaMendAt > MEDIA_MEND_EVERY_MS) {
                lastMediaMendAt = nowM;
                mark("media-error", { did: "mend", details: data.details, at: Math.round(player.effTime()) });
                player.hls.recoverMediaError();
                return;
              }
              if (!player.mseAgain(data.details || "media")) player.hls.recoverMediaError();
              return;
            }
            // Anything else fatal is mostly the playlist itself failing, and startLoad() does
            // not ask for that again: rebuild the stream, a bounded number of times, then say
            // so.
            // Where to: the playhead (read when the rebuild happens), or where an unfinished
            // rebuild was heading, or where this stream was asked to start. A jit stream
            // rebuilt without a position would open the film at 0:00. Offset jobs keep 0, the
            // start of their own playlist.
            const held = stall.hold && stall.hold.gen === gen ? stall.hold.pos : 0;
            const ct = video.currentTime || 0;
            const wasAt = ct > 0.5 ? ct : held || startAt || 0;
            const rebuild = () => {
              // still this stream on the element? then its playhead is the truth
              const now = gen === player.hlsGen ? video.currentTime || 0 : 0;
              const backAt = !player.jitMode ? 0 : now > 0.5 ? now : wasAt;
              startHls(url, backAt, lad && player.ladderNow());
              // until the picture is back there, saveProgress must not write the 0 the reset
              // element reports over the resume point (carded: this handler has its own card)
              if (backAt > 2) stall.hold = { gen: player.hlsGen, pos: backAt, at: Date.now(), carded: true };
            };
            // A failure well after the last one starts a fresh burst.
            const now = Date.now();
            if (now - lastRecoveryAt > HLS_RECOVERY_WINDOW_MS)
              player.hlsRecoveries = 0;
            lastRecoveryAt = now;
            if (player.hlsRecoveries >= HLS_MAX_RECOVERIES) {
              player.busy(false);
              player.stopTorrentOverlay();
              player.showErrorCard(
                "Can't reach Aurora. It keeps trying, and you can try now too.",
                () => {
                  player.hlsRecoveries = 0;
                  clearTimeout(player.hlsRecoverTimer);
                  rebuild();
                },
              );
              // Slow heartbeat: without it nothing would ever load again, so no
              // further error could fire and the window above could never
              // refresh — the screen would stay dead until the viewer acted.
              clearTimeout(player.hlsRecoverTimer);
              player.hlsRecoverTimer = setTimeout(() => {
                if (!player.exited) rebuild();
              }, HLS_RECOVERY_WINDOW_MS);
              return;
            }
            player.hlsRecoveries++;
            // Rebuilding resets the media element, so without this the viewer
            // stares at a blank player with no spinner and no explanation.
            player.busy(true);
            if (isTorrent && item.infoHash) player.startTorrentOverlay(false);
            clearTimeout(player.hlsRecoverTimer);
            player.hlsRecoverTimer = setTimeout(() => {
              if (!player.exited) rebuild();
            }, 2000);
          });
          // (stall recovery) What the loader is doing, read off hls.js's own
          // events: a nudge or a rebuild must never interrupt a request that
          // is still in flight — on a slow line that request IS the progress.
          {
            const E = window.Hls.Events;
            const seen = (busy) => () => {
              if (gen !== player.hlsGen) return;
              stall.netAt = Date.now();
              if (busy !== null) stall.inFlight = busy;
            };
            if (E.FRAG_LOADING) player.hls.on(E.FRAG_LOADING, seen(true));
            for (const n of ["FRAG_LOADED", "FRAG_LOAD_EMERGENCY_ABORTED"]) if (E[n]) player.hls.on(E[n], seen(false));
            for (const n of ["MANIFEST_LOADING", "LEVEL_LOADING", "LEVEL_LOADED", "FRAG_BUFFERED"]) if (E[n]) player.hls.on(E[n], seen(null));
            // an error is activity too (hls.js is retrying); one that names a
            // segment means that request is over — the retry announces itself
            player.hls.on(E.ERROR, (_e, d) => {
              if (gen !== player.hlsGen) return;
              stall.netAt = Date.now();
              if (d && d.frag) stall.inFlight = false;
            });
          }
          if (lad) player.ladderWire(player.hls, gen, lad);
          // AirPlay: hls.js's MediaSource is on the element (again, after a
          // media-error recovery too) — the TV's address goes in beside it
          player.hls.on(window.Hls.Events.MEDIA_ATTACHED, () => { if (gen === player.hlsGen && player.air) player.air.attached(); });
          // The playlist is often here before the element is attached; hls.js would ask for the
          // first segment at its next tenth of a second. (Not startFragPrefetch: hls.js 1.6 then
          // loads that segment twice.)
          player.hls.once(window.Hls.Events.MEDIA_ATTACHED, () => { try { player.hls.streamController.tick(); } catch {} });
          player.hls.loadSource(url);
          player.hls.attachMedia(video);
          // hls.js moves the playhead to the start position only once the first segment is
          // WHOLE. With segments played as they arrive that throws the gain away on a resume,
          // so the playhead is put there as soon as that point is buffered.
          if (startAt > 0 && player.hls.config && player.hls.config.progressive) {
            const h = player.hls;
            const t0s = Date.now();
            let there = false;
            const done = () => { there = true; clearInterval(iv); };
            const look = () => {
              if (there) return;
              if (player.exited || gen !== player.hlsGen || h !== player.hls || Date.now() - t0s > 90000) return done();
              if (video.currentTime >= land - 0.25) return done(); // hls.js (or a seek) got there
              if (video.seeking) return;
              const b = video.buffered;
              for (let i = 0; i < b.length; i++) {
                if (b.start(i) <= land + (land < startAt ? 0.3 : 0.05) && b.end(i) >= land + 0.4) {
                  done();
                  try { video.currentTime = Math.max(land, b.start(i)); } catch {}
                  tryPlay();
                  return;
                }
              }
            };
            const iv = setInterval(look, 100);
            h.on(window.Hls.Events.BUFFER_APPENDED, look);
          }
          // A rare attach race leaves the loader idle with an empty buffer for ~20 s: nudge it
          // once. Only an IDLE loader: on a slow line the first segment is still arriving, and
          // a kick would throw it away.
          const kick = (left) => {
            if (player.exited || gen !== player.hlsGen || !player.hls) return;
            if (video.buffered.length !== 0) return;
            if (stall.inFlight || Date.now() - stall.netAt < 3000) {
              if (left > 0) setTimeout(() => kick(left - 1), 5000);
              return;
            }
            try {
              player.hls.stopLoad();
              player.hls.startLoad(startAt || -1);
            } catch {}
          };
          setTimeout(() => kick(5), 5000);
        } else {
          video.src = airSrc(url); // Safari plays HLS natively
        }
        tryPlay();
      })
      .catch(() => startDirect());
  };

  // Three numbers that must not be confused:
  //   streamOffset  the job's requested offset; names the transcode URL
  //   clockBase     content time at media position 0: streamOffset for h264
  //                 jobs (new 0-based timeline), 0 for copy jobs (-copyts)
  //   windowStart   content time where the playlist's data begins; the
  //                 far-seek boundary uses it
  player.streamOffset = 0;
  player.clockBase = 0;
  player.windowStart = 0;
  player.usingTranscode = false;
  // Set by the exit cleanup; declared with the stream state because the
  // startup chain (tryJitSwitch) consults it before the UI wiring below.
  player.exited = false;
  // This device failed to play a copy stream: nothing may steer back to copy, or it goes back
  // and forth with the h264 encode forever.
  player.copyRefused = false;
  // S7: a JIT stream has ONE full-length playlist — no offset jobs exist, so
  // anything that speaks offset-URLs (keepAlive pings) must stand down.
  player.jitMode = false;
  // Where a jit stream goes when the server refuses its segments AFTER it started (404, no
  // usable index): { url, run(at) }, set by tryJitSwitch and by the step-down. Rebuilding it
  // would only ask for the same 404s.
  player.jitFallback = null;
  // The quality ladder. A library title played through hls.js opens the jit stream by its
  // master playlist: the film's own video (or the full encode where this device cannot decode
  // it) with 720p and 480p encodes under it, cut on the same boundaries. hls.js moves between
  // them, and a Quality pick is a level change, not a rebuild.
  //   ladderAsked  the stream was opened by its master
  //   ladderOn     it really has more than one level (after the manifest)
  //   ladderPick   "auto", or what was pinned: 0 (original), 720, 480
  // An iPhone's native player cannot pin a level, so it keeps the single playlists, unless
  // localStorage["aurora-ladder-native"] = "1" (never tried on a real phone).
  player.ladderAsked = false;
  // The jit stream a copy-first start opened (copyBeatsFile) stands for the FILE: only the
  // stall rule or a line known to be slow steps it down, not a short buffer alone.
  player.copyFirstUrl = null;
  player.ladderOn = false;
  player.ladderPick = "auto";
  player.ladderNative = ls.get("aurora-ladder-native") === "1";
  // True while a seek is probing a new offset. Nothing may request the OLD
  // playlist during that window — the server would recreate that job and
  // supersede the one the seek is waiting for (see startTranscodeAt).
  player.probing = false;
  // What a seek is waiting for, and since when — the buffering overlay reports
  // this so a slow skip reads as "working on it", not as a dead player.
  player.seekWait = null; // {at, target}
  // Set when the stream we are LEAVING died fatally while a seek was in flight.
  // We don't rebuild it then (see the ERROR handler); if the seek ends up
  // failing, that flag is what brings it back.
  player.abandonedFatal = false; // true once the held stream has died mid-seek
  player.currentV = item.transcodeV || "h264";
  // Which of the file's audio streams plays (0 = the first). Rides every transcode URL as &a=;
  // a change restarts the stream here, since a browser cannot switch tracks inside one.
  player.audioIdx = 0;
  // The track the server marked `original` first, not whichever the release lists first; unless
  // this viewer picked a dub before, which then follows the profile. Compared as a language
  // (lang.js): "he" is the next file's "heb".
  player.audioIdx = startAudioIdx(item);
  // [phone-remote] opened by a remote ("Play on this computer"): its position
  // and its subtitle / audio choice (js/remote.js takeRemoteStart)
  const remoteStart = player.remoteStart = item && !item._local && !item._offline ? takeRemoteStart(item.id) : null;
  if (remoteStart && remoteStart.audioLang) {
    const t = (item.audioTracks || []).find((x) => sameAudio(x.language, remoteStart.audioLang));
    if (t) player.audioIdx = t.index != null ? t.index : (item.audioTracks || []).indexOf(t);
  }
  // The height the stream is capped at: 720 or 480, 0 for the file as it is. A slow line starts
  // on a capped encode (?v=h264-720). Library files only: a torrent is limited by its swarm.
  const canCap = player.canCap = !isTorrent && !item._offline && !!item.transcodeBase;
  player.fileKbps = item.sizeBytes && item.duration ? (item.sizeBytes * 8) / item.duration / 1000 : null;
  player.capH = canCap ? slowHeight(item) : 0;
  // Buffering right after a start, a seek or a stream change is by design;
  // stalls only count once this time has passed (see the step-down below).
  player.excuseUntil = Date.now() + 15000;
  // The line watcher (further down) reads nothing into the first seconds of a
  // stream, or the seconds after a seek.
  player.watchFrom = Date.now() + 6000;
  // Automatic quality (the start above, the mid-film step-down below) stops
  // the moment the viewer picks one themselves, or reverts.
  player.autoQuality = canCap && dataMode() !== "full";
  const transcodeUrl = player.transcodeUrl = (ss, v) => {
    const vv = player.capH ? "h264" : v || player.currentV;
    // iPhones get fMP4 segments for copy jobs (Apple requires them for HEVC), and HEVC there
    // must be tagged hvc1: iOS refuses ffmpeg's default hev1.
    const seg = nativeHlsOnly && vv === "copy" ? "&seg=fmp4" : "";
    const isHevc =
      (item.video && item.video.codec === "hevc") || item.videoCodecHint === "hevc";
    const vtag = seg && isHevc ? "&vtag=hvc1" : "";
    const a = player.audioIdx > 0 ? `&a=${player.audioIdx}` : "";
    const cap = player.capH && vv === "h264" ? `-${player.capH}` : "";
    // the film's own channels where this browser plays them (sound.js)
    const snd = !isTorrent && sndParam(item, player.audioIdx, lineKbps()) ? "&snd=mc" : "";
    return `${item.transcodeBase}/${Math.max(0, Math.floor(ss || 0))}/index.m3u8?v=${vv}${cap}${seg}${vtag}${a}${snd}`;
  };
  player.startTranscode = (offset, v, { claimed = false, clock = null, startAt = 0 } = {}) => {
    if (player.exited || onAir()) return;
    player.streamOffset = Math.max(0, Math.floor(offset || 0));
    player.usingTranscode = true;
    // Any offset job means we've LEFT the jit world (e.g. the media-error
    // self-heal) — keepAlive must ping the new job again.
    player.jitMode = false;
    if (player.capH) v = "h264"; // a capped stream is always the encode
    if (v) player.currentV = v;
    const url = transcodeUrl(player.streamOffset, player.currentV);
    const isCopySeek = player.currentV === "copy" && player.streamOffset > 0;
    // A copy job needs the playlist's published clock (streamprobe.segmentStart) before the
    // scrubber can be trusted; without it, the exact 0-based h264 encode.
    const beginH264Fallback = () => {
      player.currentV = "h264";
      const u2 = transcodeUrl(player.streamOffset, player.currentV);
      fetch(`${u2}&seek=1`, { cache: "no-store" }).catch(() => {});
      player.clockBase = player.streamOffset;
      player.windowStart = player.streamOffset;
      startHls(u2);
    };
    const begin = (c) => {
      // Two copy clocks. hls.js/TS: -copyts keeps the real timestamps, the published headers
      // anchor an exact clock; no headers, no copy. Native/fMP4 (iPhone): Apple wants a
      // zero-based timeline, so those jobs run without copyts and the clock is anchored at the
      // requested offset.
      if (isCopySeek && !nativeHlsOnly && !(c && isFinite(c.base))) return beginH264Fallback();
      if (isCopySeek && !nativeHlsOnly) {
        player.clockBase = c.base;
        player.windowStart = c.base;
        startHls(url, c.offset || 0);
      } else if (isCopySeek && nativeHlsOnly && c && isFinite(c.base) && c.base <= player.streamOffset + 1 && c.base >= player.streamOffset - 60) {
        // The iPhone's fMP4 copy starts at its keyframe, up to a GOP before the asked second:
        // the server says what content time its zero is (routes/stream.js). Otherwise cues and
        // scrubber run ahead by that much. (Not verified on a real iPhone.)
        player.clockBase = c.base;
        player.windowStart = c.base;
        startHls(url, 0);
      } else {
        player.clockBase = player.streamOffset;
        player.windowStart = player.streamOffset;
        // startAt: how far into this job to begin (a quality change that was
        // prepared a few seconds ahead and took over late) — 0 everywhere else
        startHls(url, startAt > 0 ? startAt : 0);
      }
    };
    // Claims this offset as a seek does (startTranscodeAt): only &seek=1 says the VIEWER chose
    // it, and only that retires an older job for this file. hls.js gets the url without the
    // flag, so its playlist refreshes retire nothing. A far seek's probe already was this
    // request (`claimed`).
    if (claimed) return begin(clock);
    if (!isCopySeek) {
      fetch(`${url}&seek=1`, { cache: "no-store" }).catch(() => {});
      return begin(null);
    }
    // A resume at boot has not claimed it yet: the claim's answer carries the clock headers.
    // Bounded, or a claim that never answers would hold the "Playback stopped" card back
    // forever. A jump made meanwhile ends this stream: the answer then is the jump's to give,
    // and this one's only when the jump was refused.
    const gen = player.hlsGen;
    const answered = async (go) => {
      while (player.probing && !player.exited) await new Promise((r) => setTimeout(r, 100));
      if (!player.exited && player.hlsGen === gen) go();
    };
    fetch(`${url}&seek=1`, { cache: "no-store", signal: AbortSignal.timeout(20000) })
      .then((res) => answered(() => begin(res.ok ? clockFromHeaders(res) : null)))
      .catch(() => answered(beginH264Fallback));
  };

  // Another of the file's audio tracks: restart here through the transcode path with &a=N, as a
  // copy unless this device cannot decode the video.
  player.switchAudio = (idx) => {
    if (idx === player.audioIdx || player.seekLocked()) return;
    player.audioIdx = idx;
    {
      const t = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === idx);
      trail("play", { e: "audio", v: audioTrackName(t || {}, idx) }); // [report trail]
      if (t && audioPick(t.language)) rememberPick("audioLang", audioPick(t.language));
    }
    player.paintPanel();
    // A file from this device: the browser's own audio tracks (where it
    // offers them — Safari; Chrome behind a flag) — one on, the rest off.
    if (item._local) {
      try {
        const at = video.audioTracks;
        for (let i = 0; i < at.length; i++) at[i].enabled = i === idx;
      } catch {}
      return;
    }
    // on a TV: the TV is sent the same film with the other track (js/airplay.js)
    if (onAir()) {
      track("feat", { f: "audio_track" });
      player.air.reload();
      return;
    }
    if (!item.transcodeBase) item.transcodeBase = isTorrent ? item.transcodeBase : `/stream/transcode/${item.id}`;
    const at = player.effTime();
    let v = player.usingTranscode && !player.jitMode ? player.currentV : "copy";
    if (v === "copy" && item.video && videoNeedsTranscode() && !codecCopyable(item.video)) v = "h264";
    track("feat", { f: "audio_track" });
    // On the ladder it is the same stream with &a=, pick and quality unchanged. Without a
    // ladder, the offset job.
    if (player.ladderEligible() && !player.capH) {
      const keep = player.ladderOn ? player.ladderNow() : null;
      player.tryJitSwitch(at, keep).then((ok) => {
        if (!ok) player.startTranscodeAt(at, v, { fallbackToZero: true });
      });
      return;
    }
    player.startTranscodeAt(at, v, { fallbackToZero: true });
  };

  // Change the stream's quality mid-film: a capped 720p / 480p encode for a
  // slow line, or back to the file as it is. Same restart-at-this-spot as an
  // audio switch.
  player.lastChangeAt = Date.now(); // when the quality last changed, by anyone
  player.switchQuality = (h) => {
    if (h === (player.ladderOn ? player.ladderPick : player.capH) || player.seekLocked()) return;
    // the viewer chose — nothing changes it behind them now (choosing Auto
    // on a ladder gives the choice back)
    player.autoQuality = h === "auto" && canCap;
    track("feat", { f: h === "auto" ? "quality_auto" : h ? `quality_${h}` : "quality_original" });
    applyQuality(h);
  };
  // The change itself, the viewer's or the line watcher's step back up (`auto`). First: a file
  // this device plays as it is.
  const fileDirectOk = player.fileDirectOk = () => !!item.videoUrl && player.audioIdx === 0 && !videoNeedsTranscode() && !audioNeedsRemux();
  // ...back to the file, at `at`; the picture holds meanwhile. `fresh`: under a new address
  // (the browser keeps one loader per address, and the old one may be waiting on a dead
  // connection)
  let fileKicks = 0;
  const backToFile = player.backToFile = (at, { fresh = false } = {}) => {
    ++player.hlsGen;
    clearTimeout(player.hlsRecoverTimer);
    if (player.hls) {
      try { player.hls.destroy(); } catch {}
      player.hls = null;
    }
    player.usingTranscode = false;
    player.jitMode = false;
    player.jitFallback = null;
    player.ladderAsked = false;
    player.ladderOn = false;
    player.ladderPick = "auto";
    player.streamOffset = 0;
    player.clockBase = 0;
    player.windowStart = 0;
    player.excuseUntil = Date.now() + 15000;
    player.watchFrom = Date.now() + 6000;
    mark("path", { path: "direct", from: at });
    player.holdNext = false;
    player.holdFrame();
    player.landing = at > 0.5 ? at : null;
    video.addEventListener("loadedmetadata", () => {
      try { video.currentTime = at; } catch {}
      tryPlay();
    }, { once: true });
    const u = item.videoUrl;
    video.src = airSrc(fresh ? `${u}${u.includes("?") ? "&" : "?"}k=${++fileKicks}` : u);
  };
  const applyQuality = player.applyQuality = (h, { auto = false } = {}) => {
    trail("play", { e: "quality", v: h === "auto" ? "auto" : h ? `${h}p` : "original", auto: auto || undefined }); // [report trail]
    // on a TV the picture is the TV's stream: the file's own (or the full encode)
    if (onAir()) {
      if (!auto) player.note("The TV always gets the full picture");
      return;
    }
    // On the ladder a quality is a level of the playing stream: no rebuild, no gap. Original
    // too, even where the file would direct-play: leaving the ladder would take Auto out of the
    // menu. What cannot be a level goes on below.
    if (player.ladderOn && player.hls) {
      if (player.ladderApply(h)) {
        player.lastChangeAt = Date.now();
        return;
      }
    }
    if (h === "auto") return; // only a ladder has an Auto
    const was = player.capH;
    player.lastChangeAt = Date.now();
    const at = player.effTime();
    // the rebuild onto a capped offset job — the path before the ladder, and
    // still the one for an iPhone, a file with no index, a busy server
    const viaRebuild = () => {
      player.capH = h;
      player.paintPanel();
      player.startTranscodeAt(at, "h264", { quiet: true, live: true }).then((ok) => {
        if (ok) return;
        player.capH = was;
        player.paintPanel();
        if (!auto) player.note("Aurora is busy right now. The picture stays as it is");
      });
    };
    if (h) {
      if (!player.ladderEligible()) return void viaRebuild();
      // not on a ladder yet (direct play, a single stream): open the ladder
      // with this quality pinned; from then on every change is a level change
      player.capH = 0;
      player.holdNext = true;
      player.tryJitSwitch(at, { pick: h }).then((ok) => {
        if (ok) return;
        player.holdNext = false;
        player.capH = was;
        viaRebuild();
      });
      return;
    }
    player.capH = 0;
    player.holdNext = true; // whichever path below rebuilds the stream holds the frame
    // A file this device plays as it is goes back to plain direct play — the
    // server does nothing at all for it.
    if (fileDirectOk()) return void backToFile(at);
    // back to the untouched picture: the copy path when this device decodes
    // the file's video (jit first — every seek native), the full encode when not
    const copyOk = !player.copyRefused && (!item.video || !videoNeedsTranscode() || codecCopyable(item.video));
    // (the viewer asked for Original: on a ladder that is its top rung, pinned)
    const pin = auto ? null : { pick: 0 };
    if (!copyOk) {
      // the full encode: as the top of a ladder when there can be one
      if (!player.ladderEligible()) return void player.startTranscodeAt(at, "h264", { fallbackToZero: true, quiet: true, live: true });
      player.tryJitSwitch(at, pin).then((ok) => {
        if (!ok) {
          player.holdNext = false;
          player.startTranscodeAt(at, "h264", { fallbackToZero: true, quiet: true, live: true });
        }
      });
      return;
    }
    player.tryJitSwitch(at, pin).then((ok) => {
      if (!ok) {
        player.holdNext = true;
        player.startTranscodeAt(at, "copy", { fallbackToZero: true, quiet: true });
      }
    });
  };

  // The PTS-honest clock published by copy-at-offset playlist responses.
  const clockFromHeaders = player.clockFromHeaders = (res) => {
    const base = parseFloat(res.headers.get("X-Aurora-Base"));
    const offset = parseFloat(res.headers.get("X-Aurora-Offset"));
    return isFinite(base) ? { base, offset: isFinite(offset) ? offset : 0 } : null;
  };
};
