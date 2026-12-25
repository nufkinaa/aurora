// A line that stops keeping up: the picture gets lighter before it stops, and better again when
// there is room. And what the end of the stream means.
import { state } from "../state.js";
import { party } from "../party.js";
import { track } from "../usage.js";
import { playerWaiting } from "../trail.js";
import { trailPath } from "../trail-core.js";
import { capFor, probe, dataMode } from "../net.js";
import { learnSpeakers } from "../sound.js";
import { reportCapsAgain } from "../avcaps.js";
import { audioTrackName } from "./picks.js";
import { lineKbps } from "./start.js";

// a file played as itself whose fetch went silent (see fileKick)
const FILE_SILENT_MS = 4000;
const FILE_KICK_EVERY_MS = 15000;
const FILE_KICK_HOLD_MS = 30000;
const BEST_WAIT_MS = 6000;
const LINE_BACK_MS = 8000;

export const addSteady = (player) => {
  const { item, isTorrent, reportMark, mark, video, nativeHlsOnly, onAir, stall, canCap, fileKbps,
    transcodeUrl, fileDirectOk, backToFile, applyQuality, startTranscodeAt, ladderEligible,
    tryJitSwitch, seekLocked, totalDuration, effTime, inParty, saveProgress } = player;
  // A line that stops keeping up. The stream steps down by itself (file, 720p, 480p) at the
  // same spot, and back up:
  //  - the watcher (below), once a second: the buffer ahead is short AND
  //    fills slower than the film plays, so it steps down before a freeze
  //  - a stall of three seconds, or two short ones within three minutes;
  //    these measure the line first (on a fast line the disk or the server
  //    is slow, and a smaller picture fixes nothing)
  //  - the watcher again: a quarter of a minute with well over what the next
  //    quality needs steps back up, twice a film at most, and never again
  //    once a step up is followed by trouble
  // Choosing a quality by hand ends the automatic changes for this film.
  let stallAt = 0;
  let longStallTimer = null;
  let excuseTimer = null;
  player.steppingDown = false;
  const stallTimes = [];
  // What the watcher last read off the stream: { kbps (null when the stream's
  // own bitrate is unknown), at }. Fresh, it IS the measurement — no probe.
  let lineEst = null;
  let upsLeft = 2;
  let steppedUpAt = 0;
  // A file whose fetch went SILENT. The browser reads a file on one connection, and when that
  // dies no byte comes and nothing says so; the stall rule would take it for a slow line and
  // step down onto an encode. No "progress" for 4 s while it is loading and under 4 s of
  // picture is left: the file is opened again here (backToFile, a new connection), at most
  // every 15 s, and no step-down meanwhile.
  let fileProgressAt = Date.now();
  for (const heard of ["progress", "loadstart"]) video.addEventListener(heard, () => { fileProgressAt = Date.now(); });
  const fileAhead = () => {
    try {
      const b = video.buffered;
      const t = video.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.25 && b.end(i) > t) return b.end(i) - t;
    } catch {}
    return 0;
  };
  const filePlaying = () => !player.hls && !player.usingTranscode && !player.jitMode && !!video.currentSrc && !item._local && !item._offline && !isTorrent && !onAir();
  const fileSilent = (ms = FILE_SILENT_MS, ahead = 4) => filePlaying() && video.networkState === 2 && Date.now() - fileProgressAt >= ms && fileAhead() < ahead;
  // A line that is GONE (no network, or Aurora restarting: ws.js) is not a slow one: a smaller
  // picture brings it no sooner. Nothing is judged until it has been back for a few seconds.
  let goneAt = 0;
  const lineAway = () => {
    if (navigator.onLine === false || document.documentElement.classList.contains("net-off")) goneAt = Date.now();
    return Date.now() - goneAt < LINE_BACK_MS;
  };
  let fileKickAt = 0;
  let fileKickN = 0;
  player.fileKick = setInterval(() => {
    if (player.exited || !filePlaying() || video.paused || player.probing || player.seekWait || player.steppingDown || player.holdEl) return;
    const now = Date.now();
    if (!fileSilent() || now - fileKickAt < FILE_KICK_EVERY_MS || !fileDirectOk()) return;
    fileKickAt = now;
    fileProgressAt = now; // (a fresh start for the next look)
    const at = player.backTo(); // (the clock reads 0 while a file is being opened again)
    // the same address first; a second kick under a new one (the browser keeps
    // one loader per address, and that one may be the dead one)
    mark("file-kick", { at: Math.round(at), n: fileKickN + 1 });
    backToFile(at, { fresh: fileKickN++ > 0 });
  }, 1000);
  const stepDown = async (reason = "stalls") => {
    // on a ladder hls.js does the stepping, both ways
    if (player.ladderAsked) return;
    if (!player.autoQuality || player.steppingDown || player.exited || player.capH === 480 || player.probing || seekLocked() || lineAway()) return;
    // On AirPlay the TV fetches the film: this device's buffer and line say nothing about it.
    if (onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
    // a file whose fetch went silent is a dead connection: the kick below asks again, an encode
    // would not come sooner (nor in the half minute after a kick: the line is measured on the
    // same dead sockets)
    if (fileSilent(3000) || (filePlaying() && Date.now() - fileKickAt < FILE_KICK_HOLD_MS)) { mark("step-down-held", { reason, silentMs: Date.now() - fileProgressAt }); return; }
    player.steppingDown = true;
    try {
      let kbps;
      if (lineEst && Date.now() - lineEst.at < 8000) kbps = lineEst.kbps;
      else {
        const m = await probe();
        if (player.exited || !player.autoQuality || !m) return;
        // thin for what is playing now: the file itself, or the 720p stream
        // (bitrate unknown: anything under 8 Mbit/s may well be the reason)
        const thin = player.capH === 720 ? m.kbps < 2800 : fileKbps != null ? m.kbps < fileKbps * 1.3 : m.kbps < 8000;
        if (!thin) return;
        kbps = m.kbps;
      }
      const prev = player.capH;
      const next = prev === 720 ? 480 : kbps == null ? 720 : capFor(kbps);
      // trouble soon after a step up: this line does not hold it — stop trying
      if (steppedUpAt && Date.now() - steppedUpAt < 120000) upsLeft = 0;
      player.lastChangeAt = Date.now();
      stallTimes.length = 0;
      player.excuseUntil = Date.now() + 15000;
      // Onto the ladder when there can be one — the stream begins on the
      // lighter level and hls.js takes it from there, back up included. The
      // capped offset job otherwise, as before.
      let ok = false;
      // Stepped down off the FILE and the encode is then refused (404, or it died twice there):
      // back to the file, and no more step-downs for this film.
      const fromFile = !player.usingTranscode && !player.jitMode && !player.hls && fileDirectOk();
      const fileIfRefused = () => {
        if (fromFile && !player.exited) player.jitFallback = {
          url: transcodeUrl(player.streamOffset, "h264"),
          run: (at) => { player.capH = prev; player.autoQuality = false; backToFile(at); },
        };
      };
      if (ladderEligible()) {
        player.holdNext = true;
        ok = await tryJitSwitch(effTime(), { startH: next });
        if (!ok) player.holdNext = false;
        // refused once it has started (jitFallback): what a refusal up front gets, below
        else if (player.jitFallback) player.jitFallback.run = (at) => {
          player.capH = next;
          startTranscodeAt(at, "h264", { quiet: true, live: true }).then((done) => {
            if (!done && !player.exited) { player.capH = prev; player.autoQuality = false; }
            else if (done) fileIfRefused();
          });
        };
      }
      if (!ok && !player.exited) {
        player.capH = next;
        ok = await startTranscodeAt(effTime(), "h264", { quiet: true, live: true });
        if (ok) fileIfRefused();
      }
      if (player.exited) return;
      if (!ok) {
        // the server can't spare an encode: stay as we were, and stop asking
        player.capH = prev;
        player.autoQuality = false;
        return;
      }
      reportMark("client_switch", { reason, to: `h264-${next}`, position: effTime() });
      mark("step-down", { reason, to: next }); // (in a problem report's marks: what the stream became)
      track("feat", { f: `quality_stepdown_${next}` });
      player.note("Your connection is slow, so the picture is lighter for now");
    } finally {
      player.steppingDown = false;
    }
  };
  const beginStall = () => {
    stallAt = Date.now();
    clearTimeout(longStallTimer);
    longStallTimer = setTimeout(() => stepDown("stalls"), 3000);
  };
  video.addEventListener("seeking", () => {
    player.excuseUntil = Math.max(player.excuseUntil, Date.now() + 8000);
    player.watchFrom = Math.max(player.watchFrom, Date.now() + 5000);
  });

  // The watcher, once a second: where the buffer ends against three seconds ago. `fill` is
  // seconds of film arriving per second; under 1 with little in hand means a freeze is coming,
  // and times the bitrate it is the line's speed. It only means something while the buffer is
  // short.
  if (canCap) {
    const win = [];
    let thinSince = 0;
    let richSince = 0;
    const bufEnd = () => {
      const b = video.buffered;
      const t = video.currentTime;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.25 && b.end(i) >= t) return b.end(i);
      return t;
    };
    const watcher = setInterval(() => {
      if (player.exited) return clearInterval(watcher);
      const now = Date.now();
      // (an hls.js stream before its first frame is starting, not starving: its buffer is short
      // by design, and it has its own watch, see ladderWire)
      if (lineAway() || player.ladderAsked || !player.autoQuality || video.paused || video.seeking || player.probing || player.steppingDown || player.holdEl || now < player.watchFrom || (player.hls && !player.firstFrameMarked) || onAir() || video.webkitCurrentPlaybackTargetIsWireless) {
        win.length = 0;
        thinSince = richSince = 0;
        return;
      }
      const end = bufEnd();
      const ahead = end - video.currentTime;
      win.push({ t: now, end });
      while (win.length > 4) win.shift();
      if (win.length < 4) return;
      const fill = (end - win[0].end) / ((now - win[0].t) / 1000);
      const cur = player.capH === 720 ? 2500 : player.capH === 480 ? 1200 : fileKbps;

      // short of buffer and not gaining on the playhead (at the film's end the buffer stops
      // growing because nothing is left to fetch)
      const atEnd = Number.isFinite(video.duration) && end >= video.duration - 1.5;
      // Only for hls.js, which keeps 45 s in hand. An iPhone's native HLS and a file played as
      // it is choose their own buffer: "under 8 s and nothing for 3 s" is their normal rhythm
      // on a good line, and stepping down put healthy playback on a live encode. There a real
      // stall decides, unless this device's last measurement (lineKbps) says the line is too
      // thin for this file.
      const thinLine = () => { const k = lineKbps(); return k > 0 && fileKbps > 0 && k < fileKbps * 1.5; };
      const asFile = !player.hls || (player.copyFirstUrl != null && stall.url === player.copyFirstUrl);
      const starving = player.capH !== 480 && !atEnd && ahead < 8 && fill < 0.9 && (!asFile ? true : !nativeHlsOnly && thinLine());
      if (starving) {
        thinSince = thinSince || now;
        // two seconds of it — or at once when there is almost nothing left
        if (now - thinSince >= 2000 || (ahead < 3 && fill < 0.7)) {
          thinSince = 0;
          win.length = 0;
          lineEst = { kbps: cur != null ? Math.round(cur * Math.max(fill, 0.05)) : null, at: now };
          stepDown("starving");
        }
      } else thinSince = 0;

      // room to spare: what hls.js measured on the segments it fetched
      const est = player.hls && player.hls.bandwidthEstimate ? player.hls.bandwidthEstimate / 1000 : null;
      const need = player.capH === 480 ? 2800 * 1.6 : player.capH === 720 && fileKbps != null ? fileKbps * 1.5 : null;
      const rich =
        player.capH && upsLeft > 0 && est != null && need != null && est >= need &&
        ahead >= 12 && now - player.lastChangeAt > 45000 && dataMode() !== "saver";
      if (rich) {
        richSince = richSince || now;
        if (now - richSince >= 15000) {
          richSince = 0;
          win.length = 0;
          upsLeft--;
          steppedUpAt = now;
          const to = player.capH === 480 ? 720 : 0;
          reportMark("client_switch", { reason: "recovered", to: to ? `h264-${to}` : "original", position: effTime() });
          track("feat", { f: `quality_stepup_${to || "original"}` });
          player.excuseUntil = now + 15000;
          applyQuality(to, { auto: true });
        }
      } else richSince = 0;
    }, 1000);
  }
  video.addEventListener("waiting", () => {
    if (!player.autoQuality || video.paused || player.probing || onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
    const left = player.excuseUntil - Date.now();
    if (left <= 0) return beginStall();
    // Still inside the grace period: look again when it ends. A start that
    // never gets going is a stall too, it just began early.
    clearTimeout(excuseTimer);
    excuseTimer = setTimeout(() => {
      if (!player.exited && player.autoQuality && !stallAt && !video.paused && !player.probing && video.readyState < 3) beginStall();
    }, left + 100);
  });
  // Best is never changed behind the person. When the line does not keep up with it the way out is
  // offered, once.
  let toldSlow = false;
  let waitTimer = null;
  const heldAtBest = () => canCap && !player.exited && !player.autoQuality && !player.capH && (!player.ladderOn || player.ladderPick === 0) && !onAir();
  video.addEventListener("waiting", () => {
    if (toldSlow || !heldAtBest()) return;
    clearTimeout(waitTimer);
    waitTimer = setTimeout(() => {
      if (toldSlow || !heldAtBest() || lineAway() || video.paused || player.probing || player.seekWait || video.readyState >= 3) return;
      toldSlow = true;
      player.note("Your connection is too slow for the best picture", { label: "Automatic", ui: "player.quality.pick", ms: 12000, run: () => player.setQuality("auto") }); // data-ui
    }, BEST_WAIT_MS);
  });
  video.addEventListener("playing", () => clearTimeout(waitTimer));
  // A pause is the viewer's doing: whatever was being timed is void.
  video.addEventListener("pause", () => {
    stallAt = 0;
    clearTimeout(longStallTimer);
    clearTimeout(excuseTimer);
  });
  video.addEventListener("playing", () => {
    clearTimeout(longStallTimer);
    clearTimeout(excuseTimer);
    if (stallAt) {
      const now = Date.now();
      if (now - stallAt > 700 && !lineAway()) {
        stallTimes.push(now);
        while (stallTimes.length && now - stallTimes[0] > 180000) stallTimes.shift();
        if (stallTimes.length >= 2) stepDown("stalls");
      }
      stallAt = 0;
    }
    player.busy(false);
    player.hlsRecoveries = 0; // a working stream earns a fresh recovery budget
    player.stopTorrentOverlay();
  });
  video.addEventListener("playing", () => setTimeout(() => { if (!player.exited && learnSpeakers()) reportCapsAgain(); }, 5000), { once: true });
  video.addEventListener("ended", () => {
    // A transcode that "ends" FAR before the known duration is a truncated playlist, not the
    // end of the film: restart it where it died instead of closing the player.
    const d = totalDuration();
    if (player.usingTranscode && d && d - effTime() > 90) {
      player.busy(true);
      // Under a seek that was still landing, the clock is not where the viewer asked to be (the
      // browser clamped it): recover at the seek's target.
      const asked =
        player.lastNativeSeek && Date.now() - player.lastNativeSeek.at < 15000 && effTime() < player.lastNativeSeek.target - 5
          ? player.lastNativeSeek.target
          : null;
      player.lastNativeSeek = null;
      startTranscodeAt(asked != null ? asked : effTime(), player.currentV);
      return;
    }
    saveProgress();
    if (!player.exited) player.filmEnded(); // the next one, or how it was (end.js)
  });
  // ---- what the player is doing, for a report sent from it (report.js) ----
  player.playerState = () => {
    const o = { id: item.id };
    try {
      let ahead = 0;
      const b = video.buffered;
      for (let i = 0; i < b.length; i++) if (b.start(i) <= video.currentTime + 0.5 && b.end(i) > video.currentTime) ahead = b.end(i) - video.currentTime;
      const q = video.getVideoPlaybackQuality ? video.getVideoPlaybackQuality() : null;
      const lv = player.hls && player.hls.levels && player.hls.currentLevel >= 0 ? player.hls.levels[player.hls.currentLevel] : null;
      const at = (item.audioTracks || []).find((x, i) => (x.index != null ? x.index : i) === player.audioIdx);
      const st = player.activeTrack >= 0 ? (item.subtitles || [])[player.activeTrack] : null;
      const src = video.currentSrc && !video.currentSrc.startsWith("blob:") ? video.currentSrc : (player.hls && player.hls.url) || "";
      Object.assign(o, {
        pos: Math.round(effTime()), dur: Math.round(totalDuration() || 0) || undefined, ahead: Math.round(ahead * 10) / 10,
        ready: video.readyState, net: video.networkState, paused: video.paused, ended: video.ended || undefined, seeking: video.seeking || undefined,
        rate: video.playbackRate !== 1 ? video.playbackRate : undefined, picture: video.videoHeight ? `${video.videoWidth}x${video.videoHeight}` : undefined,
        dropped: q && q.totalVideoFrames ? `${q.droppedVideoFrames}/${q.totalVideoFrames}` : undefined,
        path: item._offline ? "offline" : isTorrent ? "torrent" : player.ladderOn ? "ladder" : player.jitMode ? "jit" : player.usingTranscode ? "transcode" : "direct",
        v: player.currentV, cap: player.capH || undefined, level: lv ? `${lv.height}p` : undefined,
        audio: at ? audioTrackName(at, player.audioIdx) : undefined, subtitles: st ? st.label || st.lang : "off",
        src: src ? trailPath(src) : undefined, error: video.error ? video.error.code : undefined,
        waiting: playerWaiting() || undefined, client: state.clientId || undefined,
        party: inParty() ? party.role : undefined, airplay: onAir() || undefined,
      });
    } catch {}
    return o;
  };
};
