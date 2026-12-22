// A start that turns out wrong: a picture or a sound this device cannot decode, a job the
// server lost. The player moves to a stream that plays, at the same second.
import { decodeStalled } from "../playstart.js";

export const addRescue = (player) => {
  const { item, isTorrent, reportMark, mark, video, audioNeedsRemux, videoNeedsTranscode,
    nativeHlsOnly, codecCopyable, onAir, stampOf, transcodeUrl, startTranscodeAt, tryJitSwitch,
    applyProbe } = player;
  // Falls back to the server's transcode when direct playback cannot be decoded: a hard error,
  // or data ahead with the clock frozen. Resumes from here. (needsTranscode torrents start on
  // the transcode a tick later, so they are excluded by name.)
  const canFallback =
    player.canFallback = !player.usingTranscode &&
    !!item.transcodeBase &&
    !(isTorrent && item.needsTranscode);
  player.stallTimer = null;
  player.switchedToTranscode = false;
  const fallbackToTranscode = player.fallbackToTranscode = () => {
    if (player.switchedToTranscode || !canFallback || onAir()) return;
    player.switchedToTranscode = true;
    if (player.stallTimer) {
      clearInterval(player.stallTimer);
      player.stallTimer = null;
    }
    // A direct-play stall is mostly the container or the audio track, not the video: the copy
    // remux fixes those, and if it was the video after all, the media-error rule goes from copy
    // to h264.
    const wantV = !player.copyRefused && item.video && codecCopyable(item.video) ? "copy" : "h264";
    reportMark("client_switch", { reason: "decode-stall", to: wantV, position: player.effTime() });
    // Resume from where the direct stream died (those bytes are downloaded —
    // we were just playing them); fall back to 0 only if the seek-job fails.
    const at = player.effTime();
    if (wantV === "copy") {
      tryJitSwitch(at).then((ok) => {
        if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
      });
    } else {
      startTranscodeAt(at, "h264", { fallbackToZero: true });
    }
  };

  if (canFallback) {
    let lastCT = -1,
      stalls = 0;
    player.stallTimer = setInterval(() => {
      if (player.exited || player.switchedToTranscode || onAir()) return; // (the TV's clock is not this device's decoder)
      const ct = video.currentTime;
      const ranges = [];
      for (let i = 0; i < video.buffered.length; i++) ranges.push([video.buffered.start(i), video.buffered.end(i)]);
      // frozen clock WITH data waiting at the playhead = decode stall (not a
      // peer stall, not a seek still fetching its spot) — playstart.js
      if (decodeStalled({ ranges, ct, lastCT, paused: video.paused, seeking: video.seeking, readyState: video.readyState })) {
        if (++stalls >= 3) { mark("stall-switch", { at: ct }); fallbackToTranscode(); } // ~3s
      } else {
        stalls = 0;
      }
      lastCT = ct;
    }, 1000);
  }

  // Keeps the server's half alive while the player is open, also PAUSED, when nothing else asks
  // for anything: a torrent is evicted after 30 min untouched, and ffmpeg stops 2.5 min after
  // its last segment request. Asking for the playlist marks the job in use and revives a reaped
  // one.
  let aliveTick = 0;
  const aliveOff = player.aliveOff = new AbortController(); // (off with the player)
  player.keepAlive = setInterval(() => {
    if (player.exited) return;
    // (an iPhone's offset stream is asked about every 20 s — see pingJob;
    // everything else once a minute)
    const minute = ++aliveTick % 3 === 0;
    if (minute && isTorrent && item.infoHash)
      fetch(`/api/torrents/status/${item.infoHash}`).catch(() => {});
    if (minute || nativeOffset()) pingJob();
  }, 20000);
  // An iPhone on an offset job of a library film: its own player reads the
  // job's growing playlist, and nothing here sees what it was given.
  const nativeOffset = player.nativeOffset = () => nativeHlsOnly && !player.hls && !isTorrent && player.usingTranscode && !player.jitMode && !onAir();
  // THE JOB IS NOT THE ONE THIS STREAM WAS READING. A server that restarted,
  // or a phone that was locked for a few minutes, loses the job; the next
  // request makes it again — from its first segment, minutes behind the
  // viewer — and the phone waits for pieces that do not exist: the picture
  // stops once its buffer is played out. The answer says which run of the job
  // it is, so this is known while there is still film in hand: a new job at
  // the playhead, taken over from without a gap (startTranscodeAt, live).
  // (An encode only: a copy is written in seconds and catches up by itself.)
  player.pingAgain = null;
  const pingJob = async () => {
    // Never ping the old offset mid-seek — that request would supersede the
    // job the seek is waiting on.
    if (player.exited || !player.usingTranscode || player.probing || player.jitMode) return;
    const gen = player.hlsGen;
    let res = null;
    try { res = await fetch(transcodeUrl(player.streamOffset, player.currentV), { cache: "no-store" }); } catch {}
    if (player.exited || gen !== player.hlsGen || player.probing || !nativeOffset()) return;
    if (!res || res.status >= 500) {
      // the server is away for a moment: ask again soon, the buffer is running
      clearTimeout(player.pingAgain);
      player.pingAgain = setTimeout(pingJob, 3000);
      return;
    }
    const stamp = stampOf(res);
    if (!stamp) return;
    if (!player.jobStamp) { player.jobStamp = stamp; return; }
    // (paused: left as it is — a new stream would start playing. The next Play asks again.)
    if (stamp === player.jobStamp || video.paused || player.currentV !== "h264") return;
    mark("job-renewed", { why: "lost", at: Math.round(player.effTime()) });
    startTranscodeAt(player.effTime(), player.currentV, { quiet: true, live: true });
  };
  // back from the lock screen or another app, or Play after a pause: ask now
  document.addEventListener("visibilitychange", () => { if (!document.hidden && nativeOffset()) pingJob(); }, { signal: aliveOff.signal });
  video.addEventListener("play", () => { if (nativeOffset() && player.jobStamp) pingJob(); });

  // Silent-audio watchdog: AC-3/DTS nobody advertised plays without sound. No decoded audio
  // bytes after ~6 s of playing: switch to the audio-only transcode, same position.
  player.audioProbe = null;
  if (canFallback) {
    player.audioProbe = setInterval(() => {
      if (player.exited || player.usingTranscode || player.switchedToTranscode) {
        clearInterval(player.audioProbe);
        return;
      }
      // 3s of REAL playback is plenty for the audio pipeline to have decoded
      // its first bytes if it ever will — the old 6s threshold just meant 6
      // silent seconds before the inevitable switch (S0 measured 6.8s).
      if (video.paused || video.currentTime < 3) return;
      // on a TV nothing is decoded here: zero bytes says nothing (asked again after)
      if (onAir() || video.webkitCurrentPlaybackTargetIsWireless) return;
      clearInterval(player.audioProbe); // one-shot: decide once real playback ran
      const dec = video.webkitAudioDecodedByteCount;
      if (typeof dec === "number" && dec === 0) {
        player.switchedToTranscode = true;
        if (player.stallTimer) {
          clearInterval(player.stallTimer);
          player.stallTimer = null;
        }
        reportMark("client_switch", { reason: "silent-audio", to: "copy", position: player.effTime() });
        startTranscodeAt(player.effTime(), "copy", { fallbackToZero: true });
      }
    }, 1000);
  }

  // A late probe answer (cold swarm): once the real codecs are known, the path is corrected now
  // instead of waiting for the watchdog.
  if (player.probeP) {
    player.probeP.then((p) => {
      if (player.exited) return;
      if (!applyProbe(p)) return;
      // usingTranscode is checked BEFORE switchedToTranscode: a transcode
      // the audio watchdog already switched to still deserves its upgrade
      // (h264→copy, copy→jit) now that the real codecs are known.
      if (player.usingTranscode) {
        // Started on the tag guess, before the truth arrived. Two corrections: a full h264
        // encode of a codec this device decodes becomes the copy; an offset copy whose file jit
        // can serve becomes the jit stream (same picture, native seeks). Never after this
        // device refused a copy (copyRefused).
        if (player.currentV === "h264" && !player.capH && !player.copyRefused && codecCopyable(item.video)) {
          reportMark("client_switch", { reason: "probe-upgrade", to: "copy", position: player.effTime() });
          const at = player.effTime();
          tryJitSwitch(at).then((ok) => {
            if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
          });
        } else if (player.currentV === "copy" && !player.jitMode) {
          const at = player.effTime();
          tryJitSwitch(at).then((ok) => {
            if (ok) reportMark("client_switch", { reason: "probe-jit", to: "jit", position: at });
          });
        }
        return;
      }
      if (player.switchedToTranscode) return; // a direct→transcode switch is in flight
      if (videoNeedsTranscode()) {
        const wantV = codecCopyable(item.video) ? "copy" : "h264";
        player.switchedToTranscode = true;
        if (player.stallTimer) { clearInterval(player.stallTimer); player.stallTimer = null; }
        reportMark("client_switch", { reason: "probe-video", to: wantV, position: player.effTime() });
        const at = player.effTime();
        if (wantV === "copy") {
          tryJitSwitch(at).then((ok) => {
            if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
          });
        } else {
          startTranscodeAt(at, wantV, { fallbackToZero: true });
        }
      } else if (audioNeedsRemux()) {
        player.switchedToTranscode = true;
        if (player.stallTimer) { clearInterval(player.stallTimer); player.stallTimer = null; }
        reportMark("client_switch", { reason: "probe-audio", to: "copy", position: player.effTime() });
        const at = player.effTime();
        tryJitSwitch(at).then((ok) => {
          if (!ok) startTranscodeAt(at, "copy", { fallbackToZero: true });
        });
      }
    });
  }
};
