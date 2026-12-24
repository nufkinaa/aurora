// A picture that stands still without a word: found within seconds, mended here when it can be,
// and said when it cannot.
import { track } from "../usage.js";
import { reportError } from "../telemetry.js";

export const addStall = (player) => {
  const { item, isTorrent, reportMark, mark, video, nativeHlsOnly, onAir, airSrc, stall, ladderNow,
    startHls, tryPlay, startTranscodeAt, canFallback, fallbackToTranscode, wholeRefused, repoint, effTime,
    inParty, hideErrorCard, showErrorCard, localRefused } = player;
  // A stream that silently stops: the picture freezes and nothing errors. The media clock is
  // watched once a second; a second counts as stalled only when the film has really played on
  // this stream and nothing explains the stop (paused, ended, blocked, hidden tab, a seek or
  // quality change on its way, an error card, AirPlay, the stream's end). Grace periods:
  // excuseUntil.
  //   6 s  one harmless nudge: hop a gap of up to half a second, or startLoad
  //        on an idle hls.js loader; and play() again
  //  20 s  ONE rebuild here (startHls, same url), only when hls.js's loader is
  //        idle: while it fetches, its own retries own the outcome (until 90 s).
  //        At most two in five minutes
  // +45 s  the rebuilt stream never came back: the error card
  // Never rebuilt: a torrent still downloading, a watch party, a plain file (load() would
  // re-apply the saved resume point, reset the tracks and drop an iPhone out of fullscreen;
  // real failures reach the "error" listener). Native HLS on an iPhone has its own ladder: a
  // seek in place at 20 s, the stream re-pointed at 45 s, the card at 90 s.
  const STOPPED = "It didn't start again by itself. Try again from the same spot.";
  const STALL_NUDGE_S = 6;
  const STALL_REBUILD_S = 20;
  const STALL_LEAVE_S = 90;
  const STALL_REPOINT_S = 45; // native HLS: the same stream re-pointed (see the kick)
  const STALL_CARD_MS = 45000;
  const STALL_IDLE_MS = 8000;
  const STALL_NUDGE_EVERY_MS = 30000; // a stream that stutters is not nudged on every stutter
  const STALL_MAX_REBUILDS = 2;
  const STALL_BUDGET_MS = 5 * 60000;
  // A START that stands still with the film here (an iPhone, which plays the stream by itself):
  // after so many seconds play again, then a seek to where it begins, then the stream anew.
  const START_STEPS = { 2: "play", 5: "seek", 9: "again" };
  const START_HAS_S = 4;
  let stillAtStart = 0;
  let begun = false; // it has played (a still on a paused element is a first picture too)
  const secondsOf = (r) => { let n = 0; for (let i = 0; i < r.length; i++) n += r.end(i) - r.start(i); return n; };
  const startWatch = (moved) => {
    begun = secondsOf(video.played) > 0.2;
    const here = secondsOf(video.buffered);
    if (
      begun || moved || here < START_HAS_S || !nativeHlsOnly || player.hls || isTorrent || inParty() || onAir() || video.webkitCurrentPlaybackTargetIsWireless ||
      player.playBlocked || player.restWanted || player.errorCard || player.probing || player.seekWait || player.holdEl || video.ended
    ) { stillAtStart = 0; return; }
    const did = START_STEPS[++stillAtStart];
    if (!did) return;
    const at = player.landing != null ? player.landing : video.currentTime || 0;
    mark("start-kick", { did, paused: video.paused, seeking: video.seeking, ready: video.readyState, here: Math.round(here), at: Math.round(at) });
    if (did === "again") return void repoint(video.getAttribute("src"), { mediaPos: at, play: true });
    if (did === "seek") try { video.currentTime = at; } catch {}
    tryPlay();
  };
  let stGen = player.hlsGen; // the stream the counters belong to
  let stLastCt = video.currentTime || 0;
  let stMoved = false; // this stream has really played
  let stStalled = 0; // seconds counted
  let stStage = 0; // 0 watching · 1 nudged · 2 done with this stall · 3 native: kicked · 4 native: re-pointed
  let stLastTick = Date.now();
  let stGraceUntil = 0;
  let stSeenUser = 0;
  let stNudgedAt = 0;
  const stRebuilds = [];
  const stReset = () => {
    stStalled = 0;
    stStage = 0;
  };
  // seconds buffered from the playhead on, and the start of a range that
  // begins just ahead of it (null when there is none)
  const stBuffer = (ct) => {
    let ahead = 0;
    let gap = null;
    try {
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) {
        const s = b.start(i);
        const e = b.end(i);
        if (s <= ct + 0.05 && e > ct) ahead = Math.max(ahead, e - ct);
        else if (s > ct && s - ct <= 0.5 && e - s > 0.5) gap = gap == null ? s : Math.min(gap, s);
      }
    } catch {}
    return { ahead, gap };
  };
  const stLoaderIdle = (now) => !stall.inFlight && now - stall.netAt >= STALL_IDLE_MS;
  // content time for a media time on the current stream (for the marks)
  const stContent = (mediaT) => (player.usingTranscode ? player.clockBase : 0) + (mediaT || 0);
  const stNote = (stage, mediaT, extra = {}) => {
    const info = {
      stage,
      position: Math.round(stContent(mediaT)),
      path: player.ladderOn ? "ladder" : player.jitMode ? "jit" : player.usingTranscode ? player.currentV : player.hls ? "hls" : "direct",
      ...extra,
    };
    reportMark("client_stall", info); // torrents: the per-stream perf record
    mark("stall", info); // library files: the [play] log
    track("feat", { f: `stall_${stage}` });
    if (stage !== "nudge") reportError("stall", `playback stalled (${stage})`, { level: stage === "card" ? "error" : "warn" }); // [analytics]
  };
  player.stallWatch = setInterval(() => {
    if (player.exited) return;
    const now = Date.now();
    const ct = video.currentTime || 0;
    const late = now - stLastTick > 3000; // the timer itself was held up (sleep, throttling)
    stLastTick = now;

    // A rebuild that is still coming back: released once the picture is where
    // it was (or another stream took over); the card if it never arrives.
    const hold = stall.hold;
    if (hold) {
      if (hold.gen !== player.hlsGen || ct >= hold.pos - 2) stall.hold = null;
      else if (
        !hold.carded && now - hold.at >= STALL_CARD_MS &&
        !video.paused && !document.hidden && !player.errorCard && !player.probing && !player.seekWait
      ) {
        hold.carded = true;
        player.stopTorrentOverlay();
        stNote("card", hold.pos);
        showErrorCard(
          STOPPED,
          () => {
            // only while this is still the stream that stopped
            if (player.exited || stall.hold !== hold || hold.gen !== player.hlsGen || !stall.url) return;
            startHls(stall.url, hold.pos, stall.lad && ladderNow());
            stall.hold = { gen: player.hlsGen, pos: hold.pos, at: Date.now(), carded: false };
          },
        );
      }
    }

    // another stream (a seek's restart, a quality change, a fatal-error
    // rebuild): everything starts over, and it has to play before it counts
    if (stGen !== player.hlsGen) {
      stGen = player.hlsGen;
      stMoved = false;
      stLastCt = ct;
      return stReset();
    }
    if (document.hidden) {
      stGraceUntil = now + 5000; // a tab coming back gets a moment
      stLastCt = ct;
      return stReset();
    }
    if (!begun) startWatch(Math.abs(ct - stLastCt) > 0.02);
    const userSeek = stall.userAt !== stSeenUser;
    stSeenUser = stall.userAt;
    const delta = ct - stLastCt;
    stLastCt = ct;
    if (Math.abs(delta) > 0.2) {
      // the clock moved: playing (a step the size of a second or so), or a jump
      if (delta > 0 && delta <= 4 && !late) stMoved = true;
      return stReset();
    }
    if (
      late || userSeek || !stMoved ||
      (video.paused && !player.errorPausedAt) || video.ended || player.playBlocked || player.errorCard ||
      player.probing || player.seekWait || player.pendingSeek != null || player.seekPreview != null || player.scrubDragging ||
      player.holdEl || player.steppingDown || video.webkitCurrentPlaybackTargetIsWireless
    ) return stReset();
    // at the end of what the stream has (the film's end, or the edge of a
    // transcode still being made): not a stall this can do anything about
    if (isFinite(video.duration) && video.duration > 0 && ct >= video.duration - 1.5) return stReset();
    // waits that are already understood: paused, not forgotten
    // (a native kick below is a seek that may hang where the stream hangs:
    // from then on a seek in flight no longer pauses the count)
    if ((video.seeking && stStage < 3) || now < player.excuseUntil || now < stGraceUntil) return;

    stStalled++;

    if (stStage === 0 && stStalled >= STALL_NUDGE_S) {
      stStage = 1;
      if (now - stNudgedAt < STALL_NUDGE_EVERY_MS) return;
      stNudgedAt = now;
      const { ahead, gap } = stBuffer(ct);
      let did = "play";
      try {
        if (ahead < 0.1 && gap != null) {
          video.currentTime = gap + 0.05;
          did = "gap";
        } else if (player.hls && ahead < 1 && stLoaderIdle(now)) {
          // an explicit position: -1 would mean "the live edge" on a playlist
          // that is still being written (see startPosition in startHls)
          player.hls.startLoad(ct);
          did = "load";
        }
      } catch {}
      try {
        const p = video.play();
        if (p && p.catch) p.catch(() => {});
      } catch {}
      stNote("nudge", ct, { did });
      return;
    }

    // Native HLS (an iPhone): its loader is out of reach, but a seek to where it stands makes
    // it drop what it waits on and ask again (on AirPlay's twin: a fresh link). Still frozen 25
    // s later, the stream is re-pointed here, which may leave fullscreen. At 90 s, the card.
    if (stStage === 3 && stStalled >= STALL_REPOINT_S) {
      stStage = 4;
      stNote("reload", ct);
      player.busy(true);
      repoint(airSrc(video.getAttribute("src")), { mediaPos: ct, play: true });
      return;
    }
    if (stStage === 4 && stStalled >= STALL_LEAVE_S) {
      stStage = 2;
      stNote("card", ct);
      const src = video.getAttribute("src");
      showErrorCard(
        STOPPED,
        () => { if (!player.exited && !onAir()) repoint(airSrc(src), { mediaPos: ct, play: true }); },
      );
      return;
    }
    if (stStage === 1 && stStalled >= STALL_REBUILD_S) {
      while (stRebuilds.length && now - stRebuilds[0] > STALL_BUDGET_MS) stRebuilds.shift();
      const swarmBound = isTorrent && !(player.serverLoaded != null && player.serverLoaded >= 0.99);
      if (nativeHlsOnly && !player.hls && !swarmBound && !inParty() && video.getAttribute("src")) {
        stStage = 3;
        let did = "seek";
        if (player.air && player.air.recover()) did = "link";
        else { try { video.currentTime = Math.max(0, ct - 0.05); } catch {} }
        stNote("kick", ct, { did });
        return;
      }
      const why =
        !player.hls || nativeHlsOnly || !stall.url ? "not-hls"
        : swarmBound ? "swarm"
        : inParty() ? "party"
        : stRebuilds.length >= STALL_MAX_REBUILDS ? "budget"
        : !stLoaderIdle(now) ? "loading"
        : null;
      if (why) {
        // "loading" can pass (hls.js gives up on a request); the rest cannot
        if (why !== "loading" || stStalled >= STALL_LEAVE_S) {
          stStage = 2;
          // the rebuilds this stream may have are spent and it is still
          // frozen: never a still picture with nothing said — the card, with
          // Try again from this spot
          if (why === "budget") {
            stNote("card", ct, { why });
            const url = stall.url;
            const lad = stall.lad;
            showErrorCard(
              STOPPED,
              () => { if (!player.exited && !onAir() && url) { stRebuilds.length = 0; startHls(url, ct, lad && ladderNow()); } },
            );
          } else stNote("left", ct, { why });
        }
        return;
      }
      stStage = 2;
      stRebuilds.push(now);
      stNote("rebuild", ct);
      // what the fatal-error handler does before it rebuilds: the element is
      // about to be reset, so say that something is happening
      player.busy(true);
      if (isTorrent && item.infoHash) player.startTorrentOverlay(false);
      startHls(stall.url, ct, stall.lad && ladderNow()); // same url, back at this media time
      stall.hold = { gen: player.hlsGen, pos: ct, at: now, carded: false };
      stGen = player.hlsGen;
      stMoved = false;
      stLastCt = 0;
      stReset();
    }
  }, 1000);

  // Back online: hls.js asks again on its back-off, up to 8 s apart, so the moment the browser
  // is online the stream asks for what it needs. Not under a seek, a rebuild or AirPlay.
  const onOnline = player.onOnline = () => {
    try {
      if (player.exited || !player.hls || player.probing || onAir() || player.hls.media !== video || !(player.hls.levels && player.hls.levels.length)) return;
      mark("online", { at: Math.round(effTime()) });
      player.hls.startLoad(video.currentTime || 0);
    } catch {}
  };
  window.addEventListener("online", onOnline);

  // Seconds this device has really played of a COPY stream (jit, or an
  // offset copy): the proof that it decodes the file's video as it is (see
  // the "error" listener below).
  let copyPlayed = 0;
  let filePlayed = 0; // …and of the file itself, played as it is
  let wholePlayed = 0; // …and of an encode on the whole film's playlist (wholeAt)
  const onWhole = () => nativeHlsOnly && player.jitMode && player.currentV === "h264";
  const played = () => (!player.usingTranscode ? filePlayed : onWhole() ? wholePlayed : copyPlayed);
  let copyLastT = null;
  // Where the film was last seen MOVING, in content time. After a native
  // stream errors, the element's own clock is not to be trusted: a reload
  // that failed leaves it at 0. Every way back below starts from here.
  let lastGood = null;
  video.addEventListener("timeupdate", () => {
    const t = video.currentTime || 0;
    if (copyLastT != null && !video.paused && !onAir()) {
      const d = t - copyLastT;
      if (d > 0 && d < 2) {
        if (!player.usingTranscode && !player.hls) filePlayed += d;
        else if (player.usingTranscode && player.currentV === "copy") copyPlayed += d;
        else if (onWhole()) wholePlayed += d;
      }
    }
    if (copyLastT != null && !video.paused && !video.seeking && t > 0.5) {
      const d = t - copyLastT;
      if (d > 0 && d < 2) lastGood = effTime();
    }
    copyLastT = t;
  });
  // The content position to come back to: the playhead while it is real,
  // else where the film was last seen moving.
  const backTo = player.backTo = () => ((video.currentTime || 0) > 0.5 || lastGood == null ? effTime() : lastGood);
  // The same native stream again where it stopped, each try later than the last: a minute in
  // all, at most six in five minutes, which outlasts a server restart or a Wi-Fi hand-over —
  // and at once when a server that was away answers again. A minute of film played since the
  // last try starts the count over. false when it is spent (then the card below).
  const NATIVE_RETRY_S = [1, 2, 4, 8, 15, 30];
  let nativeBeat = null; // the card's background retry (below): off the moment the film plays
  video.addEventListener("playing", () => { clearTimeout(nativeBeat); nativeBeat = null; });
  const nativeRetries = [];
  let nativePlayed = 0; // (what had been played at the last try)
  const nativeAgain = () => {
    const now = Date.now();
    if (copyPlayed + filePlayed - nativePlayed >= 60) nativeRetries.length = 0;
    nativePlayed = copyPlayed + filePlayed;
    while (nativeRetries.length && now - nativeRetries[0] > 5 * 60000) nativeRetries.shift();
    const src = video.getAttribute("src");
    if (nativeRetries.length >= NATIVE_RETRY_S.length || !src || player.hls) return false;
    nativeRetries.push(now);
    const mediaPos = Math.max(0, backTo() - (player.usingTranscode ? player.clockBase : 0));
    const n = nativeRetries.length;
    mark("media-error", { did: "again", n, at: Math.round(effTime()), played: Math.round(played()) });
    player.busy(true);
    const gen = player.hlsGen;
    const due = now + 1000 * NATIVE_RETRY_S[n - 1];
    let away = false;
    const step = async () => {
      const left = due - Date.now();
      if (left > 0) {
        const up = await Promise.race([
          fetch("/healthz", { cache: "no-store" }).then((res) => res.ok, () => false),
          new Promise((done) => setTimeout(done, Math.min(left, 3000), false)),
        ]);
        if (!up) away = true;
        if (!up || !away) return void setTimeout(step, Math.max(0, Math.min(1000, due - Date.now())));
      }
      if (player.exited || onAir() || gen !== player.hlsGen) return;
      repoint(airSrc(src), { mediaPos, play: true });
    };
    step();
    return true;
  };
  // The same hls.js stream again, here, when the media pipeline under it failed: a fresh
  // MediaSource after 0.3 s, then 2 s. A third within three minutes shows the card (Try again),
  // with one more try every 30 s behind it.
  const MSE_AGAIN_MAX = 2;
  const MSE_AGAIN_WINDOW_MS = 3 * 60000;
  const mseAgains = [];
  let mseTimer = null;
  let mseBeat = null;
  video.addEventListener("playing", () => { clearTimeout(mseBeat); mseBeat = null; });
  player.mseAgain = (why) => {
    const url = stall.url;
    if (player.exited || onAir() || !url) return false;
    const lad = stall.lad;
    const now = Date.now();
    while (mseAgains.length && now - mseAgains[0] > MSE_AGAIN_WINDOW_MS) mseAgains.shift();
    const content = backTo();
    const pos = Math.max(0, content - (player.usingTranscode ? player.clockBase : 0));
    const again = () => {
      if (player.exited || onAir()) return;
      startHls(url, pos, lad && ladderNow());
      // (this has its own card: the stall watcher's hold only keeps the 0
      // the reset element reports out of the saved place)
      if (pos > 2) stall.hold = { gen: player.hlsGen, pos, at: Date.now(), carded: true };
    };
    clearTimeout(mseTimer);
    if (mseAgains.length >= MSE_AGAIN_MAX) {
      // a copy this device has not really played (half a minute of it) that
      // keeps failing: its decoder may refuse the file's video after all —
      // the full encode, as a copy refused at its start gets (below)
      if (player.usingTranscode && player.currentV === "copy" && !player.switchedToTranscode && copyPlayed < 30) {
        player.switchedToTranscode = true;
        player.copyRefused = true;
        reportMark("client_switch", { reason: "media-error", to: "h264", position: content });
        mark("media-error", { did: "h264", why, played: Math.round(copyPlayed) });
        startTranscodeAt(content, "h264", { fallbackToZero: true });
        return true;
      }
      mark("media-error", { did: "card", why, at: Math.round(content) });
      try { if (player.hls) player.hls.stopLoad(); } catch {}
      const retry = () => { mseAgains.length = 0; clearTimeout(mseBeat); again(); };
      showErrorCard(STOPPED, retry);
      clearTimeout(mseBeat);
      const beat = () => {
        if (player.exited || !player.errorCard) return;
        hideErrorCard();
        player.busy(true);
        again();
      };
      mseBeat = setTimeout(beat, 30000);
      return true;
    }
    mseAgains.push(now);
    mark("media-error", { did: "rebuild", why, n: mseAgains.length, at: Math.round(content) });
    player.busy(true);
    mseTimer = setTimeout(again, mseAgains.length === 1 ? 300 : 2000);
    return true;
  };
  video.addEventListener("playing", () => { player.errorPausedAt = 0; });
  video.addEventListener("error", () => {
    // (the element pauses itself on an error: that pause is not the viewer's —
    // the stall watcher keeps counting through it)
    player.errorPausedAt = Date.now();
    // An hls.js stream this element has been PLAYING that fails in the element is the media
    // pipeline, not a refused codec: mseAgain. A copy refused from its first frame goes on
    // below.
    if (player.hls && !onAir() && stall.url && stGen === player.hlsGen && stMoved) {
      if (player.mseAgain("element")) return;
    }
    // On AirPlay the error is the TV's: a fresh link, or a word on why
    // (js/airplay.js) — never this device's fallbacks below
    if (player.air && player.air.onError()) return;
    if (onAir()) return;
    // the phone's own stream on its AirPlay twin: the link ended (expired,
    // the server restarted) — a fresh one, same stream, same spot
    if (player.air && player.air.recover()) return;
    // a file from this device: no server to convert it — say why, once
    if (item._local) return void localRefused("file");
    // The element's error is also how a dropped connection or a server restart ends. What this
    // device has been playing — the file itself, or on an iPhone a copy — it does not refuse:
    // the same again first, here, a few times. (3: the picture could not be decoded.)
    const code = video.error ? video.error.code : 0;
    const playedHere = player.usingTranscode
      ? nativeHlsOnly && (player.currentV === "copy" || onWhole()) && played() >= 30
      : !player.hls && !isTorrent && code !== 3 && (filePlayed >= 10 || code === 2);
    if (playedHere) {
      if (nativeAgain()) return;
      // Still failing after a minute: the server or the line is away, and an encode would not
      // help. Say so, keep trying, let the viewer try now.
      const src = video.getAttribute("src");
      const pos = backTo();
      player.busy(false);
      mark("media-error", { did: "card", at: Math.round(pos), played: Math.round(played()) });
      const again = () => {
        if (player.exited || onAir() || !src) return;
        nativeRetries.length = 0;
        repoint(airSrc(src), { mediaPos: Math.max(0, pos - (player.usingTranscode ? player.clockBase : 0)), play: true });
      };
      showErrorCard("Can't reach Aurora. It keeps trying, and you can try now too.", again);
      clearTimeout(nativeBeat);
      nativeBeat = setTimeout(again, 30000);
      return;
    }
    // A decode or format error on a direct stream → the transcode, before giving up.
    if (canFallback && !player.switchedToTranscode) {
      fallbackToTranscode();
      return;
    }
    // An encode on the whole film's playlist that will not start here: the offset job.
    if (onWhole() && !wholeRefused.has(player.capH || 0)) {
      wholeRefused.add(player.capH || 0);
      mark("media-error", { did: "offset", played: Math.round(played()) });
      startTranscodeAt(backTo(), "h264", { fallbackToZero: true });
      return;
    }
    // A copy refused by the device: the h264 encode, from here, is the one thing every device
    // decodes.
    if (player.usingTranscode && player.currentV === "copy" && !player.switchedToTranscode) {
      player.switchedToTranscode = true;
      player.copyRefused = true; // remember: no later "upgrade" may ping-pong back to copy
      reportMark("client_switch", { reason: "media-error", to: "h264", position: backTo() });
      mark("media-error", { did: "h264", played: Math.round(copyPlayed) });
      startTranscodeAt(backTo(), "h264", { fallbackToZero: true });
      return;
    }
    mark("media-error", { did: "card", why: `code${code}`, at: Math.round(backTo()), played: Math.round(played()) });
    showErrorCard(
      "This device can't play the file as it is. Try again and Aurora prepares it for this device.",
      () => {
        if (item.transcodeBase || !isTorrent) {
          if (!item.transcodeBase) item.transcodeBase = `/stream/transcode/${item.id}`;
          startTranscodeAt(effTime(), "h264", { fallbackToZero: true });
        } else {
          video.load();
          video.play().catch(() => {});
        }
      },
    );
  });
};
